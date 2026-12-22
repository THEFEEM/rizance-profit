"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { formatDateLabel } from "@/lib/date";
import { formatMoney } from "@/lib/money";
import { ChevronRight } from "lucide-react";
import { ProgressLine } from "@/components/stats/BreakdownSection";
import type { CategoryBreakdownEntry } from "@/components/stats/CategoryBreakdownPanel";

export type CategoryProgressRow = {
  category: string;
  label: string;
  icon: ReactNode;
  amount: string;
  percentage: number;
  count: number;
};

export function CategoryProgressList({
  rows,
  entriesByCategory,
  currency = "THB",
  tone = "income",
  accent = "green",
}: {
  rows: CategoryProgressRow[];
  entriesByCategory: Record<string, CategoryBreakdownEntry[]>;
  currency?: string;
  tone?: "income" | "expense";
  accent?: "green" | "amber" | "purple" | "rose";
}) {
  const [open, setOpen] = useState<string | null>(null);
  const barClass =
    tone === "expense"
      ? "bg-rz-red"
      : accent === "rose"
        ? "bg-rz-rose"
        : accent === "amber"
          ? "bg-rz-amber"
          : accent === "purple"
            ? "bg-rz-purple"
            : "bg-rz-green";
  const amountClass = tone === "expense" ? "text-rz-red" : "text-rz-green";

  if (rows.length === 0) return null;

  return (
    <ul className="divide-y divide-rz-border">
      {rows.map((row) => {
        const entries = entriesByCategory[row.category] ?? [];
        // ไม่มีรายการย่อยส่งมา (เช่นแผ่นสรุปเดือน) → ไม่มีลูกศร เพราะกดแล้วไม่มีอะไรเปิด
        const expandable = entries.length > 0;
        const expanded = expandable && open === row.category;

        return (
          <li key={row.category}>
            <button
              type="button"
              disabled={!expandable}
              onClick={() => setOpen(expanded ? null : row.category)}
              className="tap-target flex w-full items-center gap-3 px-4 py-3.5 text-left active:bg-rz-elevated"
              aria-expanded={expandable ? expanded : undefined}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden>
                {row.icon}
              </span>
              <div className="min-w-0 flex-1">
                <ProgressLine
                  label={row.label}
                  amount={formatMoney(row.amount, currency)}
                  percentage={row.percentage}
                  barClass={barClass}
                  amountClass={amountClass}
                />
                <p className="mt-1 text-xs text-rz-hint">{row.count} รายการ</p>
              </div>
              {expandable ? (
                <ChevronRight
                  className={`h-6 w-6 shrink-0 text-rz-muted transition-transform ${expanded ? "rotate-90" : ""}`}
                  strokeWidth={2}
                  aria-hidden
                />
              ) : null}
            </button>
            {expanded && (
              <ul className="border-t-[0.5px] border-rz-border bg-rz-elevated/50">
                {entries.map((e) => (
                  <li
                    key={e.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 pl-12 text-sm"
                  >
                    <span className="min-w-0 flex-1 truncate text-rz-muted">
                      {formatDateLabel(e.entryDate)}
                      {e.note ? ` · ${e.note}` : ""}
                    </span>
                    <span className={`shrink-0 font-medium rz-tabular ${amountClass}`}>
                      {formatMoney(e.amount, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
