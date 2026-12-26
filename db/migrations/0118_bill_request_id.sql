-- 0118_bill_request_id — กันบิลซ้ำ (T17b)
--
-- client_request_id   = รหัสประจำการขายที่ POS สร้าง 1 รหัสต่อ 1 ตะกร้า · กดซ้ำ/เน็ตหลุดแล้วส่งใหม่ = รหัสเดิม
-- client_request_hash = SHA-256 ของข้อมูลที่ส่งมาครั้งแรก · รหัสเดิมแต่ข้อมูลเปลี่ยน → ไม่คืนบิลเดิมแบบเงียบๆ
-- NULL = บิลเก่า / POS เวอร์ชันเก่า / บิลที่ระบบสร้างเอง (ขายได้ตามปกติ)
--
-- Additive · idempotent (รันซ้ำได้) · ไม่แตะบิล ยอดเงิน หรือสต็อกที่มีอยู่

ALTER TABLE pos_bills ADD COLUMN IF NOT EXISTS client_request_id   UUID;
ALTER TABLE pos_bills ADD COLUMN IF NOT EXISTS client_request_hash CHAR(64);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_bills_client_request_check') THEN
    ALTER TABLE pos_bills ADD CONSTRAINT pos_bills_client_request_check
      CHECK ((client_request_id IS NULL) = (client_request_hash IS NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS pos_bills_user_client_request_unique
  ON pos_bills (user_id, client_request_id) WHERE client_request_id IS NOT NULL;

-- self-check
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'pos_bills'
        AND column_name IN ('client_request_id', 'client_request_hash')) <> 2 THEN
    RAISE EXCEPTION '0118: columns missing';
  END IF;
  IF to_regclass('pos_bills_user_client_request_unique') IS NULL THEN
    RAISE EXCEPTION '0118: unique index missing';
  END IF;
END $$;
