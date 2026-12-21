import { NextRequest, NextResponse } from "next/server";
import { centsToDecimalString, toCents } from "@/lib/money";
import { getUserId } from "@/lib/session";
import { computeShopOnHandBreakdown, setShopOpeningBalance } from "@/lib/shop-on-hand";

const AMOUNT_RE = /^\d{1,10}(\.\d{1,2})?$/;

function parseAmount(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim().replace(/,/g, "") : typeof v === "number" ? null : "";
  if (s == null) return null; // รับเป็นสตริงเท่านั้น (ไม่ผ่าน float)
  if (s === "") return "0.00";
  if (!AMOUNT_RE.test(s)) return null;
  return centsToDecimalString(toCents(s));
}

/**
 * B5 (T12) — PUT /api/shop/opening-balance { openingCash, openingTransfer }
 * เงินที่มีอยู่ก่อนเริ่มใช้แอป · ≥ 0 · ทศนิยม ≤ 2 · ตั้งใหม่ = แทนค่าเดิม
 */
export async function PUT(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }
  const b = (body ?? {}) as { openingCash?: unknown; openingTransfer?: unknown };
  const cash = parseAmount(b.openingCash);
  const transfer = parseAmount(b.openingTransfer);
  if (cash == null || transfer == null) {
    return NextResponse.json(
      { error: { code: "invalid_amount", message: "ยอดตั้งต้นต้องเป็นตัวเลขไม่ติดลบ ทศนิยมไม่เกิน 2 ตำแหน่ง" } },
      { status: 400 },
    );
  }
  await setShopOpeningBalance(userId, cash, transfer);
  return NextResponse.json({ data: await computeShopOnHandBreakdown(userId) });
}
