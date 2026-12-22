"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";

/**
 * B2 (T14 · feedback-08) — กล่องยืนยันของแอป (bottom sheet) แทนกล่องของเบราว์เซอร์
 *
 * ใช้แบบ await ได้จากทุกที่ ไม่ต้องถือ state เอง:
 *   if (!(await askConfirm({ title: "ลบเมนูนี้?", confirmLabel: "ลบเมนู", danger: true }))) return;
 * ต้องมี <AskSheetHost /> 1 ตัวใน root layout (app/layout.tsx)
 */
export type AskConfirmOptions = {
  title: string;
  /** รายละเอียด เช่น "ค่าส่ง Kerry · ฿95" · ขึ้นบรรทัดใหม่ด้วย \n ได้ */
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** ปุ่มแดง — ลบ/ยกเลิก/ย้อนกลับไม่ได้ */
  danger?: boolean;
};

type Request = { opts: AskConfirmOptions; resolve: (ok: boolean) => void };

let push: ((r: Request) => void) | null = null;

export function askConfirm(opts: AskConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!push) {
      // ไม่มี host = ลืมใส่ใน layout → ไม่ทำรายการ และบอกใน console
      console.error("[ask-sheet] AskSheetHost is not mounted");
      resolve(false);
      return;
    }
    push({ opts, resolve });
  });
}

export function AskSheetHost() {
  const [queue, setQueue] = useState<Request[]>([]);
  const actionsRef = useRef<HTMLDivElement>(null);
  const current = queue[0] ?? null;

  useEffect(() => {
    push = (r) => setQueue((q) => [...q, r]);
    return () => {
      push = null;
    };
  }, []);

  // โฟกัสปุ่มที่ปลอดภัยก่อน (กด Enter พลาดแล้วไม่ลบ)
  useEffect(() => {
    if (current) actionsRef.current?.querySelector("button")?.focus();
  }, [current]);

  const finish = useCallback(
    (ok: boolean) => {
      if (!current) return;
      current.resolve(ok);
      setQueue((q) => q.slice(1));
    },
    [current],
  );

  useEffect(() => {
    if (!current) return;
    // capture + stop: Escape ปิดเฉพาะกล่องนี้ ไม่ปิดแผ่นที่อยู่ข้างล่างด้วย
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      finish(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [current, finish]);

  if (!current) return null;
  const { opts } = current;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="ask-title"
      onClick={() => finish(false)}
    >
      <div
        className="w-full max-w-md rounded-t-[18px] border-[0.5px] border-rz-border bg-rz-card p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] shadow-xl sm:rounded-[18px] sm:pb-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="ask-title" className="text-lg font-medium text-rz-text">
          {opts.title}
        </h2>
        {opts.body ? (
          <p className="mt-2 whitespace-pre-line break-words text-sm leading-relaxed text-rz-muted">{opts.body}</p>
        ) : null}
        <div ref={actionsRef} className="mt-5 grid grid-cols-2 gap-3">
          <Button variant="secondary" fullWidth onClick={() => finish(false)}>
            {opts.cancelLabel ?? "ไม่ใช่ตอนนี้"}
          </Button>
          {opts.danger ? (
            <button
              type="button"
              onClick={() => finish(true)}
              className="tap-target no-select inline-flex w-full items-center justify-center rounded-[11px] border-[0.5px] border-transparent bg-[#DC2626] px-5 text-sm font-medium text-white transition-opacity active:opacity-90"
            >
              {opts.confirmLabel ?? "ยืนยัน"}
            </button>
          ) : (
            <Button fullWidth onClick={() => finish(true)}>
              {opts.confirmLabel ?? "ยืนยัน"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
