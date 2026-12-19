import { pool } from "@/lib/db";
import { addDays, formatDayShort, formatDateLabel, today as bangkokToday } from "@/lib/date";
import { centsToDecimalString, toCents } from "@/lib/money";
import { getPosRangeSummary } from "@/lib/pos-summary-queries";
import { posGrossProfit } from "@/lib/pos-gross-profit";

/**
 * C1 (T4 · demo-1226) — ข้อมูลวิเคราะห์ยอดขาย POS ให้ Rizq
 *
 * ยอดขาย/จำนวนบิล/แยกเงินสด-โอน/ช่วงก่อนหน้า มาจาก getPosRangeSummary ตัวเดียวกับ
 * หน้าสรุปยอด POS → ตัวเลขตรงกันเสมอ · ส่วนที่เพิ่ม (ต้นทุน ชั่วโมง วันในสัปดาห์ ส่วนลด)
 * คำนวณใน SQL เป็น NUMERIC แล้วคืนเป็น string · เปอร์เซ็นต์คิดจากสตางค์ (integer) ไม่ใช้ float บวกเงิน
 * นับเฉพาะบิล paid · วันตาม entry_date ของบิล · ชั่วโมงตาม Asia/Bangkok
 */

export const INSIGHT_PERIODS = ["today", "yesterday", "last_7", "last_30", "month", "last_month"] as const;
export type InsightPeriod = (typeof INSIGHT_PERIODS)[number];

export const INSIGHT_PERIOD_LABELS: Record<InsightPeriod, string> = {
  today: "วันนี้",
  yesterday: "เมื่อวาน",
  last_7: "7 วันล่าสุด",
  last_30: "30 วันล่าสุด",
  month: "เดือนนี้",
  last_month: "เดือนที่แล้ว",
};

export function isInsightPeriod(value: unknown): value is InsightPeriod {
  return typeof value === "string" && (INSIGHT_PERIODS as readonly string[]).includes(value);
}

/** ช่วงวันแบบรวมปลายทั้งสองฝั่ง ยึดวันตามเวลาไทย */
export function insightRange(period: InsightPeriod, anchor: string = bangkokToday()): { start: string; end: string } {
  switch (period) {
    case "today":
      return { start: anchor, end: anchor };
    case "yesterday": {
      const d = addDays(anchor, -1);
      return { start: d, end: d };
    }
    case "last_7":
      return { start: addDays(anchor, -6), end: anchor };
    case "last_30":
      return { start: addDays(anchor, -29), end: anchor };
    case "month":
      return { start: `${anchor.slice(0, 7)}-01`, end: anchor };
    case "last_month": {
      const firstThis = `${anchor.slice(0, 7)}-01`;
      const lastPrev = addDays(firstThis, -1);
      return { start: `${lastPrev.slice(0, 7)}-01`, end: lastPrev };
    }
  }
}

export function rangeLabel(start: string, end: string): string {
  return start === end ? formatDateLabel(start) : `${formatDayShort(start)} – ${formatDayShort(end)}`;
}

/** part/whole เป็น % ทศนิยม 1 ตำแหน่ง จากสตางค์ (integer) · whole = 0 → "0.0" */
export function pct(partCents: number, wholeCents: number): string {
  if (wholeCents === 0) return "0.0";
  const tenths = Math.round((partCents * 1000) / wholeCents);
  const sign = tenths < 0 ? "-" : "";
  const abs = Math.abs(tenths);
  return `${sign}${Math.floor(abs / 10)}.${abs % 10}`;
}

const THAI_WEEKDAYS = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"] as const;

export type ProductInsight = {
  name: string;
  quantity: string;
  sales: string;
  cost: string;
  gross: string;
  /** % ของยอดขายช่วงนี้ */
  salesSharePct: string;
  /** กำไรขั้นต้น / ยอดขายของสินค้านี้ */
  marginPct: string;
  missingCost: boolean;
};

