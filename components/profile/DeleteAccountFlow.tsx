"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, KeyRound, ShieldCheck, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import {
  DELETION_CONFIRMATION_PHRASE,
  type AccountDeletionPrecheckResponse,
} from "@/lib/account-deletion";

/**
 * A-3.4 — ลบบัญชีในแอป (mobile-first · Android TWA)
 *   1 อธิบายผลกระทบ + ติ๊กยอมรับ
 *   2 เตือนการสมัครสมาชิก / สิ่งที่ค้าง / blocker
 *   3 ยืนยันตัวตนสด (Google หรือรหัสผ่าน)
 *   4 พิมพ์ DELETE
 *   5 ส่งคำขอ → 6 ล้างสถานะฝั่ง client แล้วไปหน้า public
 * ไม่มีปุ่มเดียวที่กดพลาดแล้วลบได้ — ต้องผ่านทั้ง 3 ด่าน (ติ๊ก · reauth · พิมพ์ DELETE)
 */

const BLOCKER_TEXT: Record<string, string> = {
  pending_checkout: "มีการชำระเงินที่ยังไม่เสร็จ กรุณารอให้ชำระเสร็จหรือยกเลิก (ภายใน 24 ชั่วโมง) แล้วลองใหม่",
  no_live_user: "ไม่พบบัญชี",
};

const WARNING_TEXT: Record<string, (n?: number) => string> = {
  active_subscription: () =>
    "คุณมีการสมัครสมาชิกที่ยังใช้งานอยู่ ระบบจะยกเลิกการสมัครทันทีก่อนลบบัญชี และจะไม่มีการคืนเงินส่วนที่เหลืออัตโนมัติ",
  open_orders: (n) => `มีออเดอร์ POS ที่ยังไม่ปิด ${n ?? ""} รายการ — ลูกค้าจะติดตามออเดอร์ไม่ได้อีก`,
  open_payroll_period: (n) => `มีงวดเงินเดือนที่ยังไม่ปิด ${n ?? ""} งวด`,
  open_cash_check: (n) => `มีการตรวจนับเงินสดที่ยังเปิดอยู่ ${n ?? ""} รายการ`,
  third_party_records: (n) => `ข้อมูลลูกค้า/สมาชิก/ไรเดอร์/พนักงานที่คุณบันทึกไว้ ${n ?? ""} รายการจะถูกลบด้วย`,
};

