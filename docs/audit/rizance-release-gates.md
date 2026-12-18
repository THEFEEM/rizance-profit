# RIZANCE — Release Gates & Verification/Ops (Audit H)

> วันที่ 2026-10-19 · อ้างอิง findings จาก [`rizance-current-state-audit.md`](./rizance-current-state-audit.md) และ [`rizance-financial-reconciliation.md`](./rizance-financial-reconciliation.md)
> Gate = เงื่อนไขที่ต้องมี **หลักฐาน** ครบก่อนเดินขั้นถัดไป · "ผ่าน" ต้องมาจากการรันจริงพร้อมบันทึก command/env (ไม่มี secrets)/ผล — ห้ามอนุมานจากการอ่านโค้ด

## 1. ระดับหลักฐาน

| ระดับ | ความหมาย | ตัวอย่างหลักฐานที่ยอมรับ |
|---|---|---|
| Source configured | มีใน repo | file:line, commit SHA |
| Test verified | test รันผ่านบน env ที่ไม่ใช่ Production | command + env class + PASS/FAIL count + วันที่ |
| Runtime verified | ตรวจบน deployment จริง (Preview/Production) แบบไม่เขียนข้อมูล | URL + status code + วันที่ |
| Device verified | ทดสอบบนอุปกรณ์ที่ติดตั้งจาก Play track | รุ่นเครื่อง, Android version, `pm get-app-links` output, วันที่ |
| Play Console verified | สถานะใน Play Console | screenshot/ข้อความสถานะ + วันที่ |
| Policy verified | ตรวจกับเอกสารทางการ | URL + วันที่เข้าถึง + ข้อความสรุป |

## 2. Gates

### G0 — Local safety (ต้องผ่านก่อนเริ่มงานที่แตะ DB ใด ๆ)

| # | เงื่อนไข | สถานะ 2026-10-19 | อ้างอิง |
|---|---|---|---|
| G0.1 | env สำหรับ dev/test ชี้ local/test DB (ไม่ใช่ Production) และ Stripe **test** key | ✘ `.env.local` ชี้ Production DB + Stripe LIVE | OPS-1 |
| G0.2 | App runtime (`lib/pg-config.ts`) ปฏิเสธ production DB เมื่อไม่ได้รันบน Vercel | ✘ ไม่มี guard | OPS-1 |
| G0.3 | ทุก `test:*` ที่ต่อ DB ผ่าน guard (`pgClientOptions` หรือ A3 guard) | ✘ `test-shop-transfer-journal.ts`, `test-shop-capital-journal.ts` ไม่มี guard | OPS-2 |
| G0.4 | มี local PostgreSQL 17 test DB (ชื่อมี "test", localhost) สำหรับ A3 suites | ✔ ฝั่งผู้ใช้ (Windows) ตามที่รายงาน · ✘ ใน sandbox | — |
| G0.5 | ไม่ตั้ง `ALLOW_PROD_DB` ค้างใน shell | ต้องตรวจทุก session | OPS-4 |

> การแก้ G0.1 เป็นงานของผู้ใช้ (ไฟล์ env มี secrets) — แนะนำแยกไฟล์ env สำหรับ local (เช่น `.env.development.local` ที่ชี้ local PG17 + Stripe test) และเก็บค่า Production ไว้นอก repo/เครื่อง dev

### G1 — Pre-commit: Account deletion (A-3.4 + E1–E4)

