import { NextRequest, NextResponse } from "next/server";
import {
  getChatMessage,
  isReceiptSplitCard,
  updateChatMessageCardData,
} from "@/lib/chat-queries";
import type { ChatCardData } from "@/lib/chat-types";
import { centsToDecimalString, toCents } from "@/lib/money";
import {
  PosLinkedEntryError,
  updateExpenseAmountNote,
  updateIncomeAmountNote,
} from "@/lib/queries";
import { auditEntryChange } from "@/lib/pos-owner-alerts";
import { getCurrentUser } from "@/lib/session";

/** ทศนิยมไม่เกิน 2 ตำแหน่ง · ไม่เกิน 9,999,999,999.99 (ตรงกับ validation ของฟอร์มจด) */
const AMOUNT_RE = /^\d{1,10}(\.\d{1,2})?$/;
const NOTE_MAX = 255;

/**
 * C7 (T10) — ปุ่ม "แก้" บนการ์ดจดสำเร็จ: แก้จำนวนเงิน + รายละเอียดของรายการที่ข้อความนี้สร้าง
 * ไม่เรียก AI ไม่หักเครดิต · รายการ POS แก้ไม่ได้
 */
export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ messageId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  }

  const { messageId } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }

  const { amount, note } = (body ?? {}) as { amount?: unknown; note?: unknown };
  const amountText = typeof amount === "string" ? amount.trim().replace(/,/g, "") : "";
  if (!AMOUNT_RE.test(amountText) || toCents(amountText) <= 0) {
    return NextResponse.json(
      { error: { code: "invalid_amount", message: "จำนวนเงินต้องมากกว่า 0 และทศนิยมไม่เกิน 2 ตำแหน่ง" } },
      { status: 400 },
    );
  }
  if (note != null && typeof note !== "string") {
    return NextResponse.json({ error: { message: "Invalid input" } }, { status: 400 });
  }
  const noteText = typeof note === "string" && note.trim() !== "" ? note.trim() : null;
  if (noteText && noteText.length > NOTE_MAX) {
    return NextResponse.json(
      { error: { code: "note_too_long", message: `รายละเอียดยาวเกิน ${NOTE_MAX} ตัวอักษร` } },
      { status: 400 },
    );
  }
  const normalized = centsToDecimalString(toCents(amountText));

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

  let updated: boolean;
  try {
    updated =
      msg.entryKind === "income"
        ? await updateIncomeAmountNote(user.id, msg.entryId, normalized, noteText)
        : await updateExpenseAmountNote(user.id, msg.entryId, normalized, noteText);
  } catch (err) {
    if (err instanceof PosLinkedEntryError) {
      return NextResponse.json(
        { error: { code: "pos_entry_locked", message: "รายการนี้มาจาก POS — แก้ที่หน้าจอ POS" } },
        { status: 409 },
      );
    }
    throw err;
  }
  if (!updated) {
    return NextResponse.json({ error: { message: "Entry not found" } }, { status: 404 });
  }

  const before = msg.cardData as ChatCardData;
  // A10 (T13) — บันทึกว่าแก้อะไร (หน้า "บันทึกย้อนหลัง")
  await auditEntryChange(user.id, "entry_updated", {
    entryId: msg.entryId,
    kind: msg.entryKind,
    source: "rizq",
    amountBefore: before.amount,
    amountAfter: normalized,
    noteBefore: before.note,
    noteAfter: noteText,
  });

  const card: ChatCardData = {
    ...before,
    amount: normalized,
    note: noteText,
  };
  await updateChatMessageCardData(user.id, messageId, card);

  return NextResponse.json({ data: { ok: true, amount: normalized, note: noteText } });
}
