import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, posNotFoundResponse, requirePosSessionAndPlan } from "@/lib/pos-auth";
import {
  PosBillNotFoundError,
  PosBillNotVoidableError,
  PosVoidWindowExpiredError,
  voidPosBill,
} from "@/lib/pos-bill-queries";
import { voidPosBillSchema } from "@/lib/pos-validation";
import { logManager, verifyPin } from "@/lib/manager-pin-queries";
import { authRateLimitExceeded, clientIp } from "@/lib/rate-limit";
import { notifyBillVoided } from "@/lib/pos-void-notify";

/**
 * POST /api/pos/bills/:id/void — ยกเลิกบิล
 *
 * A1 (demo-1226): ต้องมี PIN ผู้จัดการทุกครั้ง แม้โหมดผู้จัดการจะปลดล็อกค้างอยู่
 * เพราะรูรั่วเดิม = พนักงานรับเงินสดแล้วยกเลิกบิลเก็บเงินเข้ากระเป๋า ใส่แค่เหตุผลก็ผ่าน
 *
 * ด่านกันเดารหัสเหมือน /api/pos/manager/verify-pin: rate limit ตาม IP + ตัวนับใน DB (verifyPin)
 * ยกเลิกสำเร็จ → แจ้งเจ้าของ (audit log + สมุดร้าน + push) ดู lib/pos-void-notify.ts
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return posErrorResponse("invalid_json", 400);
  }

  const parsed = voidPosBillSchema.safeParse(body);
  if (!parsed.success) {
    return posErrorResponse("invalid_input", 400);
  }

  const pin = parsed.data.managerPin?.trim() ?? "";
  if (!pin) {
    return posErrorResponse("manager_pin_required", 403);
  }

  const retryAfter = authRateLimitExceeded(`mgr_pin:${clientIp(req)}`);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  const pinResult = await verifyPin(userId, pin);
  if (!pinResult.ok) {
    if (pinResult.reason === "not_set") return posErrorResponse("setup_required", 409);
    if (pinResult.reason === "locked") {
      await logManager(userId, "manager_pin_failed", { locked: true, context: "bill_void", billId: id });
      return NextResponse.json(
        { error: "too_many_attempts" },
        {
          status: 429,
          headers: { "Retry-After": String(pinResult.retryAfterSeconds ?? 900) },
        },
      );
    }
    await logManager(userId, "manager_pin_failed", { context: "bill_void", billId: id });
    return posErrorResponse("invalid_pin", 401);
  }

  try {
    const result = await voidPosBill(userId, id, parsed.data.reason);
    await notifyBillVoided(userId, {
      billId: result.billId,
      billNo: result.billNo,
      total: result.total,
      paymentMethod: result.paymentMethod,
      reason: parsed.data.reason,
    });
    return NextResponse.json({ data: result });
  } catch (err) {
    if (err instanceof PosBillNotFoundError) {
      return posNotFoundResponse();
    }
    if (err instanceof PosBillNotVoidableError) {
      return posErrorResponse("bill_not_voidable", 409);
    }
    if (err instanceof PosVoidWindowExpiredError) {
      return posErrorResponse("void_window_expired", 409);
    }
    throw err;
  }
}
