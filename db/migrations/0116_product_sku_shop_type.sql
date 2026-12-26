-- 0116_product_sku_shop_type — D4 + D2 (T16)
--
-- D4 รหัสสินค้า (SKU) ไม่บังคับ · ห้ามซ้ำในร้านเดียวกัน ไม่สนตัวพิมพ์เล็ก/ใหญ่ (ts-01 = TS-01)
-- D2 ประเภทร้าน: 'food' = ร้านอาหาร/เครื่องดื่ม · 'goods' = ร้านขายของ · NULL = ยังไม่เคยเลือก (หน้าจอเหมือนเดิม)
--    ร้านที่เคยตั้ง "จ่ายแล้วจบบิล" (0113 = false) เลือกคำว่า "ร้านขายของ" มาแล้ว → ใส่ให้เป็น goods
--
-- Additive · idempotent (รันซ้ำได้) · ไม่แตะบิล ยอดเงิน หรือสต็อก

ALTER TABLE pos_products      ADD COLUMN IF NOT EXISTS sku       VARCHAR(40);
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS shop_type VARCHAR(10);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_products_sku_check') THEN
    ALTER TABLE pos_products ADD CONSTRAINT pos_products_sku_check
      CHECK (sku IS NULL OR (sku = btrim(sku) AND sku <> ''));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_shop_settings_shop_type_check') THEN
    ALTER TABLE pos_shop_settings ADD CONSTRAINT pos_shop_settings_shop_type_check
      CHECK (shop_type IS NULL OR shop_type IN ('food', 'goods'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS pos_products_user_sku_unique
  ON pos_products (user_id, lower(sku)) WHERE sku IS NOT NULL;

UPDATE pos_shop_settings SET shop_type = 'goods'
 WHERE shop_type IS NULL AND queue_after_payment = false;

-- self-check
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND ((table_name = 'pos_products' AND column_name = 'sku')
          OR (table_name = 'pos_shop_settings' AND column_name = 'shop_type'))) <> 2 THEN
    RAISE EXCEPTION '0116: columns missing';
  END IF;
END $$;
