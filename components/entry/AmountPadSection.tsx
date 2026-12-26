"use client";

import { AmountInput } from "@/components/ui/AmountInput";
import { QuickAmountPad, formatTyped } from "@/components/QuickAmountPad";
import { currencySymbol } from "@/lib/money";

export function AmountPadSection({
  raw,
  onChange,
  onSave,
  saving = false,
  closed = false,
  saveLabel = "SAVE",
  accent = "green",
  saveTone,
  currency = "THB",
  tone = "income",
  expanded,
  amountInForm = false,
  onToggle,
  closedMessage = "ฟอร์มถูกปิดใช้งาน",
}: {
  raw: string;
  onChange: (next: string) => void;
  onSave: () => void;
  saving?: boolean;
  closed?: boolean;
  saveLabel?: string;
  accent?: "green" | "amber" | "rose" | "blue";
  saveTone?: "green" | "amber" | "red" | "rose" | "blue";
  currency?: string;
  tone?: "income" | "expense" | "neutral";
  closedMessage?: string;
  expanded?: boolean;
  amountInForm?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  if (expanded === false && onToggle && !closed) {
    const saveColor = saveTone === "red" ? "bg-rz-red" : saveTone === "blue" ? "bg-rz-blue" : "bg-rz-green";
    return (
      <div className="flex shrink-0 gap-2 border-t border-rz-border bg-rz-bg p-3">
        {!amountInForm && <button type="button" aria-expanded={false} disabled={saving}
          className="tap-target flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 rounded-xl border border-rz-border bg-rz-card px-3 py-2 text-rz-text"
          onClick={() => onToggle(true)}>
          <span className="text-sm text-rz-muted">จำนวนเงิน</span>
          <span className="rz-tabular break-all text-lg font-medium">{currencySymbol(currency)}{formatTyped(raw) || "0"}</span>
        </button>}
        {/* F6 (T16) — ยังไม่ใส่เงิน: ปุ่มบอกเหตุผลและเปิดแป้นตัวเลขให้ (เดิมแค่จางลง กดไม่ติด) */}
        {Number(raw) > 0 ? (
          <button type="button" disabled={saving}
            className={`tap-target min-h-12 flex-1 rounded-xl px-3 py-2 text-sm font-medium text-rz-bg disabled:opacity-40 ${saveColor}`}
            onClick={onSave}>
            {saving ? "กำลังบันทึก…" : saveLabel}
          </button>
        ) : (
          <button type="button" disabled={saving} aria-expanded={false}
            className="tap-target min-h-12 flex-1 rounded-xl border border-rz-border bg-rz-elevated px-3 py-2 text-sm font-medium text-rz-text disabled:opacity-40"
            onClick={() => onToggle(true)}>
            ใส่จำนวนเงินก่อน
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="shrink-0 border-t-[0.5px] border-rz-border bg-rz-bg">
      <AmountInput value={formatTyped(raw)} tone={tone} currency={currency} compact />
      <div className="px-2 pb-3">
        {closed ? (
          <p className="px-2 py-4 text-center text-sm text-rz-hint">{closedMessage}</p>
        ) : (
          <QuickAmountPad
            value={raw}
            onChange={onChange}
            onSave={onSave}
            saving={saving}
            saveLabel={saveLabel}
            accent={accent}
            saveTone={saveTone}
            onDone={onToggle ? () => onToggle(false) : undefined}
          />
        )}
      </div>
    </div>
  );
}