export type SalesInsights = {
  period: InsightPeriod;
  periodLabel: string;
  start: string;
  end: string;
  rangeLabel: string;
  days: number;
  bills: number;
  voidedBills: number;
  sales: string;
  avgBill: string;
  prev: { sales: string; bills: number; changePct: string | null };
  gross: { cost: string; gross: string; marginPct: string; billsMissingCost: number };
  payment: { cash: string; transfer: string; cashPct: string; transferPct: string };
  products: ProductInsight[];
  topBySales: ProductInsight[];
  topByQuantity: ProductInsight[];
  topByGross: ProductInsight[];
  lowMargin: ProductInsight[];
  missingCostProducts: string[];
  hourly: { hour: number; label: string; bills: number; sales: string; sharePct: string }[];
  peakHour: { hour: number; label: string; bills: number; sales: string; sharePct: string } | null;
  weekdays: { day: string; bills: number; sales: string; sharePct: string }[];
  bestWeekday: { day: string; bills: number; sales: string; sharePct: string } | null;
  discount: { total: string; bills: number; pctOfSales: string; bySource: { source: string; label: string; total: string }[] };
};

const DISCOUNT_SOURCE_LABELS: Record<string, string> = {
  coupon: "แคมเปญ/คูปอง",
  combo: "คอมโบ",
  partner: "หุ้นส่วน",
  voucher: "บัตรกำนัล",
};

export const hourLabel = (hour: number) =>
  `${String(hour).padStart(2, "0")}:00–${String((hour + 1) % 24).padStart(2, "0")}:00`;

