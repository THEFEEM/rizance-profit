import { NextRequest, NextResponse } from "next/server";
import { requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { listGoodsStock } from "@/lib/pos-goods-stock-queries";

/**
 * GET /api/pos/stock/products — สินค้าขายที่ไม่ได้ผูกสูตร + จำนวนคงเหลือ (B6 · T15)
 * staff-safe เหมือนหน้าคลัง · ต้นทุน/มูลค่าส่งเฉพาะตอนปลดล็อกผู้จัดการ (ล็อกอยู่ = null)
 */
export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const includeCost = (await requireManagerUnlock(req, userId)) === null;
  return NextResponse.json({ data: await listGoodsStock(userId, { includeCost }) });
}
