"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api-client";
import { PLAN_DISPLAY_NAMES } from "@/lib/subscription-plan";
import type { SubscriptionPlan } from "@/lib/subscription-plan";

type TokenBudgetSummary = {
  freeMonthly?: { remaining: number; total: number; resetsAt: string };
  used: number;
  total: number;
  remaining: number;
  creditsRemaining: {
    rizq_chat: number;
    scan_slip: number;
    scan_receipt: number;
  };
};

type SubscriptionStatus = {
  plan: SubscriptionPlan;
  expiresAt: string | null;
  isExpired: boolean;
  tokenBudget?: TokenBudgetSummary;
};

export function SubscriptionProfileSection() {
  const router = useRouter();
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelMessage, setCancelMessage] = useState<string | null>(null);
  /** E1 (T5) — ยกเลิกแพ็กเกจต้องกดยืนยันอีกชั้น */
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    void apiFetch<SubscriptionStatus>("/api/subscription").then((res) => {
      if (res.ok) setStatus(res.data);
    });
  }, []);

  async function handleCancel() {
    setCancelBusy(true);
    setCancelMessage(null);
    const res = await apiFetch<{ ok: true }>("/api/subscription/cancel", {
      method: "POST",
    });
    setCancelBusy(false);
    setConfirmCancel(false);

    if (res.ok) {
      setCancelMessage("ตั้งค่ายกเลิกแล้ว — ใช้งานได้จนสิ้นรอบบิล");
      router.refresh();
      return;
    }

    setCancelMessage(res.message);
  }

  const plan = status?.plan ?? "free";
  const planLabel = PLAN_DISPLAY_NAMES[plan] ?? plan;
  const credits = status?.tokenBudget?.creditsRemaining;
  const monthly = status?.tokenBudget?.freeMonthly;
  const statusLabel =
    status == null
      ? "กำลังโหลด..."
      : status.isExpired && plan !== "free"
        ? "หมดอายุแล้ว"
        : plan === "free"
          ? "แพ็กเกจฟรี"
          : "ใช้งานอยู่";

  return (
    <section className="rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
      <h2 className="border-b-[0.5px] border-rz-border px-4 py-3 text-sm font-medium text-rz-text">
        แพ็กเกจ
      </h2>
      <div className="space-y-3 px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-rz-muted">แพ็กเกจปัจจุบัน</span>
          <span className="font-medium text-rz-text">{planLabel}</span>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-rz-muted">สถานะ</span>
          <span className="text-rz-text">{statusLabel}</span>
        </div>
        {status?.isExpired && plan === "free" && (
          <p className="text-xs text-rz-muted">แพ็กเกจเดิมหมดอายุแล้ว ตอนนี้ใช้แพ็กเกจฟรี</p>
        )}
        {monthly ? (
          <div>
            <p>เครดิต AI เดือนนี้ {monthly.remaining}/{monthly.total}</p>
            <p className="text-xs text-rz-muted">
              เครดิตกองเดียวสำหรับถาม Rizq และสแกน · เติมวันที่{" "}
              {new Date(monthly.resetsAt).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" })}
            </p>
          </div>
        ) : credits && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-rz-muted">Rizq AI</span>
              <span className="text-rz-text">ใช้ได้อีก {credits.rizq_chat} ครั้ง</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-rz-muted">สแกน</span>
              <span className="text-rz-text">ใช้ได้อีก {credits.scan_slip} ครั้ง</span>
            </div>
          </>
        )}
        {status?.expiresAt && !status.isExpired && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-rz-muted">หมดอายุ</span>
            <span className="text-rz-text">
              {new Date(status.expiresAt).toLocaleDateString("th-TH", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </span>
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <Link
            href="/pricing"
            className="tap-target rounded-full border border-rz-border bg-rz-elevated px-4 py-2 text-sm text-rz-text"
          >
            เปลี่ยนแพ็กเกจ
          </Link>
        </div>

        {(plan === "business" || plan === "personal_plus") && !status?.isExpired && (
          confirmCancel ? (
            <div className="rounded-xl border-[0.5px] border-rz-red/40 bg-rz-elevated p-3 text-xs" role="alertdialog" aria-label="ยืนยันยกเลิกแพ็กเกจ">
              <p className="text-rz-text">
                ยกเลิกแพ็กเกจ {planLabel}? ใช้ต่อได้จนสิ้นรอบบิล
                {status?.expiresAt
                  ? ` (${new Date(status.expiresAt).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })})`
                  : ""}{" "}
                แล้วกลับเป็นแพ็กเกจฟรี ข้อมูลไม่หาย
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmCancel(false)}
                  disabled={cancelBusy}
                  className="tap-target rounded-full bg-rz-green px-3 py-1.5 font-medium text-rz-bg disabled:opacity-50"
                >
                  ไม่ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={cancelBusy}
                  className="tap-target rounded-full border-[0.5px] border-rz-red/50 px-3 py-1.5 text-rz-red disabled:opacity-50"
                >
                  {cancelBusy ? "กำลังยกเลิก..." : "ยืนยันยกเลิก"}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="tap-target text-xs text-rz-hint underline"
            >
              ยกเลิกแพ็กเกจ
            </button>
          )
        )}

        {cancelMessage && (
          <p className="text-xs text-rz-muted" role="status">
            {cancelMessage}
          </p>
        )}
      </div>
    </section>
  );
}
