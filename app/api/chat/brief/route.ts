import { NextRequest, NextResponse } from "next/server";
import { insertChatMessage } from "@/lib/chat-queries";
import { BRIEF_USER_TEXT, buildDailyBrief, isBriefKind } from "@/lib/rizq-daily-brief";
import { getCurrentUser } from "@/lib/session";

/**
 * C10 (T11) — ปุ่ม "สรุปเช้า" / "สรุปปิดร้าน" ใน Rizq โหมดร้าน
 * ตัวเลขจาก code ล้วน ไม่เรียก AI → ไม่ผ่าน consumeAiRequest ไม่หักเครดิต
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }
  const kind = (body as { kind?: unknown })?.kind;
  if (!isBriefKind(kind)) {
    return NextResponse.json({ error: { message: "Invalid input" } }, { status: 400 });
  }

  // สร้างข้อความก่อน — ถ้าดึงข้อมูลพัง จะไม่มีข้อความผู้ใช้ค้างในแชท
  const content = await buildDailyBrief(user.id, kind);
  const userMessage = await insertChatMessage(user.id, { role: "user", content: BRIEF_USER_TEXT[kind] });
  const assistantMessage = await insertChatMessage(user.id, { role: "assistant", content });

  return NextResponse.json({ data: { userMessage, messages: [assistantMessage] } });
}
