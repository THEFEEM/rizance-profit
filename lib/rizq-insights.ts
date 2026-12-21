import "server-only";

import OpenAI from "openai";
import { formatMoney, toCents } from "@/lib/money";
import { reportAiError } from "@/lib/ai-error";
import { RIZQ_TONE_PROMPT } from "@/lib/rizq-context";
import type { SalesInsights } from "@/lib/pos-sales-insights";

/**
 * C1 (T4 · demo-1226) — Rizq วิเคราะห์ร้านจากข้อมูล POS + คำแนะนำ 3 ข้อ
 *
 * ตัวเลขทุกตัวในคำตอบมาจาก code (formatInsightsFacts) ไม่ให้ AI พิมพ์ตัวเลขสรุปเอง
 * AI เขียนเฉพาะคำแนะนำ และต้องอ้างตัวเลขที่มีใน DATA เท่านั้น — ข้อไหนมีตัวเลขแปลกปลอม
 * จะถูกตัดแล้วเติมด้วยคำแนะนำจากกฎ (ruleTips) · ถ้า AI ล่ม ยังได้คำตอบครบจากกฎ
 */

export const INSIGHT_ADVICE_MODEL = "gpt-4.1-mini";
export const MAX_TIPS = 3;

const baht = (value: string) => formatMoney(value);

function changeText(changePct: string | null): string {
  if (changePct == null) return "";
  const n = Number(changePct);
  if (n === 0) return " (เท่ากับช่วงก่อน)";
  return n > 0 ? ` (เพิ่มขึ้น ${changePct}% จากช่วงก่อน)` : ` (ลดลง ${changePct.replace("-", "")}% จากช่วงก่อน)`;
}

