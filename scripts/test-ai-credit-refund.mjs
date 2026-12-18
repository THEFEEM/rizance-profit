import assert from "node:assert/strict";
import sharp from "sharp";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test, after } from "node:test";
import { pgClientOptions } from "./pg-config.mjs";

const db = new URL(process.env.DATABASE_URL ?? "missing:");
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.pathname, "/rizance_credit_refund_test");
pgClientOptions(process.env.DATABASE_URL, { allowProduction: false });

const root = fileURLToPath(new URL("..", import.meta.url));
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/session" && context.parentURL?.includes("/app/api/chat/")) {
      return next("data:text/javascript,export const getCurrentUser = async () => globalThis.rizanceQaUser", context);
    }
    if (specifier === "server-only") return next("data:text/javascript,export%20%7B%7D", context);
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) {
      for (const suffix of [".ts", "/index.ts"]) {
        const path = resolve(root, specifier.slice(2) + suffix);
        if (existsSync(path)) return next(pathToFileURL(path).href, context);
      }
    }
    return next(specifier, context);
  },
});

const { NextResponse } = await import("next/server");
const acceptedReply = async () => NextResponse.json({ ok: true });
const { pool, query } = await import("../lib/db.ts");

const { consumeAiRequest } = await import("../lib/consume-ai-request.ts");
const { getCurrentPeriod } = await import("../lib/token-budget.ts");
const userIds = [];

async function makeUser() {
  const { rows: [user] } = await pool.query(
    "INSERT INTO users (email, shop_name) VALUES ($1, 'Credit Refund QA') RETURNING id",
    [randomUUID() + "@credit-refund.invalid"],
  );
  userIds.push(user.id);
  return user;
}

after(async () => {
  try {
    await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [userIds]);
  } finally {
    await pool.end();
  }
});

test("ten concurrent requests for the last free credit award only one", async () => {
  const user = await makeUser();
  await pool.query(
    "INSERT INTO token_budgets (user_id, scope, period, tokens_used, tokens_total) VALUES ($1, 'free', $2, 59000, 60000)",
    [user.id, getCurrentPeriod()],
  );
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    consumeAiRequest(new Request("http://localhost/", { headers: { "Idempotency-Key": randomUUID() } }),
      user.id, "rizq_chat", { mode: i % 2 ? "regular" : "booth" }, acceptedReply)));
  assert.equal(results.filter((result) => result.ok).length, 1);
  assert.ok(results.filter((result) => !result.ok).every((result) => result.status === 429));
  const { rows: [row] } = await pool.query(
    "SELECT balance_before, balance_after, tokens_consumed, scope FROM token_consumptions WHERE user_id = $1", [user.id]);
  assert.deepEqual(row, { balance_before: 1000, balance_after: 0, tokens_consumed: 1000, scope: "free" });
});

test("the same logical request charges once across tabs, modes and plan changes", async () => {
  const user = await makeUser();
  const req = new Request("http://localhost/", { headers: { "Idempotency-Key": randomUUID() } });
  const attempts = await Promise.all([
    consumeAiRequest(req, user.id, "scan_slip", { mode: "regular", expenseReceipt: true }, acceptedReply),
    consumeAiRequest(req, user.id, "scan_slip", { mode: "booth", expenseReceipt: true }, acceptedReply),
  ]);
  assert.equal(attempts.filter((r) => r.ok).length, 1);
  assert.equal(attempts.find((result) => !result.ok).status, 409);
  await pool.query("UPDATE users SET subscription_plan = 'business', subscription_expires_at = now() + interval '1 day' WHERE id = $1", [user.id]);
  assert.equal((await consumeAiRequest(req, user.id, "scan_slip", { mode: "regular", expenseReceipt: true }, acceptedReply)).status, 409);
  const next = new Request("http://localhost/", { headers: { "Idempotency-Key": randomUUID() } });
  assert.equal((await consumeAiRequest(next, user.id, "rizq_chat", { mode: "regular" }, acceptedReply)).status, 200);
  const { rows } = await pool.query("SELECT scope, tokens_consumed FROM token_consumptions WHERE user_id = $1 ORDER BY created_at", [user.id]);
  assert.deepEqual(rows, [{ scope: "free", tokens_consumed: 2000 }, { scope: "business", tokens_consumed: 1500 }]);
});

test("unreadable receipt restores the full cost once and preserves the failure message", async () => {
  const user = await makeUser();
  const other = await makeUser();
  const request = new Request("http://localhost/", { headers: { "Idempotency-Key": randomUUID() } });
  let runs = 0;
  const send = (userId, mode) => consumeAiRequest(
    request, userId, "scan_slip", { mode, expenseReceipt: true }, async (noResult) => {
      runs++;
      return NextResponse.json({ message: noResult("อ่านบิลไม่ชัด") });
    },
  );
  const responses = await Promise.all([send(user.id, "regular"), send(user.id, "booth")]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  assert.equal(runs, 1);
  assert.match((await responses.find((response) => response.ok).json()).message, /คืนเครดิต/);
  const { rows } = await pool.query(
    "SELECT scope, period, refunded_at, tokens_consumed FROM token_consumptions WHERE user_id = $1",
    [user.id],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].scope, "free");
  assert.equal(rows[0].tokens_consumed, 2000);
  assert.ok(rows[0].refunded_at instanceof Date);
  assert.equal((await pool.query("SELECT tokens_used FROM token_budgets WHERE user_id = $1 AND period = $2",
    [user.id, rows[0].period])).rows[0].tokens_used, 0);
  assert.equal((await send(other.id, "regular")).status, 200);
});

