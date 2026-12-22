import Link from "next/link";
import { formatDayShort } from "@/lib/date";
import { formatMoney, moneySign } from "@/lib/money";
import type { MonthlySummary } from "@/types";

/** รายการรายวันของเดือน — แตะเพื่อดูรายการของวันนั้น */
export function MonthDaysList({ days, currency }: { days: MonthlySummary["days"]; currency: string }) {
  return (
    <div className="mt-6">
      <h2 className="px-4 pb-2 text-sm font-medium text-rz-text">รายวัน</h2>
      {days.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-rz-hint">ยังไม่มีรายการในเดือนนี้</p>
      ) : (
        <ul className="mx-4 divide-y divide-rz-border overflow-hidden rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
          {days.map((day) => {
            const sign = moneySign(day.profit);
            const profitColor = sign > 0 ? "text-rz-green" : sign < 0 ? "text-rz-red" : "text-rz-hint";
            return (
              <li key={day.date}>
                <Link
                  href={`/summary/monthly?mode=daily&date=${day.date}`}
                  className="tap-target flex items-center justify-between gap-2 px-4 py-3.5 active:bg-rz-elevated"
                >
                  <span className="shrink-0 text-sm font-medium text-rz-text">{formatDayShort(day.date)}</span>
                  <span className="rz-tabular text-right text-xs text-rz-muted">
                    <span className="text-rz-green">+{formatMoney(day.income, currency)}</span>{" "}
                    <span className="text-rz-red">−{formatMoney(day.expense, currency)}</span>
                    {" = "}
                    <span className={`font-medium ${profitColor}`}>{formatMoney(day.profit, currency)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
