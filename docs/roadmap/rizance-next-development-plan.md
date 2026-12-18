# RIZANCE — Next Development Plan (30-day frame)

> วันที่ 2026-10-19 · ฐาน: `main` @ `01260db` + งาน A-3.4/E1–E4 ที่ยังไม่ commit
> อ้างอิง: [`../audit/rizance-current-state-audit.md`](../audit/rizance-current-state-audit.md) · [`../audit/rizance-financial-reconciliation.md`](../audit/rizance-financial-reconciliation.md) · [`../audit/rizance-release-gates.md`](../audit/rizance-release-gates.md)
> **สถานะ: แผนรอรีวิว — ยังไม่เริ่ม Coding**

## 1. เป้าหมายผลิตภัณฑ์ที่แผนนี้รับใช้

เจ้าของร้านเล็กรู้ทุกวันว่า: รับ/จ่ายเท่าไร · เงินสดและเงินในบัญชีควรเหลือเท่าไร · กำไรขั้นต้น/ผลประกอบการ · อะไรทำให้ต้นทุนขึ้น/กำไรลด · ควรทำอะไรต่อจากข้อมูลจริง
ทิศทางหลัก: **Shop + Booth** · Personal/Organization = legacy (รักษาสิทธิ์ผู้ใช้เดิมตาม `lib/mode-access.ts`) · **ไม่ทำ ERP, ไม่ทำ Rizance Organization**

## 2. หลักการจัดลำดับ (จากหลักฐาน)

1. ปัญหาที่ทำให้ข้อมูลเสีย/ข้าม tenant/เก็บเงินผิด มาก่อน (P0)
2. ก่อนแก้อะไรที่แตะ DB ต้องมี safety rails (Production DB + Stripe LIVE อยู่ใน env local ตอนนี้)
3. ตัวเลขต้องถูกก่อนสร้าง insight/AI บนตัวเลข
4. Android release ตามหลัง deletion live + policy ที่ตรวจจากเอกสารทางการ

**ลำดับที่ปรับจากกรอบเดิม:** เดิม Phase 1 = Financial correctness → ปรับเป็น **Phase 1 = Safety rails + Account deletion pre-commit** (เพราะ SEC-1 เป็น P0 ในโค้ดที่กำลังจะ commit และ G0 ยังไม่ผ่าน) และยก **Payments (PAY-2 P0 ใน Production)** ขึ้นมาก่อน/ขนานกับ Financial correctness · Phase 2 เดิม (Account lifecycle, security, payment) ถูกแยกเป็น Payments (Phase 2) และ Security hardening (Phase 4)

## 3. สมมติฐานการประเมิน effort

- นักพัฒนา 1 คน (+ AI ช่วย) · ~5–6 ชม. productive/วัน · 30 วันปฏิทิน ≈ 20–22 dev-days
- มี local PostgreSQL 17 test DB (ฝั่ง Windows) · มี Stripe test mode
- ผู้ใช้รีวิว/อนุมัติ migration ภายใน 1 วันทำการ · ทุก migration apply ด้วยมือโดยผู้ใช้
- ไม่เพิ่ม dependency ใหม่ เว้นแต่ได้รับอนุมัติ (ข้อเสนอเดียว: `tsx` เป็น devDependency สำหรับ CI)
- Effort เป็นช่วง (ต่ำ–สูง) ไม่รวมเวลารอ Google Play review
- **รวมทุก phase = 25–39 dev-days > 22** → ใน 30 วันคาดว่าเสร็จ Phase 1–3 และบางส่วนของ 4–5; Phase 6 เริ่มได้แต่น่าจะเลยกรอบ

## 4. ภาพรวม phases และ dependencies

