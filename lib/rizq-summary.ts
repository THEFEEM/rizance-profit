import "server-only";

import { periodRange, today } from "@/lib/date";
import {
  expenseCategoryLabel,
  incomeCategoryLabel,
} from "@/lib/expense-categories";
import { formatMoneyShort } from "@/lib/money";
import { sumDecimals } from "@/lib/money";
import {
  allTimeIncomeByCashTransfer,
  allTimeSummary,
  categoryBreakdown,
  dailySummary,
  monthToDateSummary,
  periodIncomeByCashTransfer,
  periodSummary,
} from "@/lib/queries";
import { computeShopOnHand, type ShopOnHand } from "@/lib/shop-on-hand";
import type { CategoryBreakdown, CategoryBreakdownItem, PeriodKey } from "@/types";

export type RizqSummaryPeriod =
  | "today"
  | "month"
  | "last_7"
  | "last_30"
  | "all";

export type RizqSummaryMetric = "summary" | "on_hand" | "category" | "income_by_method";

export type RizqSummaryData = {
  income: string;
  expense: string;
  profit: string;
};

export type RizqFinancialContext =
  | { metric: "summary"; data: RizqSummaryData }
  | { metric: "on_hand"; data: ShopOnHand }
  | { metric: "income_by_method"; data: { cashIncome: string; transferIncome: string } }
  | { metric: "category"; data: CategoryBreakdown; summary: RizqSummaryData };

const PERIOD_LABELS: Record<RizqSummaryPeriod, string> = {
  today: "วันนี้",
  month: "เดือนนี้",
  last_7: "7 วันที่ผ่านมา",
  last_30: "30 วันที่ผ่านมา",
  all: "ทั้งหมด",
};

const MONEY_LABEL_WIDTH = 12;
const CATEGORY_LABEL_WIDTH = 10;
const DIVIDER = "──────────────";

function normalizePeriod(period: string): RizqSummaryPeriod {
  if (
    period === "today" ||
    period === "month" ||
    period === "last_7" ||
    period === "last_30" ||
    period === "all"
  ) {
    return period;
  }
  return "month";
}

function normalizeMetric(metric: string): RizqSummaryMetric {
  if (metric === "on_hand" || metric === "category" || metric === "income_by_method") return metric;
  return "summary";
}

function resolveDateRange(period: RizqSummaryPeriod): { start: string; end: string } {
  if (period === "all") {
    return { start: "1970-01-01", end: today() };
  }
  if (period === "today") {
    const date = today();
    return { start: date, end: date };
  }
  if (period === "month") {
    return periodRange("month");
  }
  return periodRange(period as PeriodKey);
}

async function fetchSummaryData(
  userId: string,
  period: RizqSummaryPeriod,
): Promise<RizqSummaryData> {
  if (period === "today") {
    const summary = await dailySummary(userId, today());
    return {
      income: summary.income,
      expense: summary.expense,
      profit: summary.profit,
    };
  }

  if (period === "month") {
    const summary = await monthToDateSummary(userId);
    return {
      income: summary.income,
      expense: summary.expense,
      profit: summary.profit,
    };
  }

  if (period === "all") {
    const summary = await allTimeSummary(userId);
    return {
      income: summary.income,
      expense: summary.expense,
      profit: summary.profit,
    };
  }

  const summary = await periodSummary(userId, period);
  return {
    income: summary.income,
    expense: summary.expense,
    profit: summary.profit,
  };
}

function fmtBaht(amount: string): string {
  return formatMoneyShort(amount);
}

function moneyLine(label: string, amount: string): string {
  return `${label.padEnd(MONEY_LABEL_WIDTH)}${fmtBaht(amount)}`;
}

function formatProfitLossBlock(data: RizqSummaryData): string {
  return [
    moneyLine("รายรับ", data.income),
    moneyLine("รายจ่าย", data.expense),
    DIVIDER,
    moneyLine("กำไร", data.profit),
  ].join("\n");
}

