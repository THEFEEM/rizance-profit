import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/session";
import { REAUTH_COOKIE, verifyReauthProof } from "@/lib/oauth-state";
import { runAccountDeletionPrecheck } from "@/lib/account-deletion-queries";
import type { AccountDeletionPrecheckResponse } from "@/lib/account-deletion";

/**
 * A-3.4 — ข้อมูลสำหรับหน้าคำเตือนก่อนลบบัญชี (อ่านอย่างเดียว · ไม่แก้อะไร)
 * อยู่ใต้ /api/account → เบราว์เซอร์ส่ง cookie proof (path /api/account) มาด้วย จึงบอกได้ว่ายืนยันตัวตนแล้วหรือยัง
 * ไม่ส่ง Stripe id / request id / รายละเอียดข้อมูลใด ๆ ออกไป — มีแค่รหัสและตัวเลขนับ
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getCurrentUserFromRequest(req);
  if (!user) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });

  const pc = await runAccountDeletionPrecheck(user.id);
  const valid = await verifyReauthProof(req.cookies.get(REAUTH_COOKIE)?.value, user.id);
  const methods: ("google" | "password")[] =
    user.authProvider === "google" ? ["google"] : user.authProvider === "both" ? ["google", "password"] : ["password"];

  const data: AccountDeletionPrecheckResponse = {
    canRequest: pc.canRequest,
    blockers: pc.blockers.map((b) => ({ code: b.code, ...(b.count !== undefined ? { count: b.count } : {}) })),
    warnings: pc.warnings.map((w) => ({ code: w.code, ...(w.count !== undefined ? { count: w.count } : {}) })),
    policyPending: pc.policyPending.map((p) => ({ code: p.code })),
    storageObjectCount: pc.storageObjectCount,
    reauth: { valid, methods },
  };
  return NextResponse.json({ data }, { headers: { "Cache-Control": "no-store" } });
}
