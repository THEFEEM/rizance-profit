import "server-only";

import { pool } from "@/lib/db";
import { addDays, businessDate, formatDateLabel } from "@/lib/date";
import { cashHistory, dailyCashViewForUser } from "@/lib/daily-cash-queries";
import { centsToDecimalString, formatMoney, toCents } from "@/lib/money";
import { getDayCutoffHour } from "@/lib/pos-settings-queries";
import { getSalesInsights, type SalesInsights } from "@/lib/pos-sales-insights";
import { ruleTips } from "@/lib/rizq-insights";
import { computeShopOnHand } from "@/lib/shop-on-hand";

/**
 * C10 (T11 · demo-1226) — Rizq สรุปเช้า / สรุปปิดร้าน
 *
 * ตัวเลขทุกตัวสร้างด้วย code จากแหล่งเดียวกับหน้าอื่น (POS insights · income/expense · เงินคงเหลือ · ปิดเงินสด)
 * ไม่เรียก AI → ไม่หักเครดิต ตอบทันที · "วันนี้" = วันขายตาม cutoff ของร้าน (เวลาไทย)
 *   morning = สรุปเมื่อวาน + เงินคงเหลือตอนนี้ + สิ่งที่ควรเตรียมวันนี้ (คำแนะนำจากกฎ C1)
 *   closing = ยอดวันนี้ถึงตอนนี้ + สถานะปิดเงินสด + สิ่งที่ต้องทำก่อนปิดร้าน
 */

export type BriefKind = "morning" | "closing";

export function isBriefKind(value: unknown): value is BriefKind {
  return value === "morning" || value === "closing";
}

export const BRIEF_USER_TEXT: Record<BriefKind, string> = {
  morning: "สรุปเช้า",
  closing: "สรุปปิดร้าน",
};

const baht = (v: string) => formatMoney(v);

type DayBooks = { income: string; expense: string; net: string; manualIncome: string };

/** รายรับ (POS + จดเอง) / รายจ่ายของวันเดียว · NUMERIC ใน SQL → สตริง */
async function dayBooks(userId: string, date: string): Promise<DayBooks> {
  const { rows } = await pool.query<{ income: string; expense: string; manual_income: string }>(
    `SELECT
       (SELECT COALESCE(SUM(amount), 0) FROM income_entries
         WHERE user_id = $1 AND entry_date = $2::date AND voided_at IS NULL)::text AS income,
       (SELECT COALESCE(SUM(amount), 0) FROM expense_entries
         WHERE user_id = $1 AND entry_date = $2::date)::text AS expense,
       (SELECT COALESCE(SUM(e.amount), 0) FROM income_entries e
         WHERE e.user_id = $1 AND e.entry_date = $2::date AND e.voided_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM pos_bills b WHERE b.income_entry_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM pos_bill_payments p WHERE p.income_entry_id = e.id))::text AS manual_income`,
    [userId, date],
  );
  const r = rows[0];
  return {
    income: r.income,
    expense: r.expense,
    net: centsToDecimalString(toCents(r.income) - toCents(r.expense)),
    manualIncome: r.manual_income,
  };
}

function changeVsPrev(d: SalesInsights): string {
  if (d.prev.changePct == null) return "";
  const n = Number(d.prev.changePct);
  if (n === 0) return " · เท่ากับวันก่อนหน้า";
  return n > 0
    ? ` · เพิ่มขึ้น ${d.prev.changePct}% จากวันก่อนหน้า`
    : ` · ลดลง ${d.prev.changePct.replace("-", "")}% จากวันก่อนหน้า`;
}

function salesLines(d: SalesInsights): string[] {
  if (d.bills === 0) return ["หน้าร้าน (POS): ยังไม่มีบิลขาย"];
  const lines = [
    `หน้าร้าน (POS) ${baht(d.sales)} จาก ${d.bills} บิล · เฉลี่ย ${baht(d.avgBill)}/บิล${changeVsPrev(d)}`,
    `กำไรขั้นต้น ${baht(d.gross.gross)} (${d.gross.marginPct}%) · เงินสด ${baht(d.payment.cash)} · โอน ${baht(d.payment.transfer)}`,
  ];
  const top = d.topBySales.slice(0, 3).map((p) => `${p.name} ${baht(p.sales)}`);
  if (top.length > 0) lines.push(`ขายดี: ${top.join(" · ")}`);
  if (d.peakHour && d.hourly.length > 1) lines.push(`ช่วงขายดี: ${d.peakHour.label} (${d.peakHour.sharePct}% ของยอด)`);
  if (d.voidedBills > 0) lines.push(`ยกเลิกบิล ${d.voidedBills} ใบ`);
  return lines;
}

