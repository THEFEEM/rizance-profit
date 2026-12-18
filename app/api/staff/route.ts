import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/session";
import { STAFF_WORKSPACE_COOKIE } from "@/lib/jwt";
import { acceptStaffAccess, listStaffBranches, profitStaffEnabled, recordStaffEntry } from "@/lib/profit-staff";
import { expenseSchema, incomeSchema } from "@/lib/validation";

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accept"), code: z.string().trim().regex(/^[A-Za-z0-9_-]{32}$/u) }),
  z.object({ action: z.literal("enter") }),
  z.object({ action: z.literal("record"), branchId: z.string().uuid(), kind: z.enum(["income", "expense"]), entry: z.unknown() }),
]);

export async function POST(req: Request) {
  if (!profitStaffEnabled) return new NextResponse(null, { status: 404 });
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: { message: "กรุณาเข้าสู่ระบบ" } }, { status: 401 });
  const parsed = requestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { message: "ข้อมูลไม่ถูกต้อง" } }, { status: 400 });
  const data = parsed.data;
  const workspaceResponse = () => {
    const response = NextResponse.json({ data: { ok: true } });
    response.cookies.set(STAFF_WORKSPACE_COOKIE, actor.id, { httpOnly: true, sameSite: "lax", path: "/", secure: new URL(req.url).protocol === "https:", maxAge: 60 * 60 * 24 * 7 });
    return response;
  };
  if (data.action === "accept") {
    if (await acceptStaffAccess(actor.id, data.code)) return workspaceResponse();
    return NextResponse.json({ error: { message: "รหัสหมดอายุ หรืออีเมลไม่ตรงกับคำเชิญ" } }, { status: 403 });
  }
  if (data.action === "enter") {
    if ((await listStaffBranches(actor.id)).length > 0) return workspaceResponse();
    return NextResponse.json({ error: { message: "บัญชีนี้ไม่มีสาขาที่ได้รับมอบหมาย" } }, { status: 403 });
  }
  const entry = (data.kind === "income" ? incomeSchema : expenseSchema).safeParse(data.entry);
  if (!entry.success || !entry.data.paymentMethod) {
    return NextResponse.json({ error: { message: "ตรวจยอดเงิน วันที่ และช่องทางชำระเงิน" } }, { status: 400 });
  }
  const { amount, category, note, entryDate, paymentMethod } = entry.data;
  const saved = await recordStaffEntry(actor.id, { branchId: data.branchId, kind: data.kind, amount, category, note, entryDate, paymentMethod });
  if (!saved) return NextResponse.json({ error: { message: "บัญชีนี้ไม่มีสิทธิ์บันทึกที่สาขานี้" } }, { status: 403 });
  return NextResponse.json({ data: saved }, { status: 201 });
}
