import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { resolveCashier } from "@/lib/pos-cashier-queries";
import { GoodsHasRecipeError, GoodsNotFoundError, countGoods } from "@/lib/pos-goods-stock-queries";
import { countGoodsSchema } from "@/lib/pos-validation";

/**
 * POST /api/pos/stock/products/count — ตรวจนับสินค้าขาย (B6 · T15)
 * staff-safe เหมือนตรวจนับวัตถุดิบ · ไม่แตะเงิน · จำนวนเปลี่ยน = ลงบันทึกย้อนหลังพร้อมชื่อคนขายที่เข้ากะอยู่
 */
export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const parsed = countGoodsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return posErrorResponse("invalid_input", 400);

  const unlocked = (await requireManagerUnlock(req, userId)) === null;
  const cashier = unlocked ? null : await resolveCashier(req, userId);
  try {
    const data = await countGoods(userId, parsed.data.productId, parsed.data.actualQty, {
      kind: unlocked ? "owner" : "staff",
      employeeId: cashier?.employeeId ?? null,
    });
    return NextResponse.json({ data });
  } catch (err) {
    if (err instanceof GoodsNotFoundError) return posErrorResponse("product_not_found", 404);
    if (err instanceof GoodsHasRecipeError) return posErrorResponse("product_has_recipe", 409);
    throw err;
  }
}
