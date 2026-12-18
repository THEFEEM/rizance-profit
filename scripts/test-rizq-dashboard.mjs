import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { after, before, mock, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pgClientOptions } from "./pg-config.mjs";

const db = new URL(process.env.DATABASE_URL ?? "missing:");
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.pathname, "/rizance_rizq_dashboard_test");
pgClientOptions(db.href, { allowProduction: false });

const root = fileURLToPath(new URL("..", import.meta.url));
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/session" && /\/app\/api\/(?:chat|booth\/[^/]+\/chat)\/route\.ts$/.test(context.parentURL ?? "")) {
      return next("data:text/javascript,export const getCurrentUser = async () => ({ id: globalThis.rizqDashboardQaUser })", context);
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

const { pool } = await import("../lib/db.ts");
const { today } = await import("../lib/date.ts");
const { dailySummary, monthlySummary } = await import("../lib/queries.ts");
const { boothDaySummary, boothSummary } = await import("../lib/booth-queries.ts");
const { listChatMessages } = await import("../lib/chat-queries.ts");
const { getBoothChatMessages } = await import("../lib/booth-chat-queries.ts");
const { getFinancialContext, formatFinancialAnswer } = await import("../lib/rizq-summary.ts");
const { formatBoothSummaryAnswer } = await import("../lib/booth-ai-chat.ts");
const { POST: chat } = await import("../app/api/chat/route.ts");
const { POST: boothChat } = await import("../app/api/booth/[boothId]/chat/route.ts");

const date = "2026-12-15";
const userIds = [];
let shop, outsider, booth, otherBooth;

async function makeUser() {
  const { rows: [row] } = await pool.query(
    "INSERT INTO users(email, shop_name) VALUES ($1, 'Rizq QA') RETURNING id",
    [`${randomUUID()}@rizq-dashboard.invalid`],
  );
  userIds.push(row.id);
  return row.id;
}

async function makeBooth(user, name) {
  const { rows: [row] } = await pool.query(
    "INSERT INTO booths(user_id, name, start_date, end_date) VALUES ($1, $2, '2026-11-30', '2026-12-15') RETURNING id",
    [user, name],
  );
  return row.id;
}

before(async () => {
  mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-14T17:30:00Z") });
  assert.equal(today(), date);
  shop = await makeUser();
  outsider = await makeUser();
  booth = await makeBooth(shop, "QA Primary");
  otherBooth = await makeBooth(shop, "QA Other");
  await pool.query(`INSERT INTO income_entries(user_id,amount,entry_date,payment_method,voided_at) VALUES
    ($1,120.25,$3,'cash',NULL), ($1,79.75,$3,'transfer',NULL), ($1,9999,$3,'cash',now()),
    ($1,120,'2026-12-14','cash',NULL), ($1,25,'2026-11-30','transfer',NULL), ($2,8888,$3,'cash',NULL)`,
    [shop, outsider, date]);
  await pool.query(`INSERT INTO expense_entries(user_id,amount,entry_date,payment_method,category) VALUES
    ($1,65.50,$2,'cash','materials'), ($1,34.50,$2,'transfer','rent'),
    ($1,40,'2026-12-14','cash','materials')`, [shop, date]);
  await pool.query(`INSERT INTO booth_income_entries(user_id,booth_id,amount,entry_date,payment_method) VALUES
    ($1,$2,75.25,$4,'cash'), ($1,$2,124.75,$4,'transfer'), ($1,$2,60,'2026-11-30','cash'),
    ($1,$3,7777,$4,'cash')`, [shop, booth, otherBooth, date]);
  await pool.query(`INSERT INTO booth_expense_entries(user_id,booth_id,amount,entry_date,category,cost_type) VALUES
    ($1,$2,55,$3,'materials','variable'), ($1,$2,10,'2026-11-30','materials','variable')`,
    [shop, booth, date]);
});