test("failure before commit rolls back both the credit and the chat work, and retry writes once", async () => {
  const user = await makeUser();
  const { insertChatMessage, listChatMessages } = await import("../lib/chat-queries.ts");
  const request = new Request("http://localhost/", { headers: { "Idempotency-Key": randomUUID() } });
  const send = (fail) => consumeAiRequest(request, user.id, "rizq_chat", { mode: "regular" }, async () => {
    await insertChatMessage(user.id, { role: "assistant", content: "fixture" });
    if (fail) await query("SELECT 1 / 0");
    return NextResponse.json({ ok: true });
  });
  assert.equal((await send(true)).status, 500);
  assert.equal((await listChatMessages(user.id, 8)).length, 0);
  assert.equal((await pool.query("SELECT 1 FROM token_consumptions WHERE user_id = $1", [user.id])).rowCount, 0);
  assert.equal((await send(false)).status, 200);
  assert.equal((await send(false)).status, 409);
  assert.equal((await listChatMessages(user.id, 8)).length, 1);
  assert.equal((await pool.query("SELECT tokens_used FROM token_budgets WHERE user_id = $1", [user.id])).rows[0].tokens_used, 1000);
});

test("shop chat and receipt routes return credit when their provider gives no result", async () => {
  const user = await makeUser();
  globalThis.rizanceQaUser = user;
  const originalKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const { POST: chat } = await import("../app/api/chat/route.ts");
    const { POST: scan } = await import("../app/api/chat/scan/route.ts");
    for (const [route, body] of [
      [chat, { text: "ช่วยแนะนำโปรโมชันร้านหน่อย" }],
      [scan, { imageBase64: "dGVzdA==", mediaType: "image/png", kind: "expense", slipType: "receipt" }],
    ]) {
      const response = await route(new Request("http://localhost/", {
        method: "POST",
        headers: { "Idempotency-Key": randomUUID() },
        body: JSON.stringify(body),
      }));
      assert.equal(response.status, 200);
      assert.match((await response.json()).data.messages.at(-1).content, /คืนเครดิต/);
    }

    const { rows } = await pool.query(
      "SELECT action, tokens_consumed, refunded_at IS NOT NULL AS refunded FROM token_consumptions WHERE user_id = $1 ORDER BY action",
      [user.id],
    );
    assert.deepEqual(rows, [
      { action: "rizq_chat", tokens_consumed: 1000, refunded: true },
      { action: "scan_receipt", tokens_consumed: 2000, refunded: true },
    ]);
    assert.equal((await pool.query("SELECT tokens_used FROM token_budgets WHERE user_id = $1", [user.id])).rows[0].tokens_used, 0);
  } finally {
    if (originalKey !== undefined) process.env.OPENAI_API_KEY = originalKey;
    delete globalThis.rizanceQaUser;
  }
});

test("uniform images return OCR credit without a draft or provider calls", async (t) => {
  const user = await makeUser();
  globalThis.rizanceQaUser = user;
  const originalKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-qa-mock-no-network";
  const provider = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Blank images must never reach the provider");
  });
  try {
    const { POST: scan } = await import("../app/api/chat/scan/route.ts");
    for (const [background, format] of [["#ffffff", "png"], ["#000000", "jpeg"]]) {
      const image = await sharp({ create: { width: 800, height: 600, channels: 3, background } })
        .toFormat(format).toBuffer();
      const response = await scan(new Request("http://localhost/", {
        method: "POST",
        headers: { "Idempotency-Key": randomUUID() },
        body: JSON.stringify({
          imageBase64: image.toString("base64"),
          mediaType: "image/" + format,
          kind: "expense",
          slipType: "receipt",
        }),
      }));
      assert.equal(response.status, 200);
      const assistant = (await response.json()).data.messages.at(-1);
      assert.match(assistant.content, /คืนเครดิต/);
      assert.equal(assistant.cardData, null);
    }

    assert.equal(provider.mock.callCount(), 0);
    const { rows: [ledger] } = await pool.query(
      "SELECT count(*)::integer AS reservations, count(refunded_at)::integer AS refunded FROM token_consumptions WHERE user_id = $1",
      [user.id],
    );
    assert.deepEqual(ledger, { reservations: 2, refunded: 2 });
    assert.equal((await pool.query("SELECT tokens_used FROM token_budgets WHERE user_id = $1", [user.id])).rows[0].tokens_used, 0);
  } finally {
    if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalKey;
    delete globalThis.rizanceQaUser;
  }
});
