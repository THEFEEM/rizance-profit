# RIZANCE — Current State Audit (Read-only)

> เอกสาร Audit รอบ Planning ก่อนเริ่ม Coding · ไม่มีการแก้ application code, schema หรือ migrations ในรอบนี้
> เอกสารคู่กัน: [`rizance-financial-reconciliation.md`](./rizance-financial-reconciliation.md) · [`rizance-release-gates.md`](./rizance-release-gates.md) · [`../roadmap/rizance-next-development-plan.md`](../roadmap/rizance-next-development-plan.md)

## 0. Metadata

| รายการ | ค่า |
|---|---|
| วันที่ Audit | 2026-10-19 (Asia/Bangkok) |
| โหมด | Read-only · ไม่ pull/merge/rebase/commit/push/deploy · ไม่แตะ Production DB/Storage · ไม่เปิดเผย secrets |
| Repo หลัก | `rizance-profit` — https://github.com/THEFEEM/rizance-profit.git |
| Branch / HEAD | `main` @ `01260db56f083c7cc89bf3b7f26fc3480575943b` |
| เทียบ GitHub | `git ls-remote origin` → `refs/heads/main` = `01260db…` **ตรงกับ local HEAD** (ไม่ได้ fetch เข้า working tree) |
| Local changes (uncommitted) | งาน A-3.4 Account deletion + E1–E4: **11 tracked files modified (+191 −14)** และ **11 untracked paths** (รายการใน §0.1) |
| Stash | `stash@{0}: On main: phase1-label WIP` (ไม่ได้แตะ) |
| Local branches อื่น | มี feature branches เก่าหลายตัว บางตัว ahead of origin 1 commit (ไม่ได้แตะ) |
| `rizance-pos` | `main` @ `89b0262` · working tree clean · remote **Unverified** (`git ls-remote` ต้อง auth — repo private) · cached `origin/main` = `89b0262` |
| `rizance-landing` | `main` @ `823619b` · clean · remote **Unverified** (private) |
| `rizance-android` | **ไม่ใช่ git repo** · มี keystore + AAB/APK v7 ในโฟลเดอร์ |
| `C:\Rizance` | ไม่ใช่ git repo (workspace รวม) |

### 0.1 Local uncommitted work (ต้องรักษาไว้)

```
 M app/privacy/page.tsx                     ?? app/(app)/profile/delete/
 M app/terms/page.tsx                       ?? app/api/account/
 M components/profile/ProfilePageContent.tsx ?? app/api/cron/
 M lib/account-deletion-queries.ts          ?? app/delete-account/
 M lib/account-deletion.ts                  ?? components/profile/DeleteAccountFlow.tsx
 M lib/session.ts                           ?? db/migrations/0101_payment_ledger_archive.sql
 M middleware.ts                            ?? lib/account-deletion-flow.ts
 M package.json                             ?? lib/account-deletion-stripe.ts
 M scripts/test-account-deletion-foundation.ts ?? lib/cron-auth.ts
 M scripts/test-app-entry.ts                ?? scripts/test-account-deletion-flow-db.ts
 M scripts/test-twa-foundation.ts           ?? scripts/test-account-deletion-flow.ts
```

สรุป: **Local = GitHub main + งาน A-3.4/E1–E4 ที่ยังไม่ commit** (ไม่มี commit local ที่ยังไม่ push บน `main`)

## 1. Scope

**อ่านแล้ว:** `AGENTS.md`, `CLAUDE.md` (import AGENTS.md), `README.md`, `DEPLOY.md`, `docs/*.md`, `package.json`, `scripts/pg-config.mjs`, `lib/pg-config.ts`, `lib/db.ts`, `middleware.ts`, `lib/session.ts`, `lib/jwt.ts`, route handlers ใน `app/api/**` (ทุกตัวสำหรับ auth check; เชิงลึกสำหรับ ledger, POS, chat, payments, account), `lib/*-queries.ts` ที่เกี่ยวกับเงิน, `db/schema.sql` + `db/migrations/0001–0101`, `public/sw.js`, `public/manifest.json`, assetlinks route, `rizance-android/twa-manifest.json` + `app/build.gradle` (ไม่เปิด keystore, ไม่พิมพ์รหัสผ่าน/fingerprint), `rizance-pos` (เฉพาะ integration: `lib/api.ts`, `next.config.ts`, git log), เอกสาร audit นอก git ใน `C:\Rizance` บางฉบับ (อ้างอิงเป็นหลักฐานรอง)
**อ่านเฉพาะชื่อ key:** `.env.local` (จัดประเภทค่าโดยไม่พิมพ์ค่า)
**ไม่ได้อ่าน/ไม่ได้ทำ:** ค่า secrets, Production DB/Storage, Vercel dashboard (env, cron, logs), Supabase dashboard (Data API, bucket policy, DB roles), Stripe/Omise dashboard, Play Console, อุปกรณ์ Android จริง, `rizance-landing` เชิงลึก, UI runtime ทุกหน้า

## 2. Executive summary

1. **โค้ดบน GitHub = local HEAD** · งาน Account deletion (A-3.4 + E1–E4) อยู่ใน working tree เท่านั้น — Production ยังไม่มี endpoint/UI ลบบัญชี
2. **P0 ในงานที่ยังไม่ commit (SEC-1):** manifest การลบไฟล์ของ Account deletion สร้างจาก URL ที่ผู้ใช้ตั้งเองได้ (`shopQrUrl`, voucher `heroImageUrl` ฯลฯ) และไม่ตรวจว่า object key เป็นของผู้ใช้ → ผู้ใช้ A ลบไฟล์ของร้าน B ได้ด้วย service-role key · **ต้องแก้ก่อน commit A-3.4**
3. **P0 ใน Production (PAY-2):** สถานะสมาชิกเก็บช่องเดียวใน `users`; ซื้อแพ็กที่สองทับแพ็กแรก (เช่น Event Pass ทับ Business) → `stripe_subscription_id` ถูกตั้งเป็น NULL ทั้งที่ subscription เดิมยังตัดเงิน และยกเลิกจากในแอปไม่ได้
4. **P1 ใน Production (PAY-4 + POS-3):** วันหมดอายุคำนวณจาก "เวลาที่ประมวลผล webhook + 30 วัน" ไม่ใช่ `current_period_end` → ผู้จ่ายเงินรายเดือนหมดสิทธิ์ก่อนรอบตัดเงินในเดือน 31 วัน และ POS ถูกล็อก (`closePosBill` ตรวจแพ็ก)
5. **ตัวเลขการเงินผิดในโฟลว์ปกติ (P1):** จ่ายคืนเจ้าหนี้ถูกนับเป็นค่าใช้จ่ายซ้ำ (FIN-1), เงินตั้งต้นร้านถูกบันทึกเป็นรายรับ (FIN-2), ลบรายรับที่มาจาก POS ได้ทำให้ ledger กับบิลไม่ตรงกัน (FIN-3/ARC-1), "เงินสดในร้าน" ไม่รวมเงินลงทุน (FIN-4), รายจ่ายบูธทุกช่องทางถูกเก็บเป็นเงินสด (FIN-6)
6. **Worked example (ซื้อของ 5,000 / ขาย 3,000 / COGS 1,200):** ระบบแสดง "กำไร" = **−2,000** (เป็นตัวเลข cash-basis ที่ถูกต้องในฐานะกระแสเงินสด แต่ติดป้าย "กำไร") · กำไรขั้นต้น 1,800 ปรากฏเฉพาะใน POS CSV export · ไม่มีมูลค่าสินค้าคงเหลือ 3,800 เป็นตัวเงินที่ใดเลย
7. **Production-safety (P1):** `.env.local` ชี้ **Production DB** และ **Stripe LIVE key** · `lib/db.ts`/`lib/pg-config.ts` ไม่มี production guard → `npm run dev` และ HTTP tests เขียนลง Production · test 2 ตัว (`test-shop-transfer-journal.ts`, `test-shop-capital-journal.ts`) INSERT ลง DB โดยไม่มี guard
8. **Isolation:** ไม่พบ route-level cross-tenant IDOR ใน 231 handlers (ทุก query ผูก `user_id` จาก session) · ปัญหาอยู่ที่ระดับ capability: เบอร์โทรเพียงพอจะได้ member card token ของลูกค้า (SEC-2), อุปกรณ์ POS ถือ owner session เต็มสิทธิ์ (SEC-3), session revoke ไม่ได้ (SEC-4), ไม่มี RLS (SEC-8)
9. **AI Rizq:** บันทึกรายการทันทีโดยไม่ยืนยัน, ไม่มี idempotency, confirm-receipt กดซ้ำได้รายการซ้ำ, สแกนทุกใบเป็น "expense", มี endpoint `/api/ai/scan-slip` เรียก OpenAI โดยไม่หัก quota
10. **Mobile:** PWA ไม่มี offline (SW เป็น passthrough) · TWA config ครบระดับ Source configured แต่ **Device/Play verification = Unverified** · release build ขอสิทธิ์ location + notifications ที่เว็บไม่ได้ใช้ (MOB-2) · หน้าลบบัญชีสาธารณะยังไม่ deploy (MOB-1)
11. **Ops:** ไม่มี CI, ไม่มี error monitoring, ไม่มี `vercel.json` (cron ของ deletion ไม่ถูก schedule ใน repo), `db:migrate` ใช้กับ Production ไม่ได้แต่ README/DEPLOY ยังแนะนำ

