import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/session";
import { listStaffBranches, profitStaffEnabled } from "@/lib/profit-staff";
import { consumeAiRequest } from "@/lib/consume-ai-request";
import { parseUserMessage } from "@/lib/ai-chat";
import { today } from "@/lib/date";

const inputSchema = z.object({ text: z.string().trim().min(1).max(500), branchId: z.string().uuid() });
const guidance = "บัญชีพนักงานใช้ Rizq ช่วยเตรียมรายการได้ครับ ลองพิมพ์ ‘ซื้อวัตถุดิบ 350 บาท จ่ายเงินโอน’";

export async function POST(req: Request) {
  if (!profitStaffEnabled) return new NextResponse(null, { status: 404 });
  const actor = await getCurrentUser();
  if (!actor) return NextResponse.json({ error: { message: "กรุณาเข้าสู่ระบบ" } }, { status: 401 });
  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { message: "กรอกข้อความและเลือกสาขา" } }, { status: 400 });
  const { text, branchId } = parsed.data;
  if (!(await listStaffBranches(actor.id)).some(branch => branch.id === branchId)) {
    return NextResponse.json({ error: { message: "บัญชีนี้ไม่มีสิทธิ์บันทึกที่สาขานี้" } }, { status: 403 });
  }
  if (/กำไร|ยอดรวม|สถิติ|งบดุล|export|ดูรายงาน|ยอดขาย.*เท่า/u.test(text.toLowerCase())) {
    return NextResponse.json({ data: { message: "บัญชีนี้ดูได้เฉพาะรายการที่คุณบันทึกครับ" } });
  }
  return consumeAiRequest(req, actor.id, "rizq_chat", { mode: "regular" }, async (noResult) => {
    const action = await parseUserMessage(text, today());
    if (action.type === "error") return NextResponse.json({ data: { message: noResult("Rizq ยังประมวลผลไม่ได้ในขณะนี้") } });
    if (action.type !== "record" || !action.entry.kind || !action.entry.amount) {
      return NextResponse.json({ data: { message: guidance } });
    }
    const { kind, amount, paymentMethod, category, note, entryDate } = action.entry;
    return NextResponse.json({ data: { draft: { kind, amount, paymentMethod, category, note, entryDate } } });
  });
}
