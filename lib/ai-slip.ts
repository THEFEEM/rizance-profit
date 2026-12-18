import "server-only";

import type { FunctionTool, ResponseInputContent } from "openai/resources/responses/responses";
import { callOpenAI, functionTool } from "@/lib/ai/openai-client";
import { fixThaiYear, THAI_BE_DATE_PROMPT } from "@/lib/date";
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
} from "@/lib/expense-categories";

// model มาจาก env (OPENAI_MODEL_ROUTINE → OPENAI_MODEL) ผ่าน lib/ai/openai-config — ไม่ hard-code ที่นี่

export type SlipScanResult = {
  amount: number | null;
  entryDate: string | null;
  paymentMethod: "cash" | "transfer" | null;
  category: string | null;
  merchantName: string | null;
  confidence: "low" | "medium" | "high";
  /** true = เรียก AI ไม่สำเร็จ (ไม่ได้ตั้งค่า / key ผิด / upstream ล่ม) — ไม่ใช่ "อ่านไม่ชัด" */
  unavailable?: true;
};

function emptySlipScanResult(): SlipScanResult {
  return {
    amount: null,
    entryDate: null,
    paymentMethod: null,
    category: null,
    merchantName: null,
    confidence: "low",
  };
}

function isValidDateString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function buildExtractSlipTool(categoryList: string): FunctionTool {
  return functionTool(
    "extract_slip",
    "Extract structured payment slip or receipt fields",
    {
      type: "object",
      properties: {
        amount: {
          type: ["number", "null"],
          description: "จำนวนเงินเป็นตัวเลขล้วน",
        },
        entry_date: {
          type: ["string", "null"],
          description: "วันที่รูปแบบ YYYY-MM-DD (ค.ศ.)",
        },
        payment_method: {
          type: ["string", "null"],
          enum: ["cash", "transfer", null],
        },
        category: {
          type: ["string", "null"],
          description: `เลือก key จากรายการนี้เท่านั้น: ${categoryList}`,
        },
        merchant_name: {
          type: ["string", "null"],
          description: "ชื่อร้าน ผู้รับเงิน หรือคู่รายการที่เห็นในภาพ",
        },
        confidence: {
          type: "string",
          enum: ["low", "medium", "high"],
        },
      },
      required: ["amount", "confidence"],
      additionalProperties: false,
    },
  );
}

export async function scanSlip(
  imageBase64: string,
  mediaType: "image/jpeg" | "image/png",
  kind: "income" | "expense",
  slipType: "transfer" | "receipt",
  caption?: string,
): Promise<SlipScanResult> {
  const categories = kind === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const categoryList = categories.map((c) => `${c.key} (${c.label})`).join(", ");
  const validKeys = new Set<string>(categories.map((c) => c.key));
  const anchor =
    slipType === "transfer"
      ? "นี่คือสลิปโอนเงินของธนาคารไทย"
      : "นี่คือใบเสร็จหรือใบกำกับภาษีจากร้านค้าไทย";

  const captionHint =
    caption && caption.trim() !== ""
      ? `\nผู้ใช้ระบุว่า: "${caption.trim()}" ให้ใช้ข้อมูลนี้ช่วยเดาหมวดหมู่\n` +
        "ถ้าผู้ใช้พูดว่า 'วัตถุดิบ' หมายถึง materials เสมอ"
      : "";

  const result = await callOpenAI("slip_scan", {
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text:
              `${anchor}\n` +
              "ดึงข้อมูลตามที่เห็นจริงเท่านั้น ถ้าอ่านไม่ออกให้ใส่ null และห้ามเดา\n" +
              `kind ปัจจุบันคือ ${kind}\n` +
              `หมวดหมู่เลือก key จากรายการนี้เท่านั้น: ${categoryList}\n` +
              "ให้ confidence ตามความชัดและความแน่ใจของข้อมูลในภาพ\n" +
              THAI_BE_DATE_PROMPT +
              captionHint,
          },
          {
            type: "input_image",
            image_url: `data:${mediaType};base64,${imageBase64}`,
            detail: "auto",
          },
        ],
      },
    ],
    tools: [buildExtractSlipTool(categoryList)],
    toolChoice: { type: "function", name: "extract_slip" },
  });

  if (!result.ok) {
    return { ...emptySlipScanResult(), unavailable: true };
  }

  const call = result.functionCall;
  if (!call || call.name !== "extract_slip") {
    return emptySlipScanResult();
  }

  try {
    const out = call.args;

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
      amount,
      entryDate: isValidDateString(out.entry_date)
        ? fixThaiYear(out.entry_date)
        : null,
      paymentMethod,
      category,
      merchantName: typeof out.merchant_name === "string" ? out.merchant_name : null,
      confidence,
    };
  } catch {
    return emptySlipScanResult();
  }
}

export type ReceiptLineScan = {
  id: string;
  note: string;
  amount: number;
  category: string | null;
  confidence: "low" | "medium" | "high";
};

export type ReceiptScanResult = {
  merchantName: string | null;
  entryDate: string | null;
  paymentMethod: "cash" | "transfer" | null;
  totalAmount: number | null;
  items: ReceiptLineScan[];
  confidence: "low" | "medium" | "high";
  /** true = เรียก AI ไม่สำเร็จ — ผู้เรียกไม่ควร fallback ไปสแกนซ้ำ */
  unavailable?: true;
};

