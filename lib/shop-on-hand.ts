import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import { computeProfit, sumDecimals } from "@/lib/money";
import {
  allTimeExpenseByCashTransfer,
  allTimeIncomeByCashTransfer,
  allTimeTransfersByDirection,
} from "@/lib/queries";
import { allTimeProfitWithdrawalsByMethod } from "@/lib/shop-profit-withdrawal-queries";

export type ShopOnHand = {
  cashOnHand: string;
  transferOnHand: string;
  totalOnHand: string;
};

/**
 * B5 (T12 · demo-1226) — ที่มาของเงินคงเหลือ แยกเงินสด/โอน
 * คงเหลือ = ยอดตั้งต้น + รายรับ + ย้ายเข้า − รายจ่าย − ย้ายออก − ถอนกำไร
 * (เงินลงทุนที่จดผ่านหุ้นส่วนยังไม่นับ — ดู shop-capital-queries)
 */
export type OnHandSide = {
  opening: string;
  income: string;
  transferIn: string;
  expense: string;
  transferOut: string;
  withdrawals: string;
  balance: string;
};

export type ShopOnHandBreakdown = ShopOnHand & {
  cash: OnHandSide;
  transfer: OnHandSide;
  openingSetAt: string | null;
};

/** ยอดตั้งต้น (0114) — ไม่มีแถว settings = 0 */
export async function getShopOpeningBalance(
  userId: string,
  client?: PoolClient,
): Promise<{ openingCash: string; openingTransfer: string; openingSetAt: string | null }> {
  const sql = `SELECT opening_cash::text AS opening_cash, opening_transfer::text AS opening_transfer,
                      opening_set_at
               FROM pos_shop_settings WHERE user_id = $1`;
  const { rows } = client
    ? await client.query<{ opening_cash: string; opening_transfer: string; opening_set_at: Date | string | null }>(sql, [userId])
    : await query<{ opening_cash: string; opening_transfer: string; opening_set_at: Date | string | null }>(sql, [userId]);
  const r = rows[0];
  return {
    openingCash: r?.opening_cash ?? "0.00",
    openingTransfer: r?.opening_transfer ?? "0.00",
    openingSetAt: r?.opening_set_at == null ? null : r.opening_set_at instanceof Date ? r.opening_set_at.toISOString() : String(r.opening_set_at),
  };
}

/** ตั้งยอดตั้งต้น (สตริงทศนิยมที่ตรวจแล้ว ≥ 0) */
export async function setShopOpeningBalance(
  userId: string,
  openingCash: string,
  openingTransfer: string,
): Promise<void> {
  await query(
    `INSERT INTO pos_shop_settings (user_id, opening_cash, opening_transfer, opening_set_at)
     VALUES ($1, $2::numeric, $3::numeric, now())
     ON CONFLICT (user_id) DO UPDATE SET
       opening_cash = EXCLUDED.opening_cash,
       opening_transfer = EXCLUDED.opening_transfer,
       opening_set_at = now(),
       updated_at = now()`,
    [userId, openingCash, openingTransfer],
  );
}

export async function computeShopOnHandBreakdown(
  userId: string,
  client?: PoolClient,
): Promise<ShopOnHandBreakdown> {
  const [income, expense, transfers, profitWd, opening] = await Promise.all([
    allTimeIncomeByCashTransfer(userId, client),
    allTimeExpenseByCashTransfer(userId, client),
    allTimeTransfersByDirection(userId, client),
    allTimeProfitWithdrawalsByMethod(userId, client),
    getShopOpeningBalance(userId, client),
  ]);

  const side = (o: Omit<OnHandSide, "balance">): OnHandSide => ({
    ...o,
    balance: computeProfit(
      sumDecimals(o.opening, o.income, o.transferIn),
      sumDecimals(o.expense, o.transferOut, o.withdrawals),
    ),
  });
  const cash = side({
    opening: opening.openingCash,
    income: income.cashIncome,
    transferIn: transfers.transferToCash,
    expense: expense.cashExpense,
    transferOut: transfers.cashToTransfer,
    withdrawals: profitWd.cashWithdrawals,
  });
  const transfer = side({
    opening: opening.openingTransfer,
    income: income.transferIncome,
    transferIn: transfers.cashToTransfer,
    expense: expense.transferExpense,
    transferOut: transfers.transferToCash,
    withdrawals: profitWd.transferWithdrawals,
  });

  return {
    cashOnHand: cash.balance,
    transferOnHand: transfer.balance,
    totalOnHand: sumDecimals(cash.balance, transfer.balance),
    cash,
    transfer,
    openingSetAt: opening.openingSetAt,
  };
}

/** All-time cash/transfer on-hand — ยอดตั้งต้น + income + transfers − expense − profit withdrawals. */
export async function computeShopOnHand(
  userId: string,
  client?: PoolClient,
): Promise<ShopOnHand> {
  const b = await computeShopOnHandBreakdown(userId, client);
  return { cashOnHand: b.cashOnHand, transferOnHand: b.transferOnHand, totalOnHand: b.totalOnHand };
}
