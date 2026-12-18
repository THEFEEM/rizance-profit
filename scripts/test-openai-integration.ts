/**
 * OpenAI integration — pure tests (ไม่มี network · ไม่มี DB · ไม่ใช้ key จริง)
 *
 * Run: npm run test:openai
 *   (= npx tsx --tsconfig scripts/tsconfig.ai-tests.json scripts/test-openai-integration.ts)
 *
 * ครอบคลุม: config/model resolution (fail-closed) · error classification · request shape
 * (Responses API, store:false, limits, timeout/retry) · parse แชท/สลิป/ใบเสร็จ ด้วย fake upstream ·
 * missing key/model · upstream failures (401/403/404/429/5xx/timeout) · input limits ·
 * log hygiene (ไม่มี key/prompt/รูปใน log) · static checks (ไม่มี hard-coded model, ไม่มี NEXT_PUBLIC key)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PermissionDeniedError,
  RateLimitError,
} from "openai";

const FAKE_KEY = "sk-test-FAKEKEY-must-never-appear-in-logs-0123456789";
const USER_TEXT = "ซื้อกาแฟ 100 บาท";
const IMAGE_B64 = "QUJDREVGR0hJSktMTU5PUA=="; // ไม่ใช่รูปจริง — fake upstream ไม่ได้อ่าน

// ── isolate env: ไม่มี DB, ไม่มี key จริง ─────────────────────────────
delete process.env.DATABASE_URL;
process.env.OPENAI_API_KEY = FAKE_KEY;
process.env.OPENAI_MODEL = "primary-model-x";
process.env.OPENAI_MODEL_ROUTINE = "routine-model-y";
delete process.env.OPENAI_REASONING_EFFORT;

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    pass++;
    console.log(`PASS ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const head = (t: string) => console.log(`\n== ${t} ${"=".repeat(Math.max(0, 56 - t.length))}`);

// capture server logs (console.error) เพื่อตรวจ hygiene
const logs: string[] = [];
const realConsoleError = console.error;
console.error = (...args: unknown[]) => {
  logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
};

type Captured = { body: Record<string, unknown>; options: Record<string, unknown> };
const captured: Captured[] = [];
let nextResult: () => Promise<unknown> = async () => ({ output: [] });

const fakeApi = {
  create: async (body: unknown, options: unknown) => {
    captured.push({
      body: body as Record<string, unknown>,
      options: options as Record<string, unknown>,
    });
    return (await nextResult()) as never;
  },
};

const reqHeaders = () => new Headers({ "x-request-id": "req_test_123" });
const fnCall = (name: string, args: unknown) => ({
  status: "completed",
  output: [{ type: "function_call", name, arguments: JSON.stringify(args), call_id: "call_1" }],
});

const ROOT = process.cwd();
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

function listSource(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(relative(ROOT, full).replace(/\\/g, "/"));
    }
  };
  walk(join(ROOT, dir));
  return out;
}

async function main(): Promise<void> {
  const cfg = await import("../lib/ai/openai-config");
  const client = await import("../lib/ai/openai-client");
  const limitsMod = await import("../lib/ai/input-limits");
  client.__setAiResponsesApiForTests(fakeApi);
  const chat = await import("../lib/ai-chat");
  const slip = await import("../lib/ai-slip");

  // ══ 1 · CONFIG ═══════════════════════════════════════════════════
  head("1 · CONFIG");
  check("1.1 routine task ใช้ OPENAI_MODEL_ROUTINE", cfg.resolveModel("chat_parse", { OPENAI_MODEL: "a-1", OPENAI_MODEL_ROUTINE: "b-2" }) === "b-2");
  check("1.2 routine ไม่ตั้ง → fallback OPENAI_MODEL", cfg.resolveModel("slip_scan", { OPENAI_MODEL: "a-1" }) === "a-1");
  check("1.3 analysis ใช้ OPENAI_MODEL เสมอ", cfg.resolveModel("analysis", { OPENAI_MODEL: "a-1", OPENAI_MODEL_ROUTINE: "b-2" }) === "a-1");
  check("1.4 ไม่ตั้ง model → null (fail-closed, ไม่มี hard-coded fallback)", cfg.resolveModel("chat_parse", {}) === null && cfg.resolveModel("analysis", { OPENAI_MODEL_ROUTINE: "b-2" }) === null);
  check("1.5 model ID รูปแบบผิด → null", cfg.resolveModel("analysis", { OPENAI_MODEL: "bad model!" }) === null);
  check("1.6 routine รูปแบบผิด → null (ไม่ fallback เงียบ)", cfg.resolveModel("chat_parse", { OPENAI_MODEL: "a-1", OPENAI_MODEL_ROUTINE: "x y" }) === null);
  check("1.7 trim ช่องว่าง", cfg.resolveModel("analysis", { OPENAI_MODEL: "  a-1  " }) === "a-1");
  check("1.8 key ว่าง/ช่องว่าง → null", cfg.resolveApiKey({ OPENAI_API_KEY: "   " }) === null && cfg.resolveApiKey({}) === null);
  check("1.9 reasoning ค่าเริ่มต้น low", cfg.resolveReasoningEffort({}) === "low");
  check("1.10 reasoning off → null · HIGH → high · ค่าแปลก → low",
    cfg.resolveReasoningEffort({ OPENAI_REASONING_EFFORT: "off" }) === null &&
    cfg.resolveReasoningEffort({ OPENAI_REASONING_EFFORT: "HIGH" }) === "high" &&
    cfg.resolveReasoningEffort({ OPENAI_REASONING_EFFORT: "turbo" }) === "low");
  const described = cfg.describeAiConfig();
  check("1.11 describeAiConfig ไม่มีค่า key", described.apiKeyConfigured === true && !JSON.stringify(described).includes(FAKE_KEY));
  check("1.12 limits มีครบทุก task และ > 0", (["chat_parse", "slip_scan", "receipt_scan", "analysis"] as const)
    .every((t) => cfg.AI_TASK_LIMITS[t].maxOutputTokens > 0 && cfg.AI_TASK_LIMITS[t].timeoutMs > 0));
  check("1.13 max retries = 1 (bounded)", cfg.AI_MAX_RETRIES === 1);

  // ══ 2 · ERROR CLASSIFICATION ═════════════════════════════════════
  head("2 · ERROR CLASSIFICATION");
  const c401 = cfg.classifyAiError(new AuthenticationError(401, { message: `Incorrect API key provided: ${FAKE_KEY}`, code: "invalid_api_key" }, undefined, reqHeaders()));
  check("2.1 401 → auth (+requestId)", c401.kind === "auth" && c401.status === 401 && c401.requestId === "req_test_123");
  check("2.2 classification ไม่มี message ดิบ", !("message" in c401) && !JSON.stringify(c401).includes(FAKE_KEY));
  check("2.3 403 → forbidden", cfg.classifyAiError(new PermissionDeniedError(403, { message: "x" }, undefined, reqHeaders())).kind === "forbidden");
  check("2.4 404 → model_unavailable", cfg.classifyAiError(new NotFoundError(404, { message: "x", code: "model_not_found" }, undefined, reqHeaders())).kind === "model_unavailable");
  check("2.5 400 model_not_found → model_unavailable", cfg.classifyAiError(new BadRequestError(400, { message: "x", code: "model_not_found" }, undefined, reqHeaders())).kind === "model_unavailable");
  check("2.6 400 อื่น → bad_request", cfg.classifyAiError(new BadRequestError(400, { message: "x", code: "invalid_value" }, undefined, reqHeaders())).kind === "bad_request");
  check("2.7 429 insufficient_quota → insufficient_quota", cfg.classifyAiError(new RateLimitError(429, { message: "x", code: "insufficient_quota" }, undefined, reqHeaders())).kind === "insufficient_quota");
  check("2.8 429 slow_down → rate_limited", cfg.classifyAiError(new RateLimitError(429, { message: "x", code: "slow_down" }, undefined, reqHeaders())).kind === "rate_limited");
  check("2.9 503 → upstream", cfg.classifyAiError(new InternalServerError(503, { message: "x", code: "server_is_overloaded" }, undefined, reqHeaders())).kind === "upstream");
  check("2.10 timeout → timeout", cfg.classifyAiError(new APIConnectionTimeoutError()).kind === "timeout");
  check("2.11 connection → connection", cfg.classifyAiError(new APIConnectionError({ message: "down" })).kind === "connection");
  check("2.12 Error ทั่วไป → unknown", cfg.classifyAiError(new Error("boom")).kind === "unknown");

  // ══ 3 · REQUEST SHAPE (callOpenAI) ═══════════════════════════════
  head("3 · REQUEST SHAPE");
  nextResult = async () => fnCall("record_entry", { kind: "expense", amount: 100, confidence: "high" });
  captured.length = 0;
  const r1 = await client.callOpenAI("chat_parse", {
    input: "hello",
    tools: [client.functionTool("record_entry", "d", { type: "object", properties: {} })],
    toolChoice: "auto",
  });
  const b1 = captured[0]?.body ?? {};
  const o1 = captured[0]?.options ?? {};
  check("3.1 เรียก upstream 1 ครั้ง + ok", captured.length === 1 && r1.ok === true);
  check("3.2 routine task ใช้ model routine จาก env", b1.model === "routine-model-y");
  check("3.3 store:false", b1.store === false);
  check("3.4 max_output_tokens ตาม limits", b1.max_output_tokens === cfg.AI_TASK_LIMITS.chat_parse.maxOutputTokens);
  check("3.5 reasoning.effort = low", (b1.reasoning as { effort?: string } | undefined)?.effort === "low");
  check("3.6 timeout + maxRetries ต่อ request", o1.timeout === cfg.AI_TASK_LIMITS.chat_parse.timeoutMs && o1.maxRetries === 1);
  const t0 = (b1.tools as Array<Record<string, unknown>>)?.[0] ?? {};
  check("3.7 function tool รูปแบบ Responses (flat, strict:false)", t0.type === "function" && t0.name === "record_entry" && t0.strict === false && !("function" in t0));
  check("3.8 ไม่มี key ใน body/options", !JSON.stringify(captured).includes(FAKE_KEY));
  check("3.9 parse function call args", r1.ok && r1.functionCall?.name === "record_entry" && r1.functionCall.args.amount === 100);

  captured.length = 0;
  nextResult = async () => ({ status: "completed", output_text: "OK" });
  const r2 = await client.callOpenAI("analysis", { input: "ping" });
  check("3.10 analysis ใช้ model หลัก + ไม่ส่ง tools เมื่อไม่มี", captured[0]?.body.model === "primary-model-x" && !("tools" in (captured[0]?.body ?? {})));
  check("3.11 อ่าน output_text", r2.ok && r2.text === "OK");

  nextResult = async () => ({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "สวัสดี" }] }] });
  const r3 = await client.callOpenAI("chat_parse", { input: "x" });
  check("3.12 อ่านข้อความจาก output message", r3.ok && r3.text === "สวัสดี" && r3.functionCall === null);

  nextResult = async () => ({ status: "completed", output: [{ type: "function_call", name: "record_entry", arguments: "{not json" }] });
  const r4 = await client.callOpenAI("chat_parse", { input: "x" });
  check("3.13 arguments JSON เสีย → args {}", r4.ok && r4.functionCall !== null && Object.keys(r4.functionCall.args).length === 0);

  nextResult = async () => ({ status: "incomplete", output: [] });
  const r5 = await client.callOpenAI("chat_parse", { input: "x" });
  check("3.14 incomplete + ไม่มี output → error incomplete", !r5.ok && r5.error.kind === "incomplete");

  process.env.OPENAI_REASONING_EFFORT = "off";
  captured.length = 0;
  nextResult = async () => ({ output_text: "ok" });
  await client.callOpenAI("chat_parse", { input: "x" });
  check("3.15 OPENAI_REASONING_EFFORT=off → ไม่ส่ง reasoning", !("reasoning" in (captured[0]?.body ?? {})));
  delete process.env.OPENAI_REASONING_EFFORT;

  // ══ 4 · MISSING CONFIGURATION ════════════════════════════════════
  head("4 · MISSING CONFIG");
  captured.length = 0;
  delete process.env.OPENAI_API_KEY;
  const m1 = await client.callOpenAI("chat_parse", { input: "x" });
  check("4.1 ไม่มี key → not_configured และไม่เรียก upstream", !m1.ok && m1.error.kind === "not_configured" && captured.length === 0);
  const m1chat = await chat.parseUserMessage(USER_TEXT, "2026-10-28");
  check("4.2 แชทเมื่อไม่มี key → 'Rizq ยังไม่พร้อม'", m1chat.type === "error" && m1chat.reply === "Rizq ยังไม่พร้อม");
  const m1slip = await slip.scanSlip(IMAGE_B64, "image/jpeg", "expense", "transfer");
  check("4.3 สลิปเมื่อไม่มี key → unavailable", m1slip.unavailable === true && m1slip.amount === null);
  process.env.OPENAI_API_KEY = FAKE_KEY;

  const savedModel = process.env.OPENAI_MODEL;
  const savedRoutine = process.env.OPENAI_MODEL_ROUTINE;
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_MODEL_ROUTINE;
  captured.length = 0;
  const m2 = await client.callOpenAI("chat_parse", { input: "x" });
  check("4.4 ไม่มี model → not_configured และไม่เรียก upstream", !m2.ok && m2.error.kind === "not_configured" && captured.length === 0);
  process.env.OPENAI_MODEL = savedModel;
  process.env.OPENAI_MODEL_ROUTINE = savedRoutine;

  // ══ 5 · CHAT PARSE (lib/ai-chat) ═════════════════════════════════
  head("5 · CHAT PARSE");
  captured.length = 0;
  nextResult = async () => fnCall("record_entry", { kind: "expense", amount: 100, category: "materials", payment_method: "cash", note: "กาแฟ", confidence: "high", reply: null });
  const a1 = await chat.parseUserMessage(USER_TEXT, "2026-10-28");
  check("5.1 record_entry → record (amount/kind/category)", a1.type === "record" && a1.entry.amount === 100 && a1.entry.kind === "expense" && a1.entry.category === "materials");
  check("5.2 prompt มีข้อความผู้ใช้ + tools 2 ตัว + tool_choice auto",
    String(captured[0]?.body.input).includes(USER_TEXT) &&
    (captured[0]?.body.tools as unknown[]).length === 2 &&
    captured[0]?.body.tool_choice === "auto");

  nextResult = async () => fnCall("get_financial_summary", { period: "month", metric: "summary" });
  const a2 = await chat.parseUserMessage("กำไรเดือนนี้", "2026-10-28");
  check("5.3 get_financial_summary → query (ตัวเลขมาจาก DB ไม่ใช่ model)", a2.type === "query" && a2.period === "month" && a2.metric === "summary");

  nextResult = async () => fnCall("record_entry", { kind: "expense", amount: null, confidence: "low", reply: "ซื้ออะไร ราคาเท่าไหร่คะ" });
  const a3 = await chat.parseUserMessage("ซื้อของ", "2026-10-28");
  check("5.4 ข้อมูลไม่พอ → reply ถามกลับ", a3.type === "reply" && a3.reply === "ซื้ออะไร ราคาเท่าไหร่คะ");

  nextResult = async () => ({ output_text: "สวัสดีค่ะ" });
  const a4 = await chat.parseUserMessage("สวัสดี", "2026-10-28");
  check("5.5 คุยทั่วไป → reply ข้อความ", a4.type === "reply" && a4.reply === "สวัสดีค่ะ");

  nextResult = async () => fnCall("record_entry", { kind: "expense", amount: 50, category: "not_a_category", confidence: "high" });
  const a5 = await chat.parseUserMessage("ซื้อของ 50", "2026-10-28");
  check("5.6 category นอก list → null (validate ฝั่ง server)", a5.type === "record" && a5.entry.category === null);

  // ══ 6 · UPSTREAM FAILURES (mocked) ═══════════════════════════════
  head("6 · UPSTREAM FAILURES");
  const failures: Array<[string, () => Error, string]> = [
    ["401 invalid key", () => new AuthenticationError(401, { message: `Incorrect API key provided: ${FAKE_KEY}`, code: "invalid_api_key" }, undefined, reqHeaders()), "auth"],
    ["404 model", () => new NotFoundError(404, { message: "The model does not exist", code: "model_not_found" }, undefined, reqHeaders()), "model_unavailable"],
    ["429 rate limit", () => new RateLimitError(429, { message: "slow down", code: "slow_down" }, undefined, reqHeaders()), "rate_limited"],
    ["429 quota", () => new RateLimitError(429, { message: "quota", code: "insufficient_quota" }, undefined, reqHeaders()), "insufficient_quota"],
    ["500 upstream", () => new InternalServerError(500, { message: "oops" }, undefined, reqHeaders()), "upstream"],
    ["timeout", () => new APIConnectionTimeoutError(), "timeout"],
  ];
  for (const [label, mk, kind] of failures) {
    nextResult = async () => {
      throw mk();
    };
    const r = await client.callOpenAI("chat_parse", { input: USER_TEXT });
    const a = await chat.parseUserMessage(USER_TEXT, "2026-10-28");
    check(`6.x ${label} → ${kind} · แชทตอบข้อความทั่วไป ไม่ throw`,
      !r.ok && r.error.kind === kind && a.type === "error" && a.reply === "ขอโทษค่ะ ระบบมีปัญหา ลองใหม่อีกครั้ง",
      !r.ok ? r.error.kind : "ok");
  }
  nextResult = async () => {
    throw new InternalServerError(503, { message: "overloaded" }, undefined, reqHeaders());
  };
  const s503 = await slip.scanSlip(IMAGE_B64, "image/jpeg", "expense", "transfer");
  check("6.y สลิป upstream ล่ม → unavailable (ไม่ใช่ 'อ่านไม่ชัด')", s503.unavailable === true);
  const rc503 = await slip.scanReceipt(IMAGE_B64, "image/jpeg", "expense");
  check("6.z ใบเสร็จ upstream ล่ม → unavailable (ผู้เรียกไม่ fallback สแกนซ้ำ)", rc503.unavailable === true && rc503.items.length === 0);

  // ══ 7 · SLIP / RECEIPT ═══════════════════════════════════════════
  head("7 · SLIP / RECEIPT");
  captured.length = 0;
  nextResult = async () => fnCall("extract_slip", { amount: 250, entry_date: "2026-10-27", payment_method: "transfer", category: "materials", merchant_name: "ร้านA", confidence: "high" });
  const sl = await slip.scanSlip(IMAGE_B64, "image/png", "expense", "transfer", "วัตถุดิบ");
  const slBody = captured[0]?.body ?? {};
  const slContent = ((slBody.input as Array<{ content: Array<Record<string, unknown>> }>)?.[0]?.content) ?? [];
  const img = slContent.find((c) => c.type === "input_image");
  check("7.1 parse สลิป", sl.amount === 250 && sl.paymentMethod === "transfer" && sl.category === "materials" && sl.unavailable === undefined);
  check("7.2 input_image เป็น data URL + detail auto", typeof img?.image_url === "string" && (img.image_url as string).startsWith("data:image/png;base64,") && img.detail === "auto");
  check("7.3 บังคับเรียก extract_slip + routine model", JSON.stringify(slBody.tool_choice) === JSON.stringify({ type: "function", name: "extract_slip" }) && slBody.model === "routine-model-y");
  check("7.4 slip_scan limits", slBody.max_output_tokens === cfg.AI_TASK_LIMITS.slip_scan.maxOutputTokens && captured[0]?.options.timeout === cfg.AI_TASK_LIMITS.slip_scan.timeoutMs);

  nextResult = async () => ({ output_text: "อ่านไม่ได้" });
  const sl2 = await slip.scanSlip(IMAGE_B64, "image/jpeg", "expense", "transfer");
  check("7.5 ไม่มี function call → อ่านไม่ชัด (ไม่ใช่ unavailable)", sl2.amount === null && sl2.unavailable === undefined);

  captured.length = 0;
  nextResult = async () => fnCall("extract_receipt_items", {
    merchantName: "Makro", entryDate: "2026-10-27", paymentMethod: "cash", totalAmount: 230,
    items: [
      { note: "นม", amount: 100, category: "materials", confidence: "high" },
      { note: "แก้ว", amount: 130, category: "packaging", confidence: "medium" },
      { note: "ส่วนลด", amount: 0, category: null, confidence: "low" },
    ],
    confidence: "high",
  });
  const rc = await slip.scanReceipt(IMAGE_B64, "image/jpeg", "expense", "ร้านแม็คโคร");
  const rcBody = captured[0]?.body ?? {};
  check("7.6 parse ใบเสร็จ (กรอง amount ≤ 0)", rc.items.length === 2 && rc.totalAmount === 230 && rc.merchantName === "Makro" && rc.unavailable === undefined);
  check("7.7 ใบเสร็จ: instructions + detail high + receipt limits",
    typeof rcBody.instructions === "string" &&
    JSON.stringify(rcBody.input).includes('"detail":"high"') &&
    rcBody.max_output_tokens === cfg.AI_TASK_LIMITS.receipt_scan.maxOutputTokens);

  // ══ 8 · INPUT LIMITS ═════════════════════════════════════════════
  head("8 · INPUT LIMITS");
  const L = limitsMod.AI_INPUT_LIMITS;
  check("8.1 ข้อความ = เพดาน → ผ่าน", limitsMod.checkChatText("ก".repeat(L.chatTextMaxChars)) === null);
  check("8.2 ข้อความเกินเพดาน → 400 text_too_long", limitsMod.checkChatText("ก".repeat(L.chatTextMaxChars + 1))?.code === "text_too_long");
  check("8.3 รูปเกินเพดาน → image_too_large", limitsMod.checkImageInput({ imageBase64: "A".repeat(L.imageBase64MaxChars + 1) })?.code === "image_too_large");
  check("8.4 caption เกินเพดาน → caption_too_long", limitsMod.checkImageInput({ imageBase64: "AAAA", caption: "x".repeat(L.captionMaxChars + 1) })?.code === "caption_too_long");
  check("8.5 caption ไม่ใช่ string → ไม่ล้ม", limitsMod.checkImageInput({ imageBase64: "AAAA", caption: 123 }) === null);

  // ══ 9 · LOG HYGIENE ══════════════════════════════════════════════
  head("9 · LOG HYGIENE");
  const allLogs = logs.join("\n");
  check("9.1 มี log ความล้มเหลวแบบมีโครงสร้าง", allLogs.includes("[ai] openai request failed") && allLogs.includes('"kind":"auth"') && allLogs.includes("req_test_123"));
  check("9.2 log ไม่มี key", !allLogs.includes(FAKE_KEY));
  check("9.3 log ไม่มี message ดิบจาก upstream", !allLogs.includes("Incorrect API key") && !allLogs.includes("The model does not exist"));
  check("9.4 log ไม่มีข้อความผู้ใช้/รูป", !allLogs.includes(USER_TEXT) && !allLogs.includes(IMAGE_B64));

  // ══ 10 · STATIC CHECKS ═══════════════════════════════════════════
  head("10 · STATIC CHECKS");
  const appFiles = [...listSource("app"), ...listSource("lib"), ...listSource("components")];
  const offenders = (re: RegExp, allow: string[] = []) =>
    appFiles.filter((f) => !allow.includes(f) && re.test(src(f)));
  const hard = offenders(/["'`]gpt-[0-9]/);
  check("10.1 ไม่มี model ID hard-coded ใน app/lib/components", hard.length === 0, hard.join(", "));
  const cc = offenders(/chat\.completions/);
  check("10.2 ไม่มี Chat Completions เหลือ", cc.length === 0, cc.join(", "));
  const pub = offenders(/NEXT_PUBLIC_OPENAI/);
  check("10.3 ไม่มี NEXT_PUBLIC_OPENAI*", pub.length === 0, pub.join(", "));
  const ctor = offenders(/new OpenAI\(/, ["lib/ai/openai-client.ts"]);
  check("10.4 สร้าง OpenAI client ที่เดียว (lib/ai/openai-client.ts)", ctor.length === 0, ctor.join(", "));
  check("10.5 openai-client เป็น server-only", /^import "server-only";/.test(src("lib/ai/openai-client.ts")));
  const clientImporters = appFiles.filter((f) => /^\s*["']use client["']/m.test(src(f)) && /from\s+["']@\/lib\/(ai\/|ai-chat|ai-slip|booth-ai-chat|personal-ai-chat)/.test(src(f)));
  check("10.6 client component ไม่ import โมดูล AI ฝั่ง server", clientImporters.length === 0, clientImporters.join(", "));
  check("10.7 .env.example ไม่มีค่า key จริง", /^OPENAI_API_KEY=\s*$/m.test(src(".env.example")) && /^OPENAI_MODEL=\s*$/m.test(src(".env.example")));

  // ด่าน route: input check + rate limit ต้องมาก่อนหัก token / บันทึกข้อความ
  const order = (file: string, before: string[], after: string) => {
    const s = src(file);
    const iAfter = s.indexOf(after);
    return iAfter >= 0 && before.every((b) => s.indexOf(b) >= 0 && s.indexOf(b) < iAfter);
  };
  check("10.8 /api/chat: checkChatText + rate limit ก่อนบันทึกข้อความ", order("app/api/chat/route.ts", ["checkChatText(", "aiRateLimitExceeded("], "insertChatMessage(user.id, { role: \"user\""));
  check("10.9 /api/chat/scan: checkImageInput + rate limit ก่อนหัก token", order("app/api/chat/scan/route.ts", ["checkImageInput(", "aiRateLimitExceeded("], "checkAndDeductTokens("));
  check("10.10 /api/ai/scan-slip: มี rate limit + quota ก่อนเรียก AI", order("app/api/ai/scan-slip/route.ts", ["checkImageInput(", "aiRateLimitExceeded(", "checkAndDeductTokens("], "await scanSlip("));
  check("10.11 /api/booth/[id]/chat: รูป + ข้อความผ่านด่าน", order("app/api/booth/[boothId]/chat/route.ts", ["checkImageInput(", "aiRateLimitExceeded("], "checkAndDeductTokens(") && order("app/api/booth/[boothId]/chat/route.ts", ["checkChatText("], "insertBoothChatMessage(user.id, boothId, { role: \"user\""));
  check("10.12 /api/personal/chat: guard → ด่าน AI → token", order("app/api/personal/chat/route.ts", ["personalApiGuard(", "checkImageInput(", "aiRateLimitExceeded("], "checkAndDeductTokens(") && order("app/api/personal/chat/route.ts", ["checkChatText("], "insertPersonalChatMessage(user.id, { role: \"user\""));
  check("10.13 /api/personal/chat/scan: guard → ด่าน AI → token", order("app/api/personal/chat/scan/route.ts", ["personalApiGuard(", "checkImageInput(", "aiRateLimitExceeded("], "checkAndDeductTokens("));

  client.__setAiResponsesApiForTests(null);
}

main()
  .catch((err) => {
    fail++;
    console.log(`FAIL unexpected exception — ${err instanceof Error ? err.name : "unknown"}`);
  })
  .finally(() => {
    console.error = realConsoleError;
    console.log(`\n== SUMMARY ${"=".repeat(46)}\nPASS ${pass} · FAIL ${fail}`);
    process.exit(fail === 0 ? 0 : 1);
  });