### Top 5 ปัญหา (เรียงตามความเสี่ยงต่อข้อมูล/เงิน/การใช้งานจริง)

| # | ID | Sev | สรุป | หลักฐานหลัก |
|---|---|---|---|---|
| 1 | SEC-1 | P0 (uncommitted) | Account deletion ลบไฟล์ข้าม tenant ได้ | `lib/account-deletion-queries.ts:108-124,150-161` · `lib/account-deletion.ts:106-113` · `app/api/pos/settings/route.ts:49` · `lib/supabase-storage.ts:87-92` |
| 2 | PAY-2 / PAY-4 / PAY-3 | P0 / P1 / P1 | สถานะสมาชิกช่องเดียว + หมดอายุจากเวลาประมวลผล + จับคู่ webhook ด้วย customer | `app/api/webhooks/stripe/route.ts` (checkout.session.completed / invoice.payment_succeeded / customer.subscription.deleted) · `lib/subscription-plan.ts:59-64` |
| 3 | FIN-1 / FIN-2 / FIN-3 | P1 | ตัวเลขกำไร/รายรับผิดในโฟลว์ปกติ และ ledger ร้านกับ POS แยกทางกันได้ | `lib/creditor-repayment-queries.ts:190-198` · `components/shop/CreateShopForm.tsx:114-129` · `components/EntryList.tsx:200` + `lib/queries.ts:287-293` |
| 4 | OPS-1 / OPS-2 | P1 | Local dev/test เขียน Production DB + Stripe LIVE | `lib/db.ts:13-19` · `scripts/test-shop-transfer-journal.ts:17,49` · `scripts/test-shop-capital-journal.ts:17,49` |
| 5 | SEC-2 / SEC-3 | P1 | เบอร์โทร → member token ลูกค้า · POS device = owner session เต็มสิทธิ์ | `lib/pos-feedback-queries.ts:166-177,255` · `lib/pos-auth.ts:25` · `app/api/pos/handoff/accept/route.ts:54-56` |

## 3. นิยาม Severity และ Status

| Severity | นิยาม |
|---|---|
| **P0** | ข้อมูลเสีย/สูญหาย, การเข้าถึงหรือแก้ไขข้อมูลข้าม tenant, เรียกเก็บเงินผิด, หรือบล็อก release gate ที่ตั้งไว้ — ต้องแก้ก่อน release/commit โค้ดส่วนนั้น |
| **P1** | ตัวเลขผิดหรือฟีเจอร์ใช้ไม่ได้ในโฟลว์ที่ใช้บ่อย, ความเสี่ยง security/billing สูง, ความเสี่ยงเขียน Production โดยไม่ตั้งใจ — แก้ภายในแผน 30 วัน |
| **P2** | Edge case, ป้ายกำกับทำให้เข้าใจผิด, ช่องโหว่ defence-in-depth, ช่องว่าง ops |
| **P3** | Hygiene / ความสะอาดของโค้ดและเอกสาร |

| Status | นิยาม |
|---|---|
| **Confirmed** | อ่านเส้นทางโค้ดครบจากต้นถึงปลาย มี file:line อ้างอิง (ระดับโค้ด — **ไม่ได้ execute exploit หรือ runtime test**) |
| **Suspected** | มีหลักฐานบางส่วน ต้องมี test หรือข้อมูลเพิ่มเพื่อยืนยัน |
| **Unverified** | ต้องการหลักฐาน runtime / Production / dashboard / เอกสารทางการ ที่รอบนี้เข้าไม่ถึง |

Finding ที่ lead ตรวจซ้ำด้วยตนเองในรอบนี้ (spot-check โค้ดจริง): SEC-1, SEC-2, FIN-1, FIN-2, FIN-3, FIN-4, PAY-2, PAY-3, PAY-4, OPS-1, OPS-2 — ที่เหลือมาจาก sub-audit แบบ read-only พร้อม file:line

## 4. Architecture & Module inventory (Audit A)

### 4.1 Stack & counts

- Next.js **16.2.7** (App Router) · React 19.2.4 · TypeScript strict · raw `pg` → Supabase Postgres 17 · Vercel · Tailwind 4 · package version **2.3.0**
- Payments: `stripe ^22.3` (ใช้งานจริง) · `omise ^1.1` (legacy) · AI: `openai ^6.45` (`gpt-4.1-mini`) · `@google/generative-ai` (ไม่ได้ใช้)
- API route files: **227 (HEAD) / 231 (working tree)** · pages 50 / 53 · `lib/` 151 / 154 · migrations **0001–0100 (HEAD), 0101 (untracked)** ต่อเนื่องไม่ซ้ำ
- ไม่มี `.github/workflows`, ไม่มี `vercel.json`

### 4.2 Module status

| Module | Status | หลักฐาน |
|---|---|---|
| Shop: รายรับ/รายจ่าย/สรุป/หมวด | Implemented | `app/api/{income,expense,summary/*,transfer}`, `lib/queries.ts` |
| Overheads / recipes / menu cost / break-even | Implemented | `app/(app)/pricing/*`, `lib/pricing-queries.ts`, `lib/break-even.ts` |
| Stock / ingredients / production | Implemented (UI อยู่ใน POS app) | `/api/pos/{stock,ingredients,production}`, migrations 0052/0085/0089 |
| Booth (event, partners/split, close) | Implemented | `app/api/booths/[id]/*`, `lib/booth-*.ts` |
| POS integration | Implemented | 103 `/api/pos/*` + 28 `/api/public/*` routes · SSO handoff `lib/pos-handoff.ts` (migration 0100) · close-bill → shop income `lib/pos-close-bill-queries.ts:784-802` |
| AI Rizq chat + scan | Implemented (OpenAI) | `app/api/chat/*`, `app/api/booth/*/chat/*`, `app/api/personal/chat/*`, `app/api/ai/scan-slip` |
| Personal mode | Legacy (hidden; ผู้ใช้เดิมที่มีข้อมูลยังเข้าได้) | `lib/feature-flags.ts:16`, `lib/mode-access.ts:21-74` guard ครบ 13 routes |
| Organization/Project mode | Legacy (pattern เดียวกัน) | `lib/feature-flags.ts:19`, `lib/mode-access.ts:35-41` guard ครบ 9 routes |
| Partners section | Implemented (`SHOW_PARTNERS_SECTION=true`) | `lib/feature-flags.ts:10`, `shop_members` |
| Capital withdrawal | Hidden (UI only) | flag false `lib/feature-flags.ts:13`; แต่ `/api/shop/{capital,profit-withdrawal}` ไม่เช็ก flag (ARC-7) |
| Subscription Stripe | Implemented | `app/api/checkout`, `app/api/webhooks/stripe` |
| Subscription Omise | Legacy (orphan แต่ยัง live) | `/subscribe` ไม่มีลิงก์เข้า แต่เข้าถึงด้วย URL ได้ · webhook ยัง live |
| Web push | POS เท่านั้น | profit `public/sw.js` ไม่มี push handler |
| HR / Manager duty / Cash closing | Implemented (UI ใน POS app) | `/api/pos/hr/*` (21 routes), migrations 0077–0092 |
| Account deletion | **Partial** | HEAD: foundation (`96740c2`: 0099 + engine) · endpoint/UI/cron/public page = untracked |
| Admin role | ไม่มี | ops ผ่าน `db/checks/*.sql` และ scripts |

