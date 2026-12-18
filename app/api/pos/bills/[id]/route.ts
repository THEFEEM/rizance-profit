import { NextRequest, NextResponse } from "next/server";
import { posNotFoundResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { getPosBillDetail } from "@/lib/pos-bill-queries";
import { getDayCutoffHour } from "@/lib/pos-settings-queries";
import { businessDate } from "@/lib/date";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const bill = await getPosBillDetail(userId, id);
  if (!bill) return posNotFoundResponse();

  // A5 (demo-1226) — บิลของวันขายอื่น = ประวัติย้อนหลัง → ต้องปลดล็อกโหมดผู้จัดการ
  // (กันพนักงานเดา/จำ id แล้วเปิดดูบิลเก่าตรงๆ หรือพิมพ์ใบเสร็จย้อนหลัง)
  if (bill.entryDate !== businessDate(await getDayCutoffHour(userId))) {
    const gate = await requireManagerUnlock(req, userId);
    if (gate) return gate;
  }

  return NextResponse.json({ data: bill });
}
