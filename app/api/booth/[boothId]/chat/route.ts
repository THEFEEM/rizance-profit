import { NextRequest, NextResponse } from "next/server";
import {
  formatBoothSummaryAnswer,
  parseBoothUserMessage,
  type ParsedBoothEntry,
} from "@/lib/booth-ai-chat";
import { handleBoothChatImage } from "@/lib/booth-chat-scan";
import {
  boothCategoryLabelOf,
  getBoothChatMessages,
  insertBoothChatMessage,
  normalizeBoothExpenseCategory,
  normalizeBoothIncomeCategory,
  type BoothChatMessageRow,
} from "@/lib/booth-chat-queries";
import { createBoothExpense, createBoothIncome, getBooth, resolveBoothEntryDate } from "@/lib/booth-queries";
import type { ChatCardData } from "@/lib/chat-types";
import { BOOTH_ENTRY_REASON_MESSAGES } from "@/lib/booth-errors";
import type { Booth } from "@/types/booth";
import { today } from "@/lib/date";
import { consumeAiRequest, type NoAiResult } from "@/lib/consume-ai-request";
import { getRizqFollowUpPeriod, recentRizqQuestions } from "@/lib/rizq-context";
import { getCurrentUser } from "@/lib/session";

type RouteContext = { params: Promise<{ boothId: string }> };

async function replyAssistant(
  userId: string,
  boothId: string,
  content: string,
) {
  return insertBoothChatMessage(userId, boothId, {
    role: "assistant",
    content,
  });
}

async function recordEntry(
  userId: string,
  booth: Booth,
  parsed: ParsedBoothEntry,
  noResult: NoAiResult,
) {
  const boothId = booth.id;
  if (!parsed.kind || parsed.amount == null || parsed.amount <= 0) {
    return replyAssistant(
      userId,
      boothId,
      "ขอโทษครับ ไม่เข้าใจจำนวนเงิน ลองพิมพ์เช่น 'ขายได้ 5000'",
    );
  }

  if (parsed.confidence === "low") {
    return replyAssistant(
      userId,
      boothId,
      "ไม่แน่ใจว่าจะบันทึกอะไร ลองพิมพ์ให้ชัด เช่น 'ค่าวัตถุดิบ 800'",
    );
  }

  const paymentMethod = parsed.paymentMethod ?? "cash";
  const entryDate = resolveBoothEntryDate(booth, parsed.entryDate);

  if (parsed.kind === "income") {
    const category = normalizeBoothIncomeCategory(parsed.category);
    const created = await createBoothIncome(userId, boothId, {
      amount: parsed.amount,
      category,
      paymentMethod,
      note: parsed.note ?? undefined,
      entryDate,
    });

    if (!created.ok) {
      const message =
        BOOTH_ENTRY_REASON_MESSAGES[created.reason] ??
        "บันทึกไม่ได้ — ลองใหม่อีกครั้ง";
      return replyAssistant(userId, boothId, noResult(message));
    }

    const cardData: ChatCardData = {
      kind: "income",
      amount: parsed.amount.toFixed(2),
      category,
      categoryLabel: boothCategoryLabelOf("income", category),
      paymentMethod,
      note: parsed.note,
      entryDate,
      confidence: parsed.confidence,
    };

    return insertBoothChatMessage(userId, boothId, {
      role: "assistant",
      entryId: created.entry.id,
      entryKind: "income",
      cardData,
    });
  }

  const category = normalizeBoothExpenseCategory(parsed.category);
  const created = await createBoothExpense(userId, boothId, {
    amount: parsed.amount,
    category,
    note: parsed.note ?? undefined,
    entryDate,
  });

  if (!created.ok) {
    const message =
      BOOTH_ENTRY_REASON_MESSAGES[created.reason] ??
      "บันทึกไม่ได้ — ลองใหม่อีกครั้ง";
    return replyAssistant(userId, boothId, noResult(message));
  }

  const cardData: ChatCardData = {
    kind: "expense",
    amount: parsed.amount.toFixed(2),
    category,
    categoryLabel: boothCategoryLabelOf("expense", category),
    paymentMethod,
    note: parsed.note,
    entryDate,
    confidence: parsed.confidence,
  };

  return insertBoothChatMessage(userId, boothId, {
    role: "assistant",
    entryId: created.entry.id,
    entryKind: "expense",
    cardData,
  });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  }

  const { boothId } = await context.params;
  const booth = await getBooth(user.id, boothId);
  if (!booth) {
    return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  }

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
    if (mediaType != null && mediaType !== "image/jpeg" && mediaType !== "image/png") {
      return NextResponse.json({ error: { message: "Invalid input" } }, { status: 400 });
    }
    return consumeAiRequest(req, user.id, "scan_slip", { mode: "booth", boothId, expenseReceipt: slipType !== "transfer" && kind !== "income" }, (noResult) =>
      handleBoothChatImage(user.id, boothId, {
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

  return consumeAiRequest(req, user.id, "rizq_chat", { mode: "booth", boothId }, async (noResult) => {
    const history = getRizqFollowUpPeriod(trimmed)
      ? recentRizqQuestions(await getBoothChatMessages(user.id, boothId, 8))
      : [];
    const userMessage = await insertBoothChatMessage(user.id, boothId, { role: "user", content: trimmed });

    const action = await parseBoothUserMessage(user.id, boothId, trimmed, today(), history);

    const respond = async (message: Promise<typeof userMessage>) =>
      NextResponse.json({ data: { userMessage, messages: [await message] } });

    switch (action.type) {
      case "error":
        return respond(replyAssistant(user.id, boothId, noResult("ตอนนี้ใช้งานไม่ได้ ลองใหม่อีกครั้งภายหลัง")));

      case "reply":
        return respond(replyAssistant(user.id, boothId, action.reply));

      case "record":
        return respond(recordEntry(user.id, booth, action.entry, noResult));

      case "query": {
        const answer = await formatBoothSummaryAnswer(
          user.id,
          boothId,
          action.period,
          action.includeSplit,
        );
        return respond(replyAssistant(user.id, boothId, answer));
      }
    }
  });
}

export async function GET(_req: NextRequest, context: RouteContext) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  }

  const { boothId } = await context.params;
  const booth = await getBooth(user.id, boothId);
  if (!booth) {
    return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  }

  const messages = await getBoothChatMessages(user.id, boothId);
  return NextResponse.json({ data: { messages } satisfies { messages: BoothChatMessageRow[] } });
}