### 4.3 Tenancy (ความหมายของ `user_id`)

- **1 แถว `users` = 1 tenant = 1 ร้าน** (`db/schema.sql:9` "one owner == one shop in the MVP") · 1 บัญชีมีหลายบูธ/โปรเจกต์ได้ แต่มีร้านเดียว
- ทุกตารางธุรกรรมผูก `user_id` (`ON DELETE CASCADE`) รวม `pos_*` และ HR
- `branches` มีแล้ว (0077) แต่มีแค่ HR และ vouchers ที่อ้าง `branch_id` · ตาราง sales/ledger **ไม่มี branch** → P&L รายสาขาทำไม่ได้ในปัจจุบัน
  - หมายเหตุ: หลักการ "ทุกตารางธุรกรรมมี branch_id" ของทีม **ยังไม่สะท้อนใน schema ปัจจุบัน** — เป็นช่องว่างที่ต้องออกแบบภายหลัง (ไม่เสนอ schema ในรอบนี้)
- พนักงาน/ผู้จัดการ/หุ้นส่วน **ไม่มีบัญชีล็อกอิน** — เป็น records ใต้ owner (`shop_members`, `booth_members`, `pos_partners`, `employees` ใช้ hashed link token) · "manager mode" = PIN cookie บน owner session
- `rizance-pos` ไม่มี DB driver — เรียก profit API ด้วย `credentials: "include"` (`rizance-pos/lib/api.ts:405-450`) ใช้ DB/ตารางเดียวกัน
- ข้อจำกัด: ไม่มี co-ownership, ไม่มี per-staff attribution, ไม่มี multi-branch P&L, ลบบัญชี = ลบทั้งธุรกิจรวม token ที่ลูกค้าถือ, POS device ถือ owner JWT 7 วันที่ revoke ไม่ได้

### 4.4 ความถูกต้องของเอกสาร

| เอกสาร | สถานะ |
|---|---|
| `AGENTS.md` / `CLAUDE.md` | ถูกต้อง (production DB guard rule + Next.js docs rule) |
| `README.md` | Stale: MVP 6 ฟีเจอร์, env 2 ตัว (โค้ดใช้ ~25), บอกว่า `db:migrate` = schema.sql, landing `/` (จริง `/home`) |
| `DEPLOY.md` | ผิด: เขียนสำหรับ Neon (จริง Supabase), แนะนำ `db:migrate` และ `smoke.mjs` กับ Production — ขัดกับ AGENTS.md |
| `docs/hr-module-audit.md` | Stale (HR implement แล้ว) |
| `docs/pos-schema-discovery.md` | Stale (~0037) |
| `docs/discount-*` | ก่อน vouchers 0094–0097 |
| เอกสาร audit/runbook ~100 ไฟล์ใน `C:\Rizance` root | **อยู่นอก git** ไม่มี version history (ARC-5) |

## 5. Findings

รูปแบบ: **ID · Severity · Status** — หลักฐาน → ผลกระทบ → วิธีทดสอบ/ทำซ้ำ (ยังไม่ได้รัน) → แนวทางแก้ → สิ่งที่ต้องรักษา

### 5.A Architecture (ARC)

**ARC-1 · P1 · Confirmed** (= FIN-3) ลบรายรับที่มาจาก POS ได้
- หลักฐาน: `components/EntryList.tsx:200` แสดงปุ่มลบทุกแถวที่ไม่ voided (callers `RegularToday.tsx:115`, `ShopEntryForm.tsx:258`, `summary/monthly/page.tsx:98` ไม่ส่ง `readOnly`) → `app/api/income/[id]/route.ts` → `lib/queries.ts:287-293` `DELETE … WHERE id=$1 AND user_id=$2` ไม่ตรวจ POS link · FK `ON DELETE SET NULL` (`0038_pos_core.sql:39`, `0051:21`)
- ผลกระทบ: รายรับร้านลดลงแต่บิล POS ยัง "paid", journal ไม่ถูก reverse, cash closing ยังนับ → ledger แยกทาง
- ทดสอบ: ปิดบิล POS 100 → ลบ income row ที่ note `POS <billNo>` → เทียบ periodSummary กับ POS summary
- แก้: คืน 409 สำหรับ income ที่ผูก `pos_bills`/`pos_bill_payments` (และ stock purchase / repayment) + ซ่อนปุ่ม → ใช้ POS void แทน
- รักษา: soft-void ผ่าน `voidPosBill` ที่ reverse journal อยู่แล้ว

**ARC-2 · P1 · Confirmed (code) / Unverified (prod ledger)** Migration runner ใช้กับ Production ไม่ได้
- หลักฐาน: `scripts/migrate.mjs` รัน `schema.sql` ทุกครั้งนอก transaction · 82/101 migrations มี `BEGIN/COMMIT` ของตัวเอง · ไม่มี advisory lock · เอกสารนอก git (`C:\Rizance\A-3-MIG-3-FINAL-RECONCILIATION.md`) ระบุ prod ledger ไม่ครบ
- ผลกระทบ: ผู้ deploy ใหม่ทำตาม README/DEPLOY แล้วพัง/ทำ schema เพี้ยน · สถานะ 0099–0101 ใน Production = **Unverified**
- แก้: เอกสาร manual-apply process ใน repo, ปิดทาง `db:migrate` กับ prod (guard มีแล้วใน pg-config.mjs แต่ต้องอัปเดตเอกสาร), reconcile ledger ภายหลัง

**ARC-3 · P2 · Confirmed** โมเดล tenant = user เดียว: ไม่มี multi-branch ใน ledger, ไม่มี staff identity → ห้ามโฆษณา multi-user/multi-branch จนกว่าจะออกแบบ
**ARC-4 · P2 · Confirmed** README/DEPLOY stale (ดู §4.4)
**ARC-5 · P2 · Confirmed** หลักฐาน release/runbook อยู่นอก git
**ARC-6 · P2 · Confirmed** ไม่มี CI และไม่มี cron definition ใน repo
**ARC-7 · P3 · Confirmed** Capital API ไม่เช็ก flag · `/subscribe` (Omise) orphan · dependency ไม่ได้ใช้
**ARC-8 · P3 · Confirmed** `db/checks/grant-pos-narong.sql` และ `db/seed/*ninenon*` มีอีเมลลูกค้า committed ใน git (ไม่พิมพ์ในรายงาน) · `scripts/check-user-stripe.mjs:11` ก็มีอีเมลลูกค้า hard-coded (OPS-5)

### 5.B Financial correctness (FIN) — สรุป

รายละเอียดเต็ม (flow, metric dictionary, reconciliation matrix, worked example, test cases) อยู่ใน [`rizance-financial-reconciliation.md`](./rizance-financial-reconciliation.md)

