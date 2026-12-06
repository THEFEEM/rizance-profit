import Link from "next/link";
import { btnGhost, btnPrimary, focusRing, wrap } from "./shared/ui";
import { InstallAppButton } from "./InstallAppButton";

export function HeroSection() {
  return (
    <section className={wrap}>
      <div className="grid items-center gap-8 py-10 lg:grid-cols-2 lg:gap-16 lg:py-20">
        <div>
          <h1 className="mb-5 font-serif text-[clamp(34px,4.6vw,56px)] font-bold leading-tight">
            วันนี้ร้านเหลือ<span className="text-rz-green">กำไรเท่าไร?</span>
          </h1>
          <p className="mb-7 max-w-md text-base leading-relaxed text-rz-muted">
            พิมพ์รายรับรายจ่ายเหมือนคุยกับคนในร้าน แล้วให้ Rizq ช่วยจดและสรุปยอดของวันนี้
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/register" className={btnPrimary}>เริ่มใช้ฟรี</Link>
            <a href="#example" className={btnGhost}>ดูตัวอย่างการจด</a>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 text-sm text-rz-muted">
            <span>สมัครบนเว็บได้เลย ไม่ต้องผูกบัตร</span>
            <InstallAppButton label="ติดตั้งแอป" className={`inline-flex min-h-11 items-center rounded-md text-rz-green ${focusRing}`} />
          </div>
        </div>
        <div className="rounded-2xl border border-rz-border bg-rz-card p-5 sm:p-7">
          <p className="mb-4 text-sm text-rz-muted">ร้านตัวอย่าง · ข้อมูลจำลอง</p>
          <p className="mb-3 ml-auto w-fit rounded-xl bg-rz-green px-4 py-3 text-sm text-rz-bg">
            ซื้อวัตถุดิบ 480 บาท จ่ายเงินโอน
          </p>
          <div className="rounded-xl border border-rz-border bg-rz-elevated p-4">
            <p className="mb-1 text-sm font-semibold text-rz-green">Rizq · บันทึกแล้ว</p>
            <p className="text-sm">รายจ่าย ฿480 · วัตถุดิบ · เงินโอน</p>
          </div>
        </div>
      </div>
    </section>
  );
}
