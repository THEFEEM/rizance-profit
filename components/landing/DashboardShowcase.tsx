import { sectionPad, sectionSub, sectionTitle, wrap } from "./shared/ui";

const totals = [
  { label: "รายรับ", amount: "฿3,200", tone: "text-rz-text" },
  { label: "รายจ่าย", amount: "฿1,280", tone: "text-rz-text" },
  { label: "รายรับหักรายจ่าย", amount: "฿1,920", tone: "text-rz-green" },
];

export function DashboardShowcase() {
  return (
    <section id="example" className={`${sectionPad} scroll-mt-24 pt-0`}>
      <div className={wrap}>
        <h2 className={sectionTitle}>จดแล้ว ยอดวันนี้เปลี่ยนอย่างไร</h2>
        <p className={sectionSub}>
          ก่อนซื้อวัตถุดิบ ร้านเหลือ ฿2,400 เมื่อบันทึกรายจ่าย ฿480 ยอดเหลือ ฿1,920
        </p>
        <div className="mt-6 rounded-2xl border border-rz-border bg-rz-card p-5 sm:p-7">
          <p className="mb-4 text-sm text-rz-muted">ร้านตัวอย่าง · สรุปวันนี้ · ข้อมูลจำลอง</p>
          <dl className="grid gap-3 sm:grid-cols-3">
            {totals.map(({ label, amount, tone }) => (
              <div key={label} className="rounded-xl border border-rz-border p-4">
                <dt className="text-sm text-rz-muted">{label}</dt>
                <dd className={`mt-1 font-mono text-2xl font-semibold ${tone}`}>{amount}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 border-t border-rz-border pt-4 text-sm text-rz-muted">
            รายการล่าสุด · วัตถุดิบ ฿480 · เงินโอน
          </p>
        </div>
      </div>
    </section>
  );
}
