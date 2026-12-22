/**
 * S6 (T14) — แกน Y ที่อิงค่าจริง
 * เดิมปล่อยให้ recharts ปัดเป็นช่วงเท่ากัน → ติดลบแค่ 85 แต่แกนลงไปถึง -2k
 * ใช้กับการวาดเท่านั้น (ตัวเลขเงินที่แสดงมาจาก NUMERIC string)
 */
export function chartAxis(values: number[]): { domain: [number, number]; ticks: number[] } {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  if (max === 0 && min === 0) return { domain: [0, 1], ticks: [0] };

  const range = max - min;
  const raw = range / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = pow * ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10);

  const ticks: number[] = [];
  for (let i = Math.ceil(min / step); i * step <= max; i += 1) ticks.push(i === 0 ? 0 : i * step);

  // แท่งติดลบเล็กมากถูกวาดขั้นต่ำ 3px — เผื่อที่ใต้เส้น 0 ให้พอ
  const floor = min < 0 ? Math.min(min, -range * 0.04) : 0;
  return { domain: [floor, max], ticks };
}

/** 6000 → "6k" · -1500 → "−1.5k" · 250 → "250" */
export function axisTickLabel(v: number): string {
  const abs = Math.abs(v);
  const text =
    abs >= 1_000_000
      ? `${Number((abs / 1_000_000).toFixed(1))}M`
      : abs >= 1000
        ? `${Number((abs / 1000).toFixed(1))}k`
        : String(Number(abs.toFixed(1)));
  return v < 0 ? `−${text}` : text;
}

/** แท่งที่ไม่ใช่ 0 ต้องสูงอย่างน้อย 3px ให้เห็นและแตะได้ (S7) */
export function minBarSize(value: unknown): number {
  const v = Array.isArray(value) ? Number(value[1]) - Number(value[0]) : Number(value);
  return Number.isFinite(v) && v !== 0 ? 3 : 0;
}
