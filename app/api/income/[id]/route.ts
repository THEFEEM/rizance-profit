import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/session";
import { PosLinkedEntryError, deleteIncome } from "@/lib/queries";

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });

  const { id } = await ctx.params;
  let removed: boolean;
  try {
    removed = await deleteIncome(userId, id);
  } catch (err) {
    // A3 (T2) — รายการจาก POS ต้องยกเลิกบิลที่ POS (มีด่าน PIN ผู้จัดการ)
    if (err instanceof PosLinkedEntryError) {
      return NextResponse.json(
        { error: { code: "pos_entry_locked", message: "รายการนี้มาจาก POS — ยกเลิกบิลที่หน้าจอ POS" } },
        { status: 409 },
      );
    }
    throw err;
  }
  if (!removed) {
    return NextResponse.json({ error: { message: "Entry not found" } }, { status: 404 });
  }
  return NextResponse.json({ data: { id } });
}
