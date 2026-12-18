/**
 * A-3.4 — ACCOUNT DELETION FLOW (no DB · no network)
 *
 * ครอบ: Stripe cancel-before-delete (mock SDK) · orchestrator (mock deps) · origin/confirmation guard ·
 *       reauth proof ตัวเดียวกันทั้ง Google/รหัสผ่าน · cron auth · middleware public page · โครงสร้าง route/UI
 * ส่วนที่ต้องมี DB จริง (route end-to-end · stale JWT · concurrency · fixtures) อยู่ที่ test:account-deletion-flow-db
 *
 * รัน: npm run test:account-deletion-flow
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { SignJWT } from "jose";

process.env.JWT_SECRET = "test-only-secret-for-deletion-flow-check-000";
process.env.DATABASE_URL = "postgres://test:test@127.0.0.1:1/test_never_connects";
process.env.NEXT_PUBLIC_APP_URL = "https://www.rizance.com";
delete process.env.VERCEL;
delete process.env.STRIPE_SECRET_KEY;

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}
const head = (t: string) => console.log(`\n== ${t} ${"=".repeat(Math.max(0, 56 - t.length))}`);
const ROOT = process.cwd();
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

const U = "00000000-0000-4000-8000-00000000d001";
const V = "00000000-0000-4000-8000-00000000d002";

type Sub = { id: string; status: string };

function fakeStripe(opts: {
  subs?: Sub[];
  listFails?: "missing" | "error" | "hang";
  cancelFails?: "missing" | "error" | "hang";
  retrieve?: Record<string, Sub | "missing">;
}) {
  const calls = { list: 0, retrieve: 0, cancel: [] as { id: string; key: string }[] };
  const err = (code: string) => Object.assign(new Error(code), code === "missing" ? { code: "resource_missing", statusCode: 404 } : { type: "StripeAPIError" });
  const hang = () => new Promise<never>(() => {});
  return {
    calls,
    api: {
      async list() {
        calls.list++;
        if (opts.listFails === "hang") return hang();
        if (opts.listFails) throw err(opts.listFails);
        return { data: opts.subs ?? [] };
      },
      async retrieve(id: string) {
        calls.retrieve++;
        const r = opts.retrieve?.[id];
        if (!r || r === "missing") throw err("missing");
        return r;
      },
      async cancel(id: string, _p: Record<string, never>, o: { idempotencyKey: string }) {
        calls.cancel.push({ id, key: o.idempotencyKey });
        if (opts.cancelFails === "hang") return hang();
        if (opts.cancelFails) throw err(opts.cancelFails);
        return { id, status: "canceled" };
      },
    },
  };
}

async function main(): Promise<void> {
  const st = await import("../lib/account-deletion-stripe");
  const flow = await import("../lib/account-deletion-flow");
  const pure = await import("../lib/account-deletion");
  const oauth = await import("../lib/oauth-state");
  const { isAuthorizedCron } = await import("../lib/cron-auth");
  const { NextRequest } = await import("next/server");

  // ══ 1 · Stripe cancel-before-delete ════════════════════════════════
  head("1 · STRIPE");
  let r = await st.cancelSubscriptionsForDeletion({ requestId: "R1", customerId: null, subscriptionId: null, api: null });
  check("1.1 ไม่มี customer/sub → none (ไม่ต้องมี key)", r.ok && r.action === "none");

  r = await st.cancelSubscriptionsForDeletion({ requestId: "R1", customerId: "cus_1", subscriptionId: "sub_1", api: null });
  check("1.2 มี billing แต่ไม่มี STRIPE key → stripe_not_configured (ห้ามลบ)", !r.ok && r.code === "stripe_not_configured");

  let f = fakeStripe({ subs: [{ id: "sub_a", status: "active" }, { id: "sub_old", status: "canceled" }] });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R2", customerId: "cus_1", subscriptionId: "sub_a", api: f.api });
  check("1.3 active → cancelled (ทันที)", r.ok && r.action === "cancelled" && r.cancelledCount === 1, JSON.stringify(r));
  check("1.4 ยกเลิกเฉพาะตัวที่ยัง live (ไม่ยุ่ง canceled)", f.calls.cancel.length === 1 && f.calls.cancel[0].id === "sub_a");
  check("1.5 idempotency key ผูก requestId + subId", f.calls.cancel[0].key === "acct-del:R2:sub_a");

  f = fakeStripe({ subs: [{ id: "sub_x", status: "active" }, { id: "sub_y", status: "past_due" }, { id: "sub_z", status: "trialing" }] });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R3", customerId: "cus_1", subscriptionId: "sub_x", api: f.api });
  check("1.6 หลาย subscription (สมัครซ้ำ) → ยกเลิกทุกตัวที่ live", r.ok && r.cancelledCount === 3 && f.calls.cancel.length === 3);

  f = fakeStripe({ subs: [{ id: "sub_a", status: "canceled" }] });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R4", customerId: "cus_1", subscriptionId: "sub_a", api: f.api });
  check("1.7 ยกเลิกไปแล้ว → already_cancelled · ไม่เรียก cancel", r.ok && r.action === "already_cancelled" && f.calls.cancel.length === 0);

  f = fakeStripe({ listFails: "missing", retrieve: { sub_a: "missing" } });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R5", customerId: "cus_gone", subscriptionId: "sub_a", api: f.api });
  check("1.8 customer/sub ถูกลบใน Stripe แล้ว (resource_missing) → สำเร็จ", r.ok && r.action === "none", JSON.stringify(r));

  f = fakeStripe({ subs: [{ id: "sub_a", status: "active" }], cancelFails: "missing" });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R6", customerId: "cus_1", subscriptionId: "sub_a", api: f.api });
  check("1.9 หายไประหว่าง cancel → สำเร็จ", r.ok);

  f = fakeStripe({ listFails: "error" });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R7", customerId: "cus_1", subscriptionId: null, api: f.api });
  check("1.10 Stripe error → stripe_unavailable", !r.ok && r.code === "stripe_unavailable");

  f = fakeStripe({ subs: [{ id: "sub_a", status: "active" }], cancelFails: "error" });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R8", customerId: "cus_1", subscriptionId: "sub_a", api: f.api });
  check("1.11 cancel error → stripe_unavailable", !r.ok && r.code === "stripe_unavailable");

  f = fakeStripe({ listFails: "hang" });
  const t0 = Date.now();
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R9", customerId: "cus_1", subscriptionId: null, api: f.api, timeoutMs: 50 });
  check("1.12 Stripe ค้าง → timeout → stripe_unavailable (ไม่รอไม่จบ)", !r.ok && r.code === "stripe_unavailable" && Date.now() - t0 < 2000);

  f = fakeStripe({ retrieve: { sub_only: { id: "sub_only", status: "active" } } });
  r = await st.cancelSubscriptionsForDeletion({ requestId: "R10", customerId: null, subscriptionId: "sub_only", api: f.api });
  check("1.13 มีแค่ subscription id (ไม่มี customer) → retrieve แล้วยกเลิก", r.ok && r.action === "cancelled" && f.calls.cancel[0]?.id === "sub_only");
  check("1.14 ผลลัพธ์ไม่มีรายละเอียดของ Stripe", !JSON.stringify(r).includes("StripeAPIError"));

  // ══ 2 · orchestrator ═══════════════════════════════════════════════
  head("2 · ORCHESTRATOR");
  type Log = string[];
  const mkDeps = (o: {
    blockers?: string[];
    existing?: "requested" | "db_deleted" | null;
    billing?: { customerId: string | null; subscriptionId: string | null };
    stripe?: Awaited<ReturnType<typeof st.cancelSubscriptionsForDeletion>>;
    exec?: Awaited<ReturnType<typeof import("../lib/account-deletion-queries").executeAccountDeletion>>;
    storage?: "done" | "partial" | "throw";
    failureCode?: string | null;
  }, log: Log) => ({
    async precheck() {
      log.push("precheck");
      return {
        canRequest: !(o.blockers?.length), policyPending: [], warnings: [], storageObjectCount: 0,
        blockers: (o.blockers ?? []).map((code) => ({ code })) as never,
      };
    },
    async findActiveRequest() {
      log.push("find");
      return o.existing ? ({ id: "REQ", status: o.existing, failure_code: o.failureCode ?? null } as never) : null;
    },
    async createRequest() { log.push("create"); return { id: "REQ", status: "requested", failure_code: null } as never; },
    async loadBilling() { log.push("billing"); return o.billing ?? { customerId: null, subscriptionId: null }; },
    async cancelStripe() { log.push("stripe"); return o.stripe ?? { ok: true as const, action: "none" as const, cancelledCount: 0 }; },
    async recordFailure(_id: string, _u: string, code: string) { log.push(`fail:${code}`); },
    async clearFailure() { log.push("clearfail"); },
    async execute() {
      log.push("execute");
      return o.exec ?? { ok: true as const, status: "db_deleted" as const, alreadyDone: false, rowsDeleted: {}, storageObjectCount: 0 };
    },
    async storageCleanup() {
      log.push("storage");
      if (o.storage === "throw") throw new Error("storage down");
      return { requestId: "REQ", attempted: 1, deleted: 1, failed: 0, rejected: 0, status: o.storage ?? "done", completed: (o.storage ?? "done") === "done" };
    },
  });

  let log: Log = [];
  let fr = await flow.runAccountDeletionFlow(U, mkDeps({}, log));
  check("2.1 ปกติ: ลำดับ precheck→find→create→billing→stripe→execute→storage",
    fr.ok && log.join(">") === "precheck>find>create>billing>stripe>execute>storage", log.join(">"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ billing: { customerId: "c", subscriptionId: "s" }, stripe: { ok: true, action: "cancelled", cancelledCount: 1 } }, log));
  check("2.2 subscription active: Stripe ถูกยกเลิก **ก่อน** execute", fr.ok && log.indexOf("stripe") < log.indexOf("execute") && fr.ok && fr.stripe === "cancelled");

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ stripe: { ok: false, code: "stripe_unavailable" } }, log));
  check("2.3 Stripe ล่ม → 503 retryable · execute **ไม่ถูกเรียก**", !fr.ok && fr.httpStatus === 503 && !log.includes("execute"), log.join(">"));
  check("2.4 …บันทึก failure_code stripe_unavailable (ไม่ตั้ง failed)", log.includes("fail:stripe_unavailable"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ stripe: { ok: false, code: "stripe_not_configured" } }, log));
  check("2.5 ไม่มี Stripe key แต่มี billing → 503 · DB ไม่ถูกแตะ", !fr.ok && fr.httpStatus === 503 && !log.includes("execute"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ blockers: ["pending_checkout"] }, log));
  check("2.6 pending checkout → 409 blocked · ไม่สร้างคำขอ ไม่แตะ Stripe/DB",
    !fr.ok && fr.code === "blocked" && fr.blockers.includes("pending_checkout" as never) && !log.includes("create") && !log.includes("stripe") && !log.includes("execute"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ blockers: ["deletion_already_in_progress"], existing: "requested", failureCode: "stripe_unavailable" }, log));
  check("2.7 คำขอค้าง (retry) → resume ใบเดิม · ไม่สร้างใหม่", fr.ok && !log.includes("create") && log.includes("find"));
  check("2.8 …retry ผ่าน Stripe แล้วล้าง failure_code เดิม", log.includes("clearfail"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ existing: "db_deleted" }, log));
  check("2.9 คำขอสถานะ db_deleted (ผิดปกติ) → 409 request_state · ไม่แตะ Stripe", !fr.ok && fr.code === "request_state" && !log.includes("stripe"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ exec: { ok: false, code: "db_error", detail: "x" } }, log));
  check("2.10 DB error → 500 retryable · บันทึก db_error", !fr.ok && fr.httpStatus === 500 && log.includes("fail:db_error"));

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ exec: { ok: true, status: "db_deleted", alreadyDone: true, rowsDeleted: {}, storageObjectCount: 0 } }, log));
  check("2.11 engine ตอบ alreadyDone → สำเร็จแบบ idempotent", fr.ok && fr.alreadyDone === true);

  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ storage: "partial" }, log));
  check("2.12 storage ค้างบางส่วน → ยังสำเร็จ · storage=pending (cron ต่อ)", fr.ok && fr.storage === "pending");
  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ storage: "throw" }, log));
  check("2.13 storage ล่ม → ไม่ย้อน DB · สำเร็จ · storage=pending", fr.ok && fr.storage === "pending" && log.includes("execute"));
  log = [];
  fr = await flow.runAccountDeletionFlow(U, mkDeps({ storage: "done" }, log));
  check("2.14 storage สำเร็จ → storage=done", fr.ok && fr.storage === "done");

  // ══ 3 · HTTP guards ════════════════════════════════════════════════
  head("3 · ORIGIN + CONFIRMATION");
  const mk = (h: Record<string, string>) => new NextRequest("https://www.rizance.com/api/account/deletion", { method: "POST", headers: { host: "www.rizance.com", ...h } });
  check("3.1 Origin เดียวกัน → ผ่าน", flow.isSameOriginRequest(mk({ origin: "https://www.rizance.com" })));
  check("3.2 ไม่มี Origin → ไม่ผ่าน", !flow.isSameOriginRequest(mk({})));
  check("3.3 Origin อื่น → ไม่ผ่าน", !flow.isSameOriginRequest(mk({ origin: "https://evil.example" })));
  check("3.4 Origin lookalike → ไม่ผ่าน", !flow.isSameOriginRequest(mk({ origin: "https://www.rizance.com.evil.example" })));
  check("3.5 sec-fetch-site cross-site → ไม่ผ่าน แม้ Origin ถูก", !flow.isSameOriginRequest(mk({ origin: "https://www.rizance.com", "sec-fetch-site": "cross-site" })));
  check("3.6 Origin null → ไม่ผ่าน", !flow.isSameOriginRequest(mk({ origin: "null" })));
  check("3.7 POS origin → ไม่ผ่าน", !flow.isSameOriginRequest(mk({ origin: "https://pos.rizance.app" })));
  check("3.8 {confirmation:\"DELETE\"} → ผ่าน", flow.isExplicitDeletionConfirmation({ confirmation: "DELETE" }));
  for (const [v, why] of [[{}, "ว่าง"], [{ confirmation: "delete" }, "ตัวเล็ก"], [{ confirmation: " DELETE" }, "มีช่องว่าง"], [{ confirmation: true }, "boolean"], [null, "null"], [["DELETE"], "array"], [{ confirm: "DELETE" }, "ชื่อ key ผิด"]] as const) {
    check(`3.9 ปฏิเสธ confirmation ${why}`, !flow.isExplicitDeletionConfirmation(v));
  }
  check("3.10 phrase คงที่ = DELETE", pure.DELETION_CONFIRMATION_PHRASE === "DELETE");

  // ══ 4 · reauth proof — ตัวเดียวกันทั้งสองวิธี ═══════════════════════
  head("4 · REAUTH PROOF");
  const proof = await oauth.issueReauthProof(U);
  check("4.1 proof ของ U ใช้กับ U ได้", await oauth.verifyReauthProof(proof.value, U));
  check("4.2 proof ของ U ใช้กับ V ไม่ได้", !(await oauth.verifyReauthProof(proof.value, V)));
  check("4.3 cookie HttpOnly · path /api/account · อายุ 600s · SameSite lax",
    proof.options.httpOnly === true && proof.options.path === "/api/account" && proof.options.maxAge === 600 && proof.options.sameSite === "lax");
  const key = new TextEncoder().encode(process.env.JWT_SECRET!);
  const expired = await new SignJWT({ purpose: "account_destructive_reauth", uid: U, nonce: "x" }).setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(Math.floor(Date.now() / 1000) - 1200).setExpirationTime(Math.floor(Date.now() / 1000) - 600).sign(key);
  check("4.4 proof หมดอายุ → ไม่ผ่าน", !(await oauth.verifyReauthProof(expired, U)));
  check("4.5 ค่าเสีย/ว่าง → ไม่ผ่าน", !(await oauth.verifyReauthProof("x.y.z", U)) && !(await oauth.verifyReauthProof(undefined, U)));
  const { signSession } = await import("../lib/jwt");
  check("4.6 session JWT ใช้แทน proof ไม่ได้ (purpose ต่าง)", !(await oauth.verifyReauthProof(await signSession(U), U)));
  const pwRoute = src("app/api/account/reauth/password/route.ts");
  check("4.7 password reauth ออก proof ด้วย issueReauthProof ตัวเดียวกับ Google", pwRoute.includes("await issueReauthProof(user.id)") && src("app/api/auth/google/callback/route.ts").includes("issueReauthProof"));
  check("4.8 password reauth: origin → getCurrentUserFromRequest → rate limit → verifyPassword",
    pwRoute.indexOf("isSameOriginRequest(req)") < pwRoute.indexOf("getCurrentUserFromRequest(req)") &&
    pwRoute.indexOf("getCurrentUserFromRequest(req)") < pwRoute.indexOf("authRateLimitExceeded(") &&
    pwRoute.indexOf("authRateLimitExceeded(") < pwRoute.indexOf("verifyPassword("));
  check("4.9 password reauth: ข้อความเดียวเมื่อไม่ผ่าน · ปฏิเสธบัญชี Google ล้วน", pwRoute.includes('code: "reauth_failed"') && pwRoute.includes('user.authProvider === "google"'));
  check("4.10 rate limit ทั้งต่อผู้ใช้และต่อ IP", pwRoute.includes("reauth:user:") && pwRoute.includes("reauth:ip:"));

  // ══ 5 · delete route โครงสร้าง ═══════════════════════════════════════
  head("5 · DELETE ROUTE");
  const del = src("app/api/account/deletion/route.ts");
  const order = ["getCurrentUserFromRequest(req)", "isSameOriginRequest(req)", "isExplicitDeletionConfirmation(body)", "verifyReauthProof(", "runAccountDeletionFlow(user.id)", "clearUserCookies(res, req)"].map((k) => del.indexOf(k));
  check("5.1 ลำดับ AUTH → ORIGIN → CONFIRMATION → REAUTH → FLOW → CLEAR COOKIES", order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), order.join(","));
  check("5.2 ล้าง cookie: session · context · reauth · manager",
    del.includes("SESSION_COOKIE, \"\", clearSessionCookieOptions(host)") && del.includes("CONTEXT_COOKIE, \"\", clearContextCookieOptions()") &&
    del.includes("clearReauthProofCookie()") && del.includes("MANAGER_COOKIE, \"\", clearManagerCookieOptions(host)"));
  check("5.3 cookie ถูกล้างเฉพาะเมื่อสำเร็จ (ล้มแล้วยังล็อกอินอยู่ให้ retry)", del.lastIndexOf("clearUserCookies(res, req)") > del.indexOf("if (!result.ok)"));
  check("5.4 route ไม่มี DELETE SQL (ใช้ engine เท่านั้น)", !/DELETE FROM/i.test(del));
  check("5.5 ไม่ส่ง request id / stripe id กลับ", !/requestId|request\.id|stripe_|customerId|subscriptionId/.test(del));
  const pre = src("app/api/account/deletion/precheck/route.ts");
  check("5.6 precheck อ่านอย่างเดียว · ไม่มี INSERT/UPDATE/DELETE · ไม่มี id ภายใน",
    !/INSERT|UPDATE|DELETE|createDeletionRequest|execute/i.test(pre.replace(/\/\*[\s\S]*?\*\//, "")) && !/stripe_|request_id|requestId/.test(pre));
  const q = src("lib/account-deletion-queries.ts");
  check("5.7 PRE_DELETE_SEQUENCE ไม่ถูกแก้ (3 ขั้นเดิม)", (q.match(/table: "(recipe_items|production_recipe_items|pos_combo_items)"/g) ?? []).length === 3);
  check("5.8 flow ไม่ตั้งสถานะ failed (retry ได้)", !/status\s*=\s*'failed'/.test(q.slice(q.indexOf("A-3.4 · ตัวช่วยของ flow"))));
  check("5.9 precheck block pending checkout (≤ 24 ชม. · ทั้ง Stripe และ Omise)", q.includes("code: \"pending_checkout\"") && q.includes("FROM stripe_payments") && q.includes("FROM payment_records"));

  // ══ 6 · cron ═════════════════════════════════════════════════════════
  head("6 · CRON");
  const S = "a-long-cron-secret-value-123456";
  check("6.1 Bearer ถูก → ผ่าน", isAuthorizedCron(`Bearer ${S}`, S));
  check("6.2 ไม่มี header → ไม่ผ่าน", !isAuthorizedCron(null, S));
  check("6.3 secret ผิด → ไม่ผ่าน", !isAuthorizedCron("Bearer nope", S));
  check("6.4 ไม่ตั้ง secret → ไม่ผ่าน", !isAuthorizedCron(`Bearer ${S}`, undefined));
  check("6.5 secret สั้น → ไม่ผ่าน", !isAuthorizedCron("Bearer short", "short"));
  check("6.6 ไม่มี Bearer prefix → ไม่ผ่าน", !isAuthorizedCron(S, S));
  const cron = await import("../app/api/cron/account-deletion-storage/route");
  delete process.env.CRON_SECRET;
  let res = await cron.GET(new NextRequest("https://www.rizance.com/api/cron/account-deletion-storage", { headers: { authorization: `Bearer ${S}` } }));
  check("6.7 route: ไม่ตั้ง CRON_SECRET → 503 (ปิดตัวเอง)", res.status === 503);
  process.env.CRON_SECRET = S;
  res = await cron.GET(new NextRequest("https://www.rizance.com/api/cron/account-deletion-storage", { headers: { authorization: "Bearer wrong" } }));
  check("6.8 route: secret ผิด → 401 (ก่อนแตะ DB)", res.status === 401);
  const cs = src("app/api/cron/account-deletion-storage/route.ts");
  check("6.9 route ไม่อ่าน id จาก query/body", !/searchParams|req\.json|params/.test(cs));
  check("6.10 เลือกเฉพาะ status='db_deleted' · batch มีขอบเขต", q.includes("WHERE status = 'db_deleted'") && q.includes("Math.min(50") && cs.includes("const BATCH = 10"));

  // ══ 7 · public page + middleware ═════════════════════════════════════
  head("7 · PUBLIC PAGE");
  const { middleware } = await import("../middleware");
  let mres = await middleware(new NextRequest("https://www.rizance.com/delete-account", { headers: { host: "www.rizance.com" } }));
  check("7.1 /delete-account เปิดได้โดยไม่ล็อกอิน", mres.headers.get("x-middleware-next") === "1");
  mres = await middleware(new NextRequest("https://www.rizance.com/profile/delete", { headers: { host: "www.rizance.com" } }));
  check("7.2 /profile/delete ไม่ล็อกอิน → /login?next=/profile/delete", mres.headers.get("location")?.includes("/login?next=%2Fprofile%2Fdelete") ?? false, mres.headers.get("location") ?? "-");
  const pub = src("app/delete-account/page.tsx");
  check("7.3 หน้า public: มีทางเข้าสู่ระบบกลับมาที่ /profile/delete + อีเมลสำรอง", pub.includes('encodeURIComponent("/profile/delete")') && pub.includes("mailto:"));
  check("7.4 หน้า public ไม่ระบุระยะเวลาเก็บข้อมูลเป็นตัวเลข", !/\d+\s*(วัน|เดือน|ปี)/.test(pub.replace(/LAST_UPDATED = "[^"]+"/, "")));
  check("7.5 หน้า public ไม่แสดง id ภายใน", !/requestId|request_id|stripe_/.test(pub));

  // ══ 8 · UI ═══════════════════════════════════════════════════════════
  head("8 · UI");
  const ui = src("components/profile/DeleteAccountFlow.tsx");
  check("8.1 ต้องติ๊กยอมรับ + reauth + พิมพ์ DELETE ครบก่อนปุ่มทำงาน",
    ui.includes("!blocked && ack && reauthed && typed === DELETION_CONFIRMATION_PHRASE && !busy"));
  check("8.2 ส่ง {confirmation: DELETE} ไป /api/account/deletion", ui.includes('"/api/account/deletion"') && ui.includes("confirmation: DELETION_CONFIRMATION_PHRASE"));
  check("8.3 Google reauth กลับมาที่ /profile/delete", ui.includes('/api/auth/google/reauth?returnTo=${encodeURIComponent("/profile/delete")}'));
  check("8.4 password reauth ใช้ endpoint ใหม่", ui.includes('"/api/account/reauth/password"'));
  check("8.5 สำเร็จ → ล้าง storage ฝั่ง client → /delete-account?deleted=1", ui.includes("localStorage.clear()") && ui.includes('window.location.replace("/delete-account?deleted=1")'));
  check("8.6 อธิบายว่าครอบข้อมูลโหมดเดิม (ส่วนตัว/องค์กร)", ui.includes("โหมดเดิม"));
  const prof = src("components/profile/ProfilePageContent.tsx");
  check("8.7 โปรไฟล์มีลิงก์ 'ลบบัญชี' → /profile/delete (ไม่ใช่ปุ่มลบทันที)", prof.includes('href="/profile/delete"') && prof.includes("ลบบัญชี"));
  check("8.8 Privacy/Terms ไม่เขียนว่าไม่มีปุ่มลบบัญชีแล้ว",
    !src("app/privacy/page.tsx").includes("ยังไม่มีปุ่มลบบัญชีในแอป") && !src("app/terms/page.tsx").includes("ยังไม่มีปุ่มปิดบัญชีในแอป"));

  // ══ 9 · seams ปลอดภัย ═══════════════════════════════════════════════
  head("9 · SAFETY");
  process.env.VERCEL = "1";
  let threw = false;
  try { flow.setDeletionFlowDepsForTests(null); } catch { threw = true; }
  delete process.env.VERCEL;
  check("9.1 setDeletionFlowDepsForTests ปฏิเสธบน Vercel", threw);
  check("9.2 ไม่มี migration ใหม่", !src("package.json").includes("0101"));

  head("10 · STORAGE OWNERSHIP");
  const { collectStorageManifest, runStorageCleanup } = await import("../lib/account-deletion-queries");
  const { pool } = await import("../lib/db");
  const menu = "pos-menu";
  const slip = "pos-slips";
  const publicUrl = (bucket: string, key: string) =>
    `https://storage.example.invalid/storage/v1/object/public/${bucket}/${key}`;
  const ownSlip = { bucket: slip, key: "own-order/1.jpg", kind: "order_slip" };
  const orderProof = createHmac("sha256", process.env.JWT_SECRET!)
    .update(JSON.stringify(["account-deletion-storage-v1", "request-1", U, slip, ownSlip.key, ownSlip.kind]))
    .digest("hex");
  const manifest = [
    { bucket: menu, key: `${U}/own.jpg`, kind: "pos_product_image" },
    { ...ownSlip, orderProof },
    { ...ownSlip, key: "another-order/1.jpg", orderProof },
    { ...ownSlip, key: "unsigned-order/1.jpg" },
    { bucket: menu, key: `${V}/other.jpg`, kind: "pos_product_image" },
  ];
  const originalQuery = pool.query;
  const attempted: string[] = [];
  let pending: unknown[] = [];
  let attempts = 0;
  let deleted = 0;
  pool.query = (async (sql: string, params: unknown[]) => {
    if (sql.includes("FROM pos_products")) return { rows: [
      { url: publicUrl(menu, `${U}/own.jpg`) }, { url: publicUrl(menu, `${V}/other.jpg`) },
    ] };
    if (sql.includes("FROM pos_orders")) return { rows: [
      { url: publicUrl(slip, ownSlip.key), order_ref: "own-order" },
      { url: publicUrl(slip, "another-order/1.jpg"), order_ref: "own-order" },
    ] };
    if (sql.includes("SELECT id, user_id, status, storage_status")) return { rows: [{
      user_id: U, status: "db_deleted", storage_manifest: manifest, storage_failed: pending,
      storage_deleted_count: deleted, storage_attempts: attempts,
    }] };
    if (sql.includes("UPDATE account_deletion_requests")) {
      deleted = params[1] as number;
      pending = JSON.parse(params[2] as string);
      attempts++;
    }
    return { rows: [] };
  }) as typeof pool.query;
  try {
    const collected = await collectStorageManifest(pool, U);
    check("10.1 collector keeps owner file and order slip, rejects foreign references",
      collected.rejected === 2 && collected.entries.length === 2 &&
      collected.entries.some((entry) => entry.key === ownSlip.key));
    const remove = async (_bucket: string, key: string) => { attempted.push(key); };
    const first = await runStorageCleanup("request-1", { deleteObject: remove });
    const retry = await runStorageCleanup("request-1", { deleteObject: remove });
    check("10.2 cleanup accepts verified files and rejects changed, unsigned, or foreign objects",
      first?.deleted === 2 && first.rejected === 3 &&
      attempted.includes(ownSlip.key) && attempted.includes(`${U}/own.jpg`));
    check("10.3 retry leaves rejected objects pending and never repeats successful deletions",
      retry?.attempted === 0 && retry.rejected === 3 && !retry.completed && attempted.length === 2);
  } finally {
    pool.query = originalQuery;
  }

  head("SUMMARY");
  console.log(`PASS ${pass} · FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error("\n🛑 harness error:", e); process.exit(3); });
