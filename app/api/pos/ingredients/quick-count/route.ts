import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, posNotFoundResponse, requirePosSessionAndPlan } from "@/lib/pos-auth";
import {
  PosIngredientNotFoundError,
  QuickLevelUnknownError,
  quickCountIngredient,
} from "@/lib/pos-ingredient-queries";
import { quickCountIngredientSchema } from "@/lib/pos-validation";

/**
 * POST /api/pos/ingredients/quick-count — นับแบบประมาณ เต็ม/ครึ่ง/ใกล้หมด/หมด (E5 · T15)
 * staff-safe เหมือน /adjust · client ส่งแค่ระดับ เซิร์ฟเวอร์คิดจำนวนเอง
 * ไม่รู้ว่า "เต็ม" เท่าไร → 409 level_unknown (ไม่เดา)
 */
export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const parsed = quickCountIngredientSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return posErrorResponse("invalid_input", 400);

  try {
    const ingredient = await quickCountIngredient(userId, parsed.data.ingredientId, parsed.data.level);
    return NextResponse.json({ data: ingredient });
  } catch (err) {
    if (err instanceof PosIngredientNotFoundError) return posNotFoundResponse();
    if (err instanceof QuickLevelUnknownError) return posErrorResponse("level_unknown", 409);
    throw err;
  }
}
