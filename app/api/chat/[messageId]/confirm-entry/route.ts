import { NextRequest, NextResponse } from "next/server";
import {
  getChatMessage,
  isReceiptSplitCard,
  updateChatMessageCardData,
} from "@/lib/chat-queries";
import type { ChatCardData } from "@/lib/chat-types";
import { getCurrentUser } from "@/lib/session";

/**
 * C7 (T10) — ปุ่ม "ถูกต้อง" บนการ์ดจดสำเร็จ · แค่ทำเครื่องหมายบนการ์ด ไม่แตะรายการเงิน ไม่เรียก AI ไม่หักเครดิต
 */
export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ messageId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  }

  const { messageId } = await ctx.params;
  const msg = await getChatMessage(user.id, messageId);
  if (
    !msg ||
    !msg.entryId ||
    !msg.entryKind ||
    !msg.cardData ||
    isReceiptSplitCard(msg.cardData) ||
    "cardType" in msg.cardData
  ) {
    return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  }

  const card: ChatCardData = { ...(msg.cardData as ChatCardData), confirmed: true };
  await updateChatMessageCardData(user.id, messageId, card);
  return NextResponse.json({ data: { ok: true } });
}