after(async () => {
  mock.timers.reset();
  try {
    await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[]) AND email LIKE '%@rizq-dashboard.invalid'", [userIds]);
  } finally {
    await pool.end();
  }
});

function amounts({ income, expense, profit }) {
  return [income, expense, profit].map(Number);
}

function replyAmounts(reply) {
  return reply.split("\n").flatMap(line => {
    const match = line.match(/^(?:รายรับ|รายจ่าย|กำไร)\s*:?\s*฿?\s*(-?[\d,.]+)/u);
    return match ? [Number(match[1].replaceAll(",", ""))] : [];
  });
}

test("shop today equals Dashboard and excludes voided and another tenant's income", async () => {
  const dashboard = await dailySummary(shop, date);
  const context = await getFinancialContext(shop, "today", "summary");
  assert.deepEqual(amounts(dashboard), [200, 100, 100]);
  assert.deepEqual(amounts(context.data), amounts(dashboard));
  assert.deepEqual(replyAmounts(formatFinancialAnswer(context, "today")), amounts(dashboard));
});

test("shop month equals Dashboard and excludes the previous month", async () => {
  const dashboard = await monthlySummary(shop, "2026-12");
  const context = await getFinancialContext(shop, "month", "summary");
  assert.deepEqual(amounts(dashboard), [320, 140, 180]);
  assert.deepEqual(replyAmounts(formatFinancialAnswer(context, "month")), amounts(dashboard));
});

test("shop cash on hand and expense categories use recorded values", async () => {
  const balance = await getFinancialContext(shop, "today", "on_hand");
  assert.deepEqual(Object.values(balance.data).map(Number), [134.75, 70.25, 205]);
  const categories = await getFinancialContext(shop, "today", "category");
  assert.deepEqual(categories.data.expense.map(row => [row.category, Number(row.amount)]), [["materials", 65.50], ["rent", 34.50]]);
});

test("Rizq resolves custom category names in financial answers", async () => {
  const user = await makeUser();
  const { rows: [expense, income, foreign] } = await pool.query(
    `INSERT INTO shop_categories (user_id, kind, name, archived) VALUES
       ($1, 'expense', 'กล่องเบอร์เกอร์', true),
       ($1, 'income', 'ขายนอกร้าน', false),
       ($2, 'expense', 'ข้อมูลหมวดของบัญชีอื่น', false)
     RETURNING id`, [user, outsider],
  );
  await pool.query(`INSERT INTO income_entries (user_id, amount, entry_date, payment_method, shop_category_id)
    VALUES ($1, 125, $2, 'cash', $3)`, [user, date, income.id]);
  await pool.query(`INSERT INTO expense_entries (user_id, amount, entry_date, payment_method, category, shop_category_id)
    VALUES ($1, 85, $2, 'cash', 'expense_misc', $3), ($1, 5, $2, 'cash', 'expense_misc', $4)`,
    [user, date, expense.id, foreign.id]);

  const reply = formatFinancialAnswer(await getFinancialContext(user, "today", "category"), "today");
  assert.match(reply, /กล่องเบอร์เกอร์\s+฿85/u);
  assert.match(reply, /ขายนอกร้าน\s+฿125/u);
  assert.match(reply, /หมวดที่ไม่พบชื่อ\s+฿5/u);
  assert.deepEqual(replyAmounts(reply), [125, 90, 35]);
  for (const { id } of [expense, income, foreign]) assert.ok(!reply.includes(id));
  assert.ok(!reply.includes("ข้อมูลหมวดของบัญชีอื่น"));
});