| # | เงื่อนไข | สถานะ |
|---|---|---|
| G1.1 | SEC-1 แก้แล้ว: manifest รับเฉพาะ key ที่เป็นของเจ้าของ (prefix ตามชนิด + join order สำหรับ slip/chat) และตรวจซ้ำตอน cleanup | ✘ |
| G1.2 | Test ใหม่สำหรับ SEC-1: URL ชี้ key ของ user อื่น → ถูก reject (pure + DB) | ✘ |
| G1.3 | `tsc --noEmit` ผ่าน | ✔ 2026-10-19 (sandbox, ก่อนแก้ SEC-1) |
| G1.4 | Pure suites ผ่าน (`account-deletion-flow`, `twa-foundation`, `app-entry`, `session-cookie`, `oauth-security`, `mode-consolidation`, `pos-handoff`) | ✔ 2026-10-19 (ก่อนแก้ SEC-1) |
| G1.5 | A3 DB suites ผ่านบน PG17 from zero: `test:account-deletion`, `test:account-deletion-flow-db`, `test:pos-handoff-db` | ⚠ ผ่านก่อน E1–E4 (ผู้ใช้รายงาน 72/0, 60/0) · หลัง E1–E4 = Unverified |
| G1.6 | `next build` ผ่าน (Windows) | ⚠ ผ่านก่อน E1–E4 (ผู้ใช้รายงาน) |
| G1.7 | `git diff --check` สะอาด | ✔ 2026-10-19 |
| G1.8 | ผู้ใช้รีวิว SQL ของ `0101_payment_ledger_archive.sql` | ⚠ ส่งให้รีวิวแล้วในรอบก่อน ยังไม่มีบันทึกอนุมัติ |
| G1.9 | ข้อความ `/delete-account` และ `/privacy` ตรงกับพฤติกรรมจริง (รวม cron cleanup) | ⚠ ขึ้นกับ G2.2 |

### G2 — Production deploy: Account deletion

ลำดับ (ทุกขั้นที่แตะ Production ทำโดยผู้ใช้หลังรีวิว):
1. ตรวจ schema Production แบบ read-only: ตาราง `account_deletion_requests` (0099) มีหรือยัง, `payment_ledger_archive` ยังไม่มี
2. Apply 0099 (ถ้ายังไม่มี) → 0101 ด้วยมือ ตาม SQL ที่รีวิวแล้ว · บันทึกเวลา/ผล
3. ตั้ง `CRON_SECRET` บน Vercel + กำหนด cron schedule (เช่น `vercel.json` `crons`) สำหรับ storage cleanup
4. Deploy โค้ด
5. Runtime verification แบบไม่เขียนข้อมูล: `GET /delete-account` 200 (ไม่ล็อกอิน), `/privacy` 200, `POST /api/account/*` ไม่มี session → 401, cron route ไม่มี secret → 401
6. การทดสอบลบจริง: ทำบน **Preview + DB ที่ไม่ใช่ Production** เท่านั้น (ต้องมี staging DB — ปัจจุบันไม่มี → **Decision**) · ห้ามลบบัญชีทดสอบบน Production โดยไม่มีการอนุมัติแยก

| # | เงื่อนไข | สถานะ |
|---|---|---|
| G2.1 | 0099 + 0101 อยู่ใน Production (ยืนยันด้วย read-only query) | Unverified |
| G2.2 | Cron ถูก schedule และ `CRON_SECRET` ตั้งแล้ว | ✘ ไม่มีใน repo / dashboard Unverified |
| G2.3 | Runtime checks ข้อ 5 ผ่าน | — |
| G2.4 | Rollback plan: Vercel instant rollback ของโค้ด · 0101 เป็น additive (สร้างตาราง) ทิ้งไว้ได้ · การลบบัญชีที่เกิดขึ้นแล้ว **ย้อนไม่ได้** → ต้องมี kill-switch (env flag) ปิด endpoint ได้ทันที | ✘ ยังไม่มี kill-switch |

### G3 — Payments & entitlement

| # | เงื่อนไข | สถานะ |
|---|---|---|
| G3.1 | PAY-2: checkout ไม่ทับ subscription ที่ active (หรือ entitlement แยก) + Billing Portal | ✘ |
| G3.2 | PAY-4: expiry จาก `current_period_end` (+ grace) ทั้ง checkout และ renewal | ✘ |
| G3.3 | PAY-3: match ด้วย subscription id + event dedup table + `stripe_session_id` unique | ✘ |
| G3.4 | Webhook fixture tests (test mode): replay, out-of-order, delayed, subscription เก่าถูกลบ, `livemode` mismatch | ✘ |
| G3.5 | PAY-1/PAY-6: Omise ปิด/ย้ายตามการตัดสินใจ; ถ้ายังเปิด ต้อง atomic + gate อ่าน entitlement ที่ถูกต้อง | ✘ (Decision) |
| G3.6 | POS-3: grace period เมื่อแพ็กหมดระหว่างขาย + contract test plans ↔ `POS_ALLOWED_PLANS` | ✘ |
| G3.7 | ห้ามใช้ Stripe LIVE key นอก Production | ✘ (G0.1) |