| ID | Sev | Status | สรุป |
|---|---|---|---|
| FIN-1 | P1 | Confirmed | จ่ายคืนเจ้าหนี้ (shop/booth) INSERT expense ใหม่ทั้งที่ advance ถูกนับใน P&L แล้ว → ค่าใช้จ่ายซ้ำ; บูธเงินคงเหลือลดสองครั้ง |
| FIN-2 | P1 | Confirmed | เงินตั้งต้นตอนสร้างร้านถูก POST เป็น `other_income` "ยอดยกมา" → ยอดขาย/กำไร/กำไรที่ถอนได้เกินจริง |
| FIN-3 | P1 | Confirmed | = ARC-1 ลบรายรับ POS / stock purchase / repayment expense ได้ |
| FIN-4 | P1 | Confirmed | `computeShopOnHand` ไม่รวม capital / cash_movements / opening balance → guard ถอนกำไร/จ่ายคืน block ผิด |
| FIN-5 | P1 | Confirmed | ลบ shop member → CASCADE ลบ `profit_withdrawals`/`capital_transactions` → เงินคงเหลือกระโดด, ประวัติหาย |
| FIN-6 | P1 | Confirmed | รายจ่ายบูธทุกเส้นทาง (manual, AI chat, scan, confirm, update-kind) ไม่เก็บ payment_method → เป็น cash ทั้งหมด (รวม AI-6) |
| FIN-7 | P2 | Confirmed | บูธที่ปิดแล้วยังลบ/แก้/จ่ายคืน/confirm receipt ได้ |
| FIN-8 | P2 | Confirmed | สองนิยาม "วัน" (business date cutoff vs calendar) ในเส้นทางต่างกัน |
| FIN-9 | P2 | Confirmed | POS client ตั้ง `entryDate` ได้อิสระ (regex เท่านั้น; วันที่เป็นไปไม่ได้ → 500) |
| FIN-10 | P2 | Confirmed | ป้าย "ยอดขาย"/"กำไร"/การ์ด split ใน Stats ทำให้เข้าใจผิด |
| FIN-11–14 | P2 | Confirmed | ค่าแรงบูธไม่สอดคล้อง, expected cash เพี้ยน, rename สมาชิกบูธทำให้หนี้รีเซ็ต, investment_amount drift จาก capital ledger |
| FIN-15–16 | P2 | Suspected | withdrawable อาจหัก capital ซ้ำ, ไม่มีกันบันทึกยอดขาย POS ซ้ำผ่าน AI/manual |
| FIN-17–22 | P3 | Confirmed/Suspected | journal ไม่ครบ/ไม่ sync, float ใน report, payment method แสดงผิดใน Today list, future-dated entries, booth repayment ไม่ lock, labor cost % timezone (Suspected) |

### 5.C Auth & data isolation (SEC)

**Session model:** `rizance_session` = HS256 JWT มีแค่ `sub`, 7 วัน, HttpOnly, SameSite=Lax, Secure บน Vercel (`lib/jwt.ts:6,17-35`) · middleware ข้าม `/api/*` (ยกเว้นเพิ่ม CORS ให้ `/api/pos/*`, `/api/public/*`) → **ทุก route ต้อง auth เอง** และตรวจแล้วทุก non-public handler เรียก `getUserId`/`getCurrentUser`/`requirePosSession*`/cron/webhook verifier
**Working tree vs HEAD:** `lib/session.ts` เพิ่ม `getCurrentUserFromRequest` (ตรวจว่า user ยังอยู่ใน DB) · `middleware.ts` เพิ่ม `/delete-account` ใน `PUBLIC_PATHS` · `app/api/account/*`, `app/api/cron/*`, `lib/cron-auth.ts` ใหม่

#### Isolation test matrix (ระดับหลักฐานโค้ด — ยังไม่ได้รัน)

| Actor ↓ / Resource → | Shop entries | Booth | POS bills | Chat cards | Uploads/Storage | Loyalty member | Subscription | Account deletion |
|---|---|---|---|---|---|---|---|---|
| Owner B (ข้าม tenant) | Denied · Confirmed (`queries.ts:287-293,404-410`) | Denied · Confirmed (`booth-queries.ts:231,532,629`) | Denied · Confirmed | Denied · Confirmed (`chat-queries.ts:228,269`) | อัปโหลดเข้า path B ไม่ได้ · **ลบไฟล์ B ได้ผ่าน deletion manifest (SEC-1, working tree)** | Denied | Denied | Denied |
| POS device ของ A | **Allowed เต็ม owner** (SEC-3) | Allowed | **Void ได้โดยไม่ต้อง PIN** | Allowed | Allowed | Allowed | **ยกเลิกได้** | ต้อง reauth (password/Google) |
| HR employee (`/e/<token>`) | Denied | Denied | Denied | Denied | Denied | Denied | Denied | Denied |
| Rider (`/r/<token>`) | Denied | Denied | ปิดบิลเฉพาะงานที่ assign · Confirmed | Order chat **ทุก delivery order ของร้าน** (SEC-11) | เห็น slip URL (SEC-6) | ทางอ้อม | Denied | Denied |
| Anonymous + menu token / เบอร์โทรลูกค้า | Denied | Denied | สร้าง order ได้ (ราคาคำนวณ server) | Denied | **เขียน public slip bucket ได้** (SEC-6) | **ได้ member token จากเบอร์โทร** (SEC-2) | Denied | Denied |
| Cron caller | 401 | 401 | 401 | 401 | storage cleanup เท่านั้น | — | — | ประมวลผลคำขอที่มีอยู่ fail-closed |
| Context cookie ปลอม | Denied — re-check ผ่าน `getBooth/getProject(userId,id)` (`lib/context.ts:115`) · Confirmed |||||||

#### Findings

**SEC-1 · P0 · Confirmed (working tree only)** Account deletion ลบ storage object ของ tenant อื่นได้
- หลักฐาน: `lib/account-deletion-queries.ts:108-124` (`collectFromUrls` แปลง URL → key ด้วย `objectPathFromPublicUrl` ซึ่งตัด prefix `/storage/v1/object/public/<bucket>/` โดยไม่ตรวจ host หรือเจ้าของ — `lib/supabase-storage.ts:87-92`) · แหล่ง URL: `design_config->>'heroImageUrl'` (:150-154), `shop_qr_url` (:158-161), `brand_logo_url`, product/combo `image_url` · `lib/account-deletion.ts:106-113` `isValidManifestEntry` ตรวจแค่ bucket + รูปแบบ key · ผู้ใช้ตั้ง URL เองได้: `app/api/pos/settings/route.ts:49` (`shopQrUrl: z.string().url()`), `lib/pos-voucher-schema.ts:31-32` (`httpsUrl`) · `shop_qr_url` ของร้าน B เห็นได้บนหน้า order ของ B (`lib/pos-order-queries.ts:1046`)
- ผลกระทบ: ผู้ใช้ A (แพ็ก POS) ลบ QR รับเงิน/รูปเมนู/รูป voucher ของร้าน B ได้ ด้วย service-role key ระหว่าง cron cleanup
- ทำซ้ำ (ไม่ได้รัน): A เปิด order ร้าน B อ่าน `shopQrUrl` → `PATCH /api/pos/settings {shopQrUrl: <URL ของ B>}` → reauth + ลบบัญชี → cron ลบ key ของ B
- แก้: (1) ตอน collect รับเฉพาะ key ที่ขึ้นต้นด้วย prefix ของเจ้าของตามชนิด: `${uid}/` (product/combo), `brand/${uid}/`, `voucher/${uid}/`, `shop-qr/${uid}/`; slip `${orderToken}/` และ chat `chat/${orderId}/` ต้อง join กับ `pos_orders` ของ user (2) ตรวจซ้ำตอน cleanup โดยใช้ `account_deletion_requests.user_id` (3) ระยะถัดไป: เลิกรับ URL อิสระใน `shopQrUrl`/`heroImageUrl`/`logoUrl` — รับเฉพาะ URL ที่ upload ของ server สร้าง หรือเก็บ object key
- รักษา: collect ใน transaction เดียวกับการลบ, re-validate ตอน cleanup, cron fail-closed

**SEC-2 · P1 · Confirmed** เบอร์โทรอย่างเดียวได้ loyalty member card token
- หลักฐาน: `lib/pos-feedback-queries.ts:166-177` ค้น `pos_members` ด้วยเบอร์ที่ผู้เรียกส่งมา แล้วคืน `memberToken` (:255) ผ่าน `app/api/public/feedback/[token]/route.ts` (201 `{data: result}`) — ต้องการแค่ public menu token ของร้าน · เส้นทาง order: `lib/pos-order-queries.ts:552-567` ผูก order กับ member เดิมด้วยเบอร์ และ `upsertPosMember` เขียนทับชื่อ (`lib/pos-member-queries.ts:106-113`)
- ผลกระทบ: อ่านชื่อ/แต้ม/ยอดใช้จ่าย/ประวัติ, สร้าง redeem code ใช้แต้มของลูกค้า, enumerate ว่าเบอร์ไหนเป็นสมาชิก, เปลี่ยนชื่อสมาชิก — จำกัดแค่ 10 req/min/IP/instance
- แก้: ห้ามคืน member token จากเบอร์ที่ไม่ยืนยัน; แสดง loyalty เฉพาะเมื่อ order นี้สร้าง member; ไม่เขียนทับชื่อจาก public input; พิจารณา hash token
- รักษา: แต้มให้เฉพาะตอนปิดบิล, `FOR UPDATE` ตอน redeem

