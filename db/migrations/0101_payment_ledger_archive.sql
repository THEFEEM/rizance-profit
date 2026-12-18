-- 0101 — A-3.4 policy closure: minimal payment ledger retained after account deletion
--
-- ทำไม: ตอนลบบัญชี stripe_payments / payment_records ถูก CASCADE ทิ้งทั้งหมด (FK → users)
-- แต่รายการที่มีเงินเกิดขึ้นจริงอาจต้องใช้เพื่อบัญชี · dispute/refund · ป้องกันทุจริต · หน้าที่ทางกฎหมาย
--
-- การออกแบบ (AUDIT-a3-4-policy-closure.md §A):
--   · ตารางแยก — webhook Stripe/Omise ไม่รู้จักตารางนี้ จึงแตะมันไม่ได้
--   · ไม่มี user_id · อีเมล · ชื่อ · ชื่อร้าน · ไม่มี FK ไป users (แยกขาดจากบัญชีที่ถูกลบ)
--   · ผูกกับเหตุการณ์ลบผ่าน deletion_request_id เท่านั้น
--   · provider_reference = สิ่งที่ใช้ค้นในระบบผู้ให้บริการ (ข้อมูลบัตร/อีเมลอยู่ที่ผู้ให้บริการ)
--   · แถวถูกเขียนโดย executeAccountDeletion ภายในธุรกรรมเดียวกับการลบ (atomic)
--
-- สิ่งที่ migration นี้ **ไม่** ทำ: ไม่แก้ตารางเดิม · ไม่แก้ FK ใด ๆ · ไม่ย้ายข้อมูล
-- อายุการเก็บ: ยังไม่กำหนด (policy pending) — ไม่มีงานลบอัตโนมัติในไฟล์นี้
--
-- ⚠️ ยังไม่ถูกรันบน Production · รีวิวแล้วรันด้วยมือ **ก่อน** deploy โค้ด A-3.4
--    (ถ้า deploy โค้ดก่อน: executeAccountDeletion จะล้มที่ขั้น archive → rollback → ลบบัญชีไม่ได้ · fail closed)

BEGIN;

CREATE TABLE IF NOT EXISTS payment_ledger_archive (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  deletion_request_id UUID        REFERENCES account_deletion_requests(id) ON DELETE SET NULL,
  source              TEXT        NOT NULL
    CONSTRAINT payment_ledger_archive_source_check
    CHECK (source IN ('stripe_checkout', 'omise_charge')),
  provider_reference  TEXT        NOT NULL
    CONSTRAINT payment_ledger_archive_provider_reference_check
    CHECK (char_length(provider_reference) BETWEEN 1 AND 255),
  product             TEXT        NOT NULL,
  -- หน่วยย่อยของสกุลเงิน (สตางค์) · BIGINT เพราะ payment_records.amount numeric(10,2)×100 เกิน int4 ได้
  amount_minor        BIGINT      NOT NULL
    CONSTRAINT payment_ledger_archive_amount_minor_check CHECK (amount_minor >= 0),
  currency            TEXT        NOT NULL
    CONSTRAINT payment_ledger_archive_currency_check CHECK (currency ~ '^[a-z]{3}$'),
  status              TEXT        NOT NULL,
  period_days         INTEGER,
  paid_at             TIMESTAMPTZ,
  period_end_at       TIMESTAMPTZ,
  original_created_at TIMESTAMPTZ NOT NULL,
  archived_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payment_ledger_archive_source_ref_unique UNIQUE (source, provider_reference)
);

CREATE INDEX IF NOT EXISTS idx_payment_ledger_archive_deletion_request
  ON payment_ledger_archive (deletion_request_id);

COMMENT ON TABLE payment_ledger_archive IS
  'A-3.4: minimal payment records retained after account deletion. No user identity, no FK to users. Retention period: not yet defined.';

COMMIT;


