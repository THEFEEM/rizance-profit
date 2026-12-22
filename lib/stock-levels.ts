/**
 * E5 (T15 · demo-1226) — นับสต็อกแบบประมาณ: เต็ม / ครึ่ง / ใกล้หมด / หมด
 *
 * "เต็ม" = เป้าหมายสต็อกที่ร้านตั้งไว้ (target_stock) · ไม่ได้ตั้ง → ยอดหลังรับของครั้งล่าสุด
 * ไม่รู้ทั้งคู่ = ใช้ปุ่มไม่ได้ (ห้ามเดา) → ให้ตั้ง "เต็ม" หรือกรอกจำนวนเอง
 * คำนวณที่เซิร์ฟเวอร์ที่เดียว ทั้งตัวเลขบนปุ่มและค่าที่บันทึก
 */
export const STOCK_LEVELS = ["full", "half", "low", "empty"] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];

export const STOCK_LEVEL_LABELS: Record<StockLevel, string> = {
  full: "เต็ม",
  half: "ครึ่ง",
  low: "ใกล้หมด",
  empty: "หมด",
};

/** ไม่ได้ตั้งจุดเตือน → "ใกล้หมด" = เหลือราว 1 ใน 5 */
const LOW_FRACTION = 0.2;

/** ของที่นับเป็นชิ้น ไม่มีครึ่งชิ้น */
const WHOLE_UNITS = new Set(["piece", "shot", "pump"]);

export type QuickLevels = {
  full: number;
  half: number;
  low: number;
  source: "target" | "last_receive";
};

export function quickLevels(input: {
  targetStock: string | number | null;
  lastReceivedQty: string | number | null;
  lowStockThreshold: string | number | null;
  unit: string;
}): QuickLevels | null {
  const target = Number(input.targetStock ?? 0);
  const received = Number(input.lastReceivedQty ?? 0);
  const full = target > 0 ? target : received;
  if (!Number.isFinite(full) || full <= 0) return null;

  const whole = WHOLE_UNITS.has(input.unit);
  const round = (v: number) => (whole ? Math.max(1, Math.round(v)) : Number(v.toFixed(3)));
  const half = round(full / 2);
  // ตั้งจุดเตือนไว้ → ใช้จุดนั้น การ์ดจะขึ้น "ใกล้หมด" ตรงกับที่กด
  const threshold = Number(input.lowStockThreshold ?? 0);
  const low = threshold > 0 && threshold < half ? round(threshold) : round(full * LOW_FRACTION);
  return {
    full: whole ? Math.round(full) : Number(full.toFixed(3)),
    half,
    low: Math.min(low, half),
    source: target > 0 ? "target" : "last_receive",
  };
}

export function levelQty(levels: QuickLevels, level: StockLevel): number {
  return level === "empty" ? 0 : levels[level];
}
