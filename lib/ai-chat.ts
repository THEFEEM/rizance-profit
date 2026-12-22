import "server-only";

import OpenAI from "openai";
import { getRizqFollowUpPeriod, RIZQ_CLARIFY_METRIC, RIZQ_HISTORY_PROMPT, RIZQ_TONE_PROMPT, RIZQ_UNSUPPORTED_PERIOD } from "@/lib/rizq-context";
import { fixThaiYear, THAI_BE_DATE_PROMPT } from "@/lib/date";
import { AiUnavailableError, reportAiError } from "@/lib/ai-error";
import { INSIGHT_PERIODS, isInsightPeriod, type InsightPeriod } from "@/lib/pos-sales-insights";
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  expenseCategoryLabel,
  incomeCategoryLabel,
} from "@/lib/expense-categories";
import { guardExpenseCategory } from "@/lib/rizq-category-guard";

export const CHAT_PARSE_MODEL = "gpt-4.1-mini";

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
  /** C2 · ยอดรวมที่ผู้ใช้บอก เมื่อแยกเป็นหลายรายการ (เช่น ขายได้ 3200 → เงินสด 1200 + โอน 2000) */
  splitTotal?: number | null;
  /** C9 (T8) — รายจ่ายที่ฟังเหมือนของใช้ส่วนตัว (ข้าวกินเอง ค่าโทรศัพท์ส่วนตัว) → ถามก่อนจด */
  maybePersonal?: boolean;
  /** B6 (T14) — ไม่แน่ใจว่าเป็นวัตถุดิบหรืออุปกรณ์ → การ์ดมีปุ่มให้เลือก 2 ปุ่ม */
  askCategory?: boolean;
};

/** C9 (T8) — เงินเจ้าของ/หุ้นส่วน (ไม่ใช่รายรับ-รายจ่ายร้าน) */
export type OwnerTxParsed = {
  direction: "withdraw" | "invest";
  amount: number;
  paymentMethod: "cash" | "transfer" | null;
  memberName: string | null;
  note: string | null;
  entryDate: string | null;
};

export type RizqAction =
  | { type: "record"; entry: ParsedEntry }
  | { type: "records"; entries: ParsedEntry[] }
  | { type: "query"; period: string; metric: string }
  | { type: "insights"; period: InsightPeriod }
  | { type: "owner"; owner: OwnerTxParsed }
  | { type: "reply"; reply: string }
  | { type: "error"; reply: string; failure?: AiUnavailableError };

/** ข้อความเดียวจดได้ไม่เกินเท่านี้ กันโมเดลแตกรายการผิดปกติ */
export const MAX_ENTRIES_PER_MESSAGE = 8;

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

function getClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  // C3 · เดิม 12 วินาทีและไม่ retry → เจอ "ใช้งานไม่ได้" บ่อย
  return new OpenAI({ apiKey, timeout: 15_000, maxRetries: 1 });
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
    splitTotal:
      typeof out.split_total === "number" && Number.isFinite(out.split_total) && out.split_total > 0
        ? out.split_total
        : null,
    maybePersonal: out.maybe_personal === true,
    askCategory: kind === "expense" && out.category_unsure === true,
  };
}

function parseOwnerArgs(out: Record<string, unknown>): OwnerTxParsed | null {
  const direction = out.direction === "withdraw" || out.direction === "invest" ? out.direction : null;
  const amount = typeof out.amount === "number" && Number.isFinite(out.amount) && out.amount > 0 ? out.amount : null;
  if (!direction || amount == null) return null;
  return {
    direction,
    amount,
    paymentMethod: out.payment_method === "cash" || out.payment_method === "transfer" ? out.payment_method : null,
    memberName: typeof out.member_name === "string" && out.member_name.trim() ? out.member_name.trim() : null,
    note: typeof out.note === "string" && out.note.trim() ? out.note.trim() : null,
    entryDate: isValidDateString(out.entry_date) ? fixThaiYear(out.entry_date) : null,
  };
}