| Phase | ชื่อ | Effort (dev-days) | ช่วงวัน (โดยประมาณ) | ต้องรอ |
|---|---|---|---|---|
| 0 | Baseline / Audit | — | เสร็จ 2026-10-19 | — |
| **1** | **Safety rails + Account deletion pre-commit (CP-1)** | 2–4 | วัน 1–4 | G0.1 (ผู้ใช้แยก env) |
| 2 | Payment & entitlement reliability | 4–6 | วัน 5–10 | Phase 1, decision entitlement model, Stripe test |
| 3 | Financial correctness + reconciliation suite | 6–9 | วัน 8–18 (ขนานกับ 2 ได้บางส่วน) | Phase 1, decisions FIN-1/2/4 |
| 4 | Security hardening (POS/public) | 4–6 | วัน 15–22 | Phase 1; ต้องแก้ `rizance-pos` ร่วม |
| 5 | Mobile onboarding/daily workflow + Android release validation | 4–6 (+ เวลา Play) | วัน 18–26 | G2 (deletion live), policy check |
| 6 | Business Profile & first AI insights | 5–8 | วัน 24–30+ | Phase 3 |
| 7 | Pilot | ต่อเนื่อง | หลัง G4 + G6 บางส่วน | Phase 2–3 |

```
P1 ──┬─> P2 ──────────────┐
     ├─> P3 ──────────────┼─> P6 ─> P7 (Pilot)
     ├─> P4 (+rizance-pos)│
     └─> G2 deploy ─> P5 ─┘
```

---

## 5. Phase 1 — Safety rails + Account deletion pre-commit (**Coding Phase แรก / CP-1**)

**ทำไมเป็นอันดับแรก:** SEC-1 (P0) อยู่ในโค้ดที่กำลังจะ commit · ทุก phase ถัดไปต้องรัน DB tests จำนวนมาก แต่ตอนนี้ app/test 2 ตัวเขียน Production ได้ (OPS-1/2) · deletion เป็น blocker ของ Android (MOB-1)

### Scope

| # | งาน | Finding |
|---|---|---|
| 1.1 | Manifest เฉพาะ object ของเจ้าของ: ตอน collect รับเฉพาะ key ที่ขึ้นต้นด้วย `${uid}/` (product/combo image), `brand/${uid}/`, `voucher/${uid}/`, `shop-qr/${uid}/`; order slip `${orderToken}/` และ chat image `chat/${orderId}/` ต้องเป็น token/id ของ `pos_orders` ที่ `user_id = uid` · URL ที่ไม่ผ่าน → นับเป็น `rejected` (ไม่ลบ) | SEC-1/DEL-1 |
| 1.2 | Cron cleanup ตรวจซ้ำความเป็นเจ้าของด้วย `account_deletion_requests.user_id` ก่อน `deleteObject` (defence-in-depth; entry ไม่ผ่าน → ไม่ลบ + บันทึกเหตุผล) | SEC-1 |
| 1.3 | App runtime guard: `lib/pg-config.ts` ปฏิเสธ connection ไป production ref เมื่อ `process.env.VERCEL !== "1"` (ใช้รายการ ref เดียวกับ `scripts/pg-config.mjs` / `PROD_DB_REFS`) · **ไม่มี override ผ่าน `ALLOW_PROD_DB` สำหรับ app runtime** | OPS-1 |
| 1.4 | `test-shop-transfer-journal.ts`, `test-shop-capital-journal.ts` ใช้ A3 guard (localhost + ชื่อมี "test" + PG17) และเลิกโหลด `.env.local` เป็นแหล่ง DB | OPS-2 |
| 1.5 | Static gate `scripts/check-test-db-guards.mjs` (pure): ล้มถ้า script ที่อยู่ใน `package.json` `test:*` สร้าง `pg.Client/Pool` โดยไม่ผ่าน guard · เพิ่ม `test:db-guards` | OPS-2/OPS-5 |
| 1.6 | Kill-switch `ACCOUNT_DELETION_ENABLED` (env): ปิดแล้ว endpoint ลบคืน 503 พร้อมข้อความ, หน้า `/delete-account` แสดงช่องทางอีเมลแทน | G2.4 |
| 1.7 | Cron schedule ใน repo (`vercel.json` `crons` → `/api/cron/account-deletion-storage`) · ต้องให้ผู้ใช้ตั้ง `CRON_SECRET` บน Vercel เอง | DEL-2/OPS-9 |
| 1.8 | รัน G1 ครบ แล้ว **เสนอ commit (ไม่ push/deploy)** เพื่อให้ผู้ใช้อนุมัติ | G1 |

### Non-scope

Payments, financial fixes, การ apply 0099/0101 ใน Production, deploy, Supabase `auth.*` rows, retention periods, การเลิกรับ URL อิสระใน `shopQrUrl`/`heroImageUrl`/`logoUrl` (ย้ายไป Phase 4), การแก้ `.env.local` (งานผู้ใช้), migration ใหม่ (ไม่มี)

