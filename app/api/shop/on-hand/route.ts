import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/session";
import { computeShopOnHandBreakdown } from "@/lib/shop-on-hand";

/** B5 (T12) — ที่มาของเงินคงเหลือ แยกเงินสด/โอน */
export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  return NextResponse.json({ data: await computeShopOnHandBreakdown(userId) });
}
