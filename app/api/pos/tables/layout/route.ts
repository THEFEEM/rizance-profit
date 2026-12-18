import { NextRequest, NextResponse } from "next/server";
import { requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { getTableLayout, layoutSaveSchema, saveTableLayout, TableLayoutError } from "@/lib/pos-table-layout";

export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  return NextResponse.json({ data: await getTableLayout(userId) });
}

export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const locked = await requireManagerUnlock(req, userId);
  if (locked) return locked;
  const parsed = layoutSaveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_layout" }, { status: 400 });
  try {
    return NextResponse.json({ data: await saveTableLayout(userId, parsed.data) });
  } catch (error) {
    if (error instanceof TableLayoutError) return NextResponse.json({ error: error.code }, { status: 409 });
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "layout_changed" }, { status: 409 });
    }
    throw error;
  }
}
