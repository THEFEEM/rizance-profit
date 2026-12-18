"use client";

import Link from "next/link";
import { useState } from "react";
import { ReceiptText } from "lucide-react";
import { btnPrimary } from "./shared/ui";

const baht = new Intl.NumberFormat("th-TH");
const sales = 8500;
const openingExpenses = 5250;
const ice = 85;

export function HeroSection() {
  const [recorded, setRecorded] = useState(false);
  const expenses = openingExpenses + (recorded ? ice : 0);
  return (
    <section id="demo" className="relative mx-auto grid max-w-[1120px] scroll-mt-20 gap-8 px-6 py-10 lg:grid-cols-2 lg:items-center lg:gap-20 lg:py-24">
      <div>
        <h1 className="text-[clamp(38px,5vw,72px)] font-bold leading-tight">
          วันนี้ร้านเหลือ<br /><span className="text-[var(--rz-green)]">กำไรเท่าไร?</span>
        </h1>
        <p className="mt-5 max-w-md text-lg leading-relaxed text-[var(--rz-muted)]">
          ขายของทั้งวัน บิลเล็ก ๆ ก็ลืมจดได้ ลองบันทึกค่าน้ำแข็งหนึ่งบิล แล้วดูว่ากำไรวันนี้เปลี่ยนไปเท่าไร
        </p>
      </div>
      <div className="rounded-3xl border border-[var(--rz-border)] bg-[#0d192d] p-6 text-white shadow-xl sm:p-9">
        <p className="flex items-center gap-2 text-sm text-slate-300"><ReceiptText size={17} /> บัญชีวันนี้ · ข้อมูลร้านตัวอย่าง</p>
        <div aria-live="polite" aria-atomic="true">
          <p className="mt-7 text-sm">กำไรคงเหลือ</p>
          <strong className="block text-5xl leading-tight tabular-nums text-[var(--rz-green)]">฿{baht.format(sales - expenses)}</strong>
          <dl className="my-5 grid grid-cols-2 gap-3 border-y border-white/15 py-4">
            <div><dt className="text-sm text-slate-300">ยอดขาย</dt><dd>฿{baht.format(sales)}</dd></div>
            <div><dt className="text-sm text-slate-300">รายจ่าย</dt><dd>฿{baht.format(expenses)}</dd></div>
          </dl>
          {recorded && <p className="mb-4 text-sm">✓ บันทึกค่าน้ำแข็ง 85 บาทแล้ว</p>}
        </div>
        {recorded ? (
          <>
            <Link className={btnPrimary} href="/register">เริ่มจดบัญชีร้านของฉันฟรี</Link>
            <button type="button" className="ml-3 p-2 text-sm underline" onClick={() => setRecorded(false)}>ลองอีกครั้ง</button>
          </>
        ) : (
          <button type="button" className={btnPrimary} onClick={() => setRecorded(true)}>ลองจดค่าน้ำแข็ง 85 บาท</button>
        )}
      </div>
    </section>
  );
}
