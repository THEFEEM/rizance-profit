import {
  addDays,
  currentMonth,
  formatDateTh,
  formatPeriodRangeLabel,
  isValidDate,
  isValidMonth,
  monthRange,
  today,
} from "@/lib/date";

/**
 * S9 (T14 · feedback-08) — ช่วงเวลาของหน้าสถิติ มีที่เดียว
 * วันนี้ / 7 วัน / เดือนนี้ (เลื่อนเดือนได้) / เลือกเอง
 */
export type StatsRangeKey = "today" | "last_7" | "month" | "custom";

export type StatsRange = {
  key: StatsRangeKey;
  start: string;
  end: string;
  /** เฉพาะ key = month · "YYYY-MM" */
  month: string | null;
  /** ช่วงวันที่ใต้แถบเลือก เช่น "16–22 ธ.ค." */
  label: string;
};

export type StatsRangeParams = {
  period?: string;
  month?: string;
  from?: string;
  to?: string;
};

/** เลือกเองได้ไม่เกิน 1 ปี (กราฟรายวัน 1 แท่งต่อวัน) */
export const STATS_RANGE_MAX_DAYS = 366;

function rangeLabel(start: string, end: string, anchor: string): string {
  if (start === end) return formatDateTh(start);
  const year = anchor.slice(0, 4);
  // ข้ามปีหรือไม่ใช่ปีนี้ ต้องบอกปี ไม่งั้น "1–31 ธ.ค." ของปีไหนก็ไม่รู้
  return start.startsWith(year) && end.startsWith(year)
    ? formatPeriodRangeLabel(start, end)
    : `${formatDateTh(start)} – ${formatDateTh(end)}`;
}

function build(key: StatsRangeKey, start: string, end: string, anchor: string, month: string | null = null): StatsRange {
  return { key, start, end, month, label: rangeLabel(start, end, anchor) };
}

export function parseStatsRange(params: StatsRangeParams, anchor: string = today()): StatsRange {
  if (params.period === "today") return build("today", anchor, anchor, anchor);

  if (params.period === "month") {
    const current = anchor === today() ? currentMonth() : anchor.slice(0, 7);
    const month =
      params.month && isValidMonth(params.month) && params.month <= current ? params.month : current;
    const { start, endExclusive } = monthRange(month);
    return build("month", start, month === current ? anchor : addDays(endExclusive, -1), anchor, month);
  }

  if (params.period === "custom" && params.from && params.to && isValidDate(params.from) && isValidDate(params.to)) {
    const [a, end] = params.from <= params.to ? [params.from, params.to] : [params.to, params.from];
    const earliest = addDays(end, -(STATS_RANGE_MAX_DAYS - 1));
    return build("custom", a < earliest ? earliest : a, end, anchor);
  }

  // ลิงก์เก่า ?period=last_30 ยังเปิดได้
  if (params.period === "last_30") return build("custom", addDays(anchor, -29), anchor, anchor);

  return build("last_7", addDays(anchor, -6), anchor, anchor);
}
