import { NextRequest, NextResponse } from "next/server";
import { requirePosSessionAndPlan } from "@/lib/pos-auth";
import { closePaidOpenOrders, countPaidOpenOrders } from "@/lib/pos-order-close-paid";

/**
 * B1 (T14) — ออเดอร์หน้าร้านที่จ่ายแล้วแต่ค้างคิว
 * GET = มีกี่ใบ · POST = ปิดทั้งหมด (ขอบเขตตามประเภทร้าน · ไม่แตะบิล/ยอดเงิน)
 */
export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  return NextResponse.json({ data: await countPaidOpenOrders(userId) });
}

export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  return NextResponse.json({ data: await closePaidOpenOrders(userId) });
}
