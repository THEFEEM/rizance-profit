-- 0111 — ปิดเงินสดแบบปิดตา (blind count) · demo-1226 T1 ข้อ A6
--
-- ทำไม: เดิม server ส่ง expected_cash / cash_sales มาให้ระหว่างนับ (โชว์เป็นตัวจางในช่องนับ)
--   คนนับจึงรู้ว่า "ควรมีเท่าไร" ก่อนนับ → หยิบส่วนเกินออกได้โดยปิดยอดยังตรง
--
-- ตอนนี้ 2 จังหวะ:
--   1) count  → บันทึก counted_cash + counted_at (ล็อก แก้ไม่ได้)  · ก่อนหน้านี้ API ไม่ส่งยอดคาดเลย
--   2) close  → ใช้ counted_cash ที่ล็อกไว้ คำนวณ expected/difference ณ วินาทีปิด (เหมือนเดิม)
--   หลัง count ห้ามเพิ่มรายจ่ายเงินสด / เติม-ถอน (กันเอามาปิดยอดที่ขาด)
--
-- รันซ้ำได้ (IF NOT EXISTS) · ไม่แตะแถวเดิม — เช็คที่ปิดไปแล้ว counted_* เป็น NULL ได้

BEGIN;

ALTER TABLE daily_cash_checks
  ADD COLUMN IF NOT EXISTS counted_cash NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS counted_at   TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'daily_cash_checks'::regclass AND conname = 'daily_cash_checks_counted_check'
  ) THEN
    ALTER TABLE daily_cash_checks
      ADD CONSTRAINT daily_cash_checks_counted_check CHECK (
        (counted_cash IS NULL AND counted_at IS NULL)
        OR (counted_cash IS NOT NULL AND counted_cash >= 0 AND counted_at IS NOT NULL)
      );
  END IF;
END $$;

COMMIT;
