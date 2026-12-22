import { NextRequest, NextResponse } from "next/server";
import { pool, runAiRequestQueries } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { createExpense } from "@/lib/queries";
import { formatMoney } from "@/lib/money";
import { isScopeChoiceCard, parseCardPayload } from "@/lib/chat-queries";
import { normalizeExpenseCategory } from "@/lib/expense-categories";
import { listShopMembers } from "@/lib/shop-member-queries";
import type {
  ChatCardData,
  ChatCardPayload,
  ChatMessageRow,
  ChatOwnerChoiceCardData,
  ChatPaymentChoiceCardData,
} from "@/lib/chat-types";

/**
 * C9 (T8 · demo-1226) — ตอบ "ของร้าน หรือ ใช้ส่วนตัว" · body: { scope: "shop" | "personal" }
 *   shop     → รู้วิธีจ่าย: จดรายจ่ายเลย · ไม่รู้: เปลี่ยนเป็นการ์ดถามเงินสด/โอน (C4)
 *   personal → เปลี่ยนเป็นการ์ดเงินเจ้าของ (ถอนกำไร) ให้เลือกหุ้นส่วน/วิธีจ่ายแล้วยืนยัน
 * ไม่เรียก AI ไม่หักเครดิต · ล็อกแถวข้อความกันกดซ้ำ
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ messageId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  const { messageId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) {
    return NextResponse.json({ error: { code: "not_found", message: "ไม่พบข้อความนี้" } }, { status: 404 });
  }
  const body = (await req.json().catch(() => null)) as { scope?: unknown } | null;
  const scope = body?.scope;
  if (scope !== "shop" && scope !== "personal") {
    return NextResponse.json({ error: { code: "invalid_input", message: "เลือกของร้านหรือส่วนตัว" } }, { status: 400 });
  }
  const members = scope === "personal" ? await listShopMembers(user.id) : [];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ card_data: unknown; content: string | null; created_at: Date | string }>(
      `SELECT card_data, content, created_at FROM chat_messages WHERE id = $1 AND user_id = $2 AND role = 'assistant' FOR UPDATE`,
      [messageId, user.id],
    );
    const row = rows[0];
    const card = row ? parseCardPayload(row.card_data) : null;
    if (!row || !card) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: { code: "not_found", message: "ไม่พบคำถามนี้" } }, { status: 404 });
    }
    if (!isScopeChoiceCard(card) || card.status !== "pending") {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: { code: "already_answered", message: "ตอบคำถามนี้ไปแล้วครับ" } }, { status: 409 });
    }
    const p = card.pending;
    let next: ChatCardPayload;
    let entryId: string | null = null;
    let content = row.content;

    if (scope === "shop" && p.paymentMethod) {
      const entry = await runAiRequestQueries<{ id: string }>(client, () =>
        createExpense(user.id, {
          amount: Number(p.amount),
          category: normalizeExpenseCategory(p.category, "expense_misc"),
          paymentMethod: p.paymentMethod!,
          note: p.note ?? undefined,
          entryDate: p.entryDate,
        }),
      );
      entryId = entry.id;
      next = {
        kind: "expense",
        amount: p.amount,
        category: p.category,
        categoryLabel: p.categoryLabel,
        paymentMethod: p.paymentMethod,
        note: p.note,
        entryDate: p.entryDate,
        confidence: p.confidence,
        askCategory: p.askCategory,
      } satisfies ChatCardData;
    } else if (scope === "shop") {
      const what = p.note?.trim() || p.categoryLabel;
      content = `จ่าย ${what} ${formatMoney(p.amount)} ด้วยเงินสดหรือเงินโอนครับ?`;
      next = {
        cardType: "payment_choice",
        status: "pending",
        question: content,
        pending: {
          kind: "expense",
          amount: p.amount,
          category: p.category,
          categoryLabel: p.categoryLabel,
          note: p.note,
          entryDate: p.entryDate,
          confidence: p.confidence,
          askCategory: p.askCategory,
        },
        sourceText: card.sourceText,
      } satisfies ChatPaymentChoiceCardData;
    } else if (members.length === 0) {
      content = "ค่าใช้จ่ายส่วนตัวไม่ใช่รายจ่ายของร้าน เลยไม่ได้จดครับ ถ้าใช้เงินร้านจ่าย ให้เพิ่มชื่อตัวเองที่ ตั้งค่า › หุ้นส่วน แล้วพิมพ์ 'เอาเงินร้านไปใช้ส่วนตัว …' เพื่อบันทึกเป็นการถอน";
      next = { ...card, status: "cancelled", question: content };
    } else {
      content = `เอาเงินร้าน ${formatMoney(p.amount)} ไปใช้ส่วนตัว — บันทึกเป็น "ถอนกำไร" ของหุ้นส่วน ไม่ใช่รายจ่ายร้าน ยืนยันไหมครับ?`;
      next = {
        cardType: "owner_choice",
        status: "pending",
        question: content,
        pending: {
          direction: "withdraw",
          amount: p.amount,
          note: p.note,
          entryDate: p.entryDate,
          paymentMethod: p.paymentMethod,
          memberId: members.length === 1 ? members[0].id : null,
        },
        members: members.map((m) => ({ id: m.id, name: m.name })),
      } satisfies ChatOwnerChoiceCardData;
    }

    await client.query(
      `UPDATE chat_messages SET card_data = $3::jsonb, content = $4, entry_id = $5, entry_kind = $6
       WHERE id = $1 AND user_id = $2`,
      [messageId, user.id, JSON.stringify(next), content, entryId, entryId ? "expense" : null],
    );
    await client.query("COMMIT");
    const message: ChatMessageRow = {
      id: messageId,
      role: "assistant",
      content,
      imageThumb: null,
      entryId,
      entryKind: entryId ? "expense" : null,
      cardData: next,
      createdAt: new Date(row.created_at).toISOString(),
    };
    return NextResponse.json({ data: { message } });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
