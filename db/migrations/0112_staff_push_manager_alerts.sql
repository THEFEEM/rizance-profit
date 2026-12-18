-- 0112 — แยก "เครื่องผู้จัดการ" ออกจากเครื่องร้านทั่วไป · demo-1226 T1 ข้อ A1
--
-- ทำไม: pushStaff ส่งทุกเครื่องที่ลงทะเบียนกับร้าน รวมแท็บเล็ตหน้าเคาน์เตอร์
--   แจ้งเตือน "ยกเลิกบิล" จึงไปเด้งให้คนที่เพิ่งยกเลิกบิลเห็นเอง ไม่ใช่เจ้าของ
--
-- ตอนนี้: เครื่องที่เปิด "แจ้งเตือนผู้จัดการ" (ต้องปลดล็อก PIN ตอนเปิด) = manager_alerts true
--   แจ้งเตือนเรื่องเงิน (ยกเลิกบิล) ส่งเฉพาะเครื่องเหล่านี้ · ออเดอร์/แชทยังส่งทุกเครื่องเหมือนเดิม
--
-- รันซ้ำได้ · เครื่องเดิมทั้งหมดเป็น false (ต้องเปิดใหม่บนมือถือเจ้าของ)

BEGIN;

ALTER TABLE pos_staff_push_subs
  ADD COLUMN IF NOT EXISTS manager_alerts BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_pos_staff_push_subs_manager
  ON pos_staff_push_subs (user_id) WHERE manager_alerts;

COMMIT;