test("shop receipts by payment method match Dashboard totals by period", async () => {
  for (const [period, expected] of [["today", [120.25, 79.75, 200]], ["month", [240.25, 79.75, 320]], ["all", [240.25, 104.75, 345]]]) {
    const context = await getFinancialContext(shop, period, "income_by_method");
    assert.equal(context.metric, "income_by_method");
    const { cashIncome, transferIncome } = context.data;
    const reply = formatFinancialAnswer(context, period);
    const amounts = [...reply.matchAll(/฿([\d,.]+)/gu)].map(match => Number(match[1].replaceAll(",", "")));
    assert.deepEqual(amounts, expected);
    assert.deepEqual([Number(cashIncome), Number(transferIncome)], expected.slice(0, 2));
    if (period === "today") assert.equal(amounts[2], Number((await dailySummary(shop, date)).income));
    if (period === "month") assert.equal(amounts[2], Number((await monthlySummary(shop, "2026-12")).income));
  }
});

test("chat API uses receipt totals from the authenticated shop on the model's tool call", async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-rizq-dashboard-test-only";
  globalThis.rizqDashboardQaUser = shop;
  const provider = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const request = JSON.parse(options.body);
    const tool = request.tools.find(item => item.function?.name === "get_financial_summary");
    assert.ok(tool?.function.parameters.properties.metric.enum.includes("income_by_method"));
    return Response.json({ choices: [{ message: { tool_calls: [{ type: "function", function: {
      name: "get_financial_summary", arguments: JSON.stringify({ period: "today", metric: "income_by_method" }),
    } }] } }] });
  });

  try {
    const response = await chat(new Request("http://127.0.0.1/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "วันนี้ยอดขายเท่าไร แยกสดกับโอน" }),
    }));
    assert.equal(response.status, 200);
    assert.equal(provider.mock.callCount(), 1);
    const { data } = await response.json();
    assert.match(data.messages[0].content, /เงินสดรับ\s+฿120\.25/u);
    assert.match(data.messages[0].content, /เงินโอนรับ\s+฿79\.75/u);
    assert.match(data.messages[0].content, /รายรับรวม\s+฿200(?:\.00)?/u);
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    delete globalThis.rizqDashboardQaUser;
  }
});

test("shop and booth keep the question and use the explicit month even if the model returns today", async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-rizq-dashboard-test-only";
  globalThis.rizqDashboardQaUser = shop;
  const request = (text = "แล้วเดือนนี้ละ") => new Request("http://127.0.0.1/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const shopQuestion = "วันนี้กำไรร้านเท่าไร";
  const boothQuestion = "วันนี้กำไรบูธเท่าไร";
  await pool.query("DELETE FROM chat_messages WHERE user_id = $1", [shop]);
  await pool.query(`INSERT INTO chat_messages (user_id, role, content, image_thumb, created_at) VALUES
    ($1, 'user', $2, NULL, now() - interval '3 seconds'),
    ($1, 'assistant', 'DO-NOT-SEND-SHOP', NULL, now() - interval '2 seconds'),
    ($1, 'user', 'DO-NOT-SEND-IMAGE', 'image fixture', now() - interval '1 second')`, [shop, shopQuestion]);
  await pool.query(`INSERT INTO booth_chat_messages (user_id, booth_id, role, content) VALUES
    ($1, $2, 'user', $3), ($1, $4, 'user', 'DO-NOT-SEND-OTHER-BOOTH')`, [shop, booth, boothQuestion, otherBooth]);

  const provider = t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(options.body);
    const [tool] = body.tools;
    const name = tool.function.name;
    assert.equal(body.tools.length, 1);
    assert.ok(["get_financial_summary", "get_booth_summary"].includes(name));
    const messages = body.messages.filter(message => message.role === "user").map(message => message.content);
    assert.deepEqual(messages.slice(-2), [name === "get_booth_summary" ? boothQuestion : shopQuestion, "แล้วเดือนนี้ละ"]);
    assert.ok(!messages.some(message => message.startsWith("DO-NOT-SEND")));
    return Response.json({ choices: [{ message: { tool_calls: [{ type: "function", function: {
      name,
      arguments: JSON.stringify({ period: "today", metric: "summary", include_split: false }),
    } }] } }] });
  });
  try {
    for (const [response, expected, history] of [
      [await chat(request()), [320, 140, 180], await listChatMessages(shop)],
      [await boothChat(request(), { params: Promise.resolve({ boothId: booth }) }), [200, 55, 145], await getBoothChatMessages(shop, booth)],
    ]) {
      assert.equal(response.status, 200);
      const { data } = await response.json();
      assert.equal(data.userMessage.role, "user");
      assert.equal(data.userMessage.content, "แล้วเดือนนี้ละ");
      assert.equal(data.messages.length, 1);
      assert.match(data.messages[0].content, /เดือนนี้/u);
      assert.deepEqual(replyAmounts(data.messages[0].content), expected);
      assert.deepEqual(history.slice(-2).map(message => message.id), [data.userMessage.id, data.messages[0].id]);
    }
    assert.equal(provider.mock.callCount(), 2);

    const unsupported = await chat(request("แล้วเมื่อวานล่ะ"));
    assert.equal(unsupported.status, 200);
    assert.match((await unsupported.json()).data.messages[0].content, /ยังสรุปยอดสำหรับช่วงเวลาที่ขอไม่ได้/u);
    assert.equal(provider.mock.callCount(), 2);

    globalThis.rizqDashboardQaUser = outsider;
    const reply = await chat(request());
    assert.equal(reply.status, 200);
    const { data } = await reply.json();
    assert.match(data.messages[0].content, /ต้องการดูตัวเลขอะไร/u);
    assert.equal(provider.mock.callCount(), 2);
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    delete globalThis.rizqDashboardQaUser;
  }
});

