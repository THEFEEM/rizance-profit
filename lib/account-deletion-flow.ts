import type { NextRequest } from "next/server";
import { getAppUrl } from "@/lib/env";
import {
  DELETION_CONFIRMATION_PHRASE,
  type AccountDeletionPrecheck,
  type DeletionExecutionResult,
  type DeletionFlowFailureCode,
  type PrecheckBlockCode,
} from "@/lib/account-deletion";
import type { DeletionRequestRow, StorageCleanupResult } from "@/lib/account-deletion-queries";
import type { StripeCancelOutcome } from "@/lib/account-deletion-stripe";

/**
 * A-3.4 — ตัวประสานการลบบัญชี (orchestrator)
 *
 *   precheck → create/resume request → Stripe cancel → executeAccountDeletion (tx เดียว · มีอยู่แล้ว)
 *   → storage cleanup แบบ best-effort
 *
 * ผู้เรียก (route) รับผิดชอบก่อนหน้านี้: auth จาก DB · origin · confirmation · reauth proof
 * และหลังจากนี้: ล้าง cookie
 *
 * ทุกขั้นเรียกซ้ำได้ (idempotent) — กดซ้ำ / เน็ตหลุด / retry จะไม่ลบซ้ำหรือยกเลิก Stripe ซ้ำ
 */

// ══ HTTP guards (pure — เทสได้โดยไม่ต้องมี DB) ═════════════════════════

/**
 * กัน CSRF สำหรับ endpoint ทำลายล้าง — ต้องมี Origin และเป็น origin เดียวกัน
 * (ไม่มี Origin = ปฏิเสธ · browser สมัยใหม่ส่ง Origin กับ POST/fetch เสมอ)
 */
export function isSameOriginRequest(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  let o: string;
  try {
    o = new URL(origin).origin;
  } catch {
    return false;
  }
  const allowed = new Set<string>([req.nextUrl.origin]);
  try {
    allowed.add(new URL(getAppUrl()).origin);
  } catch {
    /* ignore */
  }
  return allowed.has(o);
}

/** ต้องได้ { confirmation: "DELETE" } ตรงตัว — ไม่ trim ไม่แปลงตัวพิมพ์ ไม่รับค่าอื่น */
export function isExplicitDeletionConfirmation(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  return (body as Record<string, unknown>).confirmation === DELETION_CONFIRMATION_PHRASE;
}

// ══ orchestrator ═════════════════════════════════════════════════════

export type DeletionFlowDeps = {
  precheck(userId: string): Promise<AccountDeletionPrecheck>;
  findActiveRequest(userId: string): Promise<DeletionRequestRow | null>;
  createRequest(userId: string): Promise<DeletionRequestRow>;
  loadBilling(userId: string): Promise<{ customerId: string | null; subscriptionId: string | null }>;
  cancelStripe(p: { requestId: string; customerId: string | null; subscriptionId: string | null }): Promise<StripeCancelOutcome>;
  recordFailure(requestId: string, userId: string, code: DeletionFlowFailureCode): Promise<void>;
  clearFailure(requestId: string, userId: string): Promise<void>;
  execute(p: { requestId: string; authenticatedUserId: string }): Promise<DeletionExecutionResult>;
  storageCleanup(requestId: string): Promise<StorageCleanupResult | null>;
};

export type DeletionFlowResult =
  | {
      ok: true;
      alreadyDone: boolean;
      storage: "done" | "pending";
      stripe: "none" | "cancelled" | "already_cancelled" | "skipped";
    }
  | { ok: false; httpStatus: 409; code: "blocked"; blockers: PrecheckBlockCode[] }
  | { ok: false; httpStatus: 503; code: DeletionFlowFailureCode; retryable: true }
  | { ok: false; httpStatus: 500 | 409; code: "db_error" | "request_state"; retryable: boolean };

async function defaultDeps(): Promise<DeletionFlowDeps> {
  const q = await import("@/lib/account-deletion-queries");
  const s = await import("@/lib/account-deletion-stripe");
  return {
    precheck: q.runAccountDeletionPrecheck,
    findActiveRequest: q.findActiveDeletionRequest,
    createRequest: q.createDeletionRequest,
    loadBilling: q.loadStripeBillingRefs,
    cancelStripe: (p) => s.cancelSubscriptionsForDeletion(p),
    recordFailure: q.recordDeletionFlowFailure,
    clearFailure: q.clearDeletionFlowFailure,
    execute: (p) => q.executeAccountDeletion(p),
    storageCleanup: (id) => q.runStorageCleanup(id),
  };
}

let depsOverride: DeletionFlowDeps | null = null;

/** เทสเท่านั้น — production ปฏิเสธ */
export function setDeletionFlowDepsForTests(d: DeletionFlowDeps | null): void {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL === "1") {
    throw new Error("setDeletionFlowDepsForTests is not allowed in production");
  }
  depsOverride = d;
}

/**
 * @param userId ต้องมาจาก getCurrentUser() (ยืนยันกับ DB แล้ว) เท่านั้น
 */
export async function runAccountDeletionFlow(
  userId: string,
  injected?: DeletionFlowDeps,
): Promise<DeletionFlowResult> {
  const d = injected ?? depsOverride ?? (await defaultDeps());

  // 1 · precheck — เว้นกรณี "มีคำขอค้าง" ซึ่งเป็นการ resume ไม่ใช่ blocker
  const pc = await d.precheck(userId);
  const hardBlockers = pc.blockers
    .map((b) => b.code)
    .filter((c) => c !== "deletion_already_in_progress" && c !== "deletion_already_completed");
  if (hardBlockers.length > 0) {
    return { ok: false, httpStatus: 409, code: "blocked", blockers: hardBlockers };
  }

  // 2 · สร้าง/ใช้คำขอเดิม (unique index กันซ้ำที่ DB)
  const existing = await d.findActiveRequest(userId);
  const request = existing ?? (await d.createRequest(userId));
  if (request.status !== "requested") {
    // db_deleted = ลบไปแล้ว แต่ผู้ใช้ยังผ่าน getCurrentUser มาได้ → เป็นไปไม่ได้ตามปกติ · ปฏิเสธแบบปลอดภัย
    return { ok: false, httpStatus: 409, code: "request_state", retryable: false };
  }

  // 3 · Stripe ก่อนเสมอ — ล้ม = ไม่แตะ DB
  const billing = await d.loadBilling(userId);
  const stripe = await d.cancelStripe({ requestId: request.id, ...billing });
  if (!stripe.ok) {
    await d.recordFailure(request.id, userId, stripe.code);
    return { ok: false, httpStatus: 503, code: stripe.code, retryable: true };
  }
  if (request.failure_code) await d.clearFailure(request.id, userId);

  // 4 · ลบใน PostgreSQL — engine เดิม ธุรกรรมเดียว
  const exec = await d.execute({ requestId: request.id, authenticatedUserId: userId });
  if (!exec.ok) {
    if (exec.code === "db_error" || exec.code === "user_delete_rowcount") {
      await d.recordFailure(request.id, userId, "db_error");
      return { ok: false, httpStatus: 500, code: "db_error", retryable: true };
    }
    return { ok: false, httpStatus: 409, code: "request_state", retryable: false };
  }

  // 5 · storage best-effort — ล้มก็ไม่ย้อน DB (cron จะลองต่อ)
  let storage: "done" | "pending" = "pending";
  try {
    const sc = await d.storageCleanup(request.id);
    if (sc?.completed) storage = "done";
  } catch {
    storage = "pending";
  }

  return { ok: true, alreadyDone: exec.alreadyDone, storage, stripe: stripe.action };
}