### G4 — Financial correctness

| # | เงื่อนไข | สถานะ |
|---|---|---|
| G4.1 | Reconciliation suite T1–T21 (`rizance-financial-reconciliation.md` §7) รันบน PG17 test DB ผ่าน | ✘ ยังไม่มี suite |
| G4.2 | FIN-1, FIN-2, FIN-3, FIN-5, FIN-6 แก้แล้วพร้อม test | ✘ |
| G4.3 | FIN-4 / ป้าย "กำไร" ตัดสินแล้วและ UI ตรงกับนิยาม | ✘ (Decision) |
| G4.4 | AI-1/AI-2/POS-1 idempotency (confirm-receipt, chat record, close-bill) | ✘ |
| G4.5 | Data repair (ถ้ามี) เป็น migration แยก รีวิวโดยผู้ใช้ มี dry-run count query และ rollback | ✘ |

### G5 — Android Closed Testing

| # | เงื่อนไข | สถานะ |
|---|---|---|
| G5.1 | G2 ผ่าน (deletion live + `/delete-account` public) | ✘ |
| G5.2 | MOB-2: ถอด location delegation + notifications, rebuild, bump versionCode | ✘ |
| G5.3 | Policy verified (เอกสารทางการ + วันที่): account deletion, Data safety, target API level, payments/billing | ✘ (fetch timeout 2026-10-19) |
| G5.4 | Data safety form ร่างตามข้อมูลจริง (อีเมล, ข้อมูลการเงินร้าน, เบอร์โทรลูกค้า loyalty, รูปสลิป, ส่ง OpenAI/Stripe) | ✘ |
| G5.5 | Device verified จากแอปที่ติดตั้งผ่าน Internal testing: `pm get-app-links app.rizance` = verified, ไม่มี URL bar | ✘ (เคย fail ก่อนเพิ่ม fingerprint ที่ 3) |
| G5.6 | MOB-5: `rizance.app` ถอดออกหรือ verify | ✘ |
| G5.7 | MOB-7: Android project อยู่ใน VCS (ไม่รวม keystore) + backup keystore/password | ✘ |
| G5.8 | MOB-3: ตัดสินเรื่อง Stripe ในแอป Android ตาม policy | ✘ (Decision) |

> ไม่มีการรับประกันวันอนุมัติจาก Google Play · ไฟล์ assetlinks ≠ TWA verified · ห้ามอ้าง offline-ready

### G6 — Pilot / Production readiness

| # | เงื่อนไข |
|---|---|
| G6.1 | ไม่มี P0 ค้าง · P1 ที่ค้างมีผู้รับความเสี่ยงลงชื่อ |
| G6.2 | CI ขั้นต่ำ (§3) เป็นสีเขียวบน `main` |
| G6.3 | Error monitoring + alert สำหรับ webhook/cron/close-bill (§4) |
| G6.4 | ทดสอบ restore จาก backup อย่างน้อย 1 ครั้งบน DB ที่ไม่ใช่ Production (§5) |
| G6.5 | Runbook release/rollback อยู่ใน repo (§7) |
| G6.6 | SEC-2, SEC-3 ปิดหรือมี mitigation ก่อนเปิด loyalty/POS ให้ร้าน pilot เพิ่ม |

## 3. CI ขั้นต่ำ (เสนอ — ยังไม่ได้สร้าง)

ไม่ต้องใช้ secrets จริง:
1. `npm ci`
2. `npx tsc --noEmit --incremental false`
3. `next build` ด้วย env placeholder (ไม่มี build-time DB query — ยืนยันจาก Audit H; ต้องมีค่า `DATABASE_URL`/`JWT_SECRET` ตอน import)
4. Pure tests (node + tsx) ตามตาราง §6 ใน audit — ต้องเพิ่ม `tsx` เป็น devDependency (ปัจจุบันพึ่ง `npx` ดาวน์โหลด — OPS-6) → **การเพิ่ม dependency ต้องได้รับอนุมัติ**
5. Postgres 17 service container + A3 suites (`DATABASE_URL` ชี้ localhost test DB เท่านั้น)
6. Gate script: ล้มถ้ามี script ใน `package.json test:*` ที่สร้าง `pg.Client/Pool` โดยไม่ผ่าน guard
7. (ภายหลัง) POS contract tests ระหว่าง `rizance-pos/lib/api.ts` กับ profit API

