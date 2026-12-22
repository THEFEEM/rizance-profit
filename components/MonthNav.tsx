"use client";

import Link from "next/link";
import { addMonths } from "@/lib/date";

export function MonthNav({
  month,
  label,
  hrefPrefix = "/summary/monthly?mode=monthly&month=",
  maxMonth,
}: {
  month: string;
  label: string;
  hrefPrefix?: string;
  /** เดือนล่าสุดที่เลื่อนไปได้ (ไม่ใส่ = ไม่จำกัด) */
  maxMonth?: string;
}) {
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);

  function href(targetMonth: string) {
    return `${hrefPrefix}${targetMonth}`;
  }

  return (
    <div className="mx-4 mt-2 flex items-center justify-between gap-2 rounded-[14px] border-[0.5px] border-rz-border bg-rz-card px-2 py-1">
      <Link
        href={href(prev)}
        className="tap-target flex h-12 w-12 items-center justify-center rounded-full text-xl font-medium text-rz-muted active:bg-rz-elevated"
        aria-label="เดือนก่อนหน้า"
      >
        ◀
      </Link>
      <p className="min-w-0 flex-1 text-center text-base font-medium text-rz-text">{label}</p>
      {maxMonth && next > maxMonth ? (
        <span className="h-12 w-12" aria-hidden />
      ) : (
        <Link
          href={href(next)}
          className="tap-target flex h-12 w-12 items-center justify-center rounded-full text-xl font-medium text-rz-muted active:bg-rz-elevated"
          aria-label="เดือนถัดไป"
        >
          ▶
        </Link>
      )}
    </div>
  );
}
