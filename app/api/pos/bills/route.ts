import { NextRequest, NextResponse } from "next/server";
import {
  posErrorResponse,
  posNotFoundResponse,
  requireManagerUnlock,
  requirePosSessionAndPlan,
} from "@/lib/pos-auth";
import { getDayCutoffHour } from "@/lib/pos-settings-queries";
import { closePosBillSchema, listPosBillsQuerySchema } from "@/lib/pos-validation";
import { listPosBillsByDate } from "@/lib/pos-bill-queries";
import {
  PosBillAlreadySavedError,
  PosCashInsufficientError,
  PosEmptyCartError,
  PosOrderLinkFailedError,
  PosCampaignRejectedError,
  PosPaymentMismatchError,
  PosProductNotFoundError,
  closePosBill,
} from "@/lib/pos-close-bill-queries";
import {
  PosInvalidModifierError,
  PosModifierRuleError,
} from "@/lib/pos-modifier-queries";
import {
  PartnerInactiveError,
  PartnerMarginError,
  PartnerNotFoundError,
  PartnerStackingError,
} from "@/lib/pos-partner-queries";
import { PosVoucherRejectedError } from "@/lib/pos-voucher-queries";
import { businessDate } from "@/lib/date";
import { notifyDiscountIfOverLimit } from "@/lib/pos-owner-alerts";
import { cashierForBill } from "@/lib/pos-cashier-queries";

export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const parsed = listPosBillsQuerySchema.safeParse({
    date: req.nextUrl.searchParams.get("date") ?? undefined,
  });
  if (!parsed.success) {
    return posErrorResponse("invalid_input", 400);
  }

  // A5 (demo-1226) — โหมดพนักงานเห็นบิลเฉพาะ "วันขายนี้" (ตาม cutoff ของร้าน)
  // วันอื่น = ประวัติย้อนหลัง → ต้องปลดล็อกโหมดผู้จัดการ
  // ค่าเริ่มต้นเปลี่ยนจาก today() (วันปฏิทิน) เป็นวันขาย ให้ตรงกับ entry_date ที่บิลบันทึกจริง
  const currentBusinessDate = businessDate(await getDayCutoffHour(userId));
  const entryDate = parsed.data.date ?? currentBusinessDate;
  if (entryDate !== currentBusinessDate) {
    const gate = await requireManagerUnlock(req, userId);
    if (gate) return gate;
  }
  const bills = await listPosBillsByDate(userId, entryDate);
  return NextResponse.json({ data: { bills } });
}