/** สรุปตัวเลขจริงจาก POS — สร้างด้วย code ทั้งหมด */
export function formatInsightsFacts(d: SalesInsights): string {
  const lines: string[] = [];
  lines.push(`ยอดขายหน้าร้าน (POS) ${d.periodLabel} · ${d.rangeLabel}`);
  lines.push(`ยอดขาย ${baht(d.sales)} จาก ${d.bills} บิล · เฉลี่ย ${baht(d.avgBill)} ต่อบิล${changeText(d.prev.changePct)}`);
  lines.push(`กำไรขั้นต้น ${baht(d.gross.gross)} (${d.gross.marginPct}% ของยอดขาย) · ต้นทุนสินค้า ${baht(d.gross.cost)}`);
  lines.push(`เงินสด ${baht(d.payment.cash)} (${d.payment.cashPct}%) · โอน ${baht(d.payment.transfer)} (${d.payment.transferPct}%)`);

  if (d.topBySales.length > 0) {
    lines.push("");
    lines.push("ขายดีตามยอดเงิน");
    d.topBySales.slice(0, 3).forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name} ${baht(p.sales)} · ${p.quantity} ชิ้น · ${p.salesSharePct}% ของยอดขาย`);
    });
  }
  const bestGross = d.topByGross[0];
  if (bestGross) lines.push(`กำไรขั้นต้นสูงสุด: ${bestGross.name} ${baht(bestGross.gross)} (กำไร ${bestGross.marginPct}% ของราคาขาย)`);
  if (d.peakHour) {
    lines.push(`ช่วงเวลาขายดี: ${d.peakHour.label} ${baht(d.peakHour.sales)} · ${d.peakHour.bills} บิล (${d.peakHour.sharePct}%)`);
  }
  if (d.bestWeekday) {
    lines.push(`วันขายดี: วัน${d.bestWeekday.day} ${baht(d.bestWeekday.sales)} (${d.bestWeekday.sharePct}%)`);
  }
  if (toCents(d.discount.total) > 0) {
    const sources = d.discount.bySource.map((s) => `${s.label} ${baht(s.total)}`).join(", ");
    lines.push(`ส่วนลดที่ให้ไป ${baht(d.discount.total)} ใน ${d.discount.bills} บิล${sources ? ` (${sources})` : ""}`);
  }
  if (d.missingCostProducts.length > 0) {
    const names = d.missingCostProducts.slice(0, 3).join(", ");
    const more = d.missingCostProducts.length > 3 ? ` และอีก ${d.missingCostProducts.length - 3} รายการ` : "";
    lines.push(`หมายเหตุ: ${names}${more} ยังไม่ใส่ต้นทุน กำไรขั้นต้นจึงอาจสูงกว่าจริง`);
  }
  return lines.join("\n");
}

/** คำแนะนำจากกฎ — ใช้เติมเมื่อ AI ตอบไม่ครบ/อ้างตัวเลขผิด/ล่ม · key = คำที่ใช้กันซ้ำกับข้อของ AI */
export function ruleTips(d: SalesInsights): { key: string | null; text: string }[] {
  const tips: { key: string | null; text: string }[] = [];
  const top = d.topBySales[0];
  if (top) {
    tips.push({ key: top.name, text: `${top.name} ทำยอด ${baht(top.sales)} (${top.salesSharePct}% ของยอดขาย) ตั้งเป็นสินค้าแนะนำหน้าร้าน และเช็กของในสต็อกไม่ให้ขาดครับ` });
  }
  if (d.peakHour && d.hourly.length > 1) {
    tips.push({ key: d.peakHour.label.slice(0, 5), text: `ช่วง ${d.peakHour.label} ขายได้ ${baht(d.peakHour.sales)} (${d.peakHour.sharePct}%) เตรียมของและคนให้พร้อมก่อนถึงช่วงนี้ครับ` });
  }
  if (d.missingCostProducts.length > 0) {
    tips.push({ key: "ต้นทุน", text: `ใส่ต้นทุนให้ ${d.missingCostProducts.slice(0, 2).join(", ")} ที่หน้า POS › สินค้า เพื่อให้กำไรขั้นต้น ${baht(d.gross.gross)} เป็นตัวเลขจริงครับ` });
  }
  const low = d.lowMargin[0];
  if (low && Number(low.marginPct) < Number(d.gross.marginPct)) {
    tips.push({ key: low.name, text: `${low.name} กำไรแค่ ${low.marginPct}% ของราคาขาย ต่ำกว่าภาพรวม ${d.gross.marginPct}% ลองทบทวนราคาหรือต้นทุนครับ` });
  }
  if (toCents(d.discount.total) > 0) {
    tips.push({ key: "ส่วนลด", text: `ส่วนลดรวม ${baht(d.discount.total)} ใน ${d.discount.bills} บิล ดูว่าโปรไหนดึงยอดได้จริงก่อนจัดรอบต่อไปครับ` });
  }
  if (d.bills > 0) {
    tips.push({ key: "ต่อบิล", text: `ยอดเฉลี่ย ${baht(d.avgBill)} ต่อบิล ลองชวนลูกค้าซื้อของชิ้นเล็กเพิ่มตอนจ่ายเงิน เพื่อดันยอดต่อบิลครับ` });
  }
  return tips;
}

// ── ตรวจตัวเลขในคำแนะนำ ────────────────────────────────────────────────────────

const normalizeNumber = (raw: string) => {
  const plain = raw.replace(/,/g, "");
  return plain.includes(".") ? plain.replace(/\.?0+$/, "") || "0" : plain;
};

/** ตัวเลขทุกตัวที่ยอมให้ปรากฏในคำแนะนำ (จาก DATA ที่ส่งให้ AI) */
export function allowedNumbers(d: SalesInsights): Set<string> {
  const out = new Set<string>();
  const add = (v: string | number | null | undefined) => {
    if (v == null) return;
    const s = String(v);
    for (const m of s.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? []) {
      out.add(normalizeNumber(m.replace("-", "")));
    }
  };
  const walk = (v: unknown) => {
    if (v == null) return;
    if (typeof v === "string" || typeof v === "number") add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object") Object.values(v as Record<string, unknown>).forEach(walk);
  };
  walk(adviceData(d));
  return out;
}

/** ตัวเลขในข้อความที่ไม่มีใน DATA (เลข 1–3 นำหน้าข้อไม่นับ) */
export function unknownNumbers(text: string, allowed: Set<string>): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [])
    .map(normalizeNumber)
    .filter((n) => !allowed.has(n));
}

/** DATA ที่ส่งให้ AI — ตัดเหลือเท่าที่ต้องใช้ */
export function adviceData(d: SalesInsights) {
  return {
    period: d.periodLabel,
    range: d.rangeLabel,
    bills: d.bills,
    sales: d.sales,
    avg_bill: d.avgBill,
    change_vs_prev_pct: d.prev.changePct,
    gross_profit: d.gross.gross,
    gross_margin_pct: d.gross.marginPct,
    product_cost: d.gross.cost,
    cash: d.payment.cash,
    cash_pct: d.payment.cashPct,
    transfer: d.payment.transfer,
    transfer_pct: d.payment.transferPct,
    top_by_sales: d.topBySales.map((p) => ({ name: p.name, sales: p.sales, qty: p.quantity, share_pct: p.salesSharePct, margin_pct: p.missingCost ? null : p.marginPct })),
    top_by_qty: d.topByQuantity.slice(0, 3).map((p) => ({ name: p.name, qty: p.quantity })),
    top_by_gross: d.topByGross.map((p) => ({ name: p.name, gross: p.gross, margin_pct: p.marginPct })),
    low_margin: d.lowMargin.map((p) => ({ name: p.name, margin_pct: p.marginPct, sales: p.sales })),
    missing_cost_products: d.missingCostProducts.slice(0, 5),
    hours: d.hourly.map((h) => ({ time: h.label, bills: h.bills, sales: h.sales, share_pct: h.sharePct })),
    peak_hour: d.peakHour?.label ?? null,
    best_weekday: d.bestWeekday ? { day: d.bestWeekday.day, sales: d.bestWeekday.sales, share_pct: d.bestWeekday.sharePct } : null,
    discount_total: d.discount.total,
    discount_bills: d.discount.bills,
  };
}

const ADVICE_TOOL: OpenAI.Chat.Completions.ChatCompletionTool = {
  type: "function",
  function: {
    name: "give_recommendations",
    description: "คำแนะนำที่เจ้าของร้านทำได้จริง ไม่เกิน 3 ข้อ",
    parameters: {
      type: "object",
      properties: {
        tips: {
          type: "array",
          maxItems: MAX_TIPS,
          items: { type: "string", description: "1–2 ประโยค ต้องอ้างตัวเลขจาก DATA อย่างน้อย 1 ตัว ลงท้าย 'ครับ'" },
        },
      },
      required: ["tips"],
      additionalProperties: false,
    },
  },
};

function adviceClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return new OpenAI({ apiKey, timeout: 15_000, maxRetries: 1 });
}

/**
 * เลือกคำแนะนำสุดท้าย 3 ข้อ: ของ AI ที่ผ่านการตรวจก่อน แล้วเติมด้วยกฎ (ไม่ซ้ำ)
 * ข้อที่ไม่มีตัวเลขเลย หรือมีตัวเลขที่ไม่อยู่ใน DATA → ตัดทิ้ง
 */
export function pickTips(aiTips: readonly string[], d: SalesInsights): { tips: string[]; aiUsed: number; rejected: string[] } {
  const allowed = allowedNumbers(d);
  const rejected: string[] = [];
  const accepted: string[] = [];
  for (const raw of aiTips) {
    const tip = raw.trim().replace(/^\d+[.)]\s*/, "");
    if (!tip) continue;
    const numbers = tip.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
    if (numbers.length === 0 || unknownNumbers(tip, allowed).length > 0) {
      rejected.push(tip);
      continue;
    }
    if (accepted.length < MAX_TIPS) accepted.push(tip);
  }
  const tips = [...accepted];
  for (const rule of ruleTips(d)) {
    if (tips.length >= MAX_TIPS) break;
    // กันซ้ำ: ข้อของ AI พูดถึงสินค้า/ช่วงเวลา/เรื่องเดียวกันแล้ว ข้าม
    if (rule.key && tips.some((t) => t.includes(rule.key!))) continue;
    tips.push(rule.text);
  }
  return { tips: tips.slice(0, MAX_TIPS), aiUsed: accepted.length, rejected };
}

export async function adviseFromInsights(
  d: SalesInsights,
  question: string,
): Promise<{ tips: string[]; source: "ai" | "rules" | "mixed" }> {
  const client = adviceClient();
  let aiTips: string[] = [];
  if (client) {
    try {
      const completion = await client.chat.completions.create({
        model: INSIGHT_ADVICE_MODEL,
        temperature: 0.3,
        tools: [ADVICE_TOOL],
        tool_choice: { type: "function", function: { name: "give_recommendations" } },
        messages: [
          {
            role: "system",
            content:
              "คุณคือ Rizq ผู้ช่วยเจ้าของร้านเล็กในไทย ให้คำแนะนำที่ทำได้จริงภายในสัปดาห์นี้ จากข้อมูลขายหน้าร้านใน DATA เท่านั้น\n" +
              `- ไม่เกิน ${MAX_TIPS} ข้อ แต่ละข้อ 1–2 ประโยค ตอบตรงคำถามของเจ้าของร้านก่อน\n` +
              "- ทุกข้อต้องอ้างตัวเลขจาก DATA อย่างน้อย 1 ตัว คัดลอกตัวเลขตามที่อยู่ใน DATA (เช่น 1,250.00 หรือ 33.8%)\n" +
              "- ห้ามคิดตัวเลขใหม่ ห้ามบวกลบเอง ห้ามตั้งเปอร์เซ็นต์ส่วนลดหรือราคาใหม่เป็นตัวเลข (พูดเป็นคำได้ เช่น 'ลองปรับราคาขึ้นเล็กน้อย')\n" +
              "- ถ้า missing_cost_products ไม่ว่าง ให้ระวังเรื่องกำไรขั้นต้น\n" +
              "- ห้ามพูดเรื่องที่ไม่มีใน DATA เช่น ลูกค้าประจำ สต๊อก ค่าเช่า\n" +
              RIZQ_TONE_PROMPT,
          },
          { role: "user", content: `คำถาม: ${question}\nDATA: ${JSON.stringify(adviceData(d))}` },
        ],
      });
      const call = completion.choices[0]?.message?.tool_calls?.[0];
      if (call?.type === "function" && call.function.name === "give_recommendations") {
        const parsed = JSON.parse(call.function.arguments) as { tips?: unknown };
        if (Array.isArray(parsed.tips)) aiTips = parsed.tips.filter((t): t is string => typeof t === "string");
      }
    } catch (error) {
      // คำแนะนำเป็นส่วนเสริม: AI ล่มยังตอบตัวเลข + คำแนะนำจากกฎได้ — log ไว้ไม่กลืนเงียบ
      reportAiError("insights.advice", error);
    }
  }
  const { tips, aiUsed, rejected } = pickTips(aiTips, d);
  if (rejected.length > 0) console.error(`[rizq-ai] insights.advice rejected=${rejected.length} (ตัวเลขไม่อยู่ใน DATA)`);
  return { tips, source: aiUsed === 0 ? "rules" : aiUsed === tips.length ? "ai" : "mixed" };
}

export function formatInsightsAnswer(d: SalesInsights, tips: readonly string[]): string {
  const facts = formatInsightsFacts(d);
  if (tips.length === 0) return facts;
  return `${facts}\n\nควรทำอะไรต่อ\n${tips.map((t, i) => `${i + 1}. ${t}`).join("\n")}`;
}

export function noSalesAnswer(d: SalesInsights): string {
  return (
    `ช่วง${d.periodLabel} (${d.rangeLabel}) ยังไม่มีบิลขายจาก POS ครับ ` +
    "ลองถามช่วงอื่น เช่น '30 วันล่าสุดอะไรขายดี' หรือเริ่มขายที่หน้าจอ POS ก่อนครับ"
  );
}