test("booth today, month and whole event use different date scopes", async () => {
  const day = await boothDaySummary(shop, booth, date);
  const event = await boothSummary(shop, booth);
  assert.deepEqual(amounts(day), [200, 55, 145]);
  assert.deepEqual(amounts({ income: event.totalIncome, expense: event.totalExpense, profit: event.profit }), [260, 65, 195]);
  for (const [period, expected] of [["today", amounts(day)], ["month", [200, 55, 145]], ["event", [260, 65, 195]]]) {
    assert.deepEqual(replyAmounts(await formatBoothSummaryAnswer(shop, booth, period, false)), expected);
  }
});

test("second booth and another tenant cannot see the primary booth totals", async () => {
  assert.deepEqual(replyAmounts(await formatBoothSummaryAnswer(shop, otherBooth, "event", false)), [7777, 0, 7777]);
  assert.equal(await boothSummary(outsider, booth), null);
  assert.deepEqual(replyAmounts(await formatBoothSummaryAnswer(outsider, booth, "event", false)), []);
});

test("real model interprets shop and booth follow-ups", {
  skip: process.env.RIZQ_REAL_MODEL_QA !== "1",
}, async () => {
  assert.ok(process.env.OPENAI_API_KEY, "Configure an OpenAI test key before enabling real model QA");
  const ask = (text) => new Request("http://127.0.0.1/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const askBooth = (req) => boothChat(req, { params: Promise.resolve({ boothId: booth }) });
  await pool.query(`INSERT INTO booth_income_entries(user_id,booth_id,amount,entry_date,payment_method)
    VALUES ($1,$2,40,'2026-12-14','cash')`, [shop, booth]);
  globalThis.rizqDashboardQaUser = shop;
  try {
    for (const [post, question, day, month] of [
      [chat, "วันนี้ร้านมีรายรับ รายจ่าย และกำไรเท่าไร", [200, 100, 100], [320, 140, 180]],
      [askBooth, "วันนี้บูธมีรายรับ รายจ่าย และกำไรเท่าไร", [200, 55, 145], [240, 55, 185]],
    ]) {
      for (const [text, expected] of [[question, day], ["แล้วเดือนนี้ล่ะ", month]]) {
        const response = await post(ask(text));
        assert.equal(response.status, 200);
        const { data } = await response.json();
        assert.deepEqual(replyAmounts(data.messages[0].content), expected);
      }
    }
  } finally {
    delete globalThis.rizqDashboardQaUser;
  }
});