### ไฟล์/โมดูลที่คาดว่าจะแตะ

`lib/account-deletion-queries.ts`, `lib/account-deletion.ts`, `app/api/cron/account-deletion-storage/route.ts`, `app/api/account/deletion/route.ts` (+ `precheck`), `app/delete-account/page.tsx`, `lib/pg-config.ts`, `scripts/test-shop-transfer-journal.ts`, `scripts/test-shop-capital-journal.ts`, `scripts/test-account-deletion-foundation.ts`, `scripts/test-account-deletion-flow.ts`, `scripts/test-account-deletion-flow-db.ts`, `scripts/check-test-db-guards.mjs` (ใหม่), `vercel.json` (ใหม่), `package.json` (scripts เท่านั้น)

### Acceptance criteria

1. **SEC-1:** test DB: user A ตั้ง `shop_qr_url`/`design_config.heroImageUrl`/`brand_logo_url`/product `image_url` ชี้ key ของ user B → manifest ของ A **ไม่มี** key ของ B, `rejected` ≥ จำนวนที่ปลอม, object ของ B ยังอยู่ (ตรวจผ่าน fake storage ใน test) · key ของ A เองยังถูกลบครบทุกชนิด (product, combo, brand, voucher, shop-qr, order slip, chat image)
2. **Cleanup re-validation:** manifest ที่ถูกแก้ด้วยมือให้มี key ของคนอื่น → cron ไม่ลบและบันทึกเป็น failed/rejected พร้อมเหตุผล
3. **Runtime guard:** pure test: `pgPoolOptions`/guard กับ production ref + `VERCEL` ไม่ตั้ง → throw ข้อความชัดเจน · `VERCEL=1` → ผ่าน · localhost → ผ่าน · `ALLOW_PROD_DB=1` **ไม่** ปลด guard ของ app runtime
4. **OPS-2:** สอง journal tests ปฏิเสธ DATABASE_URL ที่ไม่ใช่ localhost/test DB ก่อนเปิด connection
5. **Gate script:** `test:db-guards` ผ่านบน repo หลังแก้ และล้มเมื่อจำลองไฟล์ที่ไม่มี guard (unit case ในตัว script)
6. **Kill-switch:** ปิด → `POST /api/account/deletion` = 503 (pure test ระดับ handler/flow) · เปิด → พฤติกรรมเดิมทุก test ผ่าน
7. **Regression:** `tsc --noEmit` ผ่าน · pure suites ทั้งหมดใน §7 ของ audit ผ่าน · A3 DB suites (`account-deletion`, `account-deletion-flow-db`, `pos-handoff-db`) ผ่านบน PG17 from zero · Windows `next build` ผ่าน (หลังผู้ใช้แยก env ตาม G0.1) · `git diff --check` สะอาด
8. ไม่มี migration ใหม่ · ไม่มีการแตะ Production DB/Storage · ไม่มี dependency ใหม่

### Verification

```
# sandbox / Windows (ไม่มี DATABASE_URL ใน shell)
npx tsc --noEmit --incremental false
node scripts/check-test-db-guards.mjs
npx tsx scripts/test-account-deletion-flow.ts      # + pure suites อื่น
# Windows + local PG17 (A3_DATABASE_URL ชี้ localhost test DB)
npm run test:account-deletion
npm run test:account-deletion-flow-db
npm run test:pos-handoff-db
npm run build
git diff --check
```

### Migration / data implications

ไม่มี migration ใหม่ · 0101 ยังเป็นไฟล์เดิมรอรีวิว · ไม่มีผลกับข้อมูล Production (ยังไม่ deploy)

### Rollback / recovery

ทุกอย่างอยู่ใน working tree/commit local → ย้อนด้วย git ตามที่ผู้ใช้ตัดสิน · หลัง deploy (นอก CP-1): ปิดด้วย `ACCOUNT_DELETION_ENABLED` + Vercel instant rollback

### Effort

2–4 dev-days (1.1–1.2: 1–1.5 · 1.3–1.5: 0.5–1 · 1.6–1.7: 0.5 · gates/รีวิว: 0.5–1)

### หลัง CP-1 (งานของผู้ใช้ — G2)