const EXTRACT_RECEIPT_TOOL: FunctionTool = functionTool(
  "extract_receipt_items",
  "แยกรายการสินค้าทุกบรรทัดจากใบเสร็จ พร้อมราคาและหมวดหมู่แต่ละรายการ",
  {
    type: "object",
    properties: {
      merchantName: {
        type: ["string", "null"],
        description: "ชื่อร้านค้า",
      },
      entryDate: {
        type: ["string", "null"],
        description: "วันที่บนใบเสร็จ format YYYY-MM-DD (แปลง พ.ศ. → ค.ศ.)",
      },
      paymentMethod: {
        type: ["string", "null"],
        enum: ["cash", "transfer", null],
        description: "ช่องทางชำระเงิน",
      },
      totalAmount: {
        type: ["number", "null"],
        description: "ยอดรวมทั้งหมดบนใบเสร็จ (ไม่ใช่ sum รายการ)",
      },
      items: {
        type: "array",
        description: "รายการสินค้าทุกบรรทัด (ไม่รวมแถวยอดรวม ภาษี ส่วนลด)",
        items: {
          type: "object",
          properties: {
            note: {
              type: "string",
              description: "ชื่อรายการ เช่น 'ลองบัดเลปอนท์ 2 ถุง×115'",
            },
            amount: {
              type: "number",
              description: "ราคารายการนี้ (บวกเสมอ ไม่รวมยอดรวม)",
            },
            category: {
              type: ["string", "null"],
              description:
                "หมวดหมู่: materials=วัตถุดิบ, equipment=อุปกรณ์, " +
                "beverages=เครื่องดื่ม, packaging=บรรจุภัณฑ์, " +
                "utilities=สาธารณูปโภค, other=อื่นๆ",
            },
            confidence: {
              type: "string",
              enum: ["low", "medium", "high"],
              description: "ความมั่นใจในการอ่านรายการนี้",
            },
          },
          required: ["note", "amount", "confidence"],
          additionalProperties: false,
        },
      },
      confidence: {
        type: "string",
        enum: ["low", "medium", "high"],
        description: "ความมั่นใจรวมของใบเสร็จทั้งใบ",
      },
    },
    required: ["items", "confidence"],
    additionalProperties: false,
  },
);

function emptyReceiptScanResult(): ReceiptScanResult {
  return {
    merchantName: null,
    entryDate: null,
    paymentMethod: null,
    totalAmount: null,
    items: [],
    confidence: "low",
  };
}

export async function scanReceipt(
  imageBase64: string,
  mediaType: string,
  kind: "income" | "expense",
  caption?: string,
): Promise<ReceiptScanResult> {
  const systemPrompt = `คุณคือผู้ช่วยอ่านใบเสร็จสำหรับร้านค้าไทย
${THAI_BE_DATE_PROMPT}

กฎสำคัญ:
- แยกทุกบรรทัดที่มีชื่อสินค้า + ราคา
- ไม่รวมแถว: ยอดรวม, ภาษี, ส่วนลด, ค่าบริการ, ค่าส่ง
- amount ต้องเป็นตัวเลขบวกเสมอ
- ถ้าอ่านรายการไม่ชัด → confidence: "low" สำหรับรายการนั้น
- category ใช้ภาษาอังกฤษ: materials, equipment, beverages, packaging, utilities, other
- ถ้าไม่รู้ category → null`;

  const userContent: ResponseInputContent[] = [
    {
      type: "input_image",
      image_url: `data:${mediaType};base64,${imageBase64}`,
      detail: "high",
    },
  ];

  if (caption) {
    userContent.push({
      type: "input_text",
      text: `หมายเหตุเพิ่มเติม: ${caption}`,
    });
  }

  userContent.push({
    type: "input_text",
    text: `กรุณาแยกรายการจากใบเสร็จนี้ (ประเภท: ${kind === "expense" ? "รายจ่าย" : "รายรับ"})`,
  });

  const result = await callOpenAI("receipt_scan", {
    instructions: systemPrompt,
    input: [{ role: "user", content: userContent }],
    tools: [EXTRACT_RECEIPT_TOOL],
    toolChoice: { type: "function", name: "extract_receipt_items" },
  });

  if (!result.ok) {
    return { ...emptyReceiptScanResult(), unavailable: true };
  }

  const call = result.functionCall;
  if (!call || call.name !== "extract_receipt_items") {
    return emptyReceiptScanResult();
  }

  try {
    const raw = call.args as {
      merchantName?: string | null;
      entryDate?: string | null;
      paymentMethod?: "cash" | "transfer" | null;
      totalAmount?: number | null;
      items: Array<{
        note: string;
        amount: number;
        category?: string | null;
        confidence: "low" | "medium" | "high";
      }>;
      confidence: "low" | "medium" | "high";
    };

    const validCategories = new Set([
      "materials",
      "equipment",
      "beverages",
      "packaging",
      "utilities",
      "other",
    ]);

    const items: ReceiptLineScan[] = (raw.items ?? [])
      .filter((item) => item.amount > 0)
      .map((item) => ({
        id: crypto.randomUUID(),
        note: item.note.trim(),
        amount: Math.round(item.amount * 100) / 100,
        category:
          item.category && validCategories.has(item.category) ? item.category : null,
        confidence: item.confidence,
      }));

    const paymentMethod =
      raw.paymentMethod === "cash" || raw.paymentMethod === "transfer"
        ? raw.paymentMethod
        : null;
    const confidence =
      raw.confidence === "low" ||
      raw.confidence === "medium" ||
      raw.confidence === "high"
        ? raw.confidence
        : "low";

    return {
      merchantName: raw.merchantName ?? null,
      entryDate: isValidDateString(raw.entryDate) ? fixThaiYear(raw.entryDate) : null,
      paymentMethod,
      totalAmount:
        typeof raw.totalAmount === "number" && Number.isFinite(raw.totalAmount)
          ? raw.totalAmount
          : null,
      items,
      confidence,
    };
  } catch {
    return emptyReceiptScanResult();
  }
}
