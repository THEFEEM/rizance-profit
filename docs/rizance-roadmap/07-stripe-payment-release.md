# เตรียมปล่อย Stripe Payment Integrity

ฐานอ้างอิง `2c3bdc0` จากการเทียบไฟล์ของ Vercel Production ใช้โค้ด Stripe จาก `32c035e` บนสาขา `rizance/release-stripe-payment-integrity`

## ขอบเขตรุ่นปล่อย

- Webhook ตรวจลายเซ็น โหมด Live/Sandbox สถานะชำระ ยอด สกุลเงิน บัญชีลูกค้า และรายการบน Subscription ก่อนเปิดสิทธิ์
- บันทึก Event ID และปรับสิทธิ์ใน transaction เดียวกัน Checkout ที่เสร็จแล้วใช้ซ้ำไม่ได้ การต่ออายุใช้วันหมดอายุที่มากกว่า และการยกเลิกมีผลกับ Subscription ที่ผูกกับบัญชีเท่านั้น
- `0106_stripe_webhook_integrity.sql` เพิ่ม `stripe_webhook_events` พร้อม RLS และ `users.stripe_checkout_created` โดยใช้ `token_consumptions` จาก `0105` ที่มีอยู่แล้ว
- โค้ดส่วน checkout เดิม ราคา Business ฿99 สิทธิ์ที่ให้ฟรี และระบบ AI/OCR ใช้ชุดเดิม

## หลักฐานการตรวจ

| งาน | ผล | ขอบเขต |
| --- | --- | --- |
| Migration จากโครงสร้างที่มี `0105` | ผ่าน | PostgreSQL 17 บน loopback ตรวจว่า Business เดิมและแถวเครดิตที่คืนแล้วอยู่ครบ และ RLS เปิด |
| Stripe handler | ผ่าน 6/6 | ลายเซ็นจำลองและ Stripe API จำลองบน PostgreSQL จริง ครอบคลุมสถานะชำระ ยอด บัญชีผู้จ่าย retry ซ้ำ เหตุการณ์ผิดลำดับ และสมาชิกเดิม |
| AI/OCR regression | ผ่าน 6/6 | ทดสอบเครดิตพร้อมกัน การเรียกซ้ำ การคืนเครดิตเมื่อประมวลผลไม่ได้ และภาพว่าง |
| TypeScript | ผ่าน | `tsc --noEmit` |
| Production build ในเครื่อง | ผ่าน | `npm run build -- --webpack` มีคำเตือน Next.js middleware และ optional dependency `supports-color` ใน Omise |
| Stripe Checkout Sandbox | ผ่านกับโค้ด Stripe ต้นทาง | รอบก่อนทดสอบบัตรปฏิเสธ บัตรสำเร็จ และนำเหตุการณ์จริงมาทดสอบซ้ำในเครื่อง ให้ยืนยัน Checkout ถึงหน้าแพ็กเกจอีกครั้งจากรุ่นนี้ก่อนปล่อย |
| Stripe Live | ตรวจการตั้งค่าแล้ว | บัญชี Active ปลายทาง `rizance.com` ตอบ `308` ส่วน `rizance.app` ไม่มีรายการส่งในช่วงที่ตรวจ ค่าลายเซ็นและการส่ง Live ถึงแอปยังรอยืนยัน |

## ลำดับเตรียมและปล่อย

1. ทดสอบหน้า Checkout และหน้าแพ็กเกจ Business จาก build นี้ใน Stripe Sandbox กับฐานข้อมูลแยก เก็บผลชำระสำเร็จ ถูกปฏิเสธ และตรวจวันหมดอายุหลังส่ง webhook ซ้ำ
2. ก่อนเปลี่ยน Production ตรวจ alias และ schema ซ้ำ บันทึก Deployment ID สำหรับอ้างอิงและสถานะปลายทาง Stripe ทั้งสอง ใช้ช่องทางจัดการ secret ของ Vercel ตรวจว่าปลายทางที่เลือกและ signing secret เป็นคู่เดียวกัน
3. หลังได้รับอนุมัติ ให้รัน `0106` ก่อน deploy โค้ด webhook ใหม่ ยืนยันว่าตาราง คอลัมน์ และ RLS พร้อม แล้วตรวจว่าโดเมนชี้ไปที่ชุดที่ได้รับอนุมัติ
4. กำหนดปลายทางเดียวสำหรับ webhook Live ที่ `https://www.rizance.com/api/webhooks/stripe` ใช้ Snapshot events จากบัญชีนี้ เปิด `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `invoice.payment_succeeded` และ `customer.subscription.deleted` ตัว handler รองรับ `invoice.paid` เป็นทางเลือกสำหรับการต่ออายุ
5. ตรวจผลส่งและ HTTP `2xx` ใน Workbench พร้อมสถานะการชำระและสิทธิ์ใน Rizance จัดการปลายทางซ้ำเมื่อยืนยันว่าปลายทางหลักส่งได้ และตรวจเหตุการณ์ค้างก่อน replay การสมัคร Live เพื่อทดสอบต้องขออนุมัติรายการเงินจริงแยก

## แผนเมื่อเกิดปัญหาหลังปล่อย

- หากส่งไม่ได้ ให้ตรวจรหัสตอบกลับ URL และคู่ signing secret แล้วแก้การตั้งค่าการส่งก่อน ตรวจรายการที่เข้าคิว retry ใน Workbench
- หากเกิดข้อผิดพลาดในโค้ด ให้เก็บ schema และประวัติ webhook ไว้เพื่อกระทบยอด ให้พิจารณาหยุดเปิด Checkout ใหม่ชั่วคราวตามอนุมัติและแก้ไปข้างหน้า ชุดก่อนหน้าอาจเปิดสิทธิ์โดยไม่มีการตรวจ `paid` จึงต้องประเมินผลด้านนี้ก่อนย้อน deployment
- เมื่อระบบกลับมาพร้อม ให้กระทบยอด Stripe กับรายการในแอปและตรวจเหตุการณ์ค้างทีละรายการก่อนส่งซ้ำ

[คู่มือ Stripe Webhooks](https://docs.stripe.com/webhooks)
