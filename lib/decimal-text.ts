/**
 * B8 (T14) — ช่องตัวเลขแบบ type="text" inputMode="decimal" (แป้นตัวเลขของมือถือ ไม่มีลูกศรขึ้นลงบนคอม)
 * type="text" รับตัวอักษรได้ทุกตัว → กรองให้เหลือเลขกับจุดทศนิยมจุดเดียว (วาง "1,200" หรือ "๑๒๐" ก็ได้)
 */
export function decimalText(raw: string, opts: { negative?: boolean } = {}): string {
  const ascii = raw.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));
  const negative = opts.negative === true && /^\s*[-−]/.test(ascii);
  const [head, ...rest] = ascii.replace(/[^0-9.]/g, "").split(".");
  const body = rest.length > 0 ? `${head}.${rest.join("")}` : head;
  return negative ? `-${body}` : body;
}
