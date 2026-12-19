import { NextRequest, NextResponse } from "next/server";
import { parseUserMessage, type ParsedEntry } from "@/lib/ai-chat";
import {
  categoryLabelOf,
  insertChatMessage,
  listChatMessages,
  type ChatCardData,
} from "@/lib/chat-queries";
import type { ChatPaymentChoiceCardData } from "@/lib/chat-types";
import { formatMoney } from "@/lib/money";
import {
  normalizeExpenseCategory,
  normalizeIncomeCategory,
} from "@/lib/expense-categories";
import { today } from "@/lib/date";
import { createExpense, createIncome } from "@/lib/queries";
import {
  formatFinancialAnswer,
  getFinancialContext,
} from "@/lib/rizq-summary";
import { consumeAiRequest } from "@/lib/consume-ai-request";
import { aiUnavailableResponse } from "@/lib/ai-error";
import { getSalesInsights } from "@/lib/pos-sales-insights";
import { adviseFromInsights, formatInsightsAnswer, noSalesAnswer } from "@/lib/rizq-insights";
import { getRizqFollowUpPeriod, recentRizqQuestions } from "@/lib/rizq-context";
import { getCurrentUser } from "@/lib/session";
import type { PaymentMethod } from "@/types";

async function replyAssistant(
  userId: string,
  content: string,
) {
  return insertChatMessage(userId, {
    role: "assistant",
    content,
  });
}

/** C4 (T5) — ไม่รู้ว่าเงินสดหรือโอน → ยังไม่จด ถามกลับด้วยปุ่ม (เดิมลงเป็นเงินสดให้เอง) */
async function askPaymentMethod(userId: string, parsed: ParsedEntry & { kind: "income" | "expense"; amount: number }, sourceText: string) {
  const entryDate = parsed.entryDate ?? today();
  const category =
    parsed.kind === "income"
      ? normalizeIncomeCategory(parsed.category, "other_income")
      : normalizeExpenseCategory(parsed.category, "expense_misc");
  const amount = parsed.amount.toFixed(2);
  const what = parsed.note?.trim() || categoryLabelOf(parsed.kind, category);
  const amountText = formatMoney(amount);
  const question =
    parsed.kind === "income"
      ? `รับ ${what} ${amountText} เป็นเงินสดหรือเงินโอนครับ?`
      : `จ่าย ${what} ${amountText} ด้วยเงินสดหรือเงินโอนครับ?`;
  const cardData: ChatPaymentChoiceCardData = {
    cardType: "payment_choice",
    status: "pending",
    question,
    pending: {
      kind: parsed.kind,
      amount,
      category,
      categoryLabel: categoryLabelOf(parsed.kind, category),
      note: parsed.note,
      entryDate,
      confidence: parsed.confidence,
    },
    sourceText,
  };
  return insertChatMessage(userId, { role: "assistant", content: question, cardData });
}

async function recordEntry(
  userId: string,
  parsed: ParsedEntry,
  sourceText: string,
) {
  if (!parsed.kind || parsed.amount == null || parsed.amount <= 0) {
    return replyAssistant(
      userId,
      "ขอโทษครับ ไม่เข้าใจจำนวนเงิน ลองพิมพ์เช่น 'ซื้อกาแฟ 100'",
    );
  }

  if (parsed.confidence === "low") {
    return replyAssistant(
      userId,
      "ไม่แน่ใจว่าจะบันทึกอะไรครับ ลองพิมพ์ให้ชัด เช่น 'ซื้อกาแฟ 100'",
    );
  }

  if (parsed.paymentMethod == null) {
    return askPaymentMethod(userId, { ...parsed, kind: parsed.kind, amount: parsed.amount }, sourceText);
  }

  const paymentMethod: PaymentMethod = parsed.paymentMethod;
  const entryDate = parsed.entryDate ?? today();

  if (parsed.kind === "income") {
    const category = normalizeIncomeCategory(parsed.category, "other_income");
    const entry = await createIncome(userId, {
      amount: parsed.amount,
      category,
      paymentMethod,
      note: parsed.note ?? undefined,
      entryDate,
    });

    const cardData: ChatCardData = {
      kind: "income",
      amount: parsed.amount.toFixed(2),
      category,
      categoryLabel: categoryLabelOf("income", category),
      paymentMethod,
      note: parsed.note,
      entryDate,
      confidence: parsed.confidence,
    };

    return insertChatMessage(userId, {
      role: "assistant",
      entryId: entry.id,
      entryKind: "income",
      cardData,
    });
  }

  const category = normalizeExpenseCategory(parsed.category, "expense_misc");
  const entry = await createExpense(userId, {
    amount: parsed.amount,
    category,
    paymentMethod,
    note: parsed.note ?? undefined,
    entryDate,
  });

  const cardData: ChatCardData = {
    kind: "expense",
    amount: parsed.amount.toFixed(2),
    category,
    categoryLabel: categoryLabelOf("expense", category),
    paymentMethod,
    note: parsed.note,
    entryDate,
    confidence: parsed.confidence,
  };

  return insertChatMessage(userId, {
    role: "assistant",
    entryId: entry.id,
    entryKind: "expense",
    cardData,
  });
}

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

  const text = (body as { text?: unknown }).text;
  if (typeof text !== "string" || text.trim() === "") {
    return NextResponse.json({ error: { message: "Invalid input" } }, { status: 400 });
  }

  const trimmed = text.trim();

  return consumeAiRequest(req, user.id, "rizq_chat", { mode: "regular" }, async (noResult) => {
    const history = getRizqFollowUpPeriod(trimmed)
      ? recentRizqQuestions(await listChatMessages(user.id, 8))
      : [];
    const userMessage = await insertChatMessage(user.id, { role: "user", content: trimmed });

    const action = await parseUserMessage(trimmed, today(), history);

    const respond = async (message: Promise<typeof userMessage>) =>
      NextResponse.json({ data: { userMessage, messages: [await message] } });

    switch (action.type) {
      case "error":
        // C3 · 503 → consumeAiRequest ROLLBACK ข้อความผู้ใช้ + เครดิต หน้าแชทโชว์เหตุผล + ปุ่มลองใหม่
        if (action.failure) return aiUnavailableResponse(action.failure);
        return respond(replyAssistant(user.id, noResult("ตอนนี้ใช้งานไม่ได้ ลองใหม่อีกครั้งภายหลังครับ")));

      case "reply":
        return respond(replyAssistant(user.id, action.reply));

      case "record":
        return respond(recordEntry(user.id, action.entry, trimmed));

      case "records": {
        // C2 · ทุกรายการอยู่ใน transaction เดียวของ consumeAiRequest: จดครบหรือไม่จดเลย
        const messages = [];
        for (const entry of action.entries) messages.push(await recordEntry(user.id, entry, trimmed));
        return NextResponse.json({ data: { userMessage, messages } });
      }

      case "insights": {
        // C1 · ตัวเลขจาก POS (ตรงกับหน้าสรุปยอด) + คำแนะนำ 3 ข้อที่อ้างตัวเลขจริง
        const insights = await getSalesInsights(user.id, action.period);
        if (insights.bills === 0) return respond(replyAssistant(user.id, noResult(noSalesAnswer(insights))));
        const { tips } = await adviseFromInsights(insights, trimmed);
        return respond(replyAssistant(user.id, formatInsightsAnswer(insights, tips)));
      }

      case "query": {
        const context = await getFinancialContext(
          user.id,
          action.period,
          action.metric,
        );
        const answer = formatFinancialAnswer(context, action.period);
        return respond(replyAssistant(user.id, answer));
      }
    }
  });
}
