import type { ExpenseCategoryKey } from "@/lib/expense-categories";

/**
 * B6 (T14 · feedback-08) — ของใช้ในร้านที่ไม่ได้เป็นส่วนผสมของสินค้า → "อุปกรณ์"
 * AI มักโยน "ซื้อ…" ทุกอย่างลงวัตถุดิบ (เช่น "ซื้อเทปกาว 40") จึงตรวจซ้ำด้วยคำ ไม่พึ่ง AI อย่างเดียว
 *
 * จับเฉพาะ "ขึ้นต้นชื่อของ" — "ถุงหิ้ว 50" = ของใช้ แต่ "แป้ง 2 ถุง" ยังเป็นวัตถุดิบ
 */
const SUPPLY_PREFIXES = [
  "เทป", "กาว", "ถุง", "ไม้กวาด", "ไม้ถู", "ไม้ม็อบ", "ม็อบ", "ที่โกยผง", "ถังขยะ", "ฟองน้ำ", "แปรง",
  "ผ้าเช็ด", "ผ้าขี้ริ้ว", "น้ำยาล้าง", "น้ำยาถู", "น้ำยาเช็ด", "น้ำยาทำความสะอาด", "ผงซักฟอก", "สบู่ล้างมือ", "ทิชชู",
  "กระดาษทิชชู", "กระดาษใบเสร็จ", "กระดาษ A4", "กระดาษ a4", "ปากกา", "ดินสอ", "เมจิก", "กรรไกร", "คัตเตอร์",
  "สติกเกอร์", "สติ๊กเกอร์", "ป้ายราคา", "หนังยาง", "ยางวง", "ลวดเย็บ", "หลอดไฟ", "ถ่านไฟฉาย",
] as const;

/** ตัดคำนำหน้าที่คนพิมพ์: "ซื้อเทปกาว 40" → "เทปกาว 40" */
function itemName(text: string): string {
  return text.trim().replace(/^(?:ซื้อ|จ่ายค่า|จ่าย|ค่า)\s*/, "");
}

export function isShopSupply(text: string | null | undefined): boolean {
  if (!text) return false;
  const name = itemName(text);
  return SUPPLY_PREFIXES.some((word) => name.startsWith(word));
}

/**
 * คืนหมวดที่ควรใช้ · ผู้ใช้พิมพ์ชื่อหมวดเองต้องได้ตามที่พิมพ์
 * @param note ชื่อรายการที่ AI แยกมา · @param sourceText ข้อความเดิม (ใช้เมื่อข้อความนี้มีรายการเดียว)
 */
export function guardExpenseCategory(
  category: string | null,
  note: string | null,
  sourceText: string,
  single: boolean,
): string | null {
  if (category !== null && category !== "materials" && category !== "expense_misc") return category;
  if (/วัตถุดิบ|หมวดอื่น/.test(sourceText)) return category;
  const supply: ExpenseCategoryKey = "equipment";
  return isShopSupply(note) || (single && isShopSupply(sourceText)) ? supply : category;
}
