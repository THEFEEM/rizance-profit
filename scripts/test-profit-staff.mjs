import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pgClientOptions } from "./pg-config.mjs";

const url = new URL(process.env.DATABASE_URL ?? "missing:");
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/rizance_profit_staff_test");
pgClientOptions(url.href, { allowProduction: false });
const root = fileURLToPath(new URL("..", import.meta.url));
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "server-only") return next("data:text/javascript,export%20%7B%7D", context);
  if (specifier === "next/server") return next("next/server.js", context);
  if (specifier === "@/lib/session" && /\/app\/api\/staff\//.test(context.parentURL ?? "")) {
    return next("data:text/javascript,export const getCurrentUser = async () => globalThis.profitStaffTestActor", context);
  }
  if (specifier.startsWith("@/")) {
    const path = resolve(root, specifier.slice(2) + ".ts");
    if (existsSync(path)) return next(pathToFileURL(path).href, context);
  }
  return next(specifier, context);
} });

const { pool } = await import("../lib/db.ts");
process.env.PROFIT_STAFF_ENABLED = "1";
const staff = await import("../lib/profit-staff.ts");
after(() => pool.end());

async function user(name) {
  const { rows: [row] } = await pool.query("INSERT INTO users(email, shop_name) VALUES ($1,$2) RETURNING id,email", [`${randomUUID()}@staff-test.invalid`, name]);
  return row;
}

async function branch(owner, name) {
  const { rows: [row] } = await pool.query("INSERT INTO branches(user_id,name) VALUES ($1,$2) RETURNING id", [owner, name]);
  return row.id;
}

test("staff invite, branch restrictions, owner reporting and revocation", async () => {
  const owner = await user("QA Shop");
  const otherOwner = await user("Other Shop");
  const worker = await user("Worker");
  const outsider = await user("Outsider");
  const yala = await branch(owner.id, "ยะลา");
  const pattani = await branch(owner.id, "ปัตตานี");
  const foreign = await branch(otherOwner.id, "อีกธุรกิจ");
  const entry = { kind: "income", amount: 350, paymentMethod: "transfer", note: "ยอดขายทดสอบ" };

  assert.equal(await staff.saveStaffAccess(owner.id, worker.email, [foreign]), null);
  const { code } = await staff.saveStaffAccess(owner.id, worker.email, [yala]);
  assert.ok(code);
  assert.equal(await staff.acceptStaffAccess(outsider.id, code), false);
  assert.equal(await staff.acceptStaffAccess(worker.id, code), true);
  assert.equal(await staff.acceptStaffAccess(worker.id, code), false);
  assert.deepEqual((await staff.listStaffBranches(worker.id)).map(row => row.id), [yala]);
  assert.equal(await staff.recordStaffEntry(worker.id, { ...entry, branchId: pattani }), null);
  assert.equal(await staff.recordStaffEntry(worker.id, { ...entry, branchId: foreign }), null);
  const saved = await staff.recordStaffEntry(worker.id, { ...entry, branchId: yala });
  assert.ok(saved?.id);
  assert.deepEqual((await staff.listStaffEntries(worker.id)).map(row => row.id), [saved.id]);
  assert.deepEqual(await staff.listStaffEntries(outsider.id), []);
  const { rows: [row] } = await pool.query("SELECT user_id, branch_id, recorded_by FROM income_entries WHERE id=$1", [saved.id]);
  assert.deepEqual(row, { user_id: owner.id, branch_id: yala, recorded_by: worker.id });
  assert.equal(Number((await staff.ownerBranchMonth(owner.id)).find(row => row.id === yala).income), 350);
  assert.equal(Number((await staff.ownerBranchMonth(otherOwner.id)).find(row => row.id === foreign).income), 0);
  assert.deepEqual((await staff.ownerBranchEntries(owner.id, yala)).map(entry => entry.id), [saved.id]);
  assert.deepEqual(await staff.ownerBranchEntries(otherOwner.id, yala), []);

  assert.deepEqual(await staff.saveStaffAccess(owner.id, worker.email, [yala, pattani]), { code: null });
  assert.equal((await staff.listStaffBranches(worker.id)).length, 2);
  const expense = await staff.recordStaffEntry(worker.id, { ...entry, kind: "expense", branchId: pattani });
  assert.ok(expense?.id);
  const [access] = await staff.listStaffAccess(owner.id);
  assert.equal(await staff.revokeStaffAccess(otherOwner.id, access.id), false);
  assert.equal(await staff.revokeStaffAccess(owner.id, access.id), true);
  assert.deepEqual(await staff.listStaffEntries(worker.id), []);
  assert.equal(await staff.recordStaffEntry(worker.id, { ...entry, branchId: yala }), null);
  assert.equal(Number((await staff.ownerBranchMonth(owner.id)).find(row => row.id === pattani).expense), 350);
});

test("staff Rizq blocks shop profit and unassigned branches without calling the model", async (t) => {
  const { POST } = await import("../app/api/staff/rizq/route.ts");
  const owner = await user("Rizq Shop");
  const worker = await user("Rizq Worker");
  const permitted = await branch(owner.id, "Assigned");
  const unassigned = await branch(owner.id, "Restricted");
  const { code } = await staff.saveStaffAccess(owner.id, worker.email, [permitted]);
  assert.equal(await staff.acceptStaffAccess(worker.id, code), true);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected model call"); });
  globalThis.profitStaffTestActor = worker;
  try {
    const request = (branchId, text) => new Request("http://127.0.0.1/api/staff/rizq", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId, text }),
    });
    const restricted = await POST(request(unassigned, "ซื้อวัตถุดิบ 350 บาท"));
    assert.equal(restricted.status, 403);
    const profit = await POST(request(permitted, "วันนี้ร้านกำไรเท่าไร"));
    assert.equal(profit.status, 200);
    assert.deepEqual((await profit.json()).data, { message: "บัญชีนี้ดูได้เฉพาะรายการที่คุณบันทึกค่ะ" });
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    delete globalThis.profitStaffTestActor;
  }
});

test("staff workspace navigation redirects statistics and settings to the staff home", async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "profit-staff-navigation-test-only";
  try {
    const { NextRequest } = await import("next/server.js");
    const { SESSION_COOKIE, STAFF_WORKSPACE_COOKIE, signSession } = await import("../lib/jwt.ts");
    const { middleware } = await import("../middleware.ts");
    const actor = randomUUID();
    const cookie = `${SESSION_COOKIE}=${await signSession(actor)}; ${STAFF_WORKSPACE_COOKIE}=${actor}`;
    for (const path of ["/stats", "/profile", "/profile/team"]) {
      const req = new NextRequest(`http://127.0.0.1${path}`, { headers: { cookie } });
      const response = await middleware(req);
      assert.equal(new URL(response.headers.get("location")).pathname, "/staff");
    }
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
