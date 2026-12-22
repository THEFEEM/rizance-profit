"use client";

import { ThaiDateInput } from "@/components/ui/ThaiDateInput";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MonthNav } from "@/components/MonthNav";
import { currentMonth, formatMonthLabel, today } from "@/lib/date";
import type { StatsRange } from "@/lib/stats-range";

const TAB =
  "tap-target flex min-h-12 items-center justify-center rounded-full px-1 text-sm font-medium transition-colors";
const ON = "bg-rz-green text-rz-bg";
const OFF = "text-rz-muted active:bg-rz-elevated";

/** S9 (T14) — แถบเลือกช่วงเวลาแถวเดียว + ช่วงวันที่ใต้แถบเสมอ */
export function StatsRangeTabs({ range, entryCount }: { range: StatsRange; entryCount: number }) {
  const router = useRouter();
  const [customOpen, setCustomOpen] = useState(range.key === "custom");
  const [from, setFrom] = useState(range.start);
  const [to, setTo] = useState(range.end);
  const active = customOpen ? "custom" : range.key;

  const links = [
    { key: "today", href: "/summary?period=today", label: "วันนี้" },
    { key: "last_7", href: "/summary?period=last_7", label: "7 วัน" },
    {
      key: "month",
      href: "/summary?period=month",
      label: range.month && range.month !== currentMonth() ? "รายเดือน" : "เดือนนี้",
    },
  ] as const;

  return (
    <div className="px-4 pt-3">
      <nav
        aria-label="ช่วงเวลา"
        className="grid grid-cols-4 gap-1 rounded-full border-[0.5px] border-rz-border bg-rz-card p-1"
      >
        {links.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={active === t.key ? "page" : undefined}
            onClick={() => setCustomOpen(false)}
            className={`${TAB} ${active === t.key ? ON : OFF}`}
          >
            {t.label}
          </Link>
        ))}
        <button
          type="button"
          aria-expanded={customOpen}
          onClick={() => setCustomOpen((v) => (range.key === "custom" ? true : !v))}
          className={`${TAB} ${active === "custom" ? ON : OFF}`}
        >
          เลือกเอง
        </button>
      </nav>

      {customOpen ? (
        <form
          className="mt-2 grid grid-cols-2 gap-2 rounded-[14px] border-[0.5px] border-rz-border bg-rz-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (from && to) router.push(`/summary?period=custom&from=${from}&to=${to}`);
          }}
        >
          {(
            [
              ["ตั้งแต่", from, setFrom],
              ["ถึง", to, setTo],
            ] as const
          ).map(([label, value, set]) => (
            <label key={label} className="min-w-0 text-xs text-rz-muted">
              {label}
              <ThaiDateInput
                required
                value={value}
                max={today()}
                onChange={(e) => set(e.target.value)}
                className="mt-1 h-12 w-full min-w-0 rounded-[11px] border-[0.5px] border-rz-border bg-rz-elevated px-2 text-sm text-rz-text outline-none focus:border-rz-green"
              />
            </label>
          ))}
          <button
            type="submit"
            className="tap-target col-span-2 min-h-12 rounded-[11px] bg-rz-btn text-sm font-medium text-rz-bg active:opacity-90"
          >
            ดูช่วงนี้
          </button>
        </form>
      ) : null}

      <p className="pt-2 text-center text-xs text-rz-hint">
        {range.label} · {entryCount > 0 ? `${entryCount.toLocaleString("en-US")} รายการ` : "ยังไม่มีรายการ"}
      </p>

      {range.key === "month" && range.month ? (
        <div className="-mx-4">
          <MonthNav
            month={range.month}
            label={formatMonthLabel(range.month)}
            hrefPrefix="/summary?period=month&month="
            maxMonth={currentMonth()}
          />
        </div>
      ) : null}
    </div>
  );
}