const toCents = (amount: number) => Math.round(amount * 100);
const bahtText = (cents: number) =>
  `฿${(cents / 100).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const methodText = (method: ParsedEntry["paymentMethod"]) =>
  method === "transfer" ? "โอน" : method === "cash" ? "เงินสด" : "ไม่ระบุ";

const SPLIT_EXAMPLE = "ลองพิมพ์ใหม่ เช่น 'ขายได้ 3200 เงินสด 1200 โอน 2000'";

/**
 * C2 · ตรวจรายการที่ AI แตกจากข้อความเดียว (คิดเป็นสตางค์ ไม่ใช้ float บวกกัน)
 * - บรรทัดยอดรวมที่เท่ากับผลรวมรายการย่อยพอดี → ตัดทิ้ง ไม่จดซ้ำ
 * - ยอดรวมที่ผู้ใช้บอกไม่ตรงกับผลรวม → ไม่จดเลย ถามกลับ (THEFEEM เลือก 19 ธ.ค.)
 * - รายการไหนข้อมูลไม่พอ → ไม่จดเลย ถามกลับ (ไม่จดครึ่งเดียว)
 */
export function reconcileRecordEntries(
  raw: ParsedEntry[],
): { ok: true; entries: ParsedEntry[] } | { ok: false; reply: string } {
  const asked = raw.find((entry) => entry.reply);
  if (asked?.reply) return { ok: false, reply: asked.reply };

  if (raw.length > MAX_ENTRIES_PER_MESSAGE) {
    return { ok: false, reply: `ข้อความเดียวจดได้ไม่เกิน ${MAX_ENTRIES_PER_MESSAGE} รายการครับ แบ่งส่งทีละข้อความได้เลย` };
  }
  if (raw.length <= 1) return { ok: true, entries: raw };

  if (raw.some((entry) => !entry.kind || entry.amount == null || entry.amount <= 0 || entry.confidence === "low")) {
    return { ok: false, reply: `มีบางรายการที่ไม่แน่ใจจำนวนเงินหรือประเภท เลยยังไม่ได้จดครับ ${SPLIT_EXAMPLE}` };
  }

  const kept: ParsedEntry[] = [];
  const named = new Map<ParsedEntry, ParsedEntry>();
  for (const kind of ["income", "expense"] as const) {
    let group = raw.filter((entry) => entry.kind === kind);
    if (group.length === 0) continue;

    let statedTotal = group.find((entry) => entry.splitTotal != null)?.splitTotal ?? null;

    if (group.length >= 2) {
      const cents = group.map((entry) => toCents(entry.amount!));
      const sum = cents.reduce((a, b) => a + b, 0);
      // บรรทัดที่เป็นยอดรวมของบรรทัดอื่นพอดี (เลือกบรรทัดที่ไม่มีวิธีจ่ายก่อน)
      const totalIndexes = cents
        .map((value, index) => (value * 2 === sum ? index : -1))
        .filter((index) => index >= 0);
      const totalIndex =
        totalIndexes.find((index) => group[index].paymentMethod == null) ?? totalIndexes[0];
      if (totalIndex !== undefined) {
        statedTotal = statedTotal ?? group[totalIndex].amount;
        group = group.filter((_, index) => index !== totalIndex);
      } else if (group.length >= 3) {
        // "ขายได้ 3200 เงินสด 1200 โอน 1500" → บรรทัด 3200 ไม่มีวิธีจ่าย ส่วนที่เหลือมีครบ
        const bare = group.filter((entry) => entry.paymentMethod == null);
        if (bare.length === 1) {
          statedTotal = statedTotal ?? bare[0].amount;
          group = group.filter((entry) => entry !== bare[0]);
        }
      }
    }

    if (statedTotal != null) {
      const partsCents = group.map((entry) => toCents(entry.amount!));
      const partsSum = partsCents.reduce((a, b) => a + b, 0);
      if (partsSum !== toCents(statedTotal)) {
        const parts = group.map((entry, index) => `${methodText(entry.paymentMethod)} ${bahtText(partsCents[index])}`).join(" + ");
        return {
          ok: false,
          reply:
            `ยอดรวม ${bahtText(toCents(statedTotal))} แต่ ${parts} = ${bahtText(partsSum)} ไม่ตรงกันครับ ` +
            `เลยยังไม่ได้จด ${SPLIT_EXAMPLE}`,
        };
      }
    }
    kept.push(...group);
    nameSplitParts(group, statedTotal).forEach((entry, index) => named.set(group[index], entry));
  }

  // คงลำดับตามที่ผู้ใช้พิมพ์
  return { ok: true, entries: raw.filter((entry) => kept.includes(entry)).map((entry) => named.get(entry) ?? entry) };
}

/**
 * B8 (T14) — ยอดเดียวแยกเงินสด/โอน: เดิมทุกการ์ดชื่อ "ขายได้ 3200" เหมือนจดซ้ำ
 * → "ขายหน้าร้าน (เงินสด) · แยกจากยอด 3,200" / "ขายหน้าร้าน (โอน) · แยกจากยอด 3,200"
 */
function nameSplitParts(group: ParsedEntry[], statedTotal: number | null): ParsedEntry[] {
  const methods = new Set(group.map((entry) => entry.paymentMethod));
  if (group.length < 2 || methods.size < 2 || methods.has(null)) return group;
  const sameName = new Set(group.map((entry) => entry.note?.trim() ?? "")).size === 1;
  if (statedTotal == null && !sameName) return group;

  return group.map((entry) => {
    const note = entry.note?.trim() ?? "";
    const generic = note === "" || /\d|เงินสด|โอน/.test(note) || /^(?:ขาย|ขายได้|ยอดขาย|จ่าย|ซื้อ)$/.test(note);
    const label =
      entry.kind === "income"
        ? incomeCategoryLabel(entry.category ?? "storefront")
        : expenseCategoryLabel(entry.category ?? "expense_misc");
    const from = statedTotal != null ? ` · แยกจากยอด ${bahtText(toCents(statedTotal)).slice(1)}` : "";
    return { ...entry, note: `${generic ? label : note} (${methodText(entry.paymentMethod)})${from}` };
  });
}

function buildTools(todayDate: string): OpenAI.Chat.Completions.ChatCompletionTool[] {
  const incomeList = INCOME_CATEGORIES.map((c) => `${c.key} (${c.label})`).join(", ");
  const expenseList = EXPENSE_CATEGORIES.map((c) => `${c.key} (${c.label})`).join(", ");

  return [
    {
      type: "function",
      function: {
        name: "record_entry",
        description:
          "บันทึกรายรับหรือรายจ่ายเมื่อผู้ใช้บอกว่าซื้อ จ่าย ขาย หรือได้เงิน พร้อมจำนวนเงิน",
        parameters: {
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
            maybe_personal: {
              type: "boolean",
              description:
                "true เมื่อเป็นรายจ่ายที่มักเป็นของใช้ส่วนตัวและผู้ใช้ไม่ได้บอกว่าเป็นของร้าน เช่น ข้าวกินเอง ค่าโทรศัพท์ เสื้อผ้า ค่าน้ำมันรถ ค่าเทอมลูก",
            },
            category_unsure: {
              type: "boolean",
              description:
                "true เฉพาะเมื่อเป็นของที่ซื้อเข้าร้านแต่ดูไม่ออกว่าเป็นส่วนผสมของสินค้า (materials) หรือของใช้ในร้าน (equipment) — ใส่หมวดที่น่าจะใช่ไว้ก่อน ระบบจะถามเอง",
            },
            split_total: {
              type: ["number", "null"],
              description:
                "ใช้เมื่อผู้ใช้บอกยอดรวมแล้วแยกเป็นหลายส่วน เช่น 'ขายได้ 3200 เงินสด 1200 โอน 2000' → ใส่ 3200 ในทุกรายการที่แยก ถ้าไม่ได้แยกใส่ null",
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
      },
    },
    {
      type: "function",
      function: {
        name: "record_owner_transaction",
        description:
          "เงินของเจ้าของ/หุ้นส่วนเข้า-ออกร้าน (ไม่ใช่รายรับหรือรายจ่ายของร้าน): withdraw = เอาเงินร้านไปใช้ส่วนตัว/เบิก/ถอนเงิน · invest = เอาเงินส่วนตัวมาลงทุน/เติมทุนให้ร้าน",
        parameters: {
          type: "object",
          properties: {
            direction: { type: "string", enum: ["withdraw", "invest"] },
            amount: { type: "number", description: "จำนวนเงินตัวเลขล้วน" },
            payment_method: { type: ["string", "null"], enum: ["cash", "transfer", null] },
            member_name: { type: ["string", "null"], description: "ชื่อหุ้นส่วนถ้าผู้ใช้บอก ไม่บอกใส่ null" },
            note: { type: ["string", "null"] },
            entry_date: { type: ["string", "null"], description: `วันที่ YYYY-MM-DD ค.ศ. (วันนี้=${todayDate})` },
          },
          required: ["direction", "amount"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "get_sales_insights",
        description:
          "วิเคราะห์ยอดขายหน้าร้านจาก POS: สินค้าขายดี/ขายไม่ดี ชั่วโมงหรือวันที่ขายดี ยอดเฉลี่ยต่อบิล ส่วนลด ต้นทุน/กำไรขั้นต้นรายสินค้า " +
          "หรือเมื่อเจ้าของร้านขอคำแนะนำว่าร้านควรทำอะไรต่อ",
        parameters: {
          type: "object",
          properties: {
            period: {
              type: "string",
              enum: [...INSIGHT_PERIODS],
              description:
                "today=วันนี้, yesterday=เมื่อวาน, last_7=7 วัน/สัปดาห์นี้/อาทิตย์นี้, last_30=30 วัน, month=เดือนนี้, last_month=เดือนที่แล้ว · ไม่ระบุ → last_7",
            },
          },
          required: ["period"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: "get_financial_summary",
        description:
          "ดึงข้อมูลสรุปการเงินเมื่อผู้ใช้ถามเกี่ยวกับกำไร รายรับ รายจ่าย เงินคงเหลือ หรือสถานะการเงิน",
        parameters: {
          type: "object",
          properties: {
            period: {
              type: "string",
              enum: ["today", "month", "last_7", "last_30", "all"],
              description:
                "ช่วงเวลา: today=วันนี้, month=เดือนนี้, last_7=7วัน, last_30=30วัน, all=ทั้งหมด",
            },
            metric: {
              type: "string",
              enum: ["summary", "on_hand", "category", "income_by_method"],
              description:
                "summary=กำไร/รายรับ/รายจ่าย, on_hand=เงินคงเหลือ, category=แยกตามหมวด, income_by_method=ยอดรับแยกเงินสดกับเงินโอนในช่วงที่ถาม",
            },
          },
          required: ["period", "metric"],
          additionalProperties: false,
        },
      },
    },
  ];
}

/** C2 · ข้อความเดียวหลายรายการ */
export const RIZQ_SPLIT_PROMPT =
  "หลายรายการในข้อความเดียว → เรียก record_entry หลายครั้ง ครั้งละ 1 รายการ:\n" +
  "- 'ขายได้ 3200 เงินสด 1200 โอน 2000' → 2 ครั้ง: income 1200 cash และ income 2000 transfer ทั้งคู่ split_total=3200 ห้ามจดยอดรวม 3200 เป็นอีกรายการ\n" +
  "- 'ซื้อน้ำแข็ง 40 ไข่ 120' → 2 ครั้ง (expense 40, expense 120) split_total=null\n" +
  "- ห้ามแก้ตัวเลขให้บวกกันลงตัวเอง ใส่ตามที่ผู้ใช้พิมพ์\n";

/** C9 · เงินเจ้าของไม่ใช่รายรับ-รายจ่ายร้าน */
export const RIZQ_OWNER_PROMPT =
  "เงินเจ้าของ/หุ้นส่วน → record_owner_transaction (ห้ามจดเป็น record_entry):\n" +
  "- 'เอาเงินร้านไปใช้ส่วนตัว 500', 'เบิกเงินร้าน 1000', 'ถอนเงินไปใช้', 'เอาเงินร้านจ่ายค่าเทอมลูก' → withdraw\n" +
  "- 'ลงทุนเพิ่ม 5000', 'เติมทุนร้าน', 'เอาเงินตัวเองมาใส่ร้าน', 'แม่ให้เงินมาลงร้าน' → invest\n" +
  "- รายจ่ายที่มักเป็นของใช้ส่วนตัวแต่ไม่ได้บอกว่าของร้าน (เช่น 'ซื้อข้าวกิน 60', 'ค่าโทรศัพท์ 399') → record_entry พร้อม maybe_personal=true ระบบจะถามเอง\n" +
  "- ของที่ชัดว่าใช้ในร้าน (วัตถุดิบ ค่าเช่าร้าน ค่าแรงลูกจ้าง) → maybe_personal=false\n";

/** C4 · ห้ามเดาวิธีจ่าย — ไม่บอก = null แล้วระบบถามกลับด้วยปุ่ม */
export const RIZQ_PAYMENT_PROMPT =
  "payment_method: ใส่เฉพาะเมื่อผู้ใช้บอก ('เงินสด', 'สด', 'cash' → cash · 'โอน', 'พร้อมเพย์', 'สแกน', 'QR', 'ผ่านแอปธนาคาร' → transfer) " +
  "ถ้าไม่ได้บอกให้ใส่ null ห้ามเดาเป็นเงินสด — ระบบจะถามผู้ใช้เอง\n";

/** C5 · ตัวอย่างหมวดที่เคยจดผิด */
export const RIZQ_CATEGORY_EXAMPLES =
  "ตัวอย่างหมวด:\n" +
  "- 'ขาย(โอน) 5400' หรือ 'ขายได้ 5400 โอน' → income storefront transfer ('โอน' คือวิธีรับเงิน ไม่ใช่เดลิเวอรี และไม่ใช่ออนไลน์)\n" +
  "- ขายที่ไม่บอกช่องทาง → storefront · delivery เฉพาะเมื่อพูดถึง Grab, LINE MAN, Foodpanda, Robinhood, ไรเดอร์ หรือเดลิเวอรี · online เฉพาะเมื่อพูดถึง Shopee, Lazada, TikTok, Facebook, LINE OA, ไลฟ์ หรือออนไลน์\n" +
  "- น้ำแข็ง น้ำเชื่อม ผัก เนื้อ หมู ไก่ ไข่ นม แป้ง น้ำตาล เมล็ดกาแฟ แก๊สหุงต้ม แก้ว กล่อง หลอด → expense materials\n" +
  "- ค่าส่ง Flash, Kerry, ไปรษณีย์ → shipping · ค่าไฟ ค่าน้ำ ค่าเน็ต → utilities · ค่าจ้าง เงินเดือนลูกจ้าง → wage · ยิงแอด บูสต์โพสต์ → marketing · หม้อ เตา ตู้เย็น → equipment\n" +
  "- ของใช้ในร้านที่ไม่ได้เป็นส่วนผสมของสินค้า เช่น เทปกาว ถุงหิ้ว ไม้กวาด ปากกา น้ำยาล้างจาน ทิชชู → expense equipment (ไม่ใช่ materials)\n";

function buildPrompt(todayDate: string): string {
  return (
    `วันนี้คือ ${todayDate}\n` +
    "เลือกการทำงานที่เหมาะสม:\n" +
    "- ถ้าเป็นการบันทึกรายรับ/รายจ่ายที่ชัดเจน (เช่น 'ซื้อกาแฟ 100') → เรียก record_entry\n" +
    "- ถ้าถามสรุปการเงิน กำไร รายรับ รายจ่าย เงินคงเหลือ หรือหมวดค่าใช้จ่าย → เรียก get_financial_summary เท่านั้น (ห้ามตอบสรุปเป็นข้อความเอง)\n" +
    "- ถ้าถามยอดรับหรือยอดขายแยกเงินสดกับเงินโอน เช่น 'วันนี้ยอดขายเท่าไร แยกสดกับโอน' → ใช้ metric=income_by_method ถ้าถามว่าเงินเหลือเท่าไร → ใช้ metric=on_hand\n" +
    "- ถ้าถามวิเคราะห์การขาย เช่น 'อะไรขายดี', 'ช่วงไหนขายดี', 'ส่วนลดเท่าไร', 'เมนูไหนกำไรดี', 'ควรทำอะไรต่อ', 'แนะนำร้านหน่อย' → เรียก get_sales_insights (ห้ามตอบเอง)\n" +
    "- ถ้าถามรายรับ รายจ่าย กำไร (= รายรับ − รายจ่าย) เงินคงเหลือ หรือหมวดค่าใช้จ่ายของบัญชี → get_financial_summary\n" +
    "- ถ้าทักทาย คุยทั่วไป หรือไม่ใช่ทั้งสองอย่าง → ตอบเป็นข้อความภาษาไทยโดยไม่เรียก tool\n" +
    "สำหรับ record_entry: ถ้าข้อมูลไม่พอ (ไม่มีจำนวนเงิน) ใส่ reply ถามกลับ ห้ามเดา amount\n" +
    "สำหรับ record_entry: หมวดหมู่เลือก key จาก list เท่านั้น\n" +
    "สำหรับ record_entry: ถ้าผู้ใช้ระบุหมวดหมู่มาด้วย เช่น 'ค่าไฟ 850 สาธารณูปโภค' หรือ 'กาแฟ 100 วัตถุดิบ' ให้ใช้หมวดที่ผู้ใช้ระบุ (map เป็น key ที่ตรง)\n" +
    RIZQ_SPLIT_PROMPT +
    RIZQ_PAYMENT_PROMPT +
    RIZQ_OWNER_PROMPT +
    RIZQ_CATEGORY_EXAMPLES +
    RIZQ_TONE_PROMPT +
    THAI_BE_DATE_PROMPT
  );
}

function parseToolArgs(argumentsJson: string): Record<string, unknown> {
  try {
    return JSON.parse(argumentsJson) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function parseUserMessage(
  text: string,
  todayDate: string,
  recentQuestions: readonly string[] = [],
): Promise<RizqAction> {
  const periodFollowUp = getRizqFollowUpPeriod(text);
  if (periodFollowUp === "unsupported" || periodFollowUp === "event") {
    return { type: "reply", reply: RIZQ_UNSUPPORTED_PERIOD };
  }
  if (periodFollowUp && recentQuestions.length === 0) {
    return { type: "reply", reply: RIZQ_CLARIFY_METRIC };
  }
  const client = getClient();
  if (!client) {
    return {
      type: "error",
      reply: "Rizq ยังไม่พร้อม",
      failure: reportAiError("chat.parse", new AiUnavailableError("config", "OPENAI_API_KEY missing")),
    };
  }

  try {
    const tools = buildTools(todayDate);
    const completion = await client.chat.completions.create({
      model: CHAT_PARSE_MODEL,
      tools: periodFollowUp
        ? tools.filter((tool) => tool.type === "function" && tool.function.name === "get_financial_summary")
        : tools,
      tool_choice: "auto",
      ...(periodFollowUp ? {} : { parallel_tool_calls: true }),
      messages: [
        { role: "system", content: `${buildPrompt(todayDate)}\n${RIZQ_HISTORY_PROMPT}` },
        ...recentQuestions.map((content) => ({ role: "user" as const, content })),
        { role: "user", content: text },
      ],
    });

    const message = completion.choices[0]?.message;
    const toolCalls = message?.tool_calls;

    if (toolCalls && toolCalls.length > 0) {
      const functionCalls = toolCalls.filter((call) => call.type === "function");
      const insightsCall = periodFollowUp
        ? undefined
        : functionCalls.find((call) => call.function.name === "get_sales_insights");
      if (insightsCall) {
        const out = parseToolArgs(insightsCall.function.arguments);
        return { type: "insights", period: isInsightPeriod(out.period) ? out.period : "last_7" };
      }

      const summaryCall = functionCalls.find((call) => call.function.name === "get_financial_summary");
      if (summaryCall) {
        const out = parseToolArgs(summaryCall.function.arguments);
        const period = periodFollowUp ?? (typeof out.period === "string" ? out.period : "month");
        const metric = typeof out.metric === "string" ? out.metric : "summary";
        return { type: "query", period, metric };
      }

      const ownerCalls = periodFollowUp
        ? []
        : functionCalls.filter((call) => call.function.name === "record_owner_transaction");
      if (ownerCalls.length > 0) {
        if (ownerCalls.length > 1 || functionCalls.some((c) => c.function.name === "record_entry")) {
          return {
            type: "reply",
            reply: "ข้อความนี้มีทั้งเงินร้านและเงินส่วนตัวครับ ส่งแยกทีละข้อความ เช่น 'เอาเงินร้านไปใช้ส่วนตัว 500' จะจดได้ถูกต้องกว่า",
          };
        }
        const owner = parseOwnerArgs(parseToolArgs(ownerCalls[0].function.arguments));
        if (!owner) return { type: "reply", reply: "ไม่แน่ใจจำนวนเงินครับ ลองพิมพ์ใหม่ เช่น 'เอาเงินร้านไปใช้ส่วนตัว 500'" };
        return { type: "owner", owner };
      }

      const recordCalls = periodFollowUp
        ? []
        : functionCalls.filter((call) => call.function.name === "record_entry");
      if (recordCalls.length > 0) {
        const checked = reconcileRecordEntries(
          recordCalls.map((call) => {
            const entry = parseRecordArgs(parseToolArgs(call.function.arguments));
            if (entry.kind !== "expense") return entry;
            const category = guardExpenseCategory(entry.category, entry.note, text, recordCalls.length === 1);
            // จับคำได้แล้ว = แน่ใจ ไม่ต้องถาม
            return { ...entry, category, askCategory: entry.askCategory && category === entry.category };
          }),
        );
        if (!checked.ok) return { type: "reply", reply: checked.reply };
        if (checked.entries.length === 1) return { type: "record", entry: checked.entries[0] };
        return { type: "records", entries: checked.entries };
      }
    }

    const replyText = message?.content?.trim();
    if (replyText) {
      return { type: "reply", reply: replyText };
    }

    return {
      type: "reply",
      reply: "ขอโทษครับ ไม่เข้าใจ ลองพิมพ์ใหม่ เช่น 'ซื้อกาแฟ 100'",
    };
  } catch (error) {
    // C3 · ไม่กลืน error: log เหตุจริง แล้วส่งเหตุผลให้ route ตอบ 503 + ปุ่มลองใหม่
    const failure = reportAiError("chat.parse", error);
    return { type: "error", reply: "ขอโทษครับ ระบบมีปัญหา ลองใหม่อีกครั้ง", failure };
  }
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
    case "records":
      return action.entries[0];
    case "query":
    case "insights":
    case "owner":
      return emptyParsed("", false);
  }
}
