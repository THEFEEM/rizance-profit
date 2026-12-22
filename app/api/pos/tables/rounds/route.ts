import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requirePosSessionAndPlan } from "@/lib/pos-auth";
import { notifyDiscountIfOverLimit } from "@/lib/pos-owner-alerts";
import { cashierForBill } from "@/lib/pos-cashier-queries";
import { closePosBill, PosProductNotFoundError, PosEmptyCartError, PosCashInsufficientError } from "@/lib/pos-close-bill-queries";
import { PosInvalidModifierError, PosModifierRuleError } from "@/lib/pos-modifier-queries";
import { createPublicOrder, PosOrderProductError, PosTableInvalidError } from "@/lib/pos-order-queries";
import { listTableRounds, openTableRound, releaseSettledTableRound, summarizeTableVisits, tableRoundsEnabled, PosTableRoundError } from "@/lib/pos-table-rounds";

const payment = z.object({ roundId: z.string().uuid(),
    expectedTotal: z.string().regex(/^\d{1,12}\.\d{2}$/),
    expectedOrderIds: z.array(z.string().uuid()).min(1).max(400),
    paymentMethod: z.enum(["cash", "promptpay"]), cashReceived: z.string().regex(/^\d{1,12}\.\d{2}$/).optional() });

const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), tableId: z.string().uuid(),
    guestCount: z.number().int().min(1).max(999).optional(),
    customerName: z.string().trim().min(1).max(100).optional() }),
  z.object({ action: z.literal("release"), roundId: z.string().uuid() }),
  z.object({ action: z.literal("add"), roundId: z.string().uuid(), tableCode: z.string().regex(/^[a-z0-9]{1,10}$/i),
    requestId: z.string().uuid(), items: z.array(z.object({
      productId: z.string().uuid(), qty: z.number().int().min(1).max(99),
      modifierIds: z.array(z.string().uuid()).max(50).optional(),
      note: z.string().trim().max(200).optional(),
    })).min(1).max(80) }),
  payment.extend({ action: z.literal("checkout") }),
  payment.extend({ action: z.literal("collect") }),
]);
const error = (code: string, status: number) => NextResponse.json({ error: code }, { status });

export async function GET(req: NextRequest) {
  if (!tableRoundsEnabled()) return error("not_found", 404);
  const user = await requirePosSessionAndPlan(req);
  if (user instanceof NextResponse) return user;
  const date = req.nextUrl.searchParams.get("date");
  if (date !== null) {
    const parsed = z.iso.date().safeParse(date);
    if (!parsed.success || parsed.data.startsWith("0000")) return error("invalid_input", 400);
    return NextResponse.json({ data: await summarizeTableVisits(user, parsed.data) });
  }
  return NextResponse.json({ data: await listTableRounds(user) });
}

export async function POST(req: NextRequest) {
  if (!tableRoundsEnabled()) return error("not_found", 404);
  const user = await requirePosSessionAndPlan(req);
  if (user instanceof NextResponse) return user;
  const parsed = command.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error("invalid_input", 400);
  const input = parsed.data;
  try {
    if (input.action === "open") {
      const roundId = await openTableRound(user, input.tableId, input.guestCount === undefined
        ? undefined
        : { guestCount: input.guestCount, customerName: input.customerName });
      return roundId ? NextResponse.json({ data: { roundId } }) : error("not_found", 404);
    }
    if (input.action === "release") {
      await releaseSettledTableRound(user, input.roundId);
      return NextResponse.json({ data: { ok: true } });
    }
    if (input.action === "add") {
      return NextResponse.json({ data: await createPublicOrder(user, {
        orderType: "dine_in", tableCode: input.tableCode, roundId: input.roundId,
        requestId: input.requestId, items: input.items,
      }, "staff") });
    }
    if (input.paymentMethod === "cash" && !input.cashReceived) return error("invalid_input", 400);
    // A9 (T13) — คนขาย (บังคับ PIN → ไม่มีคนขาย = ปิดบิลไม่ได้)
    const { cashier, blocked } = await cashierForBill(req, user);
    if (blocked) return error("cashier_required", 409);
    const result = await closePosBill(user, {
      items: [], paymentMethod: input.paymentMethod, cashReceived: input.cashReceived === undefined ? undefined : Number(input.cashReceived),
    }, { ...input, keepOpen: input.action === "collect" }, { cashier });
    // A10 (T13) — ส่วนลดเกินเกณฑ์ → แจ้งเจ้าของ (หลัง COMMIT · ล้มไม่กระทบบิล)
    await notifyDiscountIfOverLimit(user, result.bill.id).catch((err) =>
      console.error("[pos-rounds] discount alert failed", { billId: result.bill.id, err }),
    );
    return NextResponse.json({ data: result });
  } catch (err) {
    if (err instanceof PosTableRoundError) return error(err.code, 409);
    if (err instanceof PosCashInsufficientError) return error("cash_insufficient", 409);
    if (err instanceof PosEmptyCartError) return error("empty_cart", 409);
    if (err instanceof PosProductNotFoundError || err instanceof PosOrderProductError) return error("invalid_product", 409);
    if (err instanceof PosInvalidModifierError || err instanceof PosModifierRuleError) return error("modifier_required", 400);
    if (err instanceof PosTableInvalidError) return error("invalid_table", 409);
    throw err;
  }
}