รีวิว/apply 0099 → 0101 ใน Production ด้วยมือ · ตั้ง `CRON_SECRET` + `ACCOUNT_DELETION_ENABLED` · deploy · runtime checks แบบไม่เขียนข้อมูล

---

## 6. Phase 2 — Payment & entitlement reliability

**Scope:** PAY-2 (บล็อก checkout ทับ subscription active หรือ entitlement แยก + Stripe Billing Portal), PAY-4 (expiry = `current_period_end` + grace ทั้ง checkout และ `invoice.payment_succeeded`), PAY-3 (match ด้วย subscription id, ตาราง dedup event, unique `stripe_session_id`), PAY-10 (`livemode` check), POS-3 (grace period ระหว่างขาย + contract test plans ↔ `POS_ALLOWED_PLANS`), PAY-1/PAY-6 (Omise: ปิด `/subscribe` + webhook หรือย้ายเข้า entitlement เดียว — ตามการตัดสินใจ), PAY-5 + AI-4 (quota bypass: booth scope ตามแพ็ก, `/api/ai/scan-slip` หัก quota/rate limit)
**Non-scope:** เปลี่ยนราคา/แพ็ก, Play Billing, refunds อัตโนมัติ (PAY-8 เก็บ backlog)
**ไฟล์:** `app/api/webhooks/stripe/route.ts`, `app/api/checkout/route.ts`, `lib/subscription-plan.ts`, `lib/pos-auth.ts`, `lib/pos-config.ts`, `lib/token-budget.ts`, `app/api/ai/scan-slip/route.ts`, `components/profile/SubscriptionProfileSection.tsx`, Omise routes (`lib/payment.ts`, `lib/subscription.ts`, `/subscribe`)
**Migration/data:** (ร่าง ต้องรีวิว) ตาราง `stripe_webhook_events` (dedup) · unique index `stripe_payments.stripe_session_id` (ต้องตรวจซ้ำก่อนด้วย read-only count) · อาจเพิ่มคอลัมน์ period end · **ข้อมูลเดิม:** ผู้ใช้รัน read-only query หาบัญชีที่มี Stripe subscription active แต่ `stripe_subscription_id` เป็น NULL หรือ plan = event_pass → แก้ทีละรายผ่าน Stripe dashboard (ตัดสินใจคืนเงิน/ยกเลิกโดยผู้ใช้)
**Acceptance:** fixture tests (test mode, ไม่เรียก Stripe จริงใน CI): checkout ซ้ำถูกบล็อก/แยก entitlement; expiry ตรง period end; replay event เดิมไม่เปลี่ยนสถานะ; `subscription.deleted` ของ sub เก่าไม่ล้างแพ็กปัจจุบัน; event livemode ไม่ตรง env ถูกปฏิเสธ; POS ปิดบิลได้ระหว่าง grace; scan-slip หัก quota
**Verification:** pure + A3 DB tests · Stripe CLI test mode (เครื่องผู้ใช้, test key เท่านั้น)
**Rollback:** โค้ด → Vercel rollback · ตาราง dedup additive · unique index ถอดได้
**Effort:** 4–6 dev-days

## 7. Phase 3 — Financial correctness + reconciliation suite