function bookLines(b: DayBooks): string[] {
  const lines = [
    `รายรับรวม ${baht(b.income)} · รายจ่าย ${baht(b.expense)}`,
    `กำไร ${baht(b.net)} (รายรับ − รายจ่าย)`,
  ];
  if (toCents(b.manualIncome) > 0) lines.push(`(รวมรายรับที่จดเองนอก POS ${baht(b.manualIncome)})`);
  return lines;
}

export async function buildDailyBrief(userId: string, kind: BriefKind): Promise<string> {
  const cutoff = await getDayCutoffHour(userId);
  const todayDate = businessDate(cutoff);

  if (kind === "morning") {
    const yesterday = addDays(todayDate, -1);
    const [sales, books, onHand, history, week] = await Promise.all([
      getSalesInsights(userId, "yesterday", todayDate),
      dayBooks(userId, yesterday),
      computeShopOnHand(userId),
      cashHistory(userId, 3),
      getSalesInsights(userId, "last_7", todayDate),
    ]);
    const closed = history.find((h) => h.businessDate === yesterday);
    const lines: string[] = [`☀️ สรุปเช้า — เมื่อวาน ${formatDateLabel(yesterday)}`, ""];
    lines.push(...salesLines(sales), ...bookLines(books), "");
    lines.push(
      closed
        ? `ปิดเงินสดเมื่อวานแล้ว · ผลต่าง ${baht(closed.difference)}${closed.differenceReason ? ` (${closed.differenceReason})` : ""}`
        : "เมื่อวานยังไม่ได้ปิดเงินสด",
    );
    lines.push(`เงินคงเหลือตอนนี้ ${baht(onHand.totalOnHand)} (เงินสด ${baht(onHand.cashOnHand)} · โอน ${baht(onHand.transferOnHand)})`);

    // ไม่ให้ 2 ข้อพูดถึงสินค้าตัวเดียวกัน (เช่น "ตั้งเป็นสินค้าแนะนำ" + "กำไรต่ำ" ของตัวเดียวกันจะขัดกันเอง)
    const seen = new Set<string>();
    const tips = ruleTips(week.bills > 0 ? week : sales)
      .filter((t) => {
        if (t.key == null) return true;
        if (seen.has(t.key)) return false;
        seen.add(t.key);
        return true;
      })
      .slice(0, 2)
      .map((t) => t.text);
    if (tips.length > 0) {
      lines.push("", "วันนี้ควรเตรียม (จาก 7 วันล่าสุด)");
      tips.forEach((t, i) => lines.push(`${i + 1}. ${t}`));
    }
    return lines.join("\n");
  }

  const [sales, books, onHand, cash] = await Promise.all([
    getSalesInsights(userId, "today", todayDate),
    dayBooks(userId, todayDate),
    computeShopOnHand(userId),
    dailyCashViewForUser(userId),
  ]);
  const lines: string[] = [`🌙 สรุปปิดร้าน — วันนี้ ${formatDateLabel(todayDate)} (ถึงตอนนี้)`, ""];
  lines.push(...salesLines(sales), ...bookLines(books), "");
  lines.push(`เงินคงเหลือ ${baht(onHand.totalOnHand)} (เงินสด ${baht(onHand.cashOnHand)} · โอน ${baht(onHand.transferOnHand)})`);

  const todo: string[] = [];
  if (cash.status === "completed") {
    lines.push(`ปิดเงินสดวันนี้แล้ว · ผลต่าง ${baht(cash.difference ?? "0")}`);
  } else {
    todo.push("นับเงินในลิ้นชักแล้วปิดเงินสดที่ POS › เงินสด");
  }
  if (sales.missingCostProducts.length > 0) {
    todo.push(`ใส่ต้นทุนให้ ${sales.missingCostProducts.slice(0, 2).join(", ")} เพื่อให้กำไรขั้นต้นเป็นตัวเลขจริง`);
  }
  if (sales.bills > 0 && toCents(books.expense) === 0) {
    todo.push("วันนี้ยังไม่มีรายจ่าย ถ้ามีซื้อของ/จ่ายค่าส่ง พิมพ์บอก Rizq ได้เลย");
  }
  if (todo.length > 0) {
    lines.push("", "ก่อนปิดร้าน");
    todo.forEach((t, i) => lines.push(`${i + 1}. ${t}`));
  }
  return lines.join("\n");
}
