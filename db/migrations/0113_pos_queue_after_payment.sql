-- 0113_pos_queue_after_payment — D1 (T5 · demo-1226)
--
-- ร้านขายของ (ไม่ต้องทำอาหาร) จ่ายแล้วจบบิล ไม่ต้องเข้าคิว "รอทำ"
--   true  (ค่าเริ่มต้น) = ทำงานเหมือนเดิม: บิลที่จ่ายแล้วสร้างออเดอร์ช่อง pos เข้าคิว
--   false = ไม่สร้างออเดอร์ในคิว (บิลและรายรับลงบัญชีตามปกติ)
-- idempotent: รันซ้ำได้

ALTER TABLE pos_shop_settings
  ADD COLUMN IF NOT EXISTS queue_after_payment BOOLEAN NOT NULL DEFAULT true;