**Scope (ลำดับภายใน):**
1. Harness: reconciliation suite บน PG17 (A3 guard) — characterization tests T1–T21 (`rizance-financial-reconciliation.md` §7) บันทึก "ผลปัจจุบัน" ก่อนแก้
2. Integrity (ไม่ต้องรอ decision): FIN-3/ARC-1 (409 แถวที่ผูกบิล/ใบซื้อ/repayment + ซ่อนปุ่ม), FIN-5 (บล็อกลบสมาชิกที่มี ledger), FIN-7 (booth-open guard), AI-1 (confirm-receipt atomic `WHERE status='pending'` + lock), AI-2 + POS-1 (idempotency key), FIN-9 + AI-8 (validation วันที่/จำนวน/ทศนิยม parity กับ manual), FIN-19, FIN-22, AI-3 (สแกนให้เลือก income/expense)
3. Correctness (หลัง decision): FIN-1 (repayment ไม่เข้า P&L), FIN-2 (เงินตั้งต้น + data repair), FIN-6 (payment method บูธ end-to-end), FIN-4 + FIN-10 (นิยาม on-hand + ป้าย), FIN-11/12/13/14
**Non-scope:** inventory/COGS ledger เต็มรูป (ไม่ทำ ERP), รายงานบน journal (FIN-17 backlog), multi-branch, เปลี่ยนนิยามโดยไม่มี decision
**ไฟล์หลัก:** `lib/queries.ts`, `lib/shop-on-hand.ts`, `lib/creditor-repayment-queries.ts`, `lib/booth-creditor-repayment-queries.ts`, `lib/booth-queries.ts`, `lib/booth-cash-on-hand.ts`, `lib/shop-member-queries.ts`, `lib/pos-close-bill-queries.ts`, `lib/pos-validation.ts`, `components/EntryList.tsx`, `components/shop/CreateShopForm.tsx`, `app/api/chat/**/confirm-receipt`, `components/chat/ChatView.tsx`, Today/Stats components
**Migration/data:** (ร่าง) idempotency columns + unique index (`chat_messages`, `pos_bills`) · คอลัมน์ระบุแหล่งที่มาของ expense (เช่น repayment) · data repair แยกไฟล์: แถว "ยอดยกมา" (FIN-2) และ repayment เดิม (FIN-1) — ทุกไฟล์มี dry-run count, pre/post check, rollback · ข้อมูลบูธเดิม (FIN-6) คงเป็น cash
**Acceptance:** T1–T21 ผ่านตาม "Expected (หลังแก้)" · T1 และ T5 ต้องเหมือนเดิม · ไม่มี metric ใดเปลี่ยนนิยามโดยไม่มี decision ที่บันทึกไว้
**Rollback:** โค้ด → rollback · constraint ใหม่ถอดได้ · data repair ต้องมี snapshot ตารางที่กระทบก่อน apply
**Effort:** 6–9 dev-days

## 8. Phase 4 — Security hardening (POS/public)

**Scope:** SEC-2 (ไม่คืน member token จากเบอร์ที่ไม่ยืนยัน, ไม่เขียนทับชื่อ), SEC-3 (POS-scoped token `scope:"pos"` + manager unlock สำหรับ void/payroll/export/wipe/settings/clear-all-data/subscription cancel), SEC-4 (`users.session_version` ใน JWT + bump ตอน logout-all/deletion), SEC-5 (handoff nonce cookie หรือ POST confirm), SEC-6 (slip key สุ่ม, validate ก่อน upload, private bucket + signed URL, ตัด payload rider), SEC-7 (Origin/Sec-Fetch-Site check สำหรับ unsafe methods + บังคับ `application/json` + reauth สำหรับ clear-all-data), SEC-10, SEC-11, SEC-12, SEC-1 root cause (รับเฉพาะ URL/key จาก upload ของ server)
**SEC-8 (RLS):** เริ่มจาก investigation (ผู้ใช้ตรวจ Data API/roles ใน dashboard) → ถ้าเปิดอยู่: migration RLS deny-all/revoke ที่รีวิวแล้ว
**ต้องแก้ร่วม `rizance-pos`:** handoff/scoped token, manager unlock UX
**Migration/data:** `users.session_version` (additive) · ย้าย slip bucket เป็น private ต้องมีแผนย้าย URL เดิม
**Acceptance:** isolation matrix (audit §5.C) กลายเป็น test อัตโนมัติสำหรับแถวที่แก้ · POS token ใช้กับ `/api/*` นอก `/api/pos/*` ไม่ได้ · ลบบัญชีแล้ว session บนทุก host ใช้ไม่ได้
**Effort:** 4–6 dev-days

## 9. Phase 5 — Mobile onboarding & daily workflow + Android release validation

**Scope:** G2 deploy (ผู้ใช้), MOB-2 (ถอด location/notifications + rebuild + bump versionCode), MOB-5 (`rizance.app`), MOB-7 (Android project เข้า VCS ไม่รวม keystore + backup), MOB-8 (`start_url` → `/app`), ตรวจ Play policy จากเอกสารทางการพร้อมวันที่ (deletion, Data safety, target API, billing — MOB-3), ร่าง Data safety, Internal testing upload, Device verification (`pm get-app-links`) · Daily workflow: onboarding เงินตั้งต้นตาม decision FIN-2, ป้าย Today/Stats ตาม FIN-10, AI confirm-before-write UX (AI-3), เตือนเมื่อบันทึกยอดขายซ้ำกับ POS (FIN-16/AI-9)
**Non-scope:** offline mode (ไม่มี persistence/sync — ห้ามอ้าง), push สำหรับ profit app, รับประกันวันอนุมัติ Play
**Acceptance:** G5 ครบ · Device verified บันทึกรุ่นเครื่อง/Android version/วันที่
**Effort:** 4–6 dev-days + เวลารอ Play