**SEC-3 · P1 · Confirmed (by design)** POS device ถือ owner session เต็มสิทธิ์
- หลักฐาน: `lib/pos-auth.ts:25` `requirePosSession` = `getUserId` · handoff accept ออก `rizance_session` ปกติ (`app/api/pos/handoff/accept/route.ts:54-56`) · มีแค่ 21 routes ที่ `requireManagerUnlock`; ไม่ครอบ bill void, HR/payroll, ราคา, export, `pos/admin/wipe-test-data`, `/api/settings/clear-all-data`, `/api/subscription/cancel`
- ผลกระทบ: ใครถือเครื่อง POS ก็ void บิลเงินสด, แก้ค่าแรง, export การเงิน, ล้างข้อมูล, ยกเลิกสมาชิกได้
- แก้: token แบบ POS-scoped (`scope:"pos"`, `aud` แยก) ใช้ได้เฉพาะ `/api/pos/*` + manager unlock สำหรับ void/payroll/export/wipe/settings
- รักษา: manager cookie มี PIN version, DB lockout

**SEC-4 · P2 · Confirmed** Session revoke ไม่ได้ (ไม่มี session version/jti, ไม่มี password change/reset) · deletion ล้าง cookie เฉพาะ host ที่ request → session บน `rizance.app` (POS) ยัง valid จนหมดอายุ
**SEC-5 · P2 · Confirmed (design)** POS handoff accept = login CSRF/session fixation ได้ (token ไม่ผูก browser ที่เริ่ม flow) · รักษา: derived key, aud/iss, 60s, single-use, exact-origin allowlist
**SEC-6 · P2 · Confirmed** Slip key มี order token, upload ก่อน validate, bucket public (`scripts/ensure-pos-slips-bucket.mjs:50-67`), rider board คืนข้อมูลลูกค้าของ order ที่ไม่ได้ assign (`lib/pos-rider-queries.ts:208-249`)
**SEC-7 · P2 · Confirmed** Write endpoints พึ่ง SameSite=Lax อย่างเดียว (Origin check เฉพาะ `/api/account/*`), `req.json()` ไม่สน Content-Type, `/api/settings/clear-all-data` ไม่ต้อง reauth, `pos.rizance.app`/`rizance.app` เป็น same-site
**SEC-8 · P2 · Confirmed (repo) / Unverified (prod)** ไม่มี RLS ใน `db/` เลย · role ของ `DATABASE_URL` ไม่ทราบ · `lib/pg-config.ts:25` `rejectUnauthorized:false` · ถ้า Supabase Data API เปิดบน `public` = ไม่มีชั้นป้องกันที่สอง (ไม่พบ anon key ใน repo)
**SEC-9 · P3** rate limit in-memory ต่อ instance, ไม่มี per-account lockout, bcrypt cost 10, login/register เผยการมีอยู่ของบัญชี
**SEC-10 · P3** manager-unlock token ใช้เป็น session ได้ (ไม่มี `typ`)
**SEC-11 · P3** rider อ่าน/ส่งแชท delivery order ใดก็ได้ของร้าน (`lib/pos-chat-queries.ts:259-268`)
**SEC-12 · P3** push subscription endpoint รับ URL ใดก็ได้ (blind SSRF ผ่าน web-push)
**SEC-13 · P3 (integrity, = AI-1)** confirm receipt ไม่ atomic
**SEC-14 · P3 · Unverified** ไม่มี CSP · cron schedule ไม่อยู่ใน repo

**ค้นแล้วไม่พบ:** SQL injection (ทุก `${}` ใน SQL เป็นค่าคงที่/whitelist/placeholder index), LIKE/ORDER BY injection, open redirect (`safeNextPath` ใช้ทุกที่)

### 5.D Account deletion (DEL)

**สถานะ:** GitHub main มีเฉพาะ foundation (`96740c2`: migration 0099 `account_deletion_requests` + engine) · Local working tree มี flow ครบ: reauth (password/Google) + Origin check + พิมพ์ `DELETE`, Stripe cancel-before-delete (`lib/account-deletion-stripe.ts`), cron storage cleanup (`app/api/cron/*`, `lib/cron-auth.ts`), public page `/delete-account`, migration 0101 `payment_ledger_archive` (E1), engine archive (E2), manifest clearing (E3), ข้อความ privacy/delete-account (E4)

**ผล gates ที่มี:** ผู้ใช้รายงาน (ก่อน E1–E4): flow DB 60/0, foundation 72/0 บน PG17 from zero, tsc, Windows build, diff-check ผ่าน · **หลัง E1–E4:** DB suites ยังไม่มีผลยืนยันในบทสนทนานี้ (**Unverified**) · รอบนี้: `tsc` ผ่าน, `test-account-deletion-flow` 88/0 (pure)

| ID | Sev | Status | ประเด็น | ประเภท |
|---|---|---|---|---|
| DEL-1 | P0 | Confirmed | = SEC-1 manifest ข้าม tenant | Engineering — แก้ก่อน commit |
| DEL-2 | P1 | Confirmed (repo) / Unverified (dashboard) | ไม่มี cron schedule ใน repo (`vercel.json` ไม่มี) → ไฟล์อาจไม่ถูกลบ ขัดกับข้อความหน้า `/delete-account` ("ไฟล์รูป…จะถูกลบตามมาอัตโนมัติ") · ต้องมี `CRON_SECRET` บน Vercel | Engineering |
| DEL-3 | P1 | Unverified | สถานะ 0099/0101 ใน Production ไม่ทราบ (0101 ยังไม่มีใน GitHub) — ต้อง apply ตามลำดับก่อน deploy โค้ด | Engineering/Ops |
| DEL-4 | P2 | Confirmed | Session บน host อื่น (POS `rizance.app`) ไม่ถูก revoke (SEC-4) · POS ได้ 403 `pos_plan_required` ที่สับสน (POS-4) | Engineering |
| DEL-5 | P2 | Confirmed | Voucher/แต้มที่ลูกค้าถือถูก CASCADE ลบไปกับบัญชี | **Product/Legal decision** |
| DEL-6 | — | Open | ระยะเวลาเก็บ `payment_ledger_archive` และ deletion request rows ยังไม่ตัดสิน (หน้าเว็บใช้ถ้อยคำทั่วไป — ถูกต้องแล้วที่ไม่กำหนดตัวเลขเอง) | **Product/Legal decision** |
| DEL-7 | P2 | Unverified | แถวใน Supabase `auth.users`/`auth.identities` ที่ตรงอีเมลมีอยู่แยก (จาก read-only audit ก่อนหน้า) · ตัดสินใจแล้วว่าไม่แตะ — แต่ข้อความ "อีเมลถูกลบ" อาจไม่ครอบคลุมข้อมูลนั้น | Investigation + Legal |
| DEL-8 | P3 | Confirmed | ช่องทางลบบัญชีทางอีเมลใช้กล่องอีเมลส่วนตัว ไม่มี SOP ยืนยันตัวตน | Product/Ops |
| DEL-9 | — | **Unverified** | ข้อกำหนด Google Play (account deletion URL, in-app deletion, Data safety) — พยายามเปิดเอกสารทางการ 2026-10-19 แต่ fetch timeout → ต้องตรวจจากเอกสารทางการก่อน Closed Testing | Policy check |

### 5.E Payments / Subscription (PAY)

**PAY-1 · P0 ถ้า Omise LIVE ใน Production / P1 ถ้าไม่ · Confirmed (code)** Omise เขียน `user_subscriptions` ผ่าน `extendPeriod` (`lib/payment.ts:161`, `lib/subscription.ts:52-76`) แต่การ gate อ่าน `users.subscription_plan` เท่านั้น (`lib/pos-auth.ts:31-43`, `pos-bill-queries.ts:113`, `pos-close-bill-queries.ts:222`, chat routes, `/api/subscription`) → จ่ายเงินแล้วไม่ได้สิทธิ์ · `/subscribe` เข้าได้ด้วย URL · ราคา/tier ไม่ตรงกัน (`lib/pricing.ts:24-31` vs `lib/subscription-plan.ts:7-37`) · Omise key ใน `.env.local` = TEST; โหมดใน Production **Unverified**

