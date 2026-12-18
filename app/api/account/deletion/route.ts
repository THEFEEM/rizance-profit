import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/session";
import { SESSION_COOKIE, clearSessionCookieOptions, requestHostname } from "@/lib/jwt";
import { CONTEXT_COOKIE, clearContextCookieOptions } from "@/lib/context";
import { REAUTH_COOKIE, clearReauthProofCookie, verifyReauthProof } from "@/lib/oauth-state";
import { MANAGER_COOKIE, clearManagerCookieOptions } from "@/lib/manager-unlock";
import {
  isExplicitDeletionConfirmation,
  isSameOriginRequest,
  runAccountDeletionFlow,
} from "@/lib/account-deletion-flow";

/**
 * A-3.4 — ลบบัญชี
 *
 * ลำดับ (ห้ามสลับ):
 *   AUTH (getCurrentUser · DB) → ORIGIN → CONFIRMATION {"confirmation":"DELETE"} → REAUTH PROOF
 *   → precheck → create/resume request → Stripe cancel → executeAccountDeletion (tx เดียว)
 *   → ล้าง cookie ทั้งหมดที่ผูกผู้ใช้ → storage best-effort → ตอบกลับ
 *
 * Idempotent: ส่งซ้ำ / กดซ้ำ ได้ผลเดียวกัน · Stripe ล้ม = DB ไม่ถูกแตะ (503 retry ได้)
 * ไม่ส่ง request id / Stripe id / รายละเอียดภายในออกไป
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function err(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status, headers: NO_STORE });
}

/** ล้างทุก cookie ที่ผูกกับผู้ใช้บน host นี้ */
function clearUserCookies(res: NextResponse, req: NextRequest): void {
  const host = requestHostname(req);
  res.cookies.set(SESSION_COOKIE, "", clearSessionCookieOptions(host));
  res.cookies.set(CONTEXT_COOKIE, "", clearContextCookieOptions());
  const reauth = clearReauthProofCookie();
  res.cookies.set(reauth.name, reauth.value, reauth.options);
  res.cookies.set(MANAGER_COOKIE, "", clearManagerCookieOptions(host));
}

export async function POST(req: NextRequest) {
  // 1 · AUTH (DB-backed)
  const user = await getCurrentUserFromRequest(req);
  if (!user) return err(401, "unauthorized", "Unauthorized");

  // 2 · ORIGIN (CSRF)
  if (!isSameOriginRequest(req)) return err(403, "bad_origin", "Forbidden");

  if (process.env.ACCOUNT_DELETION_ENABLED !== "true") {
    return err(503, "account_deletion_disabled", "ขณะนี้สามารถส่งคำขอลบบัญชีผ่านช่องทางที่ระบุในหน้าลบบัญชี Rizance");
  }

  // 3 · CONFIRMATION — ต้องส่งมาเองตรงตัว
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err(400, "confirmation_required", "ต้องยืนยันการลบบัญชี");
  }
  if (!isExplicitDeletionConfirmation(body)) {
    return err(400, "confirmation_required", "ต้องยืนยันการลบบัญชี");
  }

  // 4 · REAUTH PROOF (Google หรือรหัสผ่าน — proof ตัวเดียวกัน)
  const proofOk = await verifyReauthProof(req.cookies.get(REAUTH_COOKIE)?.value, user.id);
  if (!proofOk) return err(403, "reauth_required", "กรุณายืนยันตัวตนอีกครั้ง");

  // 5–8 · precheck → request → Stripe → DB → storage
  const result = await runAccountDeletionFlow(user.id);

  if (!result.ok) {
    if (result.code === "blocked") {
      return err(409, "blocked", "ยังลบบัญชีไม่ได้ในตอนนี้", { blockers: result.blockers });
    }
    if (result.httpStatus === 503) {
      return err(503, result.code, "ยกเลิกการสมัครสมาชิกไม่สำเร็จ บัญชียังไม่ถูกลบ กรุณาลองใหม่อีกครั้ง", { retryable: true });
    }
    if (result.code === "db_error") {
      return err(500, "db_error", "ลบบัญชีไม่สำเร็จ บัญชียังไม่ถูกลบ กรุณาลองใหม่อีกครั้ง", { retryable: true });
    }
    return err(409, "request_state", "ไม่สามารถดำเนินการได้");
  }

  const res = NextResponse.json(
    { data: { deleted: true, storage: result.storage } },
    { status: 200, headers: NO_STORE },
  );
  clearUserCookies(res, req);
  return res;
}
