import Link from "next/link";
import { redirect } from "next/navigation";
import { DateNav } from "@/components/DateNav";
import { EntryList, type EntryRow } from "@/components/EntryList";
import { SummaryRows } from "@/components/SummaryRows";
import { formatDateLabel, today } from "@/lib/date";
import {
  dailySummary,
  listExpenseByDate,
  listIncomeByDate,
} from "@/lib/queries";
import { getCurrentUser } from "@/lib/session";
import { parseShopSummaryParams, SHOP_SUMMARY_LABELS } from "@/lib/summary-params";
import type { PaymentMethod } from "@/types/booth";

export const dynamic = "force-dynamic";

export default async function ShopSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; month?: string; date?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const params = await searchParams;
  const { mode, date, month } = parseShopSummaryParams(params);
  const maxDate = today();

  // S9 (T14) — รายเดือนรวมเข้าหน้าสถิติแล้ว (แถบ "เดือนนี้") · ลิงก์เก่ายังเปิดได้
  if (mode === "monthly") redirect(`/summary?period=month&month=${month}`);

  const [summary, incomes, expenses] = await Promise.all([
    dailySummary(user.id, date),
    listIncomeByDate(user.id, date),
    listExpenseByDate(user.id, date),
  ]);

  const entries: EntryRow[] = [
    ...incomes.map((i) => ({
      id: i.id,
      kind: "income" as const,
      amount: i.amount,
      note: i.note,
      category: i.category,
      paymentMethod: i.paymentMethod as PaymentMethod | undefined,
      createdAt: i.createdAt,
      voided: i.voidedAt != null,
      fromPos: i.fromPos === true,
    })),
    ...expenses.map((e) => ({
      id: e.id,
      kind: "expense" as const,
      amount: e.amount,
      note: e.note,
      category: e.category,
      paymentMethod: (e.paymentMethod ?? "cash") as PaymentMethod,
      createdAt: e.createdAt,
    })),
  ].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  return (
    <div className="pb-6">
      <div className="flex items-center justify-between px-4 pt-3">
        <h1 className="text-lg font-medium text-rz-text">สรุปรายวัน</h1>
        <Link
          href={`/summary?period=month&month=${date.slice(0, 7)}`}
          className="tap-target flex min-h-12 items-center text-sm font-medium text-rz-green active:opacity-90"
        >
          ← ทั้งเดือน
        </Link>
      </div>

      <DateNav date={date} label={formatDateLabel(date)} maxDate={maxDate} />

      <div className="mt-4">
        <SummaryRows
          income={summary.income}
          expense={summary.expense}
          profit={summary.profit}
          currency={user.currency}
          labels={SHOP_SUMMARY_LABELS}
          appearance="stats"
        />
      </div>

      <div className="mt-6">
        <h2 className="px-4 pb-2 text-sm font-medium text-rz-muted">รายการ</h2>
        {entries.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-rz-hint">ยังไม่มีรายการในวันนี้</p>
        ) : (
          <div className="mx-4 overflow-hidden rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
            <EntryList entries={entries} currency={user.currency} appearance="today" />
          </div>
        )}
      </div>
    </div>
  );
}
