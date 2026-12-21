import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { isOwnerChoiceCard, parseCardPayload } from "@/lib/chat-queries";
import type { ChatCardPayload, ChatMessageRow } from "@/lib/chat-types";
import { executeOwnerTx, memberNameIfOwned } from "@/lib/rizq-owner";

/**
 * C9 (T8 · demo-1226) — ยืนยันการ์ดเงินเจ้าของ (ลงทุน / ใช้ส่วนตัว)
 * body: { memberId, paymentMethod } หรือ { cancel: true }
 *
 * กันกดซ้ำ/สองเครื่อง: "จอง" การ์ดก่อน (status pending → processing แบบ atomic) แล้วค่อยบันทึก
 * บันทึกไม่ผ่าน (เกินลิมิต/เงินไม่พอ) → คืนสถานะ pending ให้เลือกใหม่ได้ · ไม่มีอะไรถูกบันทึก
 */
async function loadMessage(userId: string, messageId: string) {
  const { rows } = await pool.query<{ card_data: unknown; content: string | null; created_at: Date | string }>(
    `SELECT card_data, content, created_at FROM chat_messages WHERE id = $1 AND user_id = $2 AND role = 'assistant'`,
    [messageId, userId],
  );
  return rows[0] ?? null;
}

function toMessage(messageId: string, row: { content: string | null; created_at: Date | string }, cardData: ChatCardPayload): ChatMessageRow {
  return {
    id: messageId,
    role: "assistant",
    content: row.content,
    imageThumb: null,
    entryId: null,
    entryKind: null,
    cardData,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ messageId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  const { messageId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) {
    return NextResponse.json({ error: { code: "not_found", message: "ไม่พบข้อความนี้" } }, { status: 404 });
  }
  const body = (await req.json().catch(() => null)) as { memberId?: unknown; paymentMethod?: unknown; cancel?: unknown } | null;

  const row = await loadMessage(user.id, messageId);
  const card = row ? parseCardPayload(row.card_data) : null;
  if (!row || !card) return NextResponse.json({ error: { code: "not_found", message: "ไม่พบคำถามนี้" } }, { status: 404 });
  if (!isOwnerChoiceCard(card)) {
    return NextResponse.json({ error: { code: "already_answered", message: "ตอบคำถามนี้ไปแล้วครับ" } }, { status: 409 });
  }

  if (body?.cancel === true) {
    const cancelled = { ...card, status: "cancelled" as const };
    const upd = await pool.query(
      `UPDATE chat_messages SET card_data = $3::jsonb
       WHERE id = $1 AND user_id = $2 AND card_data->>'status' = 'pending'`,
      [messageId, user.id, JSON.stringify(cancelled)],
    );
    if (!upd.rowCount) return NextResponse.json({ error: { code: "already_answered", message: "ตอบคำถามนี้ไปแล้วครับ" } }, { status: 409 });
    return NextResponse.json({ data: { message: toMessage(messageId, row, cancelled) } });
  }

  const paymentMethod = body?.paymentMethod;
  const memberId = typeof body?.memberId === "string" ? body.memberId : null;
  if ((paymentMethod !== "cash" && paymentMethod !== "transfer") || !memberId) {
    return NextResponse.json({ error: { code: "invalid_input", message: "เลือกหุ้นส่วนและวิธีจ่ายก่อนครับ" } }, { status: 400 });
  }
  if (!card.members.some((m) => m.id === memberId)) {
    return NextResponse.json({ error: { code: "invalid_member", message: "หุ้นส่วนนี้ไม่อยู่ในตัวเลือก" } }, { status: 400 });
  }
  const memberName = await memberNameIfOwned(user.id, memberId);
  if (!memberName) return NextResponse.json({ error: { code: "invalid_member", message: "ไม่พบหุ้นส่วนคนนี้แล้ว" } }, { status: 400 });

  // จองการ์ด (atomic) — คลิกที่สองจะได้ 0 แถว
  const claim = await pool.query(
    `UPDATE chat_messages SET card_data = jsonb_set(card_data, '{status}', '"processing"')
     WHERE id = $1 AND user_id = $2 AND card_data->>'cardType' = 'owner_choice' AND card_data->>'status' = 'pending'`,
    [messageId, user.id],
  );
  if (!claim.rowCount) {
    return NextResponse.json({ error: { code: "already_answered", message: "กำลังบันทึกหรือตอบไปแล้วครับ" } }, { status: 409 });
  }

  let result;
  try {
    result = await executeOwnerTx(user.id, card.pending, memberId, memberName, paymentMethod);
  } catch (err) {
    await pool.query(
      `UPDATE chat_messages SET card_data = jsonb_set(card_data, '{status}', '"pending"') WHERE id = $1 AND user_id = $2`,
      [messageId, user.id],
    );
    throw err;
  }
  if (!result.ok) {
    await pool.query(
      `UPDATE chat_messages SET card_data = jsonb_set(card_data, '{status}', '"pending"') WHERE id = $1 AND user_id = $2`,
      [messageId, user.id],
    );
    return NextResponse.json({ error: { code: result.code, message: result.message } }, { status: 409 });
  }

  await pool.query(`UPDATE chat_messages SET card_data = $3::jsonb WHERE id = $1 AND user_id = $2`, [
    messageId,
    user.id,
    JSON.stringify(result.card),
  ]);
  return NextResponse.json({ data: { message: toMessage(messageId, row, result.card) } });
}
