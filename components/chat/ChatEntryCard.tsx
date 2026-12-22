"use client";

import { useState } from "react";
import { CategoryGrid } from "@/components/CategoryGrid";
import { formatDateTh } from "@/lib/date";
import { formatMoneyShort } from "@/lib/money";
import { askConfirm } from "@/components/ui/AskSheet";
import type { ChatCardData } from "@/lib/chat-types";
import {
  EXPENSE_CATEGORY_GRID_OPTIONS,
  INCOME_CATEGORY_GRID_OPTIONS,
  type ExpenseCategoryKey,
  type IncomeCategoryKey,
} from "@/types";
// icon ต้องมาจากแหล่ง Lucide เดียวกับฟอร์มหลัก (เดิมหยิบ emoji จาก personal-categories)
import {
  PERSONAL_EXPENSE_GRID_OPTIONS,
  PERSONAL_INCOME_GRID_OPTIONS,
} from "@/lib/category-lucide-icons";
import type { PersonalExpenseKey, PersonalIncomeKey } from "@/lib/personal-categories";

export function ChatEntryCard({
  card,
  currency,
  messageId,
  entryId,
  onDelete,
  onCategoryChange,
  onPaymentMethodChange,
  onKindChange,
  onConfirm,
  onUpdateDetails,
  variant = "shop",
}: {
  card: ChatCardData;
  currency: string;
  messageId: string;
  entryId: string | null;
  onDelete: (messageId: string) => void;
  onCategoryChange: (messageId: string, category: string) => Promise<void>;
  onPaymentMethodChange?: (
    messageId: string,
    paymentMethod: "cash" | "transfer",
  ) => Promise<void>;
  onKindChange?: (messageId: string, kind: "income" | "expense") => Promise<void>;
  /** C7 (T10) — ให้มาทั้งคู่ = โหมดการ์ดยืนยัน (ถูกต้อง / แก้ / ยกเลิก) */
  onConfirm?: (messageId: string) => Promise<void>;
  onUpdateDetails?: (
    messageId: string,
    details: { amount: string; note: string | null },
  ) => Promise<void>;
  variant?: "shop" | "personal" | "booth";
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const [savingKind, setSavingKind] = useState(false);
  const isPersonal = variant === "personal";
  const isBooth = variant === "booth";
  const isIncome = card.kind === "income";
  const kindBusy = savingKind || savingPayment;
  const showKindToggle = !isPersonal && onKindChange != null;
  const showPaymentToggle =
    !isPersonal && onPaymentMethodChange != null && (!isBooth || isIncome);

  async function handleCategoryChange(next: string) {
    // askCategory: กดตัวเดิมก็ต้องส่ง เพื่อปิดคำถาม (B6)
    if (next === card.category && !card.askCategory) {
      setEditing(false);
      return;
    }

    setSaving(true);
    try {
      await onCategoryChange(messageId, next);
      setEditing(false);
    } catch {
      // keep editing open on failure
    } finally {
      setSaving(false);
    }
  }

  async function handlePaymentMethodChange(next: "cash" | "transfer") {
    if (!onPaymentMethodChange || next === card.paymentMethod) return;

    setSavingPayment(true);
    try {
      await onPaymentMethodChange(messageId, next);
    } catch {
      // keep current selection on failure
    } finally {
      setSavingPayment(false);
    }
  }

  // ---- C7 (T10) ----
  const [panelOpen, setPanelOpen] = useState(false);
  const [amountDraft, setAmountDraft] = useState(card.amount);
  const [noteDraft, setNoteDraft] = useState(card.note ?? "");
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [savingDetails, setSavingDetails] = useState(false);
  const [confirming, setConfirming] = useState(false);

  function openPanel() {
    setAmountDraft(card.amount);
    setNoteDraft(card.note ?? "");
    setDetailsError(null);
    setPanelOpen(true);
  }

  async function saveDetailsAndClose() {
    if (!onUpdateDetails) return;
    const amount = amountDraft.trim().replace(/,/g, "");
    const note = noteDraft.trim() === "" ? null : noteDraft.trim();
    if (!/^\d{1,10}(\.\d{1,2})?$/.test(amount) || /^0+(\.0+)?$/.test(amount)) {
      setDetailsError("ใส่จำนวนเงินมากกว่า 0 ทศนิยมไม่เกิน 2 ตำแหน่ง");
      return;
    }
    const changed = amount !== card.amount || note !== (card.note ?? null);
    if (changed) {
      setSavingDetails(true);
      setDetailsError(null);
      try {
        await onUpdateDetails(messageId, { amount, note });
      } catch (err) {
        setDetailsError(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
        return;
      } finally {
        setSavingDetails(false);
      }
    }
    setPanelOpen(false);
    setEditing(false);
  }

  async function handleConfirm() {
    if (!onConfirm) return;
    setConfirming(true);
    try {
      await onConfirm(messageId);
    } catch {
      // ปุ่มยังอยู่ให้กดใหม่ได้ (ข้อความ error แสดงที่หน้าแชท)
    } finally {
      setConfirming(false);
    }
  }

  async function handleCancelEntry() {
    const ok = await askConfirm({
      title: "ยกเลิกรายการนี้?",
      body: `${card.note || card.categoryLabel} · ${formatMoneyShort(card.amount, currency)}\nยอดเงินจะถูกลบออกจากบัญชี`,
      cancelLabel: "ไม่ยกเลิก",
      confirmLabel: "ยกเลิกรายการ",
      danger: true,
    });
    if (ok) onDelete(messageId);
  }

  async function handleKindChange(next: "income" | "expense") {
    if (!onKindChange || next === card.kind) return;

    setSavingKind(true);
    try {
      await onKindChange(messageId, next);
      setEditing(false);
    } catch {
      // keep current selection on failure
    } finally {
      setSavingKind(false);
    }
  }

  if (onConfirm && onUpdateDetails) {
    const busy = saving || savingKind || savingPayment || savingDetails || confirming;
    const confirmed = card.confirmed === true;
    const methodLabel =
      card.paymentMethod === "transfer" ? "โอน" : card.paymentMethod === "cash" ? "เงินสด" : null;
    return (
      <div className="max-w-[85%] overflow-hidden rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
        <div className="flex items-center justify-between gap-2 border-b-[0.5px] border-rz-border px-4 py-2.5">
          <p className="text-sm font-medium text-rz-text">
            {!entryId ? "ยกเลิกแล้ว" : confirmed ? "ยืนยันแล้ว ✓" : "จดแล้ว — ตรวจให้หน่อยครับ"}
          </p>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] ${
              isIncome ? "bg-rz-green/15 text-rz-green" : "bg-rz-red/15 text-rz-red"
            }`}
          >
            {isIncome ? "รายรับ" : "รายจ่าย"}
          </span>
        </div>

        <div className={`px-4 py-3 ${!entryId ? "opacity-50" : ""}`}>
          <div className="flex items-baseline justify-between gap-3">
            <span className={`min-w-0 break-words text-sm text-rz-text ${!entryId ? "line-through" : ""}`}>
              {card.note || card.categoryLabel}
            </span>
            <span
              className={`rz-tabular shrink-0 text-lg font-medium ${
                isIncome ? "text-rz-green" : "text-rz-red"
              } ${!entryId ? "line-through" : ""}`}
            >
              {formatMoneyShort(card.amount, currency)}
            </span>
          </div>
          <p className="mt-1 text-xs text-rz-hint">
            {[card.categoryLabel, methodLabel, formatDateTh(card.entryDate)].filter(Boolean).join(" · ")}
          </p>
          {card.confidence === "low" && entryId && !confirmed && (
            <p className="mt-2 text-xs text-rz-red">Rizq ไม่แน่ใจ ตรวจสอบด้วยนะครับ</p>
          )}
        </div>

        {/* B6 (T14) — ไม่แน่ใจหมวด ถามกลับด้วยปุ่ม 2 ตัวเลือก */}
        {entryId && !confirmed && !panelOpen && !isIncome && card.askCategory && (
          <div className="border-t-[0.5px] border-rz-border px-4 py-3">
            <p className="text-xs text-rz-muted">เป็นส่วนผสมของสินค้า หรือของใช้ในร้านครับ?</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(
                [
                  ["materials", "วัตถุดิบ"],
                  ["equipment", "อุปกรณ์"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCategoryChange(key)}
                  className="tap-target min-h-12 rounded-lg border-[0.5px] border-rz-border bg-rz-elevated text-sm text-rz-text active:opacity-90 disabled:opacity-60"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {entryId && panelOpen && (
          <div className="space-y-3 border-t-[0.5px] border-rz-border px-4 py-3">
            {showKindToggle && (
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg border-[0.5px] border-[#243049] p-0.5">
                  {(["income", "expense"] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleKindChange(kind)}
                      className={`min-h-9 rounded-md px-3 text-xs ${
                        card.kind === kind
                          ? kind === "income"
                            ? "bg-[#4ADE9E22] text-[#4ADE9E]"
                            : "bg-[#F8717122] text-[#F87171]"
                          : "bg-transparent text-[#5A7499]"
                      }`}
                    >
                      {kind === "income" ? "รายรับ" : "รายจ่าย"}
                    </button>
                  ))}
                </div>
                {showPaymentToggle && (
                  <div className="flex rounded-lg border-[0.5px] border-[#243049] p-0.5">
                    {(["cash", "transfer"] as const).map((method) => (
                      <button
                        key={method}
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePaymentMethodChange(method)}
                        className={`min-h-9 rounded-md px-3 text-xs ${
                          card.paymentMethod === method
                            ? "bg-[#243049] text-[#E8F0FA]"
                            : "bg-transparent text-[#5A7499]"
                        }`}
                      >
                        {method === "cash" ? "เงินสด" : "โอน"}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <label className="block">
              <span className="text-xs text-rz-muted">จำนวนเงิน</span>
              <input
                inputMode="decimal"
                value={amountDraft}
                onChange={(e) => setAmountDraft(e.target.value)}
                disabled={busy}
                className="rz-tabular mt-1 w-full rounded-lg border-[0.5px] border-rz-border bg-rz-bg px-3 py-2 text-sm text-rz-text focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs text-rz-muted">รายละเอียด</span>
              <input
                value={noteDraft}
                maxLength={255}
                onChange={(e) => setNoteDraft(e.target.value)}
                disabled={busy}
                placeholder={card.categoryLabel}
                className="mt-1 w-full rounded-lg border-[0.5px] border-rz-border bg-rz-bg px-3 py-2 text-sm text-rz-text focus:outline-none"
              />
            </label>

            <div>
              <span className="text-xs text-rz-muted">หมวด</span>
              <div className="mt-1">
                <CategoryGrid
                  options={isIncome ? INCOME_CATEGORY_GRID_OPTIONS : EXPENSE_CATEGORY_GRID_OPTIONS}
                  value={card.category as IncomeCategoryKey | ExpenseCategoryKey}
                  onChange={(next) => void handleCategoryChange(next)}
                  columns={isIncome ? 3 : 2}
                  accent="green"
                />
              </div>
            </div>

            {detailsError && <p className="text-xs text-rz-red">{detailsError}</p>}
            {busy && <p className="text-xs text-rz-hint">กำลังบันทึก…</p>}
          </div>
        )}

        {entryId && (
          <div className="flex items-center gap-2 border-t-[0.5px] border-rz-border px-3 py-2">
            {panelOpen ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPanelOpen(false)}
                  className="tap-target flex-1 rounded-lg text-xs text-rz-muted"
                >
                  ปิด
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveDetailsAndClose()}
                  className="tap-target flex-1 rounded-lg bg-rz-green/15 text-xs font-medium text-rz-green disabled:opacity-60"
                >
                  บันทึกการแก้
                </button>
              </>
            ) : confirmed ? (
              <button
                type="button"
                disabled={busy}
                onClick={openPanel}
                className="tap-target ml-auto rounded-lg px-3 text-xs text-rz-muted"
              >
                แก้
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancelEntry}
                  className="tap-target flex-1 rounded-lg text-xs text-rz-red"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={openPanel}
                  className="tap-target flex-1 rounded-lg text-xs text-rz-muted"
                >
                  แก้
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirm()}
                  className="tap-target flex-1 rounded-lg bg-rz-green/15 text-xs font-medium text-rz-green disabled:opacity-60"
                >
                  ถูกต้อง ✓
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-[85%] overflow-hidden rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
      <div className="border-b-[0.5px] border-rz-border px-4 py-2.5">
        <p className="text-sm font-medium text-rz-text">จดสำเร็จ ✓</p>
      </div>

      <div className="px-4 py-3">
        {showKindToggle ? (
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border-[0.5px] border-[#243049] p-0.5">
              {(["income", "expense"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  disabled={!entryId || kindBusy}
                  onClick={() => void handleKindChange(kind)}
                  className={`rounded-md px-2.5 py-1 text-xs ${
                    card.kind === kind
                      ? kind === "income"
                        ? "bg-[#4ADE9E22] text-[#4ADE9E]"
                        : "bg-[#F8717122] text-[#F87171]"
                      : "bg-transparent text-[#5A7499]"
                  } ${kindBusy ? "opacity-60" : ""}`}
                >
                  {kind === "income" ? "รายรับ" : "รายจ่าย"}
                </button>
              ))}
            </div>
            {savingKind && <span className="text-xs text-rz-hint">กำลังบันทึก…</span>}
          </div>
        ) : (
          <span
            className={`inline-block rounded-full px-2 py-0.5 text-[10px] ${
              isIncome ? "bg-rz-green/15 text-rz-green" : "bg-rz-red/15 text-rz-red"
            }`}
          >
            {isIncome ? "รายรับ" : "รายจ่าย"}
          </span>
        )}

        <div className={`flex items-center gap-2 ${showKindToggle ? "mt-2" : ""}`}>
          <span className="text-xs text-rz-muted">{card.categoryLabel}</span>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-sm text-rz-text">
            {card.note || card.categoryLabel}
          </span>
          <span
            className={`rz-tabular shrink-0 text-lg font-medium ${
              isIncome ? "text-rz-green" : "text-rz-red"
            }`}
          >
            {formatMoneyShort(card.amount, currency)}
          </span>
        </div>

        <p className="mt-1 text-xs text-rz-hint">{formatDateTh(card.entryDate)}</p>

        {card.confidence === "low" && (
          <p className="mt-2 text-xs text-rz-red">Rizq ไม่แน่ใจ ตรวจสอบด้วยนะครับ</p>
        )}
      </div>

      {editing && entryId && (
        <div className="border-t-[0.5px] border-rz-border px-4 py-3">
          <CategoryGrid
            options={
              isPersonal
                ? isIncome
                  ? PERSONAL_INCOME_GRID_OPTIONS
                  : PERSONAL_EXPENSE_GRID_OPTIONS
                : isIncome
                  ? INCOME_CATEGORY_GRID_OPTIONS
                  : EXPENSE_CATEGORY_GRID_OPTIONS
            }
            value={
              isPersonal
                ? (card.category as PersonalIncomeKey | PersonalExpenseKey)
                : (card.category as IncomeCategoryKey | ExpenseCategoryKey)
            }
            onChange={(next) => void handleCategoryChange(next)}
            columns={isIncome ? 3 : 2}
            accent={isPersonal ? "rose" : "green"}
          />
          {saving && (
            <p className="mt-2 text-center text-xs text-rz-hint">กำลังบันทึก…</p>
          )}
        </div>
      )}

      {entryId && showPaymentToggle && (
        <div className="border-t-[0.5px] border-rz-border px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border-[0.5px] border-[#243049] p-0.5">
              {(["cash", "transfer"] as const).map((method) => (
                <button
                  key={method}
                  type="button"
                  disabled={kindBusy}
                  onClick={() => void handlePaymentMethodChange(method)}
                  className={`rounded-md px-2.5 py-1 text-xs ${
                    card.paymentMethod === method
                      ? "bg-[#243049] text-[#E8F0FA]"
                      : "bg-transparent text-[#5A7499]"
                  } ${kindBusy ? "opacity-60" : ""}`}
                >
                  {method === "cash" ? "เงินสด" : "โอน"}
                </button>
              ))}
            </div>
            {savingPayment && !savingKind && (
              <span className="text-xs text-rz-hint">กำลังบันทึก…</span>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-t-[0.5px] border-rz-border px-4 py-2">
        {entryId && !editing ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            disabled={saving || savingKind}
            className="tap-target text-xs text-rz-muted"
          >
            แก้หมวด
          </button>
        ) : editing ? (
          <button
            type="button"
            onClick={() => setEditing(false)}
            disabled={saving || savingKind}
            className="tap-target text-xs text-rz-muted"
          >
            ยกเลิก
          </button>
        ) : (
          <span />
        )}
        {entryId ? (
          <button
            type="button"
            onClick={() => onDelete(messageId)}
            className="tap-target text-xs text-rz-red"
          >
            ลบรายการ
          </button>
        ) : (
          <span className="text-xs text-rz-hint">ลบแล้ว</span>
        )}
      </div>
    </div>
  );
}
