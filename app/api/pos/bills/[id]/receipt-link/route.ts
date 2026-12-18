import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requirePosSessionAndPlan } from "@/lib/pos-auth";
import { createReceiptToken } from "@/lib/pos-receipt-token";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const parsed = z.string().uuid().safeParse(id);
  const headers = { "Cache-Control": "no-store" };
  if (!parsed.success) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  }
  const { rowCount } = await query(
    "SELECT 1 FROM pos_bills WHERE id = $1 AND user_id = $2 AND status = 'paid'",
    [parsed.data, userId],
  );
  if (!rowCount) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  return NextResponse.json({ data: await createReceiptToken({ userId, billId: parsed.data }) }, { headers });
}
