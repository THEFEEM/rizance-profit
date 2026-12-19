"use client";

import { useState } from "react";
import { Banknote, Landmark, Split } from "lucide-react";
import type { ChatPaymentChoiceCardData } from "@/lib/chat-types";
import { formatMoney } from "@/lib/money";

/**
 * C4 (T5) — Rizq ถามกลับว่าเงินสดหรือโอน · ยังไม่มีรายการเงินจนกว่าจะกด
 * เงินสด / โอน → จดทันที (server ใช้ข้อมูลที่เก็บไว้ ไม่เรียก AI ซ้ำ ไม่เสียเครดิต)
 * แยก → เติมข้อความในช่องพิมพ์ให้ใส่ยอดเงินสด/โอนเอง
 */
export function ChatPaymentChoiceCard({
  messageId,
  card,
  onChoose,
}: {
  messageId: string;
  card: ChatPaymentChoiceCardData;
  onChoose: (messageId: string, method: "cash" | "transfer" | "split") => Promise<void>;
}) {
  const [busy, setBusy] = useState<"cash" | "transfer" | "split" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const p = card.pending;
  const isIncome = p.kind === "income";

  async function choose(method: "cash" | "transfer" | "split") {
    setBusy(method);
    setError(null);
    try {
      await onChoose(messageId, method);
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  if (card.status === "cancelled") {
    return (
      <div className="w-full max-w-[85%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card p-3 text-sm text-rz-muted">
        <p>{card.question}</p>
        <p className="mt-1 text-xs text-rz-hint">แยกจ่าย — พิมพ์ยอดเงินสดและโอนในช่องด้านล่าง (คำถามนี้ไม่ได้จด)</p>
      </div>
    );
  }

  const button =
    "tap-target flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border-[0.5px] border-rz-border bg-rz-elevated px-2 text-sm font-medium text-rz-text active:bg-rz-card disabled:opacity-50";

  return (
    <div className="w-full max-w-[85%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card p-3 text-sm text-rz-text">
      <p>{card.question}</p>
      <p className="mt-1 text-xs text-rz-hint">
        {isIncome ? "รายรับ" : "รายจ่าย"} · {p.categoryLabel} · {formatMoney(p.amount)} · ยังไม่ได้จด
      </p>
      <div className="mt-3 flex gap-2" role="group" aria-label="เลือกวิธีจ่าย">
        <button type="button" className={button} disabled={busy !== null} onClick={() => void choose("cash")}>
          <Banknote className="h-4 w-4 text-rz-green" aria-hidden />
          {busy === "cash" ? "กำลังจด…" : "เงินสด"}
        </button>
        <button type="button" className={button} disabled={busy !== null} onClick={() => void choose("transfer")}>
          <Landmark className="h-4 w-4 text-rz-blue" aria-hidden />
          {busy === "transfer" ? "กำลังจด…" : "โอน"}
        </button>
        <button type="button" className={button} disabled={busy !== null} onClick={() => void choose("split")}>
          <Split className="h-4 w-4 text-rz-amber" aria-hidden />
          แยก
        </button>
      </div>
      {error ? (
        <p className="mt-2 text-xs text-rz-red" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
