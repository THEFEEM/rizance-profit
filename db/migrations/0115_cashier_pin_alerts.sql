-- 0115_cashier_pin_alerts — A9 + A10 (T13 · demo-1226)
--
-- A9 PIN ต่อพนักงาน + ชื่อคนขายบนบิล
--   employees.pos_pin_hash      bcrypt ของ PIN 4–6 หลัก (ไม่เก็บ PIN จริง) · NULL = ยังไม่ตั้ง
--   employees.pos_pin_updated_at เวอร์ชันของ PIN → คุกกี้คนขายใบเก่าใช้ไม่ได้ทันทีเมื่อเปลี่ยน PIN
--   pos_bills.cashier_employee_id / cashier_name  snapshot คนขาย ณ ตอนปิดบิล (เปลี่ยนชื่อทีหลังไม่กระทบประวัติ)
--   pos_shop_settings.require_cashier_pin  เปิด = ปิดบิลไม่ได้ถ้ายังไม่มีคนขาย (ค่าเริ่มต้นปิด = ทำงานเหมือนเดิม)
-- A10 แจ้งเจ้าของเมื่อส่วนลดเกินเกณฑ์
--   pos_shop_settings.discount_alert_pct  % ของราคาป้าย · NULL = ปิดการแจ้ง · ค่าเริ่มต้น 20
--
-- Additive · idempotent (รันซ้ำได้) · ไม่แตะข้อมูลเดิม

ALTER TABLE employees ADD COLUMN IF NOT EXISTS pos_pin_hash       VARCHAR(72);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pos_pin_updated_at TIMESTAMPTZ;
-- กันเดา PIN 4–6 หลัก: ผิดครบ 5 ครั้ง ล็อกคนนั้น 5 นาที (เหมือน PIN ผู้จัดการ)
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pos_pin_failed_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pos_pin_locked_until    TIMESTAMPTZ;

ALTER TABLE pos_bills ADD COLUMN IF NOT EXISTS cashier_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE pos_bills ADD COLUMN IF NOT EXISTS cashier_name        VARCHAR(120);

ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS require_cashier_pin BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pos_shop_settings ADD COLUMN IF NOT EXISTS discount_alert_pct  NUMERIC(5,2) DEFAULT 20;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_pos_pin_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_pos_pin_check
      CHECK (pos_pin_hash IS NULL OR pos_pin_updated_at IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pos_shop_settings_discount_alert_check') THEN
    ALTER TABLE pos_shop_settings ADD CONSTRAINT pos_shop_settings_discount_alert_check
      CHECK (discount_alert_pct IS NULL OR (discount_alert_pct > 0 AND discount_alert_pct <= 100));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pos_bills_cashier
  ON pos_bills (cashier_employee_id) WHERE cashier_employee_id IS NOT NULL;

-- self-check
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE (table_name = 'employees' AND column_name IN ('pos_pin_hash','pos_pin_updated_at','pos_pin_failed_attempts','pos_pin_locked_until'))
         OR (table_name = 'pos_bills' AND column_name IN ('cashier_employee_id','cashier_name'))
         OR (table_name = 'pos_shop_settings' AND column_name IN ('require_cashier_pin','discount_alert_pct'))) <> 8 THEN
    RAISE EXCEPTION '0115: columns missing';
  END IF;
END $$;
