export function ChatEmptyState() {
  return (
    <div className="py-12 text-center">
      <p className="text-sm font-medium text-rz-text">สวัสดีครับ Rizq ผู้ช่วยการเงินของคุณ</p>
      <p className="mt-2 text-xs text-rz-muted">พิมพ์ หรือ แนบสลิปได้เลย เช่น</p>
      <div className="mt-3 flex flex-col gap-1.5 text-xs text-rz-hint">
        <span>&quot;ขายได้ 3200 เงินสด 1200 โอน 2000&quot;</span>
        <span>&quot;จ่ายค่าส่ง Flash 85&quot;</span>
        <span>&quot;สัปดาห์นี้อะไรขายดี ควรทำอะไรต่อ&quot;</span>
        <span>&quot;เอาเงินร้านไปใช้ส่วนตัว 500&quot;</span>
        <span className="mt-1">&quot;📷 แนบสลิปให้ Rizq อ่าน&quot;</span>
      </div>
    </div>
  );
}