**PAY-2 · P0 · Confirmed (spot-checked)** สถานะสมาชิกช่องเดียว ซื้อซ้ำเขียนทับ
- หลักฐาน: `app/api/webhooks/stripe/route.ts` `checkout.session.completed` → `UPDATE users SET subscription_plan=$1, subscription_expires_at=$2, stripe_subscription_id=$3` (Event Pass เป็น one-time → `$3` = NULL) · `app/api/checkout/route.ts` ไม่ตรวจ subscription ที่มีอยู่ · การยกเลิกต้อง plan = business (`SubscriptionProfileSection.tsx:115`), ไม่มี Billing Portal
- ผลกระทบ: ผู้มี Business ซื้อ Event Pass → Business subscription ยังตัดเงินทุกเดือน แต่แอปจำไม่ได้และยกเลิกจากแอปไม่ได้; `invoice.payment_succeeded` เห็น plan = event_pass → break → จ่ายเงินแต่ไม่ได้สิทธิ์
- แก้: บล็อก checkout เมื่อมี subscription active (หรือออกแบบ entitlement แยก) + Billing Portal + test webhook fixtures

**PAY-3 · P1 · Confirmed** webhook จับคู่ด้วย `stripe_customer_id` ไม่ใช่ subscription id · ไม่มีตาราง dedup event · `stripe_session_id` ไม่ unique → `customer.subscription.deleted` ของ subscription เก่าล้างแพ็กปัจจุบันได้; replay/out-of-order ไม่ปลอดภัย

**PAY-4 · P1 · Confirmed (spot-checked)** วันหมดอายุ = `planExpiresAt(plan)` = now + 30/7 วัน (`lib/subscription-plan.ts:59-64`) ทั้งตอน checkout และ `invoice.payment_succeeded` แทนที่จะใช้ `current_period_end` → เดือน 31 วัน ผู้ใช้หมดสิทธิ์ ~1 วันก่อนตัดรอบ (POS ล็อก — POS-3), event ที่ล่าช้า/replay ทำให้วันเลื่อน

**PAY-5 · P1** token budget บูธ scope `booth:<id>` ไม่ขึ้นกับแพ็ก (`lib/token-budget.ts:46`) → บูธไม่จำกัด ได้ 200k ฟรีต่อบูธ
**PAY-6 · P1** Omise flip สถานะ + `extendPeriod` ไม่ atomic, webhook ตอบ 200 เสมอ, ไม่มี retry, tier stacking
**PAY-7 · P2** ไม่ตรวจ `payment_status`/async events · **PAY-8 · P2** ไม่จัดการ refund/dispute/payment_failed/subscription.updated, renewal ไม่บันทึก · **PAY-9 · P2** race ตอนสร้าง customer · **PAY-10 · P2/P3** test/live แยกด้วย env เท่านั้น ไม่ตรวจ `livemode` · **PAY-11 · P2** ข้อความราคาไม่ตรงกับ enforcement · **PAY-12 · P3** hygiene
**ทำได้ดี:** Stripe raw-body signature verification, Omise re-fetch charge, ราคาฝั่ง server, A-3.4 cancel-all-subscriptions พร้อม idempotency

### 5.F AI Rizq (AI)

**Pipeline:** shop text `app/api/chat/route.ts` (auth :120 → insert user msg :139 → หัก 1500 tokens :143 → `gpt-4.1-mini` tools `record_entry`/`get_financial_summary`, single-turn) → `record_entry` เขียน `createIncome/createExpense` ทันที แล้วแทรก card แยก (:60-84) · scan `app/api/chat/scan/route.ts` (หัก 800; ≥2 items → pending card ยืนยันใน `confirm-receipt`; ไม่งั้นเขียนทันที) · ข้อมูลที่ส่ง OpenAI: ข้อความปัจจุบัน, วันที่, หมวด, ชื่อบูธ, caption, รูป (1568px detail high) — ไม่มีประวัติแชท

| ID | Sev | Status | สรุป | หลักฐาน |
|---|---|---|---|---|
| AI-1 | P1 | Confirmed | confirm-receipt กดซ้ำ/พร้อมกัน → รายการซ้ำ (ไม่มี `FOR UPDATE`/status guard ใน UPDATE) | `app/api/chat/[messageId]/confirm-receipt/route.ts:23-31,78-81`; booth :104-167; `personal-chat-queries.ts:165` |
| AI-2 | P1 | Confirmed | ไม่มี idempotency key; entry + card ไม่อยู่ transaction เดียว | `ChatView.tsx:115`; `chat_messages` (0029) ไม่มี unique key |
| AI-3 | P1 | Confirmed | AI เขียนทันทีโดยไม่ยืนยัน; scan ส่ง `kind:"expense"` เสมอ → สลิปรายรับกลายเป็นรายจ่าย | `ChatView.tsx:182-183` |
| AI-4 | P1 | Confirmed | `/api/ai/scan-slip` เรียก OpenAI vision โดยไม่หัก quota/ไม่มี rate limit | `app/api/ai/scan-slip/route.ts:24-61` |
| AI-5 | P2 | Confirmed | หัก quota ก่อนเรียก ไม่คืน, ใช้ค่าประมาณคงที่, ไม่มี input cap, user msg ถูกเก็บก่อนตรวจ quota | `app/api/chat/route.ts:139-143` |
| AI-6 | P1 | Confirmed | ⊂ FIN-6 รายจ่ายบูธจาก AI ไม่เก็บ payment method | `lib/booth-queries.ts:540-607` |
| AI-7 | P2 | Confirmed | แก้รายการผ่านแชทบูธข้าม `guardBoothEntry`; booth delete-entry route ไม่มีแต่ UI เรียก | `lib/booth-queries.ts:337-350`; `ChatView.tsx:436` |
| AI-8 | P2 | Confirmed | validation อ่อนกว่า manual (ข้าม zod, วันที่ regex, `fixThaiYear` >2500 เท่านั้น, amount ≤0 ไม่ปฏิเสธใน scan, note >255) | `lib/validation.ts:58-63`; `lib/ai-chat.ts:50-52`; `lib/date.ts:88-94` |
| AI-9 | P2 | Confirmed | ใช้ tool call แรกเท่านั้น, ไม่มี intent แก้/ยกเลิก, ผู้ใช้ POS พิมพ์ยอดขายซ้ำได้ | `lib/ai-chat.ts:228-229` |
| AI-10 | P2 | Confirmed | ข้อความตอบไม่ validate, prompt บูธไม่มีกฎห้ามสร้างตัวเลข, model hard-code 4 ไฟล์, ไม่มี timeout/maxRetries | `lib/booth-ai-chat.ts:155-163` |
| AI-11 | P3 | — | prompt injection จำกัดอยู่ใน ledger ของตัวเอง | — |
| AI-12 | P3 | Confirmed | messageId ไม่ validate UUID, thumbnail ไม่ตรวจ, ลบ receipt ไม่ transactional | — |

**Building blocks สำหรับ Business Profile / insights ที่มีอยู่แล้ว (deterministic):** `users.shop_name/currency/monthly_budget`, `lib/expense-categories.ts`, `lib/rizq-summary.ts getFinancialContext`, `computeShopOnHand`, `categoryBreakdown`, `lib/combined-summary.ts`, `lib/break-even.ts`, overheads, `lib/pricing-math.ts`, `lib/pos-menu-cost-queries.ts`, recipes, `stock-usage.ts`, business-date cutoff (`lib/date.ts`), `store_notes`, `chat_messages.card_data`, `token_budgets`, `shop-profit-withdrawable.ts`, manager duty/week queries — **แต่ต้องแก้ FIN-1/2/4 ก่อนนำมาเป็นฐานของ insight**

### 5.G Mobile / PWA / Android + POS (MOB, POS)

