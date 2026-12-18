import "server-only";

import type { FunctionTool } from "openai/resources/responses/responses";
import { callOpenAI, functionTool } from "@/lib/ai/openai-client";
import { fixThaiYear, THAI_BE_DATE_PROMPT } from "@/lib/date";
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
} from "@/lib/expense-categories";

// model มาจาก env (OPENAI_MODEL_ROUTINE → OPENAI_MODEL) ผ่าน lib/ai/openai-config — ไม่ hard-code ที่นี่

export type ParsedEntry = {
  kind: "income" | "expense" | null;
  amount: number | null;
  category: string | null;
  paymentMethod: "cash" | "transfer" | null;
  note: string | null;
  entryDate: string | null;
  confidence: "low" | "medium" | "high";
  reply: string | null;
  error?: boolean;
};

export type RizqAction =
  | { type: "record"; entry: ParsedEntry }
  | { type: "query"; period: string; metric: string }
  | { type: "reply"; reply: string }
  | { type: "error"; reply: string };

function emptyParsed(reply: string, error = false): ParsedEntry {
  return {
    kind: null,
    amount: null,
    category: null,
    paymentMethod: null,
    note: null,
    entryDate: null,
    confidence: "low",
    reply,
    error,
  };
}

function isValidDateString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function parseRecordArgs(out: Record<string, unknown>): ParsedEntry {
  const kind =
    out.kind === "income" || out.kind === "expense" ? out.kind : null;
  const validKeys = new Set<string>(
    kind === "income"
      ? INCOME_CATEGORIES.map((c) => c.key)
      : kind === "expense"
        ? EXPENSE_CATEGORIES.map((c) => c.key)
        : [],
  );
  const category =
    typeof out.category === "string" && validKeys.has(out.category)
      ? out.category
      : null;
  const amount =
    typeof out.amount === "number" && Number.isFinite(out.amount)
      ? out.amount
      : null;
  const paymentMethod =
    out.payment_method === "cash" || out.payment_method === "transfer"
      ? out.payment_method
      : null;
  const confidence =
    out.confidence === "low" ||
    out.confidence === "medium" ||
    out.confidence === "high"
      ? out.confidence
      : "low";

  return {
    kind,
    amount,
    category,
    paymentMethod,
    note: typeof out.note === "string" ? out.note : null,
    entryDate: isValidDateString(out.entry_date)
      ? fixThaiYear(out.entry_date)
      : null,
    confidence,
    reply: typeof out.reply === "string" ? out.reply : null,
    error: false,
  };
}

function buildTools(todayDate: string): FunctionTool[] {
  const incomeList = INCOME_CATEGORIES.map((c) => `${c.key} (${c.label})`).join(", ");
  const expenseList = EXPENSE_CATEGORIES.map((c) => `${c.key} (${c.label})`).join(", ");

  return [
    functionTool(
      "record_entry",
      "บันทึกรายรับหรือรายจ่ายเมื่อผู้ใช้บอกว่าซื้อ จ่าย ขาย หรือได้เงิน พร้อมจำนวนเงิน",
      {
        type: "object",
        properties: {
          kind: {
            type: ["string", "null"],
            enum: ["income", "expense", null],
            description: "income=รายรับ(ขาย/ได้เงิน), expense=รายจ่าย(ซื้อ/จ่าย)",
          },
          amount: {
            type: ["number", "null"],
            description: "จำนวนเงินตัวเลขล้วน",
          },
          category: {
            type: ["string", "null"],
            description:
              `ถ้า income เลือก key จาก: ${incomeList}\n` +
              `ถ้า expense เลือก key จาก: ${expenseList}\n` +
              "ถ้าผู้ใช้ระบุหมวดมาด้วย (เช่น 'ค่าไฟ สาธารณูปโภค', 'กาแฟ วัตถุดิบ') ให้ใช้ key ที่ตรงกับที่ผู้ใช้บอกก่อน",
          },
          payment_method: {
            type: ["string", "null"],
            enum: ["cash", "transfer", null],
          },
          note: {
            type: ["string", "null"],
            description: "รายละเอียดสั้นๆ เช่นชื่อสินค้า",
          },
          entry_date: {
            type: ["string", "null"],
            description: `วันที่ YYYY-MM-DD ค.ศ. (วันนี้=${todayDate})`,
          },
          confidence: {
            type: "string",
            enum: ["low", "medium", "high"],
          },
          reply: {
            type: ["string", "null"],
            description:
              "ถ้าจดไม่ได้/ข้อมูลไม่พอ ใส่คำถามกลับเป็นภาษาไทย ถ้าจดได้ชัดเจนใส่ null",
          },
        },
        required: ["kind", "amount", "confidence"],
        additionalProperties: false,
      },
    ),
    functionTool(
      "get_financial_summary",
      "ดึงข้อมูลสรุปการเงินเมื่อผู้ใช้ถามเกี่ยวกับกำไร รายรับ รายจ่าย เงินคงเหลือ หรือสถานะการเงิน",
      {
        type: "object",
        properties: {
          period: {
            type: "string",
            description:
              "ช่วงเวลา: today=วันนี้, month=เดือนนี้, last_7=7วัน, last_30=30วัน, all=ทั้งหมด หากระบุชื่อเดือนใช้ YYYY-MM ปี ค.ศ. เช่น กันยายน 2569 = 2026-09 ถ้าไม่ระบุปีใช้ปีของวันนี้ หลายเดือนที่ต้องเปรียบเทียบให้ใช้ unsupported",
          },
          metric: {
            type: "string",
            enum: ["summary", "on_hand", "category", "food_cost", "business_advice"],
            description:
              "summary=สรุป, on_hand=เงินคงเหลือ, category=แยกหมวด, food_cost=ฟู้ดคอสต์หรือต้นทุนอาหาร, business_advice=วิเคราะห์หรือสนทนาต่อเรื่องโปรโมชัน การตลาด หรือแผนธุรกิจ",
          },
        },
        required: ["period", "metric"],
        additionalProperties: false,
      },
    ),
  ];
}