export async function getSalesInsights(userId: string, period: InsightPeriod, anchor?: string): Promise<SalesInsights> {
  const { start, end } = insightRange(period, anchor);
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;

  const [summary, gp, productRows, hourRows, weekdayRows, discountRows] = await Promise.all([
    getPosRangeSummary(userId, start, end),
    posGrossProfit(userId, start, end),
    pool.query<{ name: string; quantity: string; sales: string; cost: string; gross: string; missing: boolean }>(
      `SELECT i.product_name AS name,
              SUM(i.quantity)::text AS quantity,
              SUM(i.line_total)::numeric(14,2)::text AS sales,
              SUM(i.line_cost)::numeric(14,2)::text AS cost,
              (SUM(i.line_total) - SUM(i.line_cost))::numeric(14,2)::text AS gross,
              bool_or(i.unit_cost_price = 0) AS missing
       FROM pos_bill_items i
       JOIN pos_bills b ON b.id = i.bill_id
       WHERE b.user_id = $1 AND b.status = 'paid' AND b.entry_date BETWEEN $2::date AND $3::date
       GROUP BY i.product_name
       ORDER BY SUM(i.line_total) DESC, SUM(i.quantity) DESC, i.product_name`,
      [userId, start, end],
    ),
    pool.query<{ hour: number; bills: number; sales: string }>(
      `SELECT EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Asia/Bangkok'))::int AS hour,
              COUNT(*)::int AS bills,
              SUM(total_amount)::numeric(14,2)::text AS sales
       FROM pos_bills
       WHERE user_id = $1 AND status = 'paid' AND entry_date BETWEEN $2::date AND $3::date
       GROUP BY 1 ORDER BY 1`,
      [userId, start, end],
    ),
    pool.query<{ dow: number; bills: number; sales: string }>(
      `SELECT EXTRACT(DOW FROM entry_date)::int AS dow,
              COUNT(*)::int AS bills,
              SUM(total_amount)::numeric(14,2)::text AS sales
       FROM pos_bills
       WHERE user_id = $1 AND status = 'paid' AND entry_date BETWEEN $2::date AND $3::date
       GROUP BY 1 ORDER BY 1`,
      [userId, start, end],
    ),
    // ส่วนลดฝังในบรรทัด: ราคาป้าย (list_unit_price) × จำนวน − line_total
    pool.query<{ source: string; total: string; bills: number }>(
      `SELECT COALESCE(i.discount_source, 'other') AS source,
              SUM(GREATEST(ROUND(i.list_unit_price * i.quantity, 2) - i.line_total, 0))::numeric(14,2)::text AS total,
              COUNT(DISTINCT i.bill_id)::int AS bills
       FROM pos_bill_items i
       JOIN pos_bills b ON b.id = i.bill_id
       WHERE b.user_id = $1 AND b.status = 'paid' AND b.entry_date BETWEEN $2::date AND $3::date
         AND i.list_unit_price IS NOT NULL
       GROUP BY 1`,
      [userId, start, end],
    ),
  ]);

  const salesCents = toCents(summary.paidTotal);
  const bills = summary.paidCount;

  const products: ProductInsight[] = productRows.rows.map((r) => {
    const s = toCents(r.sales);
    return {
      name: r.name,
      quantity: String(Number(r.quantity)),
      sales: r.sales,
      cost: r.cost,
      gross: r.gross,
      salesSharePct: pct(s, salesCents),
      marginPct: pct(toCents(r.gross), s),
      missingCost: r.missing === true,
    };
  });
  const byNumberDesc = (pick: (p: ProductInsight) => number) =>
    [...products].sort((a, b) => pick(b) - pick(a) || a.name.localeCompare(b.name));
  const withCost = products.filter((p) => !p.missingCost && toCents(p.sales) > 0);

  const hourly = hourRows.rows.map((r) => ({
    hour: r.hour,
    label: hourLabel(r.hour),
    bills: r.bills,
    sales: r.sales,
    sharePct: pct(toCents(r.sales), salesCents),
  }));
  const peakHour = [...hourly].sort((a, b) => toCents(b.sales) - toCents(a.sales) || a.hour - b.hour)[0] ?? null;

  const weekdays = weekdayRows.rows.map((r) => ({
    day: THAI_WEEKDAYS[r.dow],
    bills: r.bills,
    sales: r.sales,
    sharePct: pct(toCents(r.sales), salesCents),
  }));
  const bestWeekday = days >= 7 ? ([...weekdays].sort((a, b) => toCents(b.sales) - toCents(a.sales))[0] ?? null) : null;

  const discountCents = discountRows.rows.reduce((sum, r) => sum + toCents(r.total), 0);
  const discountBills = await (discountCents > 0
    ? pool
        .query<{ n: number }>(
          `SELECT COUNT(DISTINCT i.bill_id)::int AS n
           FROM pos_bill_items i JOIN pos_bills b ON b.id = i.bill_id
           WHERE b.user_id = $1 AND b.status = 'paid' AND b.entry_date BETWEEN $2::date AND $3::date
             AND i.list_unit_price IS NOT NULL AND ROUND(i.list_unit_price * i.quantity, 2) > i.line_total`,
          [userId, start, end],
        )
        .then((r) => r.rows[0]?.n ?? 0)
    : Promise.resolve(0));

  const cashCents = toCents(summary.byMethod.cash);
  const transferCents = toCents(summary.byMethod.promptpay) + toCents(summary.byMethod.thaiChuayThai);
  const prevCents = toCents(summary.prev.paidTotal);

  return {
    period,
    periodLabel: INSIGHT_PERIOD_LABELS[period],
    start,
    end,
    rangeLabel: rangeLabel(start, end),
    days,
    bills,
    voidedBills: summary.voidedCount,
    sales: centsToDecimalString(salesCents),
    avgBill: bills > 0 ? centsToDecimalString(Math.round(salesCents / bills)) : "0.00",
    prev: {
      sales: centsToDecimalString(prevCents),
      bills: summary.prev.paidCount,
      changePct: prevCents > 0 ? pct(salesCents - prevCents, prevCents) : null,
    },
    gross: {
      cost: gp.cost,
      gross: gp.gross,
      marginPct: pct(toCents(gp.gross), toCents(gp.sales)),
      billsMissingCost: gp.billsMissingCost,
    },
    payment: {
      cash: centsToDecimalString(cashCents),
      transfer: centsToDecimalString(transferCents),
      cashPct: pct(cashCents, cashCents + transferCents),
      transferPct: pct(transferCents, cashCents + transferCents),
    },
    products,
    topBySales: products.slice(0, 5),
    topByQuantity: byNumberDesc((p) => Number(p.quantity)).slice(0, 5),
    topByGross: byNumberDesc((p) => toCents(p.gross)).filter((p) => !p.missingCost).slice(0, 3),
    lowMargin: [...withCost]
      .sort((a, b) => Number(a.marginPct) - Number(b.marginPct) || a.name.localeCompare(b.name))
      .slice(0, 3),
    missingCostProducts: products.filter((p) => p.missingCost).map((p) => p.name),
    hourly,
    peakHour,
    weekdays,
    bestWeekday,
    discount: {
      total: centsToDecimalString(discountCents),
      bills: discountBills,
      pctOfSales: pct(discountCents, salesCents + discountCents),
      bySource: discountRows.rows
        .filter((r) => toCents(r.total) > 0)
        .map((r) => ({ source: r.source, label: DISCOUNT_SOURCE_LABELS[r.source] ?? "อื่นๆ", total: r.total })),
    },
  };
}