| รายการ | Source configured | Runtime verified | Device verified | Play Console verified |
|---|---|---|---|---|
| Web manifest + SW registration + icons | ✔ (`public/manifest.json`, `components/pwa/RegisterSW.tsx`) | Unverified | Unverified | n/a |
| Offline persistence/sync | **ไม่มี** | — | — | — |
| Web push (profit) | **ไม่มี** | — | — | — |
| Web push (POS) | ✔ | Unverified | Unverified | n/a |
| TWA config (`app.rizance`, host www, `/app`, v7, targetSdk 36) | ✔ (โฟลเดอร์ไม่อยู่ใน VCS) | n/a | Unverified | Unverified |
| assetlinks route (3 SHA-256 fingerprints) | ✔ (`app/.well-known/assetlinks.json/route.ts`) | Unverified (มีเพียง comment) | **เคย fail** (ADB `1024` ก่อนเพิ่ม fingerprint ที่ 3) ไม่มีบันทึก re-check ที่ผ่าน | Unverified |
| `/app` entry | ✔ (`middleware.ts:16,90`) | Unverified | Unverified | n/a |
| `rizance.app` trusted origin + autoVerify | ✔ | Unverified (ไม่มี assetlinks ของ host นี้ใน repo ใด) | Unverified | Unverified |
| `/delete-account` public URL | **Working tree เท่านั้น** | — | — | — |
| Privacy/Terms public | ✔ (แก้ไขใน working tree) | Unverified | — | — |
| Upload/Internal testing/Data safety/Review | — | — | — | **Unverified** |

> ไฟล์ assetlinks ที่มีอยู่ ≠ TWA verified · ห้ามอ้าง "offline-ready" (ไม่มี persistence + sync) · ไม่มีการรับประกันวันอนุมัติจาก Play

| ID | Sev | Status | สรุป | แก้ |
|---|---|---|---|---|
| MOB-1 | P0 (สำหรับ Closed Testing/Production) | Confirmed (code state) / Unverified (policy) | Deletion flow + `/delete-account` ยังไม่ commit/deploy · เอกสาร `ANDROID-PHASE-1-TWA-AUDIT.md:405-407` ระบุ Closed/Production = STOP | ปิด SEC-1 → commit → deploy → verify |
| MOB-2 | P1 | Confirmed | merged release manifest ขอ `ACCESS_FINE/COARSE_LOCATION` + `POST_NOTIFICATIONS` แต่ profit ไม่ใช้ geolocation/push | ตั้ง `locationDelegation`/`enableNotifications` = false, rebuild, bump versionCode |
| MOB-3 | P1 | Unverified | Stripe checkout เข้าถึงได้จาก TWA — อาจขัด Play billing policy | ตรวจ policy ทางการก่อน Closed Testing |
| MOB-4 | P2 | Unverified | ยังไม่รู้ว่าแอปที่ติดตั้งจาก Play verify domain ผ่านไหม | ติดตั้งจาก Internal testing + `pm get-app-links app.rizance` + Statement List tester |
| MOB-5 | P2 | Suspected | `rizance.app` เป็น trusted origin + autoVerify แต่ไม่มี assetlinks; `assetStatements` ใน `strings.xml` อาจรูปแบบผิด; `lib/env.ts:26` redirect rizance.app → www | ถอด rizance.app หรือ verify |
| MOB-6 | P2 | Confirmed | SW passthrough ไม่มี offline | ห้ามอ้าง offline |
| MOB-7 | P2 | Confirmed | Android project ไม่อยู่ใน git; keystore อยู่ข้าง AAB; backup ไม่ทราบ | ใส่ git (ยกเว้น keystore) + backup key/password ใน vault |
| MOB-8 | P3 | Confirmed | manifest `start_url /?source=pwa` vs TWA `/app` | ชี้ `/app` |
| POS-1 | P2 | Suspected | `closePosBill` ไม่มี idempotency key (stock purchase มี) → retry ได้บิล/รายรับ/ตัดสต็อกซ้ำ | client key + unique `(user_id,key)` |
| POS-2 | P2 | Unverified | handoff ต้องมี 0100 ใน prod + env `NEXT_PUBLIC_PROFIT_LOGIN_URL` ถูกต้อง | ตรวจ env/migration |
| POS-3 | P2 (ยกเป็น P1 ร่วมกับ PAY-4) | Confirmed | POS ขึ้นกับ `users.subscription_plan ∈ POS_ALLOWED_PLANS` ตรวจใน close-bill ด้วย → แพ็กหมด = ปิดบิลไม่ได้กลางร้าน | grace period + contract test |
| POS-4 | P2 | Suspected | ลบบัญชี cascade voucher/แต้มลูกค้า; deleted user ได้ 403 แทน 401 | pre-check + 401 |
| POS-5 | P2 | Confirmed | `rizance-pos` ไม่มี tests/CI/README; types ใน `lib/api.ts` (~1,200 บรรทัด) copy มือ | shared types + contract tests |
| POS-6 | P3 | Confirmed | POS ไม่มี security headers; version drift (caret Next, Tailwind 3) | — |

### 5.H Verification & Ops (OPS)

**OPS-1 · P1 · Confirmed (spot-checked)** `lib/db.ts:13-19` สร้าง Pool จาก `DATABASE_URL` โดยไม่มี production guard (`lib/pg-config.ts` ไม่เรียก `assertNotProductionDb`) + `.env.local` ชี้ Production DB (`isProductionDb=true`) และ `STRIPE_SECRET_KEY` เป็น LIVE → `npm run dev`/`start` และ HTTP tests ทุกตัวเขียน Production และอาจสร้าง Stripe object จริง
**OPS-2 · P1 · Confirmed (spot-checked)** `scripts/test-shop-transfer-journal.ts` และ `scripts/test-shop-capital-journal.ts` โหลด `.env.local` (:17) แล้ว `new pg.Client(pgPoolOptions(DATABASE_URL))` (:49) + INSERT users/capital ฯลฯ — **ไม่มี guard**
**OPS-3 · P1 · Confirmed** `db:migrate` ใช้กับ Production ไม่ได้แต่ README/DEPLOY แนะนำ; คำเตือนอยู่แค่ในเอกสารนอก repo
**OPS-4 · P2** `ALLOW_PROD_DB` ค้างใน shell session ได้ · **OPS-5 · P2** ~30 scripts ไม่มี guard (รวม `check-user-stripe.mjs:11` มีอีเมลลูกค้า, `ensure-pos-slips-bucket` ตั้ง bucket public, คำแนะนำปิด TLS) · **OPS-6 · P2** ไม่มี CI/lint/typecheck script; `tsx` ไม่อยู่ใน devDependencies (`npx` ดาวน์โหลด) · **OPS-7 · P2** ไม่มี error monitoring (`console.error` ใน 11/232 routes) · **OPS-8 · P2** ไม่มีเอกสาร backup/restore/rollback ใน repo · **OPS-9 · P2** cron ไม่ถูก schedule (= DEL-2) · **OPS-10..13 · P3** mirror tests (เช่น `test-payment.mjs` ทดสอบสำเนา logic ไม่ใช่ `lib/pricing.ts`), scripts stale, smoke accounts ค้างใน prod, runner atomicity

#### การจัดประเภท tests

| ประเภท | Scripts | ปลอดภัยรันได้ไหม |
|---|---|---|
| Pure (node) | `test:break-even`, `expense-categories`, `booth-split`, `period-ranges`, `fix-pack-h-logic`, `project-categories`, `payment` | ✔ (บางตัวโหลด `.env.local` เข้า process แต่ไม่ใช้ DB/network) |
| Pure (tsx, fake DB URL) | `shop-transfer-posting-adapter`, `shop-capital-posting-adapter`, `oauth-security`, `account-deletion-flow`, `twa-foundation`, `app-entry`, `session-cookie`, `category-icons`, `pos-handoff`, `mode-consolidation` | ✔ เมื่อ shell ไม่มี `DATABASE_URL` |
| DB (A3 guard: localhost + ชื่อมี "test" + PG17) | `account-deletion`, `account-deletion-flow-db`, `pos-handoff-db` | ✔ เฉพาะเมื่อมี local PG17 test DB |
| DB (`pgClientOptions` guard) | `fix-pack-i-logic`, `pricing-units`, `pricing-edge`, `category-costtype-crosscheck`, `subscription`, `timezone`, `booth-split-db` ฯลฯ | guard จะบล็อก prod — ต้องชี้ test DB |
| **ไม่ปลอดภัย** | `dev`/`start` (prod DB), `test:smoke`, `test:colors` (HTTP writes), `test:shop-transfer-journal`, `test:shop-capital-journal` (**ไม่มี guard**), HTTP+DB tests (`context`, `entry-context`, `booth-entries` …), `stripe-flow`, `db:migrate`, `db:cleanup-smoke` | ✘ ห้ามรันจนกว่าจะมี guard/ชี้ test env |

