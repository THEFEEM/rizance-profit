import { NextRequest, NextResponse } from "next/server";
import { pool, runAiRequestQueries } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { createExpense, createIncome } from "@/lib/queries";
import { isPaymentChoiceCard, parseCardPayload, type ChatCardData } from "@/lib/chat-queries";
import type { ChatMessageRow } from "@/lib/chat-types";
import { normalizeExpenseCategory, normalizeIncomeCategory } from "@/lib/expense-categories";

/**
 * C4 (T5 · demo-1226) — กดปุ่ม เงินสด / โอน บนการ์ดถามกลับของ Rizq
 *
 * จดจากข้อมูลที่ server เก็บไว้ในการ์ดตอนถาม (client ส่งมาได้แค่ว่าเลือกอะไร — แก้ยอด/หมวดไม่ได้)
 * ไม่เรียก AI ซ้ำ ไม่หักเครดิต · กดซ้ำ/กดสองเครื่องพร้อมกันได้รายการเดียว (SELECT … FOR UPDATE + status)
 * สร้างรายการ + เปลี่ยนการ์ดเป็นการ์ดรายการปกติใน transaction เดียว
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ messageId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { paymentMethod?: unknown } | null;
  const paymentMethod = body?.paymentMethod;
  if (paymentMethod !== "cash" && paymentMethod !== "transfer" && paymentMethod !== "split") {
    return NextResponse.json({ error: { code: "invalid_input", message: "เลือกเงินสดหรือโอน" } }, { status: 400 });
  }

  const { messageId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) {
    return NextResponse.json({ error: { code: "not_found", message: "ไม่พบข้อความนี้" } }, { status: 404 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ card_data: unknown; role: string; entry_id: string | null }>(
      `SELECT card_data, role, entry_id FROM chat_messages WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [messageId, user.id],
    );
    const row = rows[0];
    const card = row ? parseCardPayload(row.card_data) : null;
    // ตอบไปแล้ว: การ์ดถูกเปลี่ยนเป็นการ์ดรายการ (มี entry_id) → 409 ไม่ใช่ 404
    if (row && row.role === "assistant" && row.entry_id && !isPaymentChoiceCard(card)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: { code: "already_answered", message: "ตอบคำถามนี้ไปแล้ว ดูรายการในแชทได้เลยครับ" } },
        { status: 409 },
      );
    }
    if (!row || row.role !== "assistant" || !isPaymentChoiceCard(card)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: { code: "not_found", message: "ไม่พบคำถามนี้" } }, { status: 404 });
    }
    if (card.status !== "pending" || row.entry_id) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: { code: "already_answered", message: "ตอบคำถามนี้ไปแล้ว ดูรายการในแชทได้เลยครับ" } },
        { status: 409 },
      );
    }

    // "แยก" → ปิดคำถามนี้ (ไม่จด) ให้ผู้ใช้พิมพ์ยอดเงินสด/โอนใหม่ · กันกดเงินสด/โอนย้อนหลังแล้วได้รายการซ้ำ
    if (paymentMethod === "split") {
      const cancelled = { ...card, status: "cancelled" as const };
      const upd = await client.query<{ created_at: Date | string; content: string | null }>(
        `UPDATE chat_messages SET card_data = $3::jsonb WHERE id = $1 AND user_id = $2 RETURNING created_at, content`,
        [messageId, user.id, JSON.stringify(cancelled)],
      );
      await client.query("COMMIT");
      const message: ChatMessageRow = {
        id: messageId,
        role: "assistant",
        content: upd.rows[0]?.content ?? null,
        imageThumb: null,
        entryId: null,
        entryKind: null,
        cardData: cancelled,
        createdAt: new Date(upd.rows[0]?.created_at ?? Date.now()).toISOString(),
      };
      return NextResponse.json({ data: { message } });
    }

    const p = card.pending;
    const amount = Number(p.amount);
    if (!/^\d+(\.\d{1,2})?$/.test(p.amount) || !(amount > 0)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: { code: "invalid_card", message: `ยอดในการ์ดไม่ถูกต้อง (${p.amount})` } }, { status: 400 });
    }

    const entry = await runAiRequestQueries<{ id: string }>(client, () =>
      p.kind === "income"
        ? createIncome(user.id, {
            amount,
            category: normalizeIncomeCategory(p.category, "other_income"),
            paymentMethod,
            note: p.note ?? undefined,
            entryDate: p.entryDate,
          })
        : createExpense(user.id, {
            amount,
            category: normalizeExpenseCategory(p.category, "expense_misc"),
            paymentMethod,
            note: p.note ?? undefined,
            entryDate: p.entryDate,
          }),
    );

    const recorded: ChatCardData = {
      kind: p.kind,
      amount: p.amount,
      category: p.category,
      categoryLabel: p.categoryLabel,
      paymentMethod,
      note: p.note,
      entryDate: p.entryDate,
      confidence: p.confidence,
      askCategory: p.askCategory,
    };
    const updated = await client.query<{ id: string; created_at: Date | string; content: string | null }>(
      `UPDATE chat_messages
       SET entry_id = $3, entry_kind = $4, card_data = $5::jsonb
       WHERE id = $1 AND user_id = $2
       RETURNING id, created_at, content`,
      [messageId, user.id, entry.id, p.kind, JSON.stringify(recorded)],
    );
    await client.query("COMMIT");

    const message: ChatMessageRow = {
      id: messageId,
      role: "assistant",
      content: updated.rows[0]?.content ?? null,
      imageThumb: null,
      entryId: entry.id,
      entryKind: p.kind,
      cardData: recorded,
      createdAt: new Date(updated.rows[0]?.created_at ?? Date.now()).toISOString(),
    };
    return NextResponse.json({ data: { message } });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
