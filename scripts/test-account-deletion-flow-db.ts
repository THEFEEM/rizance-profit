/**
 * A-3.4 — ACCOUNT DELETION FLOW · END-TO-END บน PostgreSQL 17 (LOCAL TEST DB ONLY)
 *
 * เรียก route จริง (POST /api/account/deletion · reauth/password · precheck · cron · ingredients · me ·
 * pos categories · public orders) กับ DB จริง · Stripe = SDK ปลอม (ผ่าน logic จริงของ
 * cancelSubscriptionsForDeletion) · Storage = deleteObject ปลอม
 *
 * ⚠️ ทำลายข้อมูล — guard: A3_DATABASE_URL เท่านั้น · localhost · ชื่อ DB มี "test" · ปฏิเสธ hosted ·
 *    PostgreSQL major 17 · schema public ต้องว่าง (หรือ A3_RESET=1)
 *
 *   docker run --rm -d --name rizance-a34-test -p 5433:5432 -e POSTGRES_PASSWORD=<pw> -e POSTGRES_DB=rizance_a34test postgres:17
 *   $env:A3_DATABASE_URL="postgres://postgres:<pw>@127.0.0.1:5433/rizance_a34test"
 *   npm run test:account-deletion-flow-db
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const url = process.env.A3_DATABASE_URL;
const die = (m: string): never => { console.error(`\n🛑 STOP — ${m}\n`); process.exit(2); };
if (!url) die("ไม่พบ A3_DATABASE_URL (จงใจไม่ใช้ DATABASE_URL เพื่อกันยิงโดน production)");
for (const bad of ["supabase", "pooler", "neon.tech", "rds.amazonaws", "azure", "render.com"]) {
  if (url!.toLowerCase().includes(bad)) die(`A3_DATABASE_URL มีคำว่า "${bad}" — ปฏิเสธ`);
}
let parsed: URL;
try { parsed = new URL(url!); } catch { die("A3_DATABASE_URL ไม่ใช่ URL ที่ถูกต้อง"); }
if (!["localhost", "127.0.0.1", "::1"].includes(parsed!.hostname)) die(`host ต้องเป็น localhost — พบ "${parsed!.hostname}"`);
if (!parsed!.pathname.toLowerCase().includes("test")) die(`ชื่อ DB ต้องมีคำว่า test — พบ "${parsed!.pathname.slice(1)}"`);

process.env.DATABASE_URL = url!;
process.env.SUPABASE_URL = "https://fake-storage.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-service-key-for-tests";
process.env.JWT_SECRET = "a34-test-secret-value-32-characters!!";
process.env.NEXT_PUBLIC_APP_URL = "https://www.rizance.com";
process.env.CRON_SECRET = "a34-cron-secret-value-0123456789";
process.env.ACCOUNT_DELETION_ENABLED = "true";
delete process.env.VERCEL;
delete process.env.STRIPE_SECRET_KEY;

let pass = 0, fail = 0;
const check = (n: string, c: boolean, d = "") => { if (c) { pass++; console.log(`PASS ${n}`); } else { fail++; console.log(`FAIL ${n}${d ? ` — ${d}` : ""}`); } };
const head = (t: string) => console.log(`\n== ${t} ${"=".repeat(Math.max(0, 58 - t.length))}`);
const publicUrl = (bucket: string, key: string) => `https://fake-storage.invalid/storage/v1/object/public/${bucket}/${key}`;
const ORIGIN = "https://www.rizance.com";

async function main(): Promise<void> {
  const client = new pg.Client({ connectionString: url! });
  await client.connect();
  const q = async <T extends Record<string, unknown>>(sql: string, p: unknown[] = []) => (await client.query<T>(sql, p as never[])).rows;

  // alias ชัดเจน — ไม่พึ่งชื่อคอลัมน์ที่ driver ตั้งให้ (เดิมอ่าน .v จาก SHOW → undefined)
  const verRow = (await q<{ server_version_num: string }>(
    `SELECT current_setting('server_version_num') AS server_version_num`))[0];
  const verStr = typeof verRow?.server_version_num === "string" ? verRow.server_version_num : "";
  const verNum = /^\d{5,6}$/.test(verStr) ? Number.parseInt(verStr, 10) : NaN;
  const major = Number.isFinite(verNum) ? Math.floor(verNum / 10000) : NaN;
  if (major !== 17) die(`ต้องเป็น PostgreSQL 17 (production 17.6) — พบ server_version_num=${verStr || "unknown"}`);
  // ไม่พิมพ์ URL/credentials — เฉพาะ host:port/db ที่ผ่าน guard แล้วกับเลขเวอร์ชัน
  console.log(`DB ${parsed!.hostname}:${parsed!.port || 5432}${parsed!.pathname} · PG ${verStr}`);

  // ── bootstrap: migrations ล้วน (ห้าม schema.sql — A-3.0) ────────────
  const n = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`))[0].n;
  if (n > 0) {
    if (process.env.A3_RESET === "1") await client.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
    else die(`schema public ไม่ว่าง (${n} ตาราง) — ใช้ DB ใหม่ หรือ $env:A3_RESET="1"`);
  }
  const dir = join(process.cwd(), "db", "migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    try { await client.query(readFileSync(join(dir, f), "utf8")); }
    catch (e) { die(`migration ${f} ล้มเหลว — ${(e as { code?: string }).code ?? "?"} ${(e as Error).message}`); }
  }
  check("0.1 migrations 0001–0100 จากศูนย์", true);

  // ── โมดูลจริง (หลังตั้ง env) ───────────────────────────────────────
  const { NextRequest } = await import("next/server");
  const jwt = await import("../lib/jwt");
  const oauth = await import("../lib/oauth-state");
  const { hashPassword } = await import("../lib/auth");
  const queries = await import("../lib/account-deletion-queries");
  const stripeMod = await import("../lib/account-deletion-stripe");
  const flow = await import("../lib/account-deletion-flow");
  const delRoute = await import("../app/api/account/deletion/route");
  const preRoute = await import("../app/api/account/deletion/precheck/route");
  const pwRoute = await import("../app/api/account/reauth/password/route");
  const cronRoute = await import("../app/api/cron/account-deletion-storage/route");
  const ingRoute = await import("../app/api/ingredients/route");
  const meRoute = await import("../app/api/auth/me/route");
  const posCatRoute = await import("../app/api/pos/combos/route");

  // ── Stripe ปลอม + storage ปลอม ผ่าน deps ของ flow ───────────────────
  type Mode = "ok" | "down";
  const stripeState = { mode: "ok" as Mode, subs: new Map<string, { id: string; status: string }[]>(), cancelled: [] as string[], userExistedAtCancel: [] as boolean[] };
  const storageState = { failKeys: new Set<string>(), deleted: [] as string[] };
  const fakeApi = {
    async list(p: { customer: string }) {
      if (stripeState.mode === "down") throw Object.assign(new Error("down"), { type: "StripeConnectionError" });
      return { data: stripeState.subs.get(p.customer) ?? [] };
    },
    async retrieve(id: string) {
      for (const list of stripeState.subs.values()) { const s = list.find((x) => x.id === id); if (s) return s; }
      throw Object.assign(new Error("missing"), { code: "resource_missing" });
    },
    async cancel(id: string) {
      if (stripeState.mode === "down") throw Object.assign(new Error("down"), { type: "StripeConnectionError" });
      const owner = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE stripe_subscription_id = $1`, [id]))[0].n;
      stripeState.userExistedAtCancel.push(owner === 1);
      stripeState.cancelled.push(id);
      for (const list of stripeState.subs.values()) { const s = list.find((x) => x.id === id); if (s) s.status = "canceled"; }
      return { id, status: "canceled" };
    },
  };
  const fakeDelete = async (bucket: string, key: string) => {
    if (storageState.failKeys.has(key)) throw new Error("storage down");
    storageState.deleted.push(`${bucket}/${key}`);
  };
  flow.setDeletionFlowDepsForTests({
    precheck: queries.runAccountDeletionPrecheck,
    findActiveRequest: queries.findActiveDeletionRequest,
    createRequest: queries.createDeletionRequest,
    loadBilling: queries.loadStripeBillingRefs,
    cancelStripe: (p) => stripeMod.cancelSubscriptionsForDeletion({ ...p, api: fakeApi }),
    recordFailure: queries.recordDeletionFlowFailure,
    clearFailure: queries.clearDeletionFlowFailure,
    execute: (p) => queries.executeAccountDeletion(p),
    storageCleanup: (id) => queries.runStorageCleanup(id, { deleteObject: fakeDelete }),
  });

  // ── fixtures ───────────────────────────────────────────────────────
  const colCache = new Map<string, Array<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>>();
  async function insertRow(table: string, values: Record<string, unknown>): Promise<string | null> {
    let cols = colCache.get(table);
    if (!cols) {
      cols = await q(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table]);
      if (!cols.length) throw new Error(`ไม่พบตาราง ${table}`);
      colCache.set(table, cols);
    }
    const row: Record<string, unknown> = { ...values };
    for (const c of cols) {
      if (c.column_name in row || c.is_nullable === "YES" || c.column_default !== null) continue;
      const t = c.data_type;
      if (t === "uuid") throw new Error(`${table}.${c.column_name} uuid NOT NULL — ต้องระบุเอง`);
      else if (["character varying", "text", "character"].includes(t)) row[c.column_name] = "a34test";
      else if (["numeric", "integer", "bigint", "smallint", "double precision", "real"].includes(t)) row[c.column_name] = 1;
      else if (t === "boolean") row[c.column_name] = false;
      else if (t === "date") row[c.column_name] = "2026-01-01";
      else if (t.startsWith("timestamp")) row[c.column_name] = new Date().toISOString();
      else if (["json", "jsonb"].includes(t)) row[c.column_name] = "{}";
      else throw new Error(`${table}.${c.column_name} ชนิด ${t}`);
    }
    const keys = Object.keys(row);
    const hasId = cols.some((c) => c.column_name === "id");
    try {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(",")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(",")})${hasId ? " RETURNING id" : ""}`,
        keys.map((k) => row[k]) as never[]);
      return hasId ? rows[0]?.id ?? null : null;
    } catch (e) {
      return die(`fixture ${table} ล้มเหลว — ${(e as { code?: string }).code} ${(e as Error).message}`);
    }
  }
  const PW = "correct-horse-battery";
  const pwHash = await hashPassword(PW);
  async function mkUser(tag: string, extra: Record<string, unknown> = {}) {
    const email = `a34-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@a34.invalid`;
    const id = (await insertRow("users", { email, password_hash: pwHash, shop_name: `A34 ${tag}`, ...extra }))!;
    return { id, email };
  }
  async function shopData(uid: string) {
    await insertRow("income_entries", { user_id: uid, amount: 100, category: "storefront" });
    await insertRow("expense_entries", { user_id: uid, amount: 50, category: "materials" });
    await insertRow("ingredients", { user_id: uid, name: "ING-A34" });
  }
  async function boothData(uid: string) {
    const b = (await insertRow("booths", { user_id: uid, name: "BOOTH", start_date: "2026-01-01", end_date: "2026-01-03" }))!;
    // payment_method NOT NULL CHECK IN ('cash','transfer') (0004_mode_even.sql:37) — ไม่ระบุแล้ว auto-fill ใส่ "a34test" → 23514
    await insertRow("booth_income_entries", { booth_id: b, user_id: uid, amount: 10, payment_method: "cash", entry_date: "2026-01-01" });
  }
  async function posData(uid: string) {
    const ing = (await insertRow("ingredients", { user_id: uid, name: "POS-ING" }))!;
    const menu = (await insertRow("menu_items", { user_id: uid, name: "MENU" }))!;
    await insertRow("recipe_items", { menu_item_id: menu, ingredient_id: ing, quantity: 1 });
    const p = (await insertRow("pos_products", { user_id: uid, name: "PROD", sell_price: 10, cost_price: 5, image_url: publicUrl("pos-menu", `${uid}/prod.jpg`) }))!;
    const c = (await insertRow("pos_combos", { user_id: uid, name: "COMBO", combo_price: 20 }))!;
    await insertRow("pos_combo_items", { combo_id: c, product_id: p });
    const token = (await q<{ t: string }>(`SELECT gen_random_uuid()::text AS t`))[0].t;
    const order = (await insertRow("pos_orders", { user_id: uid, access_token: token, slip_url: publicUrl("pos-slips", `${token}/1.jpg`) }))!;
    await insertRow("pos_order_messages", { order_id: order, sender: "customer", kind: "chat", image_url: publicUrl("pos-slips", `chat/${order}/2.jpg`) });
    return { token, slipKey: `${token}/1.jpg` };
  }
  async function personalData(uid: string) {
    await insertRow("personal_income_entries", { user_id: uid, amount: 10, category: "salary" });
    await insertRow("savings_goals", { user_id: uid, name: "GOAL", target_amount: 100 });
  }
  async function projectData(uid: string) {
    const p = (await insertRow("projects", { user_id: uid, name: "ORG", project_type: "long" }))!;
    const a = (await insertRow("project_activities", { project_id: p, user_id: uid, name: "ACT" }))!;
    await insertRow("project_expense_entries", { activity_id: a, user_id: uid, amount: 5, category: "venue", entry_date: "2026-01-01" });
  }
  const ownedCount = async (uid: string) => {
    const tables = await q<{ t: string }>(`SELECT c.table_name AS t FROM information_schema.columns c JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
      WHERE c.table_schema='public' AND c.column_name='user_id' AND t.table_type='BASE TABLE' AND c.table_name <> 'account_deletion_requests'`);
    let total = 0;
    for (const { t } of tables) total += Number((await q<{ c: string }>(`SELECT count(*) AS c FROM "${t}" WHERE user_id=$1`, [uid]))[0].c);
    return total;
  };
  const userExists = async (uid: string) => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE id=$1`, [uid]))[0].n === 1;
  const manifestLens = async (uid: string) => (await q<{ m: number; f: number }>(
    `SELECT jsonb_array_length(storage_manifest)::int AS m, jsonb_array_length(storage_failed)::int AS f
       FROM account_deletion_requests WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1`, [uid]))[0];
  const reqRow = async (uid: string) => (await q<{ status: string; storage_status: string; failure_code: string | null }>(
    `SELECT status, storage_status, failure_code FROM account_deletion_requests WHERE user_id=$1 ORDER BY created_at DESC`, [uid]));

  // ── HTTP helpers ───────────────────────────────────────────────────
  const session = async (uid: string) => `${jwt.SESSION_COOKIE}=${await jwt.signSession(uid)}`;
  const proofCookie = async (uid: string) => { const p = await oauth.issueReauthProof(uid); return `${p.name}=${p.value}`; };
  function req(path: string, o: { method?: string; cookie?: string; origin?: string | null; body?: unknown; auth?: string } = {}) {
    const h = new Headers({ host: "www.rizance.com", "content-type": "application/json" });
    if (o.cookie) h.set("cookie", o.cookie);
    if (o.origin !== null) h.set("origin", o.origin ?? ORIGIN);
    if (o.auth) h.set("authorization", o.auth);
    return new NextRequest(`${ORIGIN}${path}`, { method: o.method ?? "GET", headers: h, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) });
  }
  async function del(uid: string | null, o: { proofFor?: string | null; body?: unknown; origin?: string | null; oldCookie?: string } = {}) {
    const parts: string[] = [];
    if (o.oldCookie) parts.push(o.oldCookie); else if (uid) parts.push(await session(uid));
    const pf = o.proofFor === undefined ? uid : o.proofFor;
    if (pf) parts.push(await proofCookie(pf));
    const res = await delRoute.POST(req("/api/account/deletion", { method: "POST", cookie: parts.join("; "), origin: o.origin, body: o.body ?? { confirmation: "DELETE" } }));
    let body: Record<string, unknown> | null = null;
    try { body = (await res.clone().json()) as Record<string, unknown>; } catch { /* */ }
    return { res, body, code: (body?.error as { code?: string } | undefined)?.code };
  }
  const cookieCleared = (res: Response, name: string) => (res.headers.getSetCookie?.() ?? []).some((c) => c.startsWith(`${name}=;`) && /max-age=0/i.test(c));

  // ── CONTROL (อีกร้าน) ───────────────────────────────────────────────
  const ctl = await mkUser("control");
  await shopData(ctl.id); await boothData(ctl.id); await posData(ctl.id);
  const ctlBefore = await ownedCount(ctl.id);

  // ══ 20 · unauthenticated ═══════════════════════════════════════════
  head("AUTH / GUARDS");
  let r = await del(null, { proofFor: null });
  check("20 ไม่ล็อกอิน → 401", r.res.status === 401);

  const g = await mkUser("guards"); await shopData(g.id);
  delete process.env.ACCOUNT_DELETION_ENABLED;
  try {
    r = await del(g.id);
    check("20b deletion disabled → 503 with no deletion request",
      r.res.status === 503 && r.code === "account_deletion_disabled" &&
      await userExists(g.id) && (await reqRow(g.id)).length === 0);
  } finally {
    process.env.ACCOUNT_DELETION_ENABLED = "true";
  }
  r = await del(g.id, { origin: "https://evil.example" });
  check("21a Origin อื่น → 403 bad_origin · บัญชียังอยู่", r.res.status === 403 && r.code === "bad_origin" && await userExists(g.id));
  r = await del(g.id, { origin: null });
  check("21b ไม่มี Origin → 403", r.res.status === 403 && await userExists(g.id));
  r = await del(g.id, { body: {} });
  check("12a ไม่มี confirmation → 400 · บัญชียังอยู่", r.res.status === 400 && r.code === "confirmation_required" && await userExists(g.id));
  r = await del(g.id, { body: { confirmation: "delete" } });
  check("12b confirmation ผิด → 400", r.res.status === 400 && await userExists(g.id));
  r = await del(g.id, { proofFor: null });
  check("11a ไม่มี reauth proof → 403 reauth_required", r.res.status === 403 && r.code === "reauth_required" && await userExists(g.id));
  r = await del(g.id, { proofFor: ctl.id });
  check("11b proof ของผู้ใช้อื่น → 403", r.res.status === 403 && await userExists(g.id));
  check("11c ด่านไม่ผ่าน = ไม่มีคำขอถูกสร้าง", (await reqRow(g.id)).length === 0);

  // ══ 10 · password reauth ═══════════════════════════════════════════
  head("PASSWORD REAUTH");
  const pw = await mkUser("pw"); await shopData(pw.id);
  let pr = await pwRoute.POST(req("/api/account/reauth/password", { method: "POST", cookie: await session(pw.id), body: { password: "wrong-password" } }));
  check("10a รหัสผิด → 401 reauth_failed · ไม่มี cookie", pr.status === 401 && (pr.headers.getSetCookie?.() ?? []).length === 0);
  pr = await pwRoute.POST(req("/api/account/reauth/password", { method: "POST", cookie: await session(pw.id), body: { password: PW }, origin: "https://evil.example" }));
  check("10b Origin อื่น → 403", pr.status === 403);
  pr = await pwRoute.POST(req("/api/account/reauth/password", { method: "POST", cookie: await session(pw.id), body: { password: PW } }));
  const issued = (pr.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("rizance_reauth="));
  check("10c รหัสถูก → 200 + cookie rizance_reauth (HttpOnly · Path=/api/account)", pr.status === 200 && !!issued && /httponly/i.test(issued!) && /path=\/api\/account/i.test(issued!), issued ?? "-");
  const pwProof = issued!.split(";")[0];
  const pre = await preRoute.GET(req("/api/account/deletion/precheck", { cookie: `${await session(pw.id)}; ${pwProof}` }));
  const preBody = (await pre.json()) as { data: { reauth: { valid: boolean; methods: string[] }; canRequest: boolean } };
  check("10d precheck เห็นว่า reauth valid · methods=[password]", preBody.data.reauth.valid && preBody.data.reauth.methods.join() === "password");
  check("10e precheck ไม่มี id ภายใน", !/stripe|request_id|"id"/.test(JSON.stringify(preBody)));
  const gUser = await mkUser("google", { auth_provider: "google", password_hash: null });
  pr = await pwRoute.POST(req("/api/account/reauth/password", { method: "POST", cookie: await session(gUser.id), body: { password: PW } }));
  check("10f บัญชี Google ล้วน → 409 (ต้องใช้ Google reauth)", pr.status === 409);
  const delPw = await delRoute.POST(req("/api/account/deletion", { method: "POST", cookie: `${await session(pw.id)}; ${pwProof}`, body: { confirmation: "DELETE" } }));
  check("10g proof จากรหัสผ่าน → ลบได้", delPw.status === 200 && !(await userExists(pw.id)));

  // ══ 9 · Google reauth proof → ลบได้ ═════════════════════════════════
  head("GOOGLE ACCOUNT");
  await shopData(gUser.id);
  r = await del(gUser.id);
  check("9 proof แบบเดียวกับที่ Google callback ออก → ลบบัญชี Google ได้", r.res.status === 200 && !(await userExists(gUser.id)));

  // ══ 1 · Shop only ══════════════════════════════════════════════════
  head("SCENARIOS");
  const s1 = await mkUser("shop"); await shopData(s1.id);
  const s1Cookie = await session(s1.id);
  r = await del(s1.id, { oldCookie: s1Cookie });
  check("1a Shop-only → 200", r.res.status === 200, JSON.stringify(r.body));
  check("1b แถว users หาย · ข้อมูลที่ผูก user = 0", !(await userExists(s1.id)) && (await ownedCount(s1.id)) === 0);
  check("1c คำขอถูกเก็บไว้ (completed) ", (await reqRow(s1.id))[0]?.status === "completed", JSON.stringify(await reqRow(s1.id)));
  check("6a ล้าง cookie: session · context · reauth · manager",
    ["rizance_session", "rizance_context", "rizance_reauth", "rizance_mgr"].every((c) => cookieCleared(r.res, c)),
    (r.res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join(" | "));

  // ══ 17 · stale JWT ═════════════════════════════════════════════════
  head("STALE JWT");
  const me = await meRoute.GET(req("/api/auth/me", { cookie: s1Cookie }));
  check("17a /api/auth/me ด้วย JWT เก่า → 401", me.status === 401);
  const ingGet = await ingRoute.GET(req("/api/ingredients", { cookie: s1Cookie }));
  const ingBody = (await ingGet.json()) as { data: unknown[] };
  check("17b อ่านข้อมูลด้วย JWT เก่า → ว่าง (ไม่รั่ว)", Array.isArray(ingBody.data) && ingBody.data.length === 0);
  let wrote = false;
  try {
    const w = await ingRoute.POST(req("/api/ingredients", { method: "POST", cookie: s1Cookie, body: { name: "ZOMBIE", unit: "g", price_per_unit: 1 } }));
    wrote = w.status >= 200 && w.status < 300;
  } catch { wrote = false; }
  check("17c เขียนด้วย JWT เก่า → ไม่สำเร็จ · ไม่มีแถวใหม่", !wrote && (await ownedCount(s1.id)) === 0);
  const pc = await posCatRoute.GET(req("/api/pos/combos", { cookie: s1Cookie }));
  check("17d POS API ด้วย JWT เก่า → ไม่ 200", pc.status !== 200, String(pc.status));
  r = await del(null, { oldCookie: s1Cookie, proofFor: s1.id });
  check("13a ลบซ้ำด้วย cookie เก่า → 401 (ไม่มีบัญชีแล้ว) · ไม่มีคำขอใหม่", r.res.status === 401 && (await reqRow(s1.id)).length === 1);

  // ══ 18 · same-email re-registration ════════════════════════════════
  const reborn = (await insertRow("users", { email: s1.email, password_hash: pwHash, shop_name: "REBORN" }))!;
  await insertRow("ingredients", { user_id: reborn, name: "NEW-OWNER-ING" });
  const ingOld = (await (await ingRoute.GET(req("/api/ingredients", { cookie: s1Cookie }))).json()) as { data: unknown[] };
  check("18a สมัครใหม่อีเมลเดิม = UUID ใหม่", reborn !== s1.id);
  check("18b JWT เก่าเห็นข้อมูลบัญชีใหม่ไม่ได้", ingOld.data.length === 0);
  check("18c /api/auth/me ด้วย JWT เก่ายัง 401", (await meRoute.GET(req("/api/auth/me", { cookie: s1Cookie }))).status === 401);

  // ══ 2 + 15 · Shop + Booth + POS · storage ══════════════════════════
  const s2 = await mkUser("shopbooth"); await shopData(s2.id); await boothData(s2.id);
  const pos2 = await posData(s2.id);
  storageState.deleted.length = 0;
  r = await del(s2.id);
  check("2a Shop+Booth+POS (recipe/combo) → 200 · ข้อมูล = 0", r.res.status === 200 && (await ownedCount(s2.id)) === 0);
  check("15a storage ลบครบ (product · slip · chat) → completed", storageState.deleted.length >= 3 && (await reqRow(s2.id))[0]?.status === "completed", `${storageState.deleted.length}`);
  {
    const ml = await manifestLens(s2.id);
    check("P10a completed → storage_manifest และ storage_failed ถูกล้างเป็น []", ml?.m === 0 && ml?.f === 0, JSON.stringify(ml));
  }
  check("19a ร้านอื่น (control) ไม่ถูกแตะ", (await ownedCount(ctl.id)) === ctlBefore);
  const { GET: publicOrderGET } = await import("../app/api/public/orders/[token]/route");
  let pubStatus = 0;
  try { pubStatus = (await publicOrderGET(req(`/api/public/orders/${pos2.token}`), { params: Promise.resolve({ token: pos2.token }) } as never)).status; } catch { pubStatus = -1; }
  check("19b ลิงก์ออเดอร์ลูกค้าของเจ้าของที่ถูกลบ → 404", pubStatus === 404, String(pubStatus));

  // ══ 3 · grandfathered Personal ═════════════════════════════════════
  const s3 = await mkUser("personal"); await personalData(s3.id);
  r = await del(s3.id);
  check("3 grandfathered Personal → ลบครบ", r.res.status === 200 && (await ownedCount(s3.id)) === 0 &&
    (await q<{ n: number }>(`SELECT count(*)::int AS n FROM savings_goals WHERE user_id=$1`, [s3.id]))[0].n === 0);

  // ══ 4 · grandfathered Project ══════════════════════════════════════
  const s4 = await mkUser("project"); await projectData(s4.id);
  r = await del(s4.id);
  check("4 grandfathered Project → ลบครบ (projects · activities · expense)", r.res.status === 200 && (await ownedCount(s4.id)) === 0 &&
    (await q<{ n: number }>(`SELECT count(*)::int AS n FROM project_activities WHERE user_id=$1`, [s4.id]))[0].n === 0);

  // ══ 5 · active subscription ════════════════════════════════════════
  head("STRIPE");
  const s5 = await mkUser("sub", { stripe_customer_id: "cus_s5", stripe_subscription_id: "sub_s5", subscription_plan: "business", subscription_expires_at: new Date(Date.now() + 86400e3 * 20).toISOString() });
  stripeState.subs.set("cus_s5", [{ id: "sub_s5", status: "active" }]);
  stripeState.cancelled.length = 0; stripeState.userExistedAtCancel.length = 0;
  r = await del(s5.id);
  check("5a active subscription → ยกเลิกแล้วลบ (200)", r.res.status === 200 && stripeState.cancelled.includes("sub_s5") && !(await userExists(s5.id)));
  check("5b ตอนยกเลิก Stripe บัญชียังอยู่ (ยกเลิก **ก่อน** ลบ DB)", stripeState.userExistedAtCancel[0] === true);

  // ══ 6 · already-cancelled ══════════════════════════════════════════
  const s6 = await mkUser("subgone", { stripe_customer_id: "cus_s6", stripe_subscription_id: "sub_s6" });
  stripeState.subs.set("cus_s6", [{ id: "sub_s6", status: "canceled" }]);
  stripeState.cancelled.length = 0;
  r = await del(s6.id);
  check("6 ยกเลิกไปแล้ว → ไม่เรียก cancel · ลบได้", r.res.status === 200 && stripeState.cancelled.length === 0 && !(await userExists(s6.id)));

  // ══ 7 · Stripe down → DB untouched → retry ═════════════════════════
  const s7 = await mkUser("stripedown", { stripe_customer_id: "cus_s7", stripe_subscription_id: "sub_s7", subscription_plan: "business" });
  await shopData(s7.id);
  stripeState.subs.set("cus_s7", [{ id: "sub_s7", status: "active" }]);
  const before7 = await ownedCount(s7.id);
  stripeState.mode = "down";
  r = await del(s7.id);
  check("7a Stripe ล่ม → 503 retryable", r.res.status === 503 && (r.body?.error as { retryable?: boolean })?.retryable === true, JSON.stringify(r.body));
  check("7b DB ไม่ถูกแตะ (บัญชี+ข้อมูลครบ)", await userExists(s7.id) && (await ownedCount(s7.id)) === before7);
  const rr7 = await reqRow(s7.id);
  check("7c คำขอยัง requested + failure_code=stripe_unavailable (ไม่ใช่ failed)", rr7.length === 1 && rr7[0].status === "requested" && rr7[0].failure_code === "stripe_unavailable", JSON.stringify(rr7));
  check("7d cookie ไม่ถูกล้าง (ยังล็อกอินอยู่ให้ลองใหม่)", !cookieCleared(r.res, "rizance_session"));
  check("7e ไม่รั่วรายละเอียด Stripe", !JSON.stringify(r.body).includes("StripeConnectionError"));
  stripeState.mode = "ok";
  r = await del(s7.id);
  const rr7b = await reqRow(s7.id);
  check("7f retry เมื่อ Stripe กลับมา → ลบสำเร็จ · ใช้คำขอใบเดิม · failure_code ถูกล้าง",
    r.res.status === 200 && !(await userExists(s7.id)) && rr7b.length === 1 && rr7b[0].failure_code === null, JSON.stringify(rr7b));

  // ══ 8 · pending checkout blocks ════════════════════════════════════
  const s8 = await mkUser("pending");
  await insertRow("stripe_payments", { user_id: s8.id, stripe_session_id: "cs_test_pending", plan: "business", amount: 9900, status: "pending", expires_at: new Date(Date.now() + 86400e3).toISOString() });
  r = await del(s8.id);
  check("8a checkout ค้าง (< 24 ชม.) → 409 blocked pending_checkout", r.res.status === 409 && JSON.stringify(r.body).includes("pending_checkout"));
  check("8b บัญชียังอยู่ · ไม่มีคำขอ", await userExists(s8.id) && (await reqRow(s8.id)).length === 0);
  await client.query(`UPDATE stripe_payments SET created_at = now() - interval '25 hours' WHERE user_id=$1`, [s8.id]);
  r = await del(s8.id);
  check("8c checkout ที่ถูกทิ้ง > 24 ชม. → ไม่ block", r.res.status === 200);

  // ══ 14 · 10 concurrent ═════════════════════════════════════════════
  head("PAYMENT LEDGER ARCHIVE (0101)");
  const old = new Date(Date.now() - 30 * 3600e3).toISOString(); // เก่ากว่า 24 ชม. → ไม่ block
  const future = new Date(Date.now() + 30 * 86400e3).toISOString();
  const stripeRow = (uid: string, session: string, status: string, createdAt = old) =>
    insertRow("stripe_payments", { user_id: uid, stripe_session_id: session, plan: "business", amount: 9900, currency: "thb", status, expires_at: future, created_at: createdAt });
  const omiseRow = (uid: string, charge: string, status: string, extra: Record<string, unknown> = {}) =>
    insertRow("payment_records", { user_id: uid, tier: "event_pass", amount: 49, period_days: 7, status, omise_charge_id: charge, created_at: old, ...extra });
  const archiveFor = async (uid: string) => (await q<{ source: string; provider_reference: string; amount_minor: string; currency: string; status: string; product: string; period_days: number | null }>(
    `SELECT a.source, a.provider_reference, a.amount_minor::text AS amount_minor, a.currency, a.status, a.product, a.period_days
       FROM payment_ledger_archive a JOIN account_deletion_requests r ON r.id = a.deletion_request_id
      WHERE r.user_id = $1 ORDER BY a.provider_reference`, [uid]));

  const L = await mkUser("ledger");
  const tag = L.id.slice(0, 8);
  await stripeRow(L.id, `cs_${tag}_done`, "completed");
  await stripeRow(L.id, `cs_${tag}_ref`, "refunded");
  await stripeRow(L.id, `cs_${tag}_pend`, "pending");
  await stripeRow(L.id, `cs_${tag}_fail`, "failed");
  await omiseRow(L.id, `chrg_${tag}_paid`, "paid", { paid_at: old });
  await omiseRow(L.id, `chrg_${tag}_pend`, "pending");
  await omiseRow(L.id, `chrg_${tag}_fail`, "failed");
  await omiseRow(L.id, `chrg_${tag}_exp`, "expired");
  r = await del(L.id);
  check("P0 ลบบัญชีที่มีประวัติชำระเงิน → 200", r.res.status === 200, JSON.stringify(r.body));
  const arch = await archiveFor(L.id);
  const refs = arch.map((a) => a.provider_reference);
  check("P1 Stripe completed ถูกเก็บ", refs.includes(`cs_${tag}_done`));
  check("P2 Stripe refunded ถูกเก็บ", refs.includes(`cs_${tag}_ref`));
  check("P3 Omise paid ถูกเก็บ", refs.includes(`chrg_${tag}_paid`));
  check("P4 pending/failed/expired ไม่ถูกเก็บ (รวม 3 แถวพอดี)", arch.length === 3 &&
    ![`cs_${tag}_pend`, `cs_${tag}_fail`, `chrg_${tag}_pend`, `chrg_${tag}_fail`, `chrg_${tag}_exp`].some((x) => refs.includes(x)), refs.join(","));
  const om = arch.find((a) => a.source === "omise_charge");
  const sp = arch.find((a) => a.provider_reference === `cs_${tag}_done`);
  check("P4b Omise 49.00 บาท → amount_minor 4900 · currency thb · period_days 7", om?.amount_minor === "4900" && om?.currency === "thb" && om?.period_days === 7, JSON.stringify(om));
  check("P4c Stripe amount สตางค์คงเดิม 9900 · product = plan", sp?.amount_minor === "9900" && sp?.product === "business", JSON.stringify(sp));
  const archCols = (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name='payment_ledger_archive'`)).map((x) => x.c);
  check("P5 archive ไม่มีคอลัมน์ user_id / email / name / shop", !archCols.some((c) => /user|email|name|shop/.test(c)), archCols.join(","));
  const archFks = (await q<{ t: string }>(`SELECT confrelid::regclass::text AS t FROM pg_constraint WHERE conrelid='public.payment_ledger_archive'::regclass AND contype='f'`)).map((x) => x.t);
  check("P5b archive ไม่มี FK ไป users (มีแค่ account_deletion_requests)", archFks.length === 1 && archFks[0] === "account_deletion_requests", archFks.join(","));
  const live = (await q<{ n: number }>(`SELECT (SELECT count(*) FROM stripe_payments WHERE user_id=$1) + (SELECT count(*) FROM payment_records WHERE user_id=$1) AS n`, [L.id]))[0];
  check("P6 แถวชำระเงินที่ใช้งานจริงของผู้ใช้ถูกลบหมด", Number(live.n) === 0, JSON.stringify(live));
  const rd = (await q<{ rd: Record<string, number> }>(`SELECT rows_deleted AS rd FROM account_deletion_requests WHERE user_id=$1`, [L.id]))[0]?.rd;
  check("P6b rows_deleted.archived_payments = 3", rd?.archived_payments === 3, JSON.stringify(rd));

  // P7 · webhook Omise หลังลบ → not_found · ไม่ extend ใคร
  const payment = await import("../lib/payment");
  const subsBefore = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM user_subscriptions`))[0].n;
  const w1 = await payment.fulfillPaidPaymentRecord(`chrg_${tag}_pend`);
  const w2 = await payment.fulfillPaidPaymentRecord(`chrg_${tag}_paid`);
  const subsAfter = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM user_subscriptions`))[0].n;
  check("P7a webhook Omise (charge ที่ค้าง pending) หลังลบ → not_found", w1 === "not_found", w1);
  check("P7b webhook Omise (charge ที่ archive แล้ว) → not_found · archive ไม่ถูกแตะ", w2 === "not_found" && (await archiveFor(L.id)).length === 3, w2);
  check("P7c ไม่มี subscription ถูกสร้าง/ขยาย", subsAfter === subsBefore, `${subsBefore}→${subsAfter}`);

  // P9 · idempotency — engine ซ้ำ (alreadyDone) ไม่สร้างสำเนา
  const lReq = (await q<{ id: string }>(`SELECT id FROM account_deletion_requests WHERE user_id=$1`, [L.id]))[0].id;
  const again9 = await queries.executeAccountDeletion({ requestId: lReq, authenticatedUserId: L.id });
  check("P9a เรียก engine ซ้ำ → alreadyDone · archive ยัง 3", again9.ok && again9.alreadyDone && (await archiveFor(L.id)).length === 3, JSON.stringify(again9));
  // P9b · provider_reference ซ้ำ (มีอยู่ใน archive แล้ว) → ON CONFLICT ไม่ error ไม่ซ้ำ
  const D = await mkUser("ledgerdup");
  await stripeRow(D.id, `cs_${tag}_done`, "completed"); // ref เดียวกับที่ archive ไว้แล้ว
  await stripeRow(D.id, `cs_${tag}_uniq`, "completed");
  r = await del(D.id);
  const dupCount = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM payment_ledger_archive WHERE provider_reference=$1`, [`cs_${tag}_done`]))[0].n;
  check("P9b ref ซ้ำ → ลบสำเร็จ · archive ไม่มีสำเนา · ref ใหม่ถูกเก็บ", r.res.status === 200 && dupCount === 1 &&
    (await q<{ n: number }>(`SELECT count(*)::int AS n FROM payment_ledger_archive WHERE provider_reference=$1`, [`cs_${tag}_uniq`]))[0].n === 1);

  // P8 · archive ล้ม → rollback การลบทั้งหมด (trigger ใน test DB เท่านั้น)
  const F = await mkUser("archivefail"); await shopData(F.id);
  await stripeRow(F.id, `cs_FAIL_TRIGGER_${tag}`, "completed");
  const fBefore = await ownedCount(F.id);
  await client.query(`
    CREATE OR REPLACE FUNCTION a34_fail_archive() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.provider_reference LIKE 'cs_FAIL_TRIGGER_%' THEN RAISE EXCEPTION 'a34 forced archive failure'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER a34_fail_archive BEFORE INSERT ON payment_ledger_archive
      FOR EACH ROW EXECUTE FUNCTION a34_fail_archive();`);
  r = await del(F.id);
  const rrF = await reqRow(F.id);
  check("P8a archive ล้ม → 500 db_error retryable", r.res.status === 500 && r.code === "db_error", JSON.stringify(r.body));
  check("P8b บัญชีและข้อมูลยังอยู่ครบ (rollback)", await userExists(F.id) && (await ownedCount(F.id)) === fBefore);
  check("P8c ไม่มีแถว archive ค้าง · คำขอยัง requested + failure_code=db_error",
    (await archiveFor(F.id)).length === 0 && rrF[0]?.status === "requested" && rrF[0]?.failure_code === "db_error", JSON.stringify(rrF));
  await client.query(`DROP TRIGGER a34_fail_archive ON payment_ledger_archive; DROP FUNCTION a34_fail_archive();`);
  r = await del(F.id);
  check("P8d แก้แล้ว retry → ลบสำเร็จ · archive 1 แถว · ใบคำขอเดิม", r.res.status === 200 && !(await userExists(F.id)) &&
    (await archiveFor(F.id)).length === 1 && (await reqRow(F.id)).length === 1);

  head("CONCURRENCY");
  const s14 = await mkUser("race"); await shopData(s14.id); await posData(s14.id);
  const ck14 = await session(s14.id); const pf14 = await proofCookie(s14.id);
  const results = await Promise.all(Array.from({ length: 10 }, () =>
    delRoute.POST(req("/api/account/deletion", { method: "POST", cookie: `${ck14}; ${pf14}`, body: { confirmation: "DELETE" } })).then((x) => x.status).catch(() => -1)));
  const rr14 = await reqRow(s14.id);
  check("14a 10 คำขอพร้อมกัน → ไม่มี 5xx / throw", results.every((s) => [200, 401, 409].includes(s)), results.join(","));
  check("14b ลบสำเร็จอย่างน้อย 1 · บัญชีหาย · ข้อมูล = 0", results.includes(200) && !(await userExists(s14.id)) && (await ownedCount(s14.id)) === 0);
  check("14c คำขอมีใบเดียว", rr14.length === 1, JSON.stringify(rr14));

  // ══ 16 + 22 · storage partial + cron ═══════════════════════════════
  head("STORAGE RETRY + CRON");
  const s16 = await mkUser("storagefail"); const pos16 = await posData(s16.id);
  storageState.failKeys.add(pos16.slipKey);
  r = await del(s16.id);
  const rr16 = await reqRow(s16.id);
  check("16a storage ล้มบางส่วน → บัญชียังถูกลบ (200) · storage=pending", r.res.status === 200 && !(await userExists(s16.id)) && (r.body?.data as { storage?: string })?.storage === "pending");
  check("16b คำขอ db_deleted + partial (ไม่ย้อน DB)", rr16[0]?.status === "db_deleted" && ["partial", "failed"].includes(rr16[0]?.storage_status), JSON.stringify(rr16));
  {
    const ml = await manifestLens(s16.id);
    check("P11 partial → manifest + storage_failed ยังอยู่ (retry ต้องใช้)", (ml?.m ?? 0) > 0 && (ml?.f ?? 0) > 0, JSON.stringify(ml));
  }
  const pending = await queries.listRequestsNeedingStorageCleanup(50);
  const s16req = (await q<{ id: string }>(`SELECT id FROM account_deletion_requests WHERE user_id=$1`, [s16.id]))[0].id;
  check("16c cron เลือกคำขอนี้ · ไม่เลือกผู้ใช้ที่ยังอยู่", pending.includes(s16req) &&
    (await q<{ n: number }>(`SELECT count(*)::int AS n FROM account_deletion_requests a JOIN users u ON u.id=a.user_id WHERE a.id = ANY($1::uuid[])`, [pending]))[0].n === 0);
  let cr = await cronRoute.GET(req("/api/cron/account-deletion-storage", { auth: "Bearer wrong-secret-value-000000" }));
  check("22a cron secret ผิด → 401", cr.status === 401);
  cr = await cronRoute.GET(req("/api/cron/account-deletion-storage"));
  check("22b cron ไม่มี header → 401", cr.status === 401);
  storageState.failKeys.clear();
  const retry = await queries.runStorageCleanup(s16req, { deleteObject: fakeDelete });
  check("16d retry ลบเฉพาะที่ค้าง → completed", retry?.completed === true && retry.attempted === 1, JSON.stringify(retry));
  const again = await queries.runStorageCleanup(s16req, { deleteObject: fakeDelete });
  check("16e เรียกซ้ำหลังเสร็จ → idempotent (attempted 0)", again?.completed === true && again.attempted === 0);
  {
    const ml = await manifestLens(s16.id);
    check("P10b retry จน completed → manifest/failed ถูกล้างเป็น []", ml?.m === 0 && ml?.f === 0, JSON.stringify(ml));
  }
  cr = await cronRoute.GET(req("/api/cron/account-deletion-storage", { auth: `Bearer ${process.env.CRON_SECRET}` }));
  check("22c cron secret ถูก → 200 (ไม่มีงานค้างแล้วหรือทำงานแบบมีขอบเขต)", cr.status === 200);

  // ══ final ══════════════════════════════════════════════════════════
  head("FINAL");
  check("F1 control ไม่ถูกแตะตลอดการทดสอบ", (await ownedCount(ctl.id)) === ctlBefore && await userExists(ctl.id));
  check("F2 PRE_DELETE_SEQUENCE ยัง 3 ขั้นเดิม", queries.PRE_DELETE_SEQUENCE.length === 3);

  flow.setDeletionFlowDepsForTests(null);
  await client.end();
  const { pool } = await import("../lib/db");
  await pool.end();
  console.log(`\nPASS ${pass} · FAIL ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error("\n🛑 harness error:", e); process.exit(3); });
