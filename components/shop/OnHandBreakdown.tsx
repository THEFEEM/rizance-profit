"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { formatMoney } from "@/lib/money";
import type { OnHandSide, ShopOnHandBreakdown } from "@/lib/shop-on-hand";

/**
 * B5 (T12 · demo-1226) — กด "เงินคงเหลือ" แล้วเห็นที่มาของยอด + ตั้งยอดตั้งต้น
 * ตัวเลขทั้งหมดจาก server (computeShopOnHandBreakdown) · ฝั่งนี้แค่แสดง
 */
const ROWS: { key: keyof Omit<OnHandSide, "balance">; label: string; sign: "+" | "−" }[] = [
  { key: "opening", label: "ยอดตั้งต้น", sign: "+" },
  { key: "income", label: "รายรับ (POS + จดเอง)", sign: "+" },
  { key: "transferIn", label: "ย้ายเข้ามา", sign: "+" },
  { key: "expense", label: "รายจ่าย", sign: "−" },
  { key: "transferOut", label: "ย้ายออกไป", sign: "−" },
  { key: "withdrawals", label: "ถอนกำไร", sign: "−" },
];

const AMOUNT_RE = /^\d{1,10}(\.\d{1,2})?$/;

function SideTable({ title, side }: { title: string; side: OnHandSide }) {
  return (
    <div className="rounded-xl border-[0.5px] border-rz-border">
      <p className="border-b-[0.5px] border-rz-border px-3 py-2 text-xs font-medium text-rz-text">{title}</p>
      <dl className="divide-y divide-rz-border text-sm">
        {ROWS.map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-3 px-3 py-2">
            <dt className="text-rz-muted">{r.label}</dt>
            <dd className={`rz-tabular ${r.sign === "−" ? "text-rz-red" : "text-rz-text"}`}>
              {r.sign} {formatMoney(side[r.key])}
            </dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 px-3 py-2">
          <dt className="font-medium text-rz-text">คงเหลือ</dt>
          <dd className="rz-tabular font-medium text-rz-green">{formatMoney(side.balance)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function OnHandBreakdownButton({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ShopOnHandBreakdown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [cash, setCash] = useState("");
  const [transfer, setTransfer] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    setError(null);
    const res = await apiFetch<ShopOnHandBreakdown>("/api/shop/on-hand");
    if (res.ok && res.data) setData(res.data);
    else if (!res.ok) setError(res.message);
  }

  function openSheet() {
    setOpen(true);
    setEditing(false);
    void load();
  }

  function startEdit() {
    if (!data) return;
    setCash(data.cash.opening === "0.00" ? "" : data.cash.opening);
    setTransfer(data.transfer.opening === "0.00" ? "" : data.transfer.opening);
    setError(null);
    setEditing(true);
  }

  async function saveOpening() {
    const c = cash.trim().replace(/,/g, "");
    const t = transfer.trim().replace(/,/g, "");
    if ((c !== "" && !AMOUNT_RE.test(c)) || (t !== "" && !AMOUNT_RE.test(t))) {
      setError("ใส่ตัวเลขไม่ติดลบ ทศนิยมไม่เกิน 2 ตำแหน่ง");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await apiFetch<ShopOnHandBreakdown>("/api/shop/opening-balance", {
      method: "PUT",
      body: JSON.stringify({ openingCash: c, openingTransfer: t }),
    });
    setSaving(false);
    if (res.ok && res.data) {
      setData(res.data);
      setEditing(false);
      router.refresh();
    } else if (!res.ok) {
      setError(res.message);
    }
  }

  const inputClass =
    "rz-tabular mt-1 w-full rounded-[10px] border-[0.5px] border-rz-border bg-rz-elevated px-3 py-2.5 text-sm text-rz-text outline-none focus:border-rz-green";

  return (
    <>
      {/* div role=button — ข้างในเป็น <div>/<p> ของการ์ดเดิม (ใส่ใน <button> ไม่ได้ตาม HTML) */}
      <div
        role="button"
        tabIndex={0}
        onClick={openSheet}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openSheet();
          }
        }}
        className="-m-1 flex cursor-pointer items-start gap-1 rounded-lg p-1 active:bg-rz-elevated"
        aria-label="ดูที่มาของเงินคงเหลือ"
      >
        <div className="min-w-0">{children}</div>
        <ChevronRight className="mt-4 h-4 w-4 shrink-0 text-rz-hint" aria-hidden />
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="onhand-title"
          onClick={() => setOpen(false)}
        >
          <div
            className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-[20px] border-[0.5px] border-rz-border bg-rz-card shadow-xl sm:mb-4 sm:rounded-[14px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 flex-col items-center border-b-[0.5px] border-rz-border px-4 pb-3 pt-2">
              <div className="mb-2 h-1 w-10 rounded-full bg-rz-border" aria-hidden />
              <div className="flex w-full items-center justify-between gap-2">
                <h2 id="onhand-title" className="text-lg font-medium text-rz-text">เงินคงเหลือมาจากไหน</h2>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="tap-target rounded-full px-3 text-sm font-medium text-rz-muted active:bg-rz-elevated"
                >
                  ปิด
                </button>
              </div>
            </div>

            <div className="space-y-3 overflow-y-auto px-4 py-4">
              {!data && !error && <p className="text-sm text-rz-hint" role="status">กำลังโหลด…</p>}
              {data && (
                <>
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-rz-muted">รวมทั้งหมด</span>
                    <span className="rz-tabular text-2xl font-medium text-rz-green">{formatMoney(data.totalOnHand)}</span>
                  </div>
                  <SideTable title="เงินสด" side={data.cash} />
                  <SideTable title="เงินโอน" side={data.transfer} />

                  {editing ? (
                    <div className="space-y-3 rounded-xl border-[0.5px] border-rz-green/40 p-3">
                      <p className="text-xs text-rz-muted">
                        ยอดตั้งต้น = เงินที่ร้านมีอยู่ก่อนเริ่มจดในแอป ใส่ครั้งเดียว ไม่นับเป็นรายรับ
                      </p>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <span className="text-xs text-rz-muted">เงินสด</span>
                          <input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="0" disabled={saving} className={inputClass} />
                        </label>
                        <label className="block">
                          <span className="text-xs text-rz-muted">เงินโอน/บัญชี</span>
                          <input inputMode="decimal" value={transfer} onChange={(e) => setTransfer(e.target.value)} placeholder="0" disabled={saving} className={inputClass} />
                        </label>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditing(false)} disabled={saving} className="tap-target flex-1 rounded-full text-sm text-rz-muted">
                          ยกเลิก
                        </button>
                        <button type="button" onClick={() => void saveOpening()} disabled={saving} className="tap-target flex-1 rounded-full bg-rz-green text-sm font-medium text-rz-bg disabled:opacity-50">
                          {saving ? "กำลังบันทึก…" : "บันทึกยอดตั้งต้น"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={startEdit}
                      className="tap-target w-full rounded-full border-[0.5px] border-rz-border text-sm text-rz-text"
                    >
                      {data.openingSetAt ? "แก้ยอดตั้งต้น" : "ตั้งยอดเงินตั้งต้น"}
                    </button>
                  )}
                  <p className="text-xs text-rz-hint">
                    ยังไม่นับเงินลงทุนที่จดผ่านหุ้นส่วน · ย้ายเข้า/ออก = ย้ายเงินระหว่างเงินสดกับบัญชีของร้านเอง
                  </p>
                </>
              )}
              {error && <p role="alert" className="text-sm text-rz-red">{error}</p>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