export function DeleteAccountFlow({
  email,
  reauthReturn,
}: {
  email: string;
  reauthReturn: "ok" | "failed" | null;
}) {
  const [pc, setPc] = useState<AccountDeletionPrecheckResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [password, setPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const res = await apiFetch<AccountDeletionPrecheckResponse>("/api/account/deletion/precheck");
    if (res.ok) setPc(res.data);
    else setLoadError(res.message);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function reauthWithPassword(e: React.FormEvent) {
    e.preventDefault();
    setPwBusy(true);
    setPwError(null);
    const res = await apiFetch<{ reauthenticated: boolean }>("/api/account/reauth/password", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    setPwBusy(false);
    setPassword("");
    if (res.ok) await load();
    else setPwError(res.message);
  }

  async function submitDeletion() {
    if (typed !== DELETION_CONFIRMATION_PHRASE || !ack || busy) return;
    setBusy(true);
    setError(null);
    const res = await apiFetch<{ deleted: boolean }>("/api/account/deletion", {
      method: "POST",
      body: JSON.stringify({ confirmation: DELETION_CONFIRMATION_PHRASE }),
    });
    if (res.ok && res.data?.deleted) {
      try {
        window.localStorage.clear();
        window.sessionStorage.clear();
      } catch {
        /* storage อาจถูกปิด */
      }
      window.location.replace("/delete-account?deleted=1");
      return;
    }
    setBusy(false);
    if (!res.ok && res.code === "reauth_required") await load();
    setError(res.ok ? "ลบบัญชีไม่สำเร็จ" : res.message);
  }

  const blocked = pc ? pc.blockers.filter((b) => !b.code.startsWith("deletion_already")).length > 0 : false;
  const reauthed = pc?.reauth.valid === true;
  const canSubmit = !!pc && !blocked && ack && reauthed && typed === DELETION_CONFIRMATION_PHRASE && !busy;

  return (
    <div className="mx-auto max-w-lg px-4 pb-10 pt-4">
      <Link href="/profile" className="tap-target mb-3 inline-flex items-center gap-1.5 text-sm text-rz-muted">
        <ArrowLeft className="h-4 w-4" aria-hidden /> กลับ
      </Link>
      <h1 className="flex items-center gap-2 text-xl font-semibold text-rz-text">
        <Trash2 className="h-5 w-5 text-rz-red" aria-hidden /> ลบบัญชี
      </h1>
      <p className="mt-1 text-sm text-rz-muted">{email}</p>

      {/* 1 · ผลกระทบ */}
      <section className="mt-5 rounded-[14px] border-[0.5px] border-rz-red/40 bg-rz-red/10 p-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-rz-red">
          <AlertTriangle className="h-4 w-4" aria-hidden /> ลบแล้วกู้คืนไม่ได้
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-rz-text">
          <li>บัญชี Rizance และการเข้าสู่ระบบ (อีเมล/Google) ของบัญชีนี้</li>
          <li>ข้อมูลร้านค้าและบูธทั้งหมด — รายรับ รายจ่าย สรุป แชท Rizq ต้นทุน สูตร</li>
          <li>ข้อมูล POS — เมนู ออเดอร์ บิล สมาชิก คูปอง พนักงาน และไฟล์รูปที่อัปโหลด</li>
          <li>ข้อมูลจากโหมดเดิม (ส่วนตัว / องค์กร) ถ้าบัญชีของคุณเคยใช้</li>
        </ul>
        <p className="mt-2 text-xs text-rz-muted">
          ข้อมูลบางส่วนอาจถูกเก็บต่อเท่าที่จำเป็นตามกฎหมายหรือเพื่อความปลอดภัย —{" "}
          <Link href="/delete-account" className="underline">อ่านรายละเอียด</Link>
        </p>
        <label className="mt-3 flex min-h-11 items-start gap-2 text-sm text-rz-text">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
            className="mt-1 h-4 w-4 accent-[var(--rz-red)]"
          />
          ฉันเข้าใจว่าการลบบัญชีจะลบข้อมูลทั้งหมดข้างต้นอย่างถาวร
        </label>
      </section>

      {loadError && <p className="mt-4 text-sm text-rz-red">{loadError}</p>}
      {!pc && !loadError && <p className="mt-4 text-sm text-rz-muted">กำลังตรวจสอบ…</p>}

      {pc && (
        <>
          {/* 2 · คำเตือน / blocker */}
          {(pc.blockers.length > 0 || pc.warnings.length > 0) && (
            <section className="mt-4 space-y-2">
              {pc.blockers
                .filter((b) => !b.code.startsWith("deletion_already"))
                .map((b) => (
                  <p key={b.code} className="rounded-[12px] bg-rz-red/15 p-3 text-sm text-rz-red">
                    {BLOCKER_TEXT[b.code] ?? "ยังลบบัญชีไม่ได้ในตอนนี้"}
                  </p>
                ))}
              {pc.warnings.map((w) => (
                <p key={w.code} className="rounded-[12px] bg-rz-amber/15 p-3 text-sm text-rz-amber">
                  {WARNING_TEXT[w.code]?.(w.count) ?? w.code}
                </p>
              ))}
            </section>
          )}

          {/* 3 · ยืนยันตัวตน */}
          <section className="mt-4 rounded-[14px] border-[0.5px] border-rz-border bg-rz-card p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-rz-text">
              {reauthed ? (
                <ShieldCheck className="h-4 w-4 text-rz-green" aria-hidden />
              ) : (
                <KeyRound className="h-4 w-4" aria-hidden />
              )}
              {reauthed ? "ยืนยันตัวตนแล้ว (มีผล 10 นาที)" : "ยืนยันตัวตนอีกครั้ง"}
            </p>
            {reauthReturn === "failed" && !reauthed && (
              <p className="mt-2 text-sm text-rz-red">ยืนยันด้วย Google ไม่สำเร็จ — ต้องใช้บัญชี Google เดียวกับบัญชีนี้</p>
            )}
            {!reauthed && (
              <div className="mt-3 space-y-3">
                {pc.reauth.methods.includes("google") && (
                  <a
                    href={`/api/auth/google/reauth?returnTo=${encodeURIComponent("/profile/delete")}`}
                    className="tap-target flex min-h-12 w-full items-center justify-center rounded-[12px] border-[0.5px] border-rz-border bg-rz-elevated text-sm font-medium text-rz-text"
                  >
                    ยืนยันด้วย Google
                  </a>
                )}
                {pc.reauth.methods.includes("password") && (
                  <form onSubmit={reauthWithPassword} className="space-y-2">
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="รหัสผ่านปัจจุบัน"
                      className="min-h-12 w-full rounded-[12px] border-[0.5px] border-rz-border bg-rz-bg px-3 text-sm text-rz-text"
                    />
                    <button
                      type="submit"
                      disabled={pwBusy || password.length === 0}
                      className="tap-target min-h-12 w-full rounded-[12px] bg-rz-elevated text-sm font-medium text-rz-text disabled:opacity-50"
                    >
                      {pwBusy ? "กำลังตรวจสอบ…" : "ยืนยันด้วยรหัสผ่าน"}
                    </button>
                    {pwError && <p className="text-sm text-rz-red">{pwError}</p>}
                  </form>
                )}
              </div>
            )}
          </section>

          {/* 4 · พิมพ์ DELETE */}
          <section className="mt-4 rounded-[14px] border-[0.5px] border-rz-border bg-rz-card p-4">
            <label htmlFor="confirm-delete" className="text-sm text-rz-text">
              พิมพ์ <strong className="font-mono">{DELETION_CONFIRMATION_PHRASE}</strong> เพื่อยืนยัน
            </label>
            <input
              id="confirm-delete"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              className="mt-2 min-h-12 w-full rounded-[12px] border-[0.5px] border-rz-border bg-rz-bg px-3 font-mono text-sm text-rz-text"
            />
          </section>

          {/* 5 · ส่ง */}
          {error && <p className="mt-4 text-sm text-rz-red">{error}</p>}
          <button
            type="button"
            onClick={submitDeletion}
            disabled={!canSubmit}
            className="tap-target mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-rz-red text-sm font-semibold text-white disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
            {busy ? "กำลังลบบัญชี…" : "ลบบัญชีถาวร"}
          </button>
        </>
      )}
    </div>
  );
}
