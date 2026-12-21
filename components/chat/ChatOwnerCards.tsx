"use client";

import { useState } from "react";
import { Briefcase, Check, User, Wallet } from "lucide-react";
import type { ChatOwnerChoiceCardData, ChatOwnerTxCardData, ChatScopeChoiceCardData } from "@/lib/chat-types";
import { formatMoney } from "@/lib/money";

/**
 * C9 (T8 · demo-1226) — การ์ดเงินเจ้าของใน Rizq
 * ไม่มีอะไรถูกบันทึกจนกว่าจะกดยืนยัน · ตัวเลขทั้งหมดมาจาก server
 */

const shell = "w-full max-w-[85%] rounded-2xl rounded-bl-md border-[0.5px] border-rz-border bg-rz-card p-3 text-sm text-rz-text";
const chip = (active: boolean) =>
  `tap-target flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border-[0.5px] px-2 text-sm font-medium disabled:opacity-50 ${
    active ? "border-rz-green bg-rz-green/15 text-rz-green" : "border-rz-border bg-rz-elevated text-rz-text active:bg-rz-card"
  }`;

export function ChatScopeChoiceCard({
  messageId,
  card,
  onChoose,
}: {
  messageId: string;
  card: ChatScopeChoiceCardData;
  onChoose: (messageId: string, scope: "shop" | "personal") => Promise<void>;
}) {
  const [busy, setBusy] = useState<"shop" | "personal" | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (card.status !== "pending") {
    return <div className={`${shell} text-rz-muted`}>{card.question}</div>;
  }
  async function choose(scope: "shop" | "personal") {
    setBusy(scope);
    setError(null);
    try {
      await onChoose(messageId, scope);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className={shell}>
      <p>{card.question}</p>
      <p className="mt-1 text-xs text-rz-hint">ของใช้ส่วนตัวไม่ใช่รายจ่ายร้าน · ยังไม่ได้จด</p>
      <div className="mt-3 flex gap-2" role="group" aria-label="ของร้านหรือส่วนตัว">
        <button type="button" className={chip(false)} disabled={busy !== null} onClick={() => void choose("shop")}>
          <Briefcase className="h-4 w-4 text-rz-green" aria-hidden />
          {busy === "shop" ? "กำลังจด…" : "ของร้าน"}
        </button>
        <button type="button" className={chip(false)} disabled={busy !== null} onClick={() => void choose("personal")}>
          <User className="h-4 w-4 text-rz-amber" aria-hidden />
          {busy === "personal" ? "กำลังเปลี่ยน…" : "ใช้ส่วนตัว"}
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-rz-red" role="alert">{error}</p> : null}
    </div>
  );
}

export function ChatOwnerChoiceCard({
  messageId,
  card,
  onConfirm,
}: {
  messageId: string;
  card: ChatOwnerChoiceCardData;
  onConfirm: (
    messageId: string,
    input: { memberId: string; paymentMethod: "cash" | "transfer" } | { cancel: true },
  ) => Promise<void>;
}) {
  const [memberId, setMemberId] = useState<string | null>(card.pending.memberId);
  const [method, setMethod] = useState<"cash" | "transfer" | null>(card.pending.paymentMethod);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isWithdraw = card.pending.direction === "withdraw";

  if (card.status === "cancelled") {
    return <div className={`${shell} text-rz-muted`}>{card.question} · ไม่ได้บันทึก</div>;
  }

  async function run(input: { memberId: string; paymentMethod: "cash" | "transfer" } | { cancel: true }) {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(messageId, input);
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={shell}>
      <p>{card.question}</p>
      <p className="mt-1 text-xs text-rz-hint">
        {isWithdraw ? "ไม่ใช่รายจ่ายร้าน · หักจากเงินคงเหลือ" : "ไม่ใช่รายรับร้าน · ลงบัญชีทุนเจ้าของ"} · ยังไม่ได้บันทึก
      </p>

      {card.members.length > 1 ? (
        <>
          <p className="mt-3 text-xs text-rz-muted">{isWithdraw ? "ใครเอาไปใช้" : "ใครลงทุน"}</p>
          <div className="mt-1 flex flex-wrap gap-2" role="group" aria-label="เลือกหุ้นส่วน">
            {card.members.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`${chip(memberId === m.id)} flex-none`}
                disabled={busy}
                aria-pressed={memberId === m.id}
                onClick={() => setMemberId(m.id)}
              >
                {memberId === m.id ? <Check className="h-4 w-4" aria-hidden /> : null}
                {m.name}
              </button>
            ))}
          </div>
        </>
      ) : null}

      <p className="mt-3 text-xs text-rz-muted">{isWithdraw ? "เอาออกจาก" : "ใส่เข้า"}</p>
      <div className="mt-1 flex gap-2" role="group" aria-label="เงินสดหรือโอน">
        {(["cash", "transfer"] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={chip(method === m)}
            disabled={busy}
            aria-pressed={method === m}
            onClick={() => setMethod(m)}
          >
            {method === m ? <Check className="h-4 w-4" aria-hidden /> : <Wallet className="h-4 w-4" aria-hidden />}
            {m === "cash" ? "เงินสด" : "เงินโอน"}
          </button>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="tap-target min-h-11 flex-1 rounded-xl bg-rz-green px-3 text-sm font-medium text-rz-bg disabled:opacity-50"
          disabled={busy || card.status !== "pending" || !memberId || !method}
          onClick={() => memberId && method && void run({ memberId, paymentMethod: method })}
        >
          {busy || card.status === "processing" ? "กำลังบันทึก…" : "ยืนยันบันทึก"}
        </button>
        <button
          type="button"
          className="tap-target min-h-11 rounded-xl border-[0.5px] border-rz-border px-3 text-sm text-rz-muted disabled:opacity-50"
          disabled={busy}
          onClick={() => void run({ cancel: true })}
        >
          ไม่บันทึก
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-rz-red" role="alert">{error}</p> : null}
    </div>
  );
}

export function ChatOwnerTxCard({ card }: { card: ChatOwnerTxCardData }) {
  const isWithdraw = card.direction === "withdraw";
  return (
    <div className={shell}>
      <p className="flex items-center gap-1.5 text-xs text-rz-green">
        <Check className="h-4 w-4" aria-hidden /> บันทึกแล้ว · {isWithdraw ? "ถอนกำไร (ใช้ส่วนตัว)" : "เงินลงทุน"}
      </p>
      <p className="mt-1 text-lg font-medium rz-tabular">{formatMoney(card.amount)}</p>
      <p className="text-xs text-rz-hint">
        {card.memberName} · {card.paymentMethod === "cash" ? "เงินสด" : "เงินโอน"}
        {card.note ? ` · ${card.note}` : ""}
      </p>
      <p className="mt-1 text-xs text-rz-muted">ดู/แก้ได้ที่ ตั้งค่า › หุ้นส่วน</p>
    </div>
  );
}
