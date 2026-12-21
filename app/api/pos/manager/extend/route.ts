import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { currentPinVersion, logManager } from "@/lib/manager-pin-queries";
import {
  MANAGER_COOKIE,
  MANAGER_UNLOCK_SECONDS,
  managerCookieOptions,
  signManagerUnlock,
  verifyManagerUnlock,
} from "@/lib/manager-unlock";
import { requestHostname } from "@/lib/jwt";

/** ต่อเวลาได้เฉพาะช่วงใกล้หมด — กันกดต่อรัว ๆ จนโหมดผู้จัดการไม่หมดอายุเลย */
const EXTEND_WINDOW_SECONDS = 120;

/**
 * POST /api/pos/manager/extend — F8 (T7 · demo-1226) ต่อเวลาโหมดผู้จัดการอีก 15 นาที
 *
 * ต้องมีคุกกี้ปลดล็อกที่ยังไม่หมดอายุ + เวอร์ชัน PIN ปัจจุบัน (หมดแล้ว/เปลี่ยน PIN แล้ว = ต้องใส่รหัสใหม่)
 * ต่อได้เฉพาะเหลือ ≤ 2 นาที (จอเตือนตอนเหลือ 1 นาที) · บันทึกใน audit log
 */
export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const gate = await requireManagerUnlock(req, userId);
  if (gate) return gate;

  const unlock = await verifyManagerUnlock(req.cookies.get(MANAGER_COOKIE)?.value);
  const version = await currentPinVersion(userId);
  if (!unlock || version === null) return posErrorResponse("manager_locked", 403);

  const secondsLeft = unlock.expiresAt - Math.floor(Date.now() / 1000);
  if (secondsLeft > EXTEND_WINDOW_SECONDS) {
    return NextResponse.json({ error: "too_early", data: { secondsLeft } }, { status: 409 });
  }

  await logManager(userId, "manager_unlock_extended", { secondsLeft });
  const res = NextResponse.json({
    data: { ok: true, expiresAt: Math.floor(Date.now() / 1000) + MANAGER_UNLOCK_SECONDS },
  });
  res.cookies.set(MANAGER_COOKIE, await signManagerUnlock(userId, version), managerCookieOptions(requestHostname(req)));
  return res;
}