function buildPrompt(text: string, todayDate: string): string {
  return (
    `ผู้ใช้พิมพ์: "${text}"\n` +
    `วันนี้คือ ${todayDate}\n` +
    "เลือกการทำงานที่เหมาะสม:\n" +
    "- ถ้าเป็นการบันทึกรายรับ/รายจ่ายที่ชัดเจน (เช่น 'ซื้อกาแฟ 100') → เรียก record_entry\n" +
    "- ถ้าถามสรุปการเงิน กำไร รายรับ รายจ่าย เงินคงเหลือ หรือหมวดค่าใช้จ่าย → เรียก get_financial_summary เท่านั้น (ห้ามตอบสรุปเป็นข้อความเอง)\n" +
    "- ถ้าทักทาย คุยทั่วไป หรือไม่ใช่ทั้งสองอย่าง → ตอบเป็นข้อความภาษาไทยโดยไม่เรียก tool\n" +
    "สำหรับ record_entry: ถ้าข้อมูลไม่พอ (ไม่มีจำนวนเงิน) ใส่ reply ถามกลับ ห้ามเดา amount\n" +
    "สำหรับ record_entry: หมวดหมู่เลือก key จาก list เท่านั้น\n" +
    "สำหรับ record_entry: ถ้าผู้ใช้ระบุหมวดหมู่มาด้วย เช่น 'ค่าไฟ 850 สาธารณูปโภค' หรือ 'กาแฟ 100 วัตถุดิบ' ให้ใช้หมวดที่ผู้ใช้ระบุ (map เป็น key ที่ตรง)\n" +
    THAI_BE_DATE_PROMPT
  );
}

export async function parseUserMessage(
  text: string,
  todayDate: string,
  shop?: { name: string; history: { role: "assistant" | "user"; content: string }[] },
): Promise<RizqAction> {
  const result = await callOpenAI("chat_parse", {
    instructions: "คุณเป็น Rizq ผู้ช่วยเจ้าของกิจการ ใช้ชื่อร้านและบทสนทนาเป็นบริบท ไม่ถามสิ่งที่รู้แล้ว เมื่อข้อความตอบคำถามก่อนหน้าให้ดำเนินเรื่องเดิมต่อ ถาม Food Cost ให้เลือก food_cost คำปรึกษาเรื่องส่วนลดหรือคำตอบต่อเนื่องให้เลือก business_advice ใช้ช่วงก่อนหน้าถ้าเกี่ยวข้อง มิฉะนั้นใช้ month เมื่อไม่ได้ระบุ ห้ามใช้ตัวเลขสมมติหรือประวัติแชทสร้างรายการบัญชี บันทึกเฉพาะธุรกรรมที่เกิดขึ้นแล้วในข้อความล่าสุด",
    input: shop ? [
      { role: "user", content: "ชื่อกิจการในบัญชี: " + shop.name },
      ...shop.history,
      { role: "user", content: buildPrompt(text, todayDate) },
    ] : buildPrompt(text, todayDate),
    tools: buildTools(todayDate),
    toolChoice: "auto",
  });

  if (!result.ok) {
    return {
      type: "error",
      reply:
        result.error.kind === "not_configured"
          ? "Rizq ยังไม่พร้อม"
          : "ขอโทษค่ะ ระบบมีปัญหา ลองใหม่อีกครั้ง",
    };
  }

  const call = result.functionCall;
  if (call) {
    const out = call.args;

    if (call.name === "get_financial_summary") {
      const period = out.period;
      if (typeof period !== "string" || !/^(today|month|last_7|last_30|all|[12]\d{3}-(0[1-9]|1[0-2]))$/.test(period)) {
        return { type: "reply", reply: "กรุณาระบุช่วงเวลาเดียว เช่น กันยายน 2569" };
      }
      const metric = typeof out.metric === "string" ? out.metric : "summary";
      return { type: "query", period, metric };
    }

    if (call.name === "record_entry") {
      // Never allow a historical amount or a hypothetical scenario to be posted
      // solely on the strength of a contextual classification.
      if (shop?.history.length) return parseUserMessage(text, todayDate);
      const entry = parseRecordArgs(out);
      if (entry.reply) {
        return { type: "reply", reply: entry.reply };
      }
      return { type: "record", entry };
    }
  }

  if (result.text) {
    return { type: "reply", reply: result.text };
  }

  return {
    type: "reply",
    reply: "ขอโทษค่ะ ไม่เข้าใจ ลองพิมพ์ใหม่ เช่น 'ซื้อกาแฟ 100'",
  };
}

/** @deprecated Use parseUserMessage — kept for callers still on ParsedEntry shape. */
export async function parseTextEntry(
  text: string,
  todayDate: string,
): Promise<ParsedEntry> {
  const action = await parseUserMessage(text, todayDate);

  switch (action.type) {
    case "error":
      return emptyParsed(action.reply, true);
    case "reply":
      return emptyParsed(action.reply, false);
    case "record":
      return action.entry;
    case "query":
      return emptyParsed("", false);
  }
}
