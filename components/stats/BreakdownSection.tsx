import type { ReactNode } from "react";

export function BreakdownSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="px-4">
      <h2 className="mb-2.5 text-sm font-medium text-rz-text">{title}</h2>
      <div className="overflow-hidden rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
        {children}
      </div>
    </section>
  );
}

/**
 * S11 (T14) — แถบสัดส่วนแบบเดียวทั้งแอป
 * บรรทัดบน: ชื่อ … ยอด · บรรทัดล่าง: แถบ + % ที่ปลายแถบเสมอ (กว้างคงที่ แถบทุกแถวยาวเท่ากัน)
 */
export function ProgressLine({
  label,
  amount,
  percentage,
  barClass,
  amountClass,
}: {
  label: string;
  amount: string;
  percentage: number;
  barClass: string;
  amountClass: string;
}) {
  const pct = Math.min(100, Math.max(0, percentage));
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-medium text-rz-text">{label}</span>
        <span className={`rz-tabular shrink-0 font-medium ${amountClass}`}>{amount}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-rz-elevated">
          <div className={`h-full rounded-full ${barClass}`} style={{ width: `${pct}%` }} />
        </div>
        <span className="w-9 shrink-0 text-right text-xs tabular-nums text-rz-hint">{pct.toFixed(0)}%</span>
      </div>
    </div>
  );
}

export function ProgressBarRow({
  icon,
  label,
  amount,
  percentage,
  tone = "green",
}: {
  /** ReactNode (Lucide / ProjectIconBox) — ไม่รับ emoji string อีกต่อไป */
  icon?: ReactNode;
  label: string;
  amount: string;
  percentage: number;
  tone?: "green" | "red" | "amber" | "purple";
}) {
  const barClass =
    tone === "green"
      ? "bg-rz-green"
      : tone === "red"
        ? "bg-rz-red"
        : tone === "amber"
          ? "bg-rz-amber"
          : "bg-rz-purple";

  return (
    <div className="flex items-center gap-3 px-4 py-3.5">
      {icon && (
        <span className="flex shrink-0 items-center justify-center leading-none" aria-hidden>
          {icon}
        </span>
      )}
      <ProgressLine
        label={label}
        amount={amount}
        percentage={percentage}
        barClass={barClass}
        amountClass={tone === "red" ? "text-rz-red" : "text-rz-green"}
      />
    </div>
  );
}
