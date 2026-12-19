import { NextRequest, NextResponse } from "next/server";
import {
  parsePersonalUserMessage,
  formatPersonalSummaryAnswer,
  type ParsedPersonalEntry,
} from "@/lib/personal-ai-chat";
import { handlePersonalChatImage } from "@/lib/personal-chat-scan";
import { today } from "@/lib/date";
import {
  createPersonalExpense,
  createPersonalIncome,
  getPersonalChatMessages,
  insertPersonalChatMessage,
  normalizePersonalExpenseCategory,
  normalizePersonalIncomeCategory,
  personalCategoryLabelOf,
  type PersonalChatMessageRow,
} from "@/lib/personal-chat-queries";
import type { ChatCardData } from "@/lib/chat-types";
import { consumeAiRequest } from "@/lib/consume-ai-request";
import { getCurrentUser } from "@/lib/session";
import { personalApiGuard } from "@/lib/mode-access";

async function replyAssistant(
  userId: string,
  content: string,
) {
  return insertPersonalChatMessage(userId, {
    role: "assistant",
    content,
  });
}

async function recordEntry(
  userId: string,
  parsed: ParsedPersonalEntry,
) {
  if (!parsed.kind || parsed.amount == null || parsed.amount <= 0) {
    return replyAssistant(
      userId,
      "ขอโทษครับ ไม่เข้าใจจำนวนเงิน ลองพิมพ์เช่น 'ค่าอาหาร 150'",
    );
  }

  if (parsed.confidence === "low") {
    return replyAssistant(
      userId,
      "ไม่แน่ใจว่าจะบันทึกอะไร ลองพิมพ์ให้ชัด เช่น 'ค่าอาหาร 150'",
    );
  }

  const entryDate = parsed.entryDate ?? today();

  if (parsed.kind === "income") {
    const category = normalizePersonalIncomeCategory(parsed.category);
    const entry = await createPersonalIncome({
      userId,
      amount: parsed.amount.toFixed(2),
      category,
      note: parsed.note,
      entryDate,
    });

    const cardData: ChatCardData = {
      kind: "income",
      amount: parsed.amount.toFixed(2),
      category,
      categoryLabel: personalCategoryLabelOf("income", category),
      note: parsed.note,
      entryDate,
      confidence: parsed.confidence,
    };

    return insertPersonalChatMessage(userId, {
      role: "assistant",
      entryId: entry.id,
      entryKind: "income",
      cardData,
    });
  }

  const category = normalizePersonalExpenseCategory(parsed.category);
  const entry = await createPersonalExpense({
    userId,
    amount: parsed.amount.toFixed(2),
    category,
    note: parsed.note,
    entryDate,
  });

  const cardData: ChatCardData = {
    kind: "expense",
    amount: parsed.amount.toFixed(2),
    category,
    categoryLabel: personalCategoryLabelOf("expense", category),
    note: parsed.note,
    entryDate,
    confidence: parsed.confidence,
  };

  return insertPersonalChatMessage(userId, {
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
  const retired = await personalApiGuard(user.id);
  if (retired) return retired;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }

  const {
    text,
    imageBase64,
    mediaType,
    kind,
    slipType,
    thumbnail,
    caption,
  } = body as {
    text?: unknown;
    imageBase64?: unknown;
    mediaType?: unknown;
    kind?: unknown;
    slipType?: unknown;
    thumbnail?: unknown;
    caption?: unknown;
  };

  if (typeof imageBase64 === "string" && imageBase64.trim() !== "") {
    return consumeAiRequest(req, user.id, "scan_slip", { mode: "personal" }, (noResult) =>
      handlePersonalChatImage(user.id, {
        imageBase64,
        mediaType,
        kind,
        slipType,
        thumbnail,
        caption,
      }, noResult),
    );
  }

  if (typeof text !== "string" || text.trim() === "") {
    return NextResponse.json({ error: { message: "Invalid input" } }, { status: 400 });
  }

  const trimmed = text.trim();

  return consumeAiRequest(req, user.id, "rizq_chat", { mode: "personal" }, async (noResult) => {
    const userMessage = await insertPersonalChatMessage(user.id, { role: "user", content: trimmed });

    const action = await parsePersonalUserMessage(trimmed, today());

    const respond = async (message: Promise<typeof userMessage>) =>
      NextResponse.json({ data: { userMessage, messages: [await message] } });

    switch (action.type) {
      case "error":
        return respond(replyAssistant(user.id, noResult("ตอนนี้ใช้งานไม่ได้ ลองใหม่อีกครั้งภายหลัง")));

      case "reply":
        return respond(replyAssistant(user.id, action.reply));

      case "record":
        return respond(recordEntry(user.id, action.entry));

      case "query": {
        const answer = await formatPersonalSummaryAnswer(user.id, action.period);
        return respond(replyAssistant(user.id, answer));
      }
    }
  });
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  }
  const retired = await personalApiGuard(user.id);
  if (retired) return retired;

  const messages = await getPersonalChatMessages(user.id);
  return NextResponse.json({ data: { messages } satisfies { messages: PersonalChatMessageRow[] } });
}