## 10. Phase 6 — Business Profile & first AI insights

**ลำดับบังคับ:** reliable recording (Phase 3) → Business Profile/DNA → deterministic financial tools → insights/Profit Guardian → Business Memory with provenance
**Scope ใน 30 วัน (ถ้าถึง):** Business Profile (ประเภทร้าน, ช่องทางขาย, cutoff, เป้าหมาย food cost/ค่าแรง — ใช้คอลัมน์ที่มีก่อน), deterministic tools ที่เรียก query เดิม (period summary, category breakdown, on-hand, break-even, menu cost, gross profit จาก POS line cost), insight แบบ rule-based 2–3 ตัว (รายจ่ายหมวดพุ่งเทียบค่าเฉลี่ย 4 สัปดาห์, food cost % เกินเป้า, เงินสดคงเหลือต่ำ) · **LLM ไม่คำนวณตัวเลข** — ตัวเลขมาจาก tool result และ render ด้วย template · Thai eval set ≥ 50 เคส รันแบบ offline (fixtures/mocked model) **ไม่เรียก paid API ใน CI** · AI-5/AI-10 (timeout, maxRetries, model config, quota refund เมื่อ error)
**Non-scope:** Business Memory (หลัง 30 วัน), multi-turn agent, การตัดสินใจอัตโนมัติแทนเจ้าของร้าน
**Migration:** ตาราง business profile (additive, ต้องรีวิว)
**Effort:** 5–8 dev-days (น่าจะเลยกรอบ 30 วัน)

## 11. Phase 7 — Pilot

ร้าน 1–3 ร้าน หลัง G4 และ G6.2–G6.4 · script reconciliation แบบ read-only รายสัปดาห์ (ผู้ใช้รัน) · เก็บ feedback ว่า "รู้ตัวเลขสำคัญได้ทุกวัน" จริงไหม

## 12. Decisions ที่ต้องได้ก่อนเริ่มแต่ละ phase

| Phase | Decision |
|---|---|
| 1 | ยืนยัน kill-switch default (แนะนำ: ปิดจนกว่า G2 เสร็จ) · ผู้ใช้แยก env local (G0.1) |
| 2 | Entitlement model (แพ็กซ้อนได้ไหม) · Omise ปิดหรือย้าย · grace period กี่วัน · วิธีจัดการบัญชีที่ได้รับผลกระทบจาก PAY-2 |
| 3 | นิยาม on-hand (FIN-4) · ป้าย "กำไร" · วิธีเก็บเงินตั้งต้น (FIN-2) · repayment ใน P&L (FIN-1) · โมเดล withdrawable (FIN-15) |
| 4 | ยอมให้ POS ทำอะไรได้โดยไม่ต้อง PIN · นโยบาย loyalty verification (OTP?) |
| 5 | Stripe ในแอป Android (หลังตรวจ policy) · Data safety declarations |
| D (ต่อเนื่อง) | Retention periods · นโยบาย voucher/แต้มลูกค้าเมื่อร้านลบบัญชี · ช่องทาง/ SOP ลบบัญชีทางอีเมล · Supabase `auth.*` rows |

## 13. Backlog (ยังไม่จัดเข้า 30 วัน)

PAY-7/8/9/11/12 · FIN-17 (journal) · FIN-18 (float ใน report) · FIN-20/21 · AI-9/11/12 · SEC-9/14 · ARC-2 (ledger reconciliation ของ migrations), ARC-4 (README/DEPLOY), ARC-5 (ย้ายเอกสารนอก git เข้า repo), ARC-7/8 · OPS-4/5/7/8/10–13 · POS-5/6 · CI ขั้นต่ำ (`rizance-release-gates.md` §3 — แนะนำทำทันทีหลัง CP-1 ถ้าอนุมัติเพิ่ม `tsx` devDependency)