function formatSummaryAnswer(data: RizqSummaryData, period: RizqSummaryPeriod): string {
  const periodLabel = PERIOD_LABELS[period];
  return `📊 สรุปการเงิน — ${periodLabel}\n\n${formatProfitLossBlock(data)}`;
}

function formatOnHandAnswer(onHand: ShopOnHand): string {
  return [
    "💵 เงินคงเหลือ",
    "",
    moneyLine("เงินสด", onHand.cashOnHand),
    moneyLine("เงินโอน", onHand.transferOnHand),
    DIVIDER,
    moneyLine("รวม", onHand.totalOnHand),
  ].join("\n");
}

function categoryLine(item: CategoryBreakdownItem, defaultLabel: (key: string) => string): string {
  const label = item.label ?? defaultLabel(item.category);
  const displayLabel = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(label) && !item.label
    ? "หมวดที่ไม่พบชื่อ"
    : label;
  return `- ${displayLabel.padEnd(CATEGORY_LABEL_WIDTH)} ${fmtBaht(item.amount)} (${item.count} รายการ)`;
}

function formatCategoryAnswer(
  breakdown: CategoryBreakdown,
  period: RizqSummaryPeriod,
  summary: RizqSummaryData,
): string {
  const periodLabel = PERIOD_LABELS[period];
  const lines: string[] = [`📊 สรุปการเงิน — ${periodLabel}`, "", formatProfitLossBlock(summary)];

  if (breakdown.expense.length > 0) {
    lines.push("", "💸 รายจ่ายแยกหมวด");
    for (const item of breakdown.expense) {
      lines.push(categoryLine(item, expenseCategoryLabel));
    }
  }

  if (breakdown.income.length > 0) {
    lines.push("", "💰 รายรับแยกหมวด");
    for (const item of breakdown.income) {
      lines.push(categoryLine(item, incomeCategoryLabel));
    }
  }

  if (breakdown.expense.length === 0 && breakdown.income.length === 0) {
    lines.push("", "ยังไม่มีรายการแยกหมวดในช่วงนี้");
  }

  return lines.join("\n");
}

export async function getFinancialContext(
  userId: string,
  period: string,
  metric: string,
): Promise<RizqFinancialContext> {
  const resolvedPeriod = normalizePeriod(period);
  const resolvedMetric = normalizeMetric(metric);

  if (resolvedMetric === "on_hand") {
    const onHand = await computeShopOnHand(userId);
    return { metric: "on_hand", data: onHand };
  }

  if (resolvedMetric === "income_by_method") {
    if (resolvedPeriod === "all") {
      return { metric: "income_by_method", data: await allTimeIncomeByCashTransfer(userId) };
    }
    const { start, end } = resolveDateRange(resolvedPeriod);
    return { metric: "income_by_method", data: await periodIncomeByCashTransfer(userId, start, end) };
  }

  if (resolvedMetric === "category") {
    const { start, end } = resolveDateRange(resolvedPeriod);
    const [breakdown, summary] = await Promise.all([
      categoryBreakdown(userId, start, end),
      fetchSummaryData(userId, resolvedPeriod),
    ]);
    return { metric: "category", data: breakdown, summary };
  }

  const data = await fetchSummaryData(userId, resolvedPeriod);
  return { metric: "summary", data };
}

export function formatFinancialAnswer(
  context: RizqFinancialContext,
  period: string,
): string {
  const resolvedPeriod = normalizePeriod(period);

  if (context.metric === "on_hand") {
    return formatOnHandAnswer(context.data);
  }

  if (context.metric === "income_by_method") {
    const { cashIncome, transferIncome } = context.data;
    return [
      `รายรับตามรายการที่บันทึก — ${PERIOD_LABELS[resolvedPeriod]}`,
      "",
      moneyLine("เงินสดรับ", cashIncome),
      moneyLine("เงินโอนรับ", transferIncome),
      DIVIDER,
      moneyLine("รายรับรวม", sumDecimals(cashIncome, transferIncome)),
    ].join("\n");
  }

  if (context.metric === "category") {
    return formatCategoryAnswer(context.data, resolvedPeriod, context.summary);
  }

  return formatSummaryAnswer(context.data, resolvedPeriod);
}
