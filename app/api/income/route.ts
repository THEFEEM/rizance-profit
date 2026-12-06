import { InactiveShopCategoryError } from "@/lib/shop-category-queries";
import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/session";
import { incomeSchema, fieldErrorsFrom } from "@/lib/validation";
import { createIncome, listIncomeByDate } from "@/lib/queries";
import { today, isValidDate } from "@/lib/date";

export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }

  const parsed = incomeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { message: "Invalid input", fields: fieldErrorsFrom(parsed.error) } },
      { status: 400 },
    );
  }

  try {
    const entry = await createIncome(userId, parsed.data);
    return NextResponse.json({ data: entry }, { status: 201 });
  } catch (error) {
    if (error instanceof InactiveShopCategoryError) {
      return NextResponse.json({ error: { message: "หมวดนี้ไม่พร้อมใช้งาน กรุณาเลือกหมวดอื่น" } }, { status: 409 });
    }
    throw error;
  }
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });

  const dateParam = req.nextUrl.searchParams.get("date");
  const date = dateParam && isValidDate(dateParam) ? dateParam : today();
  const data = await listIncomeByDate(userId, date);
  return NextResponse.json({ data });
}
