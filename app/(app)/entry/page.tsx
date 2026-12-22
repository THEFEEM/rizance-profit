import { listShopCategories } from "@/lib/shop-category-queries";
import { redirect } from "next/navigation";
import { ShopEntryForm } from "@/components/entry/ShopEntryForm";
import { periodRange } from "@/lib/date";
import { EXPENSE_CATEGORY_KEYS } from "@/lib/expense-categories";
import { listExpenseInPeriod, listIncomeInPeriod, listTransfersInPeriod } from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function EntryPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; category?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { tab, category } = await searchParams;
  const { start, end } = periodRange("last_30");
  const [incomes, expenses, transfers, categories] = await Promise.all([
    listIncomeInPeriod(user.id, start, end),
    listExpenseInPeriod(user.id, start, end),
    listTransfersInPeriod(user.id, start, end),
    listShopCategories(user.id, start, end),
  ]);

  return (
    <ShopEntryForm
      initialTab={tab}
      // S2 (T14) — มาจากปุ่ม "จดค่าใช้จ่ายคงที่" → เลือกหมวดไว้ให้
      initialExpenseCategory={EXPENSE_CATEGORY_KEYS.find((key) => key === category)}
      initialCategories={categories}
      // บิล POS ที่ยกเลิกห้ามโผล่ในหน้าแก้ไขรายการ — แก้/ลบใบ void ไม่ได้
      incomes={incomes.filter((i) => i.voidedAt == null)}
      expenses={expenses}
      transfers={transfers}
      currency={user.currency}
    />
  );
}