## 4. Logging / Monitoring (ช่องว่างปัจจุบัน)

- ไม่มี error monitoring service; `console.error` ใน 11/232 routes (OPS-7)
- จุดที่ต้องมี log/alert แบบมีโครงสร้าง (ไม่มี PII): Stripe/Omise webhook (event id, type, ผล), cron deletion (request id, จำนวน object, ล้มเหลว), `closePosBill`/`voidPosBill` (bill id, ผล), AI token budget (scope, ผล)
- ห้าม log อีเมล, เบอร์โทร, token, รูป, เนื้อหาแชท

## 5. Backup / Restore

- ใน repo ไม่มีเอกสาร backup/restore (OPS-8) · ความสามารถ backup/PITR ของ Supabase plan ปัจจุบัน = **Unverified**
- ต้องมี: (1) ยืนยันชนิด/ความถี่ backup จาก dashboard (2) ขั้นตอน restore ไปยัง DB ใหม่ (ไม่ทับ Production) (3) ทดสอบ restore 1 ครั้งและบันทึกเวลา (4) Storage buckets backup แยก (ไม่ครอบคลุมโดย DB backup)
- Keystore Android + รหัสผ่าน ต้องมี backup ใน vault (MOB-7) — หายแล้วอัปเดตแอปไม่ได้ (ขึ้นกับ Play App Signing — Unverified)

## 6. Migration recovery

- `scripts/migrate.mjs` **ห้ามใช้กับ Production** (schema.sql รันทุกครั้ง, 82/101 ไฟล์มี BEGIN/COMMIT ของตัวเอง, ไม่มี advisory lock, ledger ใน Production ไม่ครบ — ARC-2/OPS-3)
- กระบวนการปัจจุบันที่ใช้ได้จริง: manual apply ทีละไฟล์หลังรีวิว (มีไฟล์ `RUN-ME-*.sql` นอก repo)
- ทุก migration ใหม่ต้องมี: (1) idempotent (`IF NOT EXISTS`) (2) pre-check query (read-only) (3) post-check query (4) rollback SQL หรือระบุว่า additive/irreversible (5) ประมาณจำนวนแถวที่กระทบสำหรับ data migration
- เอกสาร README/DEPLOY ต้องแก้ให้ตรงกับกระบวนการนี้ (ARC-4)

## 7. Release / Rollback (เสนอ)

1. Branch → PR → CI เขียว → รีวิว
2. Migration (ถ้ามี) apply ก่อนโค้ด และต้อง backward-compatible กับโค้ดเวอร์ชันก่อน
3. Deploy → runtime checks แบบไม่เขียนข้อมูล
4. Rollback โค้ด: Vercel instant rollback ไป deployment ก่อนหน้า · Rollback schema: เฉพาะเมื่อ additive และยืนยันว่าไม่มีข้อมูลใหม่ · Data migration: ต้องมี snapshot/backup ก่อน
5. Kill-switch (env flag) สำหรับฟีเจอร์ที่ย้อนไม่ได้: account deletion, payment fulfilment ใหม่
6. บันทึก release note (commit SHA, migrations, env changes) ใน repo

## 8. Commands ที่ห้ามรันจนกว่า G0 ผ่าน

`npm run dev`, `npm start`, `test:smoke`, `test:colors`, `test:shop-transfer-journal`, `test:shop-capital-journal`, HTTP+DB tests (`context`, `entry-context`, `booth-*`, `income-category`, `category-breakdown`, `stats-context`, `combined-summary`, `project-*`), `test:stripe-flow`, `db:migrate`, `db:cleanup-smoke`, scripts ใน `scripts/` ที่ไม่ผ่าน `pgClientOptions`
