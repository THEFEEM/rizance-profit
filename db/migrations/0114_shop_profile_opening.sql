-- 0114_shop_profile_opening — E2 + B5 (T12 · demo-1226)
--
-- E2 ข้อมูลร้านแยกจากผู้ใช้: ที่อยู่ · เบอร์ · เลขผู้เสียภาษี (ชื่อร้านยังอยู่ที่ users.shop_name · โลโก้ที่ brand_logo_url จาก 0095)
--    ใช้บนใบเสร็จดิจิทัล POS
-- B5 ยอดเงินตั้งต้น (เงินที่มีอยู่ก่อนเริ่มใช้แอป) แยกเงินสด/โอน → computeShopOnHand บวกเข้า
--
-- Additive · idempotent (รันซ้ำได้) · ไม่แตะข้อมูลเดิม

ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS shop_address     TEXT;
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS shop_phone       VARCHAR(30);
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS shop_tax_id      VARCHAR(13);
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS opening_cash     NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS opening_transfer NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS opening_set_at   TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_shop_settings_shop_profile_check') THEN
    ALTER TABLE pos_shop_settings ADD CONSTRAINT pos_shop_settings_shop_profile_check
      CHECK (
        (shop_address IS NULL OR char_length(shop_address) <= 300)
        AND (shop_tax_id IS NULL OR shop_tax_id ~ '^[0-9]{13}$')
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_shop_settings_opening_check') THEN
    ALTER TABLE pos_shop_settings ADD CONSTRAINT pos_shop_settings_opening_check
      CHECK (opening_cash >= 0 AND opening_transfer >= 0);
  END IF;
END $$;

-- self-check
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_name = 'pos_shop_settings'
        AND column_name IN ('shop_address','shop_phone','shop_tax_id','opening_cash','opening_transfer','opening_set_at')) <> 6 THEN
    RAISE EXCEPTION '0114: columns missing';
  END IF;
END $$;

-- ตรวจหลังรัน:
-- SELECT column_name, data_type, column_default FROM information_schema.columns
--  WHERE table_name='pos_shop_settings' AND column_name IN ('shop_address','shop_phone','shop_tax_id','opening_cash','opening_transfer','opening_set_at');
-- SELECT count(*) FROM pos_shop_settings WHERE opening_cash <> 0 OR opening_transfer <> 0;  -- ต้องเป็น 0 ทันทีหลังรัน