export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return posErrorResponse("invalid_json", 400);
  }

  const parsed = closePosBillSchema.safeParse(body);
  if (!parsed.success) {
    return posErrorResponse("invalid_input", 400);
  }

  // A9 (T13) — คนขาย: ร้านบังคับ PIN แต่ยังไม่มีคนขาย → ปฏิเสธที่ API (ไม่ใช่แค่ซ่อนปุ่ม)
  const { cashier, blocked } = await cashierForBill(req, userId);
  if (blocked) return posErrorResponse("cashier_required", 409);

  try {
    const result = await closePosBill(userId, parsed.data, undefined, { cashier });
    // A10 (T13) — ส่วนลดเกินเกณฑ์ → แจ้งเจ้าของ (หลัง COMMIT แล้ว · ล้มไม่กระทบบิล)
    // คำขอซ้ำ (0118) → ใบแรกแจ้งไปแล้ว ไม่แจ้งอีก
    if (!result.replayed) {
      await notifyDiscountIfOverLimit(userId, result.bill.id).catch((err) =>
        console.error("[pos-bills] discount alert failed", { billId: result.bill.id, err }),
      );
    }

    return NextResponse.json(
      {
        data: {
          bill: result.bill,
          replayed: result.replayed,
          orderNo: result.orderNo,
          items: result.items,
          // เงินสด (12 ก.ย. 2569) — due/received/เงินทอน ที่ server คำนวณ · undefined เมื่อไม่ใช่เงินสด
          cash: result.cash,
          // ส่วนลดที่ apply จริง — POS ใช้โชว์ toast (เดิม lib คืนมาแต่ route ไม่ได้ส่งต่อ)
          campaign: result.campaign,
          voucher: result.voucher,
          // แต้มสมาชิก — ของแถม ไม่ใช่ยอดเงิน (ดู 0068)
          pointsEarned: result.pointsEarned ?? 0,
          memberPoints: result.memberPoints,
          warnings:
            result.negativeStockProductIds.length > 0
              ? {
                  negativeStock: result.negativeStockProductIds,
                  message: "สต็อกบางรายการติดลบแล้ว — บิลบันทึกสำเร็จ",
                }
              : undefined,
        },
      },
      { status: result.replayed ? 200 : 201 },
    );
  } catch (err) {
    // รหัสการขายนี้มีบิลแล้ว แต่รายการเปลี่ยน/บิลถูกยกเลิก (0118) → POS ให้พนักงานเลือก
    if (err instanceof PosBillAlreadySavedError) {
      const { id, billNo, status, totalAmount, paymentMethod, createdAt } = err.bill;
      return NextResponse.json(
        { error: "bill_already_saved", data: { id, billNo, status, totalAmount, paymentMethod, createdAt } },
        { status: 409 },
      );
    }
    if (err instanceof PosProductNotFoundError) {
      return posNotFoundResponse();
    }
    if (err instanceof PosEmptyCartError) {
      return posErrorResponse("empty_cart", 400);
    }
    if (err instanceof PosInvalidModifierError) {
      return posErrorResponse("invalid_modifier", 400);
    }
    // ── สิทธิ์หุ้นส่วน (0086) — บอกเหตุผลตรง ๆ ไม่เงียบ ──
    if (err instanceof PartnerNotFoundError) {
      return posErrorResponse("partner_not_found", 404);
    }
    if (err instanceof PartnerInactiveError) {
      return posErrorResponse("partner_inactive", 409);
    }
    if (err instanceof PartnerStackingError) {
      return posErrorResponse("partner_stacking_not_allowed", 409);
    }
    // ไม่ควรเกิด — ตาข่ายกันบั๊กในเครื่องคิดเลข ยอมยกเลิกดีกว่าขาดทุน
    if (err instanceof PartnerMarginError) {
      return posErrorResponse("partner_margin_violation", 500);
    }
    if (err instanceof PosCampaignRejectedError) {
      // reason เป็น machine code — POS แปลเป็นข้อความไทยเอง
      return NextResponse.json(
        { error: "campaign_rejected", data: { reason: err.reason } },
        { status: 409 },
      );
    }
    if (err instanceof PosVoucherRejectedError) {
      // reason + info ที่เปิดเผยได้ (redeemedAt/billNo) — ไม่มี staff/customer
      return NextResponse.json(
        { error: "voucher_rejected", data: { reason: err.reason, ...err.info } },
        { status: 409 },
      );
    }
    if (err instanceof PosPaymentMismatchError) {
      return posErrorResponse("payment_mismatch", 400);
    }
    // เงินสดไม่พอ — บอกตัวเลขให้ POS แสดง "ขาดอีก ฿X" (ยอดจริงหลังส่วนลดที่ server ตัดสิน)
    if (err instanceof PosCashInsufficientError) {
      return NextResponse.json(
        {
          error: "cash_insufficient",
          data: { cashDue: err.cashDue, cashReceived: err.cashReceived, shortfall: err.shortfall },
        },
        { status: 400 },
      );
    }
    if (err instanceof PosModifierRuleError) {
      return posErrorResponse("modifier_required", 400);
    }
    // ผูกบิลเข้าออเดอร์ไม่ได้ → ทั้งบิล rollback แล้ว ไม่มีสภาพครึ่งทาง
    if (err instanceof PosOrderLinkFailedError) {
      return posErrorResponse("order_link_failed", 409);
    }
    throw err;
  }
}
