-- 0117_stock_models — T17 (สเปก 10 · เฟส 1 · 1.1) รุ่น สี ไซซ์ ขนาดหน้า ราคา
--
-- SKU 1 ตัว = รุ่น + สี + ไซซ์ + ขนาดหน้า = 1 แถวใน pos_products (สร้างเมื่อใช้ครั้งแรก ไม่สร้างทุกคู่ล่วงหน้า)
--   ราคาตัวจริงอยู่ที่ stock_model_sizes · pos_products.sell_price ของ SKU เป็นสำเนาที่ปิดบิลอ่าน (lib/stock-models.ts ซิงก์ใน transaction เดียวกัน)
--   ราคาว่าง (NULL) = "รอราคา" → SKU ปิดขาย (is_active=false) แต่นับ/รับของได้
-- เปิดเฉพาะร้านขายของที่เจ้าของเปิดเอง (central_stock_enabled) · ร้านอาหารไม่เปลี่ยน
--
-- Additive · idempotent (รันซ้ำได้) · ไม่แก้ข้อมูลเดิม
-- FK ภายในใช้ NO ACTION (ตรวจตอนจบคำสั่ง) ลบบัญชีผู้ใช้จึงยัง CASCADE ได้

ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS central_stock_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS stock_models (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code          VARCHAR(12) NOT NULL CHECK (code ~ '^[A-Z0-9]+$'),
  name          VARCHAR(60) NOT NULL CHECK (btrim(name) <> ''),
  image_url     TEXT,
  has_face_size BOOLEAN NOT NULL DEFAULT false,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, code)
);

CREATE TABLE IF NOT EXISTS stock_model_sizes (
  model_id   UUID NOT NULL REFERENCES stock_models(id) ON DELETE CASCADE,
  size_code  VARCHAR(8) NOT NULL CHECK (size_code ~ '^[A-Z0-9]+$'),
  sort_order INTEGER NOT NULL DEFAULT 0,
  sell_price NUMERIC(12,2) CHECK (sell_price > 0),   -- NULL = รอราคา
  cost_price NUMERIC(12,2) CHECK (cost_price >= 0),  -- NULL = ยังไม่ใส่ต้นทุน
  is_active  BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (model_id, size_code)
);

-- รหัสสีห้ามซ้ำ · ชื่อสีซ้ำได้ (CR59 ดำ / AB12 ดำ)
CREATE TABLE IF NOT EXISTS stock_colors (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code       VARCHAR(12) NOT NULL CHECK (code ~ '^[A-Z0-9]+$'),
  name       VARCHAR(40) NOT NULL CHECK (btrim(name) <> ''),
  image_url  TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, code)
);

CREATE TABLE IF NOT EXISTS stock_model_colors (
  model_id  UUID NOT NULL REFERENCES stock_models(id) ON DELETE CASCADE,
  color_id  UUID NOT NULL REFERENCES stock_colors(id),
  is_active BOOLEAN NOT NULL DEFAULT true,
  PRIMARY KEY (model_id, color_id)
);

ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS model_id  UUID REFERENCES stock_models(id);
ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS color_id  UUID REFERENCES stock_colors(id);
ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS size_code VARCHAR(8);
ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS face_size NUMERIC(4,1);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_products_model_sku_check') THEN
    -- สินค้าเดิม: ว่างทั้งชุด · SKU ของรุ่น: ต้องมี รุ่น+สี+ไซซ์ และไม่ใช้สต็อกก้อนเดิม (stock_qty)
    ALTER TABLE pos_products ADD CONSTRAINT pos_products_model_sku_check CHECK (
      (model_id IS NULL AND color_id IS NULL AND size_code IS NULL AND face_size IS NULL)
      OR (model_id IS NOT NULL AND color_id IS NOT NULL AND size_code IS NOT NULL AND sku IS NOT NULL
          AND track_stock = false AND (face_size IS NULL OR face_size > 0))
    );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS pos_products_model_sku_unique
  ON pos_products (model_id, color_id, size_code, COALESCE(face_size, 0)) WHERE model_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_model_colors_color_idx ON stock_model_colors (color_id);
CREATE INDEX IF NOT EXISTS pos_products_color_idx ON pos_products (color_id) WHERE color_id IS NOT NULL;

ALTER TABLE stock_models       ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_model_sizes  ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_colors       ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_model_colors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stock_models, stock_model_sizes, stock_colors, stock_model_colors FROM PUBLIC;

-- self-check
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.tables WHERE table_schema = current_schema()
        AND table_name IN ('stock_models','stock_model_sizes','stock_colors','stock_model_colors')) <> 4
     OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema()
        AND ((table_name = 'pos_products' AND column_name IN ('model_id','color_id','size_code','face_size'))
          OR (table_name = 'pos_shop_settings' AND column_name = 'central_stock_enabled'))) <> 5 THEN
    RAISE EXCEPTION '0117: objects missing';
  END IF;
END $$;
