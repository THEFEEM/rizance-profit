import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/session";
import { profitStaffEnabled, revokeStaffAccess, saveStaffAccess } from "@/lib/profit-staff";

const accessSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), email: z.string().trim().toLowerCase().email().max(254),
    branchIds: z.array(z.string().uuid()).min(1).max(50).transform(ids => [...new Set(ids)]) }),
  z.object({ action: z.literal("revoke"), id: z.string().uuid() }),
]);

export async function POST(req: Request) {
  if (!profitStaffEnabled) return new NextResponse(null, { status: 404 });
  const owner = await getCurrentUser();
  if (!owner) return NextResponse.json({ error: { message: "กรุณาเข้าสู่ระบบ" } }, { status: 401 });
  const parsed = accessSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { message: "ตรวจอีเมลและเลือกสาขาอย่างน้อยหนึ่งสาขา" } }, { status: 400 });
  const data = parsed.data;
  if (data.action === "revoke") {
    if (await revokeStaffAccess(owner.id, data.id)) return NextResponse.json({ data: { ok: true } });
    return NextResponse.json({ error: { message: "ไม่พบสิทธิ์พนักงาน" } }, { status: 404 });
  }
  const saved = await saveStaffAccess(owner.id, data.email, data.branchIds);
  if (!saved) return NextResponse.json({ error: { message: "เลือกสาขาที่เปิดใช้งานและใช้อีเมลของพนักงาน" } }, { status: 400 });
  return NextResponse.json({ data: saved }, { headers: { "Cache-Control": "no-store" } });
}
