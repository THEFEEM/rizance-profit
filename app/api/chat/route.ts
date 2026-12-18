import { NextRequest, NextResponse } from "next/server";
import { checkChatText } from "@/lib/ai/input-limits";
import { aiInputErrorResponse, aiRateLimitedResponse } from "@/lib/ai/route-responses";
import { aiRateLimitExceeded } from "@/lib/rate-limit";
import { parseUserMessage, type ParsedEntry } from "@/lib/ai-chat";
import {
  categoryLabelOf,
  insertChatMessage,
  recentShopConversation,
  type ChatCardData,
} from "@/lib/chat-queries";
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
import { checkAndDeductTokens, resolveTokenScope } from "@/lib/token-budget";
import {
  getActiveSubscriptionPlan,
  tokenQuotaExceededResponse,
} from "@/lib/subscription-user";
import { getCurrentUser } from "@/lib/session";
import { callOpenAI } from "@/lib/ai/openai-client";
import { freePreviewReply } from "@/lib/free-preview-reply";
import type { PaymentMethod } from "@/types";

async function replyAssistant(
  userId: string,
  content: string,
): Promise<NextResponse> {
  const aiMsg = await insertChatMessage(userId, {
    role: "assistant",
    content,
  });
  return NextResponse.json({ data: { messages: [aiMsg] } });
}

async function recordEntry(
  userId: string,
  parsed: ParsedEntry,
): Promise<NextResponse> {
  if (!parsed.kind || parsed.amount == null || parsed.amount <= 0) {
    return replyAssistant(
      userId,
      "ขอโทษค่ะ ไม่เข้าใจจำนวนเงิน ลองพิมพ์เช่น 'ซื้อกาแฟ 100'",
    );
  }

  if (parsed.confidence === "low") {
    return replyAssistant(
      userId,
      "ไม่แน่ใจว่าจะบันทึกอะไร ลองพิมพ์ให้ชัด เช่น 'ซื้อกาแฟ 100'",
    );
  }

  const paymentMethod: PaymentMethod = parsed.paymentMethod ?? "cash";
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

    const aiMsg = await insertChatMessage(userId, {
      role: "assistant",
      entryId: entry.id,
      entryKind: "income",
      cardData,
    });

    return NextResponse.json({ data: { messages: [aiMsg] } });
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

  const aiMsg = await insertChatMessage(userId, {
    role: "assistant",
    entryId: entry.id,
    entryKind: "expense",
    cardData,
  });

  return NextResponse.json({ data: { messages: [aiMsg] } });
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

  const tooLong = checkChatText(trimmed);
  if (tooLong) return aiInputErrorResponse(tooLong);

  const retryAfter = aiRateLimitExceeded(user.id);
  if (retryAfter !== null) return aiRateLimitedResponse(retryAfter);

  if (process.env.RIZQ_FREE_PREVIEW === "1") {
    await insertChatMessage(user.id, { role: "user", content: trimmed });
    return replyAssistant(user.id, await freePreviewReply(user.id, trimmed));
  }

  const history = await recentShopConversation(user.id);
  await insertChatMessage(user.id, { role: "user", content: trimmed });

  const activePlan = await getActiveSubscriptionPlan(user.id);
  const scope = resolveTokenScope("regular", activePlan);
  const check = await checkAndDeductTokens(user.id, scope, "rizq_chat");
  if (!check.allowed) {
    return tokenQuotaExceededResponse(check);
  }

  const action = await parseUserMessage(trimmed, today(), { name: user.shopName ?? "", history });

  switch (action.type) {
    case "error":
      return replyAssistant(user.id, "ตอนนี้ใช้งานไม่ได้ ลองใหม่อีกครั้งภายหลัง");

    case "reply":
      return replyAssistant(user.id, action.reply);

    case "record":
      return recordEntry(user.id, action.entry);

    case "query": {
      const context = await getFinancialContext(
        user.id,
        action.period,
        action.metric,
      );
      const answer = formatFinancialAnswer(context, action.period);
      if (action.metric === "business_advice") {
        const advice = await callOpenAI("analysis", {
          instructions: "คุณคือ Rizq ที่ปรึกษาร้าน ตอบภาษาไทยสั้นและเจาะจง ใช้ชื่อกิจการจากระบบและสนทนาต่อจากคำถามก่อนหน้า ยอดตามหมวดคือรายการบัญชี จำนวนรายการไม่ใช่จำนวนลูกค้าหรือออเดอร์ ใช้เฉพาะข้อมูลที่ให้ อ้างช่วงเวลาข้างยอดเงินจริง แยกสมมติฐานออกจากข้อเท็จจริง สำหรับโปรโมชัน ให้เสนอหนึ่งแนวทางที่สัมพันธ์กับช่องทางขาย ระบุข้อมูลที่ต้องรู้เพื่อตั้งส่วนลด เช่น ราคาขายและต้นทุนต่อชุด ห้ามแต่งต้นทุนหรือรับรองกำไร ถามต่อเฉพาะสิ่งที่ยังขาดหนึ่งคำถาม",
          input: [
            ...history,
            { role: "user", content: JSON.stringify({ shop: user.shopName, ledger: answer, question: trimmed }) },
          ],
        });
        return replyAssistant(user.id, advice.ok && advice.text ? advice.text : "ยังสร้างคำแนะนำเฉพาะร้านไม่ได้ในขณะนี้ครับ ลองส่งคำถามอีกครั้ง");
      }
      return replyAssistant(user.id, answer);
    }
  }
}