## 6. สิ่งที่ทำได้ดี (ต้องรักษา)

- Tenant scoping สม่ำเสมอ: helper ทุกตัวรับ `userId` จาก session; child-table writes ตรวจ parent + linked IDs (`pos-ingredient-queries.ts:389-406`, `pos-modifier-queries.ts:392-411`, `pos-combo-queries.ts:209-219`)
- เงินเป็น `NUMERIC` อ่านเป็น string (`lib/db.ts` type parser 1700) และรวมด้วย integer cents (`lib/money.ts`); DATE เป็น string ไม่เลื่อน timezone
- Google OAuth: state nonce + signed path-scoped cookie; reauth proof ไม่มี `sub`; `safeNextPath` ใช้ร่วมกัน
- POS handoff: derived key, aud/iss, 60s, single-use atomic consume, exact-origin allowlist
- Manager PIN server-side + DB lockout + versioned cookie · HR employee token sha256 192-bit หมดอายุได้
- Stripe signature verification (raw body) · Omise re-fetch charge · ราคาคำนวณฝั่ง server (checkout และ public order)
- Cron secret เทียบแบบ constant-time + fail closed · dev route 404 ใน production
- Account deletion: reauth proof + Origin check + confirmation phrase + ล้าง cookie + Stripe cancel-before-delete + manifest ใน transaction เดียวกับการลบ
- `closePosBill` เป็น transaction เดียว ล็อก owner row; `voidPosBill` soft-void + reverse journal
- Uploads: MIME allowlist + size cap + key ขึ้นต้นด้วย userId (menu/brand/voucher/QR)
- Production DB guard ใน `scripts/pg-config.mjs` (`pgClientOptions` → `assertNotProductionDb`) และ A3 guard สำหรับ DB tests ใหม่
- Mode grandfathering (`lib/mode-access.ts`) รักษาสิทธิ์ผู้ใช้ Personal/Organization เดิม

## 7. ผลการตรวจจริงในรอบนี้ (Test results & blockers)

สภาพแวดล้อม: Linux sandbox · Node v22.23.2 · TypeScript 5.9.3 (จาก `node_modules`) · tsx v4.23.13 (มีอยู่แล้วใน sandbox, ไม่ได้ติดตั้งใหม่) · ทุกคำสั่งรันด้วย `env -u DATABASE_URL -u ALLOW_PROD_DB` (และ `-u STRIPE_SECRET_KEY -u A3_DATABASE_URL` สำหรับ tsx) · เวลาเริ่ม 2026-10-19T12:16Z

| คำสั่ง | ผล |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit --incremental false -p tsconfig.json` (working tree รวม A-3.4/E1–E4) | **PASS** (exit 0, ไม่มี error) · ใช้ `--incremental false` เพื่อไม่เขียน `tsconfig.tsbuildinfo` |
| `node scripts/test-break-even.mjs` | PASS 17/0 |
| `node scripts/test-expense-categories.mjs` | PASS 36/0 |
| `node scripts/test-booth-split.mjs` | PASS 73/0 |
| `node scripts/test-period-ranges.mjs` | PASS 12/0 |
| `node scripts/test-fix-pack-h-logic.mjs` | PASS 7/0 |
| `node scripts/test-project-categories.mjs` | PASS 32/0 |
| `node scripts/test-payment.mjs` | PASS 12/0 (mirror test — ทดสอบสำเนา logic) |
| `tsx scripts/test-shop-transfer-posting-adapter.ts` | PASS 10/0 |
| `tsx scripts/test-shop-capital-posting-adapter.ts` | PASS 20/0 |
| `tsx scripts/test-oauth-security.ts` | PASS 115/0 |
| `tsx scripts/test-account-deletion-flow.ts` | PASS 88/0 |
| `tsx scripts/test-twa-foundation.ts` | PASS 57/0 |
| `tsx scripts/test-app-entry.ts` | PASS 35/0 |
| `tsx scripts/test-session-cookie.ts` | PASS 30/0 |
| `tsx scripts/test-category-icons.ts` | PASS 101/0 |
| `tsx scripts/test-pos-handoff.ts` | PASS 100/0 |
| `tsx scripts/test-mode-consolidation.ts` | PASS 77/0 |
| `git diff --check` | PASS (ไม่มี whitespace error) |
| `git status --short` ก่อน/หลัง | 22 รายการเท่าเดิม — tests ไม่ได้เปลี่ยน working tree |

**NOT RUN (blockers):**

| รายการ | เหตุผล |
|---|---|
| `test:account-deletion`, `test:account-deletion-flow-db`, `test:pos-handoff-db` | ไม่มี local PostgreSQL 17 ใน sandbox (ไม่มี `psql`/`postgres`) และห้ามติดตั้ง · ผลล่าสุดที่ผู้ใช้รายงาน (ก่อน E1–E4): foundation 72/0, flow DB 60/0 · หลัง E1–E4 = **Unverified** |
| `next build` | `node_modules` ติดตั้งบน Windows มีแค่ `@next/swc-win32-x64-msvc` → build ใน Linux sandbox ไม่ได้โดยไม่ติดตั้ง · ผู้ใช้รายงาน Windows build ผ่าน (ก่อน E1–E4) |
| DB tests อื่นทั้งหมด / HTTP tests / smoke / stripe-flow | ต้องการ test DB/test server; ห้ามรันกับ Production |
| ตรวจเอกสาร Google Play ทางการ | `web_fetch` ไปยัง support.google.com timeout (2026-10-19) → Play policy items = Unverified |
| Remote state ของ `rizance-pos`, `rizance-landing` | `git ls-remote` ต้อง credentials (private repo) |

## 8. สิ่งที่ยังพิสูจน์ไม่ได้ (Unverified)

- สถานะ migration ใน Production (0099, 0100, 0101) และ schema_migrations ledger
- Supabase: Data API บน schema `public`, role ของ `DATABASE_URL`, bucket policies (list/public)
- Vercel: env ที่ตั้งจริง (`CRON_SECRET`, `POS_APP_ORIGIN`, ฯลฯ), cron schedule, preview deployments ใช้ DB ไหน, พฤติกรรม `X-Forwarded-For`
- Omise โหมด LIVE หรือ TEST ใน Production; จำนวนผู้ใช้ที่ได้รับผลกระทบจริงจาก PAY-1/PAY-2/PAY-4
- DB timezone ของ Production (FIN-20)
- TWA verification บนอุปกรณ์ที่ติดตั้งจาก Play, สถานะ Play Console ทุกอย่าง, ข้อกำหนด Play (deletion, Data safety, target API, billing)
- E1–E4 DB suites บน PG17 และ Windows build หลัง E1–E4
- Exploit paths ทั้งหมด (ไม่ได้ execute)

## 9. การตัดสินใจที่ต้องการจากเจ้าของผลิตภัณฑ์ (ไม่ใช่ engineering)

1. นิยาม "เงินสดในร้าน" (FIN-4): รวม capital/opening balance หรือเป็น "กระแสเงินสดจากการดำเนินงานสะสม"
2. การแสดง "กำไร" แบบ cash-basis: เปลี่ยนป้าย หรือเพิ่มมุมมองกำไรขั้นต้น (POS line cost) — ไม่เปลี่ยนนิยามในรอบนี้
3. วิธีบันทึกเงินตั้งต้น (FIN-2) และการซ่อมแถว "ยอดยกมา" เดิม (ต้องรีวิว migration)
4. Withdrawable profit — ตั้งใจหัก capital ก่อนหรือไม่ (FIN-15)
5. Entitlement model: แพ็กซ้อน (Business + Event Pass) อนุญาตไหม (PAY-2); Omise legacy ปิดหรือย้าย (PAY-1)
6. Retention: `payment_ledger_archive`, deletion request rows, ข้อมูลลูกค้าปลายทาง (voucher/แต้ม) เมื่อร้านลบบัญชี (DEL-5/6)
7. ช่องทางลบบัญชีทางอีเมล + SOP ยืนยันตัวตน (DEL-8)
8. การขายแพ็กผ่าน Stripe ในแอป Android (MOB-3) — ต้องตรวจ policy ทางการก่อน
