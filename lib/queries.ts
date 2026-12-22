import { InactiveShopCategoryError } from "@/lib/shop-category-queries";
import { auditEntryChange } from "@/lib/pos-owner-alerts";
import type { PoolClient } from "pg";
import { pool, query } from "@/lib/db";
import { isUndefinedColumnError } from "@/lib/db-migration-guard";
import { computeProfit, sumDecimals, toCents } from "@/lib/money";
import { postTransferJournal } from "@/lib/shop-transfer-posting-adapter";
import type {
  AllTimeSummary,
  AuthProvider,
  CategoryBreakdown,
  CategoryBreakdownItem,
  DailyProfitPoint,
  DailySummary,
  MonthlyProfitPoint,
  Expense,
  ExpenseCategory,
  Income,
  IncomeCategory,
  MoneyTransfer,
  MonthlyDay,
  MonthlySummary,
  MonthActivity,
  PeriodKey,
  PeriodSummary,
  User,
} from "@/types";
import type { ExpenseInput, IncomeInput, TransferInput } from "@/lib/validation";
import { addDays, addMonths, currentMonth, monthRange, periodRange, today } from "@/lib/date";
import { isFixed } from "@/lib/expense-categories";
import { centsToDecimalString } from "@/lib/money";

// ---- row → domain mappers -------------------------------------------------

type UserRow = {
  id: string;
  email: string;
  shop_name: string;
  currency: string;
  monthly_budget: string | null;
  google_id: string | null;
  display_name: string | null;
  avatar_url: string | null;
  auth_provider: string;
  created_at: Date | string;
};

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapUser(r: UserRow): User {
  return {
    id: r.id,
    email: r.email,
    shopName: r.shop_name,
    displayName: r.display_name,
    avatarUrl: r.avatar_url,
    authProvider: r.auth_provider as AuthProvider,
    currency: r.currency,
    monthlyBudget: r.monthly_budget,
    createdAt: toIso(r.created_at),
  };
}

const USER_RETURN = `id, email, shop_name, currency, monthly_budget::text AS monthly_budget,
  google_id, display_name, avatar_url, auth_provider, created_at`;

type IncomeRow = {
  shop_category_id?: string;
  shop_category_name?: string;
  id: string;
  amount: string;
  category: string;
  payment_method?: string;
  note: string | null;
  entry_date: string;
  created_at: Date | string;
  voided_at?: Date | string | null;
  void_reason?: string | null;
  /** A3 (T2) — รายการนี้ผูกกับบิล POS (pos_bills / pos_bill_payments) */
  from_pos?: boolean;
};

function mapIncome(r: IncomeRow): Income {
  return {
    id: r.id,
    shopCategoryId: r.shop_category_id ?? undefined,
    shopCategoryName: r.shop_category_name ?? undefined,
    amount: r.amount,
    category: r.category as IncomeCategory,
    paymentMethod: r.payment_method,
    note: r.note,
    entryDate: r.entry_date,
    createdAt: toIso(r.created_at),
    voidedAt: r.voided_at != null ? toIso(r.voided_at) : null,
    voidReason: r.void_reason ?? null,
    fromPos: r.from_pos === true,
  };
}

type ExpenseRow = IncomeRow & {
  category: string;
  is_advance?: boolean;
  payer_name?: string | null;
  payer_kind?: string | null;
};

function mapExpense(r: ExpenseRow): Expense {
  const payerKind =
    r.payer_kind === "member" || r.payer_kind === "external" ? r.payer_kind : null;
  return {
    id: r.id,
    shopCategoryId: r.shop_category_id ?? undefined,
    shopCategoryName: r.shop_category_name ?? undefined,
    amount: r.amount,
    category: r.category as ExpenseCategory,
    paymentMethod: r.payment_method,
    note: r.note,
    entryDate: r.entry_date,
    createdAt: toIso(r.created_at),
    isAdvance: r.is_advance,
    payerName: r.payer_name ?? null,
    payerKind,
  };
}

// ---- auth -----------------------------------------------------------------

export type UserWithHash = User & { passwordHash: string | null };

export async function createUser(params: {
  email: string;
  passwordHash: string;
  shopName: string;
}): Promise<User> {
  const { rows } = await query<UserRow>(
    `INSERT INTO users (email, password_hash, shop_name, auth_provider)
     VALUES ($1, $2, $3, 'email')
     RETURNING ${USER_RETURN}`,
    [params.email, params.passwordHash, params.shopName],
  );
  return mapUser(rows[0]);
}

export async function findUserByEmail(email: string): Promise<UserWithHash | null> {
  const { rows } = await query<UserRow & { password_hash: string | null }>(
    `SELECT id, email, password_hash, shop_name, currency, monthly_budget::text AS monthly_budget,
            google_id, display_name, avatar_url, auth_provider, created_at
     FROM users WHERE email = $1`,
    [email],
  );
  if (!rows[0]) return null;
  return { ...mapUser(rows[0]), passwordHash: rows[0].password_hash };
}

export async function findUserByGoogleId(googleId: string): Promise<User | null> {
  const { rows } = await query<UserRow>(
    `SELECT ${USER_RETURN} FROM users WHERE google_id = $1`,
    [googleId],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function createGoogleUser(params: {
  email: string;
  googleId: string;
  displayName: string;
  avatarUrl: string | null;
  shopName: string;
}): Promise<User> {
  const { rows } = await query<UserRow>(
    `INSERT INTO users (email, google_id, display_name, avatar_url, shop_name, auth_provider, password_hash)
     VALUES ($1, $2, $3, $4, $5, 'google', NULL)
     RETURNING ${USER_RETURN}`,
    [
      params.email,
      params.googleId,
      params.displayName,
      params.avatarUrl,
      params.shopName,
    ],
  );
  return mapUser(rows[0]);
}

export async function linkGoogleAccount(
  userId: string,
  googleId: string,
  avatarUrl?: string | null,
): Promise<User | null> {
  const { rows } = await query<UserRow>(
    `UPDATE users
     SET google_id = $2,
         avatar_url = COALESCE($3, avatar_url),
         auth_provider = 'both',
         updated_at = now()
     WHERE id = $1
     RETURNING ${USER_RETURN}`,
    [userId, googleId, avatarUrl ?? null],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function findUserById(id: string): Promise<User | null> {
  const { rows } = await query<UserRow>(
    `SELECT ${USER_RETURN} FROM users WHERE id = $1`,
    [id],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function updateUserShopName(userId: string, shopName: string): Promise<User | null> {
  return updateUserProfile(userId, { shopName });
}

export async function updateUserProfile(
  userId: string,
  patch: { shopName?: string; monthlyBudget?: string | null },
): Promise<User | null> {
  const sets: string[] = [];
  const params: (string | null)[] = [userId];
  let idx = 2;

  if (patch.shopName !== undefined) {
    sets.push(`shop_name = $${idx}`);
    params.push(patch.shopName);
    idx += 1;
  }
  if (patch.monthlyBudget !== undefined) {
    sets.push(`monthly_budget = $${idx}`);
    params.push(patch.monthlyBudget);
    idx += 1;
  }
  if (sets.length === 0) return findUserById(userId);

  const { rows } = await query<UserRow>(
    `UPDATE users SET ${sets.join(", ")}, updated_at = now() WHERE id = $1
     RETURNING ${USER_RETURN}`,
    params,
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

export async function emailExists(email: string): Promise<boolean> {
  const { rows } = await query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM users WHERE email = $1) AS exists`,
    [email],
  );
  return rows[0]?.exists ?? false;
}

// ---- income ---------------------------------------------------------------

export async function createIncome(userId: string, input: IncomeInput): Promise<Income> {
  const entryDate = input.entryDate ?? today();
  const category = input.category ?? "storefront";
  const paymentMethod = input.paymentMethod ?? "cash";
  if (input.shopCategoryId) {
    const { rows } = await query<IncomeRow>(
      `WITH selected AS (
         SELECT id, name FROM shop_categories
         WHERE user_id = $1 AND id = $7 AND kind = 'income' AND NOT archived FOR SHARE
       ), inserted AS (
         INSERT INTO income_entries (user_id, amount, category, payment_method, note, entry_date, shop_category_id)
         SELECT $1, $2, $3, $4, $5, $6::date, id FROM selected
         RETURNING *
       )
       SELECT inserted.*, selected.name AS shop_category_name FROM inserted JOIN selected ON inserted.shop_category_id = selected.id`,
      [userId, input.amount.toFixed(2), "other_income", paymentMethod, input.note ?? null, entryDate, input.shopCategoryId],
    );
    if (!rows[0]) throw new InactiveShopCategoryError();
    return mapIncome(rows[0]);
  }
  const { rows } = await query<IncomeRow>(
    `INSERT INTO income_entries (user_id, amount, category, payment_method, note, entry_date)
     VALUES ($1, $2, $3, $4, $5, $6::date)
     RETURNING id, amount, category, payment_method, note, entry_date::text AS entry_date, created_at,
             voided_at, void_reason`,
    [userId, input.amount.toFixed(2), category, paymentMethod, input.note ?? null, entryDate],
  );
  return mapIncome(rows[0]);
}

export async function listIncomeByDate(userId: string, date: string): Promise<Income[]> {
  const { rows } = await query<IncomeRow>(
    `SELECT entry.id, amount, category, payment_method, note, shop_category_id, custom.name AS shop_category_name, entry_date::text AS entry_date, created_at,
            voided_at, void_reason,
            (EXISTS (SELECT 1 FROM pos_bills b WHERE b.income_entry_id = entry.id)
             OR EXISTS (SELECT 1 FROM pos_bill_payments p WHERE p.income_entry_id = entry.id)) AS from_pos
     FROM income_entries entry LEFT JOIN shop_categories custom ON custom.id = entry.shop_category_id AND custom.user_id = entry.user_id
     WHERE entry.user_id = $1 AND entry_date = $2
     ORDER BY created_at DESC`,
    [userId, date],
  );
  return rows.map(mapIncome);
}

export async function listIncomeInPeriod(
  userId: string,
  start: string,
  end: string,
): Promise<Income[]> {
  const { rows } = await query<IncomeRow>(
    `SELECT entry.id, amount, category, payment_method, note, shop_category_id, custom.name AS shop_category_name, entry_date::text AS entry_date, created_at,
            voided_at, void_reason,
            (EXISTS (SELECT 1 FROM pos_bills b WHERE b.income_entry_id = entry.id)
             OR EXISTS (SELECT 1 FROM pos_bill_payments p WHERE p.income_entry_id = entry.id)) AS from_pos
     FROM income_entries entry LEFT JOIN shop_categories custom ON custom.id = entry.shop_category_id AND custom.user_id = entry.user_id
     WHERE entry.user_id = $1 AND entry_date >= $2 AND entry_date <= $3
     ORDER BY entry_date DESC, created_at DESC`,
    [userId, start, end],
  );
  return rows.map(mapIncome);
}

/**
 * A3 (T2 · demo-1226) — รายรับที่มาจากบิล POS แก้/ลบในแอปบัญชีไม่ได้
 * ต้องยกเลิกบิลที่ POS (ต้องใช้ PIN ผู้จัดการ) แล้วระบบซิงก์กลับเอง (soft-void · voided_at)
 * เดิม: ลบได้ตรงๆ → บิล POS ยังอยู่ แต่รายรับหาย · journal บัญชีคู่ไม่ตรง · เลี่ยงด่าน PIN ได้
 */
export class PosLinkedEntryError extends Error {
  constructor() {
    super("pos_entry_locked");
    this.name = "PosLinkedEntryError";
  }
}

/** ใช้ใน WHERE ของ UPDATE/DELETE income_entries — ไม่แตะแถวที่ผูกกับบิล POS */
const NOT_POS_LINKED = `NOT EXISTS (SELECT 1 FROM pos_bills b WHERE b.income_entry_id = income_entries.id)
     AND NOT EXISTS (SELECT 1 FROM pos_bill_payments p WHERE p.income_entry_id = income_entries.id)`;

/** A10 (T13) — ลบแล้วบันทึกว่าลบอะไร (hr_audit_logs · หน้า "บันทึกย้อนหลัง") */
const DELETED_ENTRY_COLS = `amount::text AS amount, category, payment_method, note, entry_date::text AS entry_date`;
type DeletedEntryRow = { amount: string; category: string; payment_method: string; note: string | null; entry_date: string };
const mapDeleted = (r: DeletedEntryRow) => ({
  amount: r.amount, category: r.category, paymentMethod: r.payment_method, note: r.note, entryDate: r.entry_date,
});

/** แก้/ลบไม่ได้ → แยกว่า "ไม่พบ" (false) หรือ "ผูกกับ POS" (throw) */
async function assertNotPosLinked(userId: string, id: string): Promise<void> {
  const { rows } = await query<{ linked: boolean }>(
    `SELECT (EXISTS (SELECT 1 FROM pos_bills b WHERE b.income_entry_id = e.id)
             OR EXISTS (SELECT 1 FROM pos_bill_payments p WHERE p.income_entry_id = e.id)) AS linked
     FROM income_entries e WHERE e.id = $1 AND e.user_id = $2`,
    [id, userId],
  );
  if (rows[0]?.linked) throw new PosLinkedEntryError();
}

/** Delete an income row scoped to the owner. Returns true if a row was removed. */
export async function deleteIncome(userId: string, id: string): Promise<boolean> {
  const { rows } = await query<DeletedEntryRow>(
    `DELETE FROM income_entries WHERE id = $1 AND user_id = $2 AND ${NOT_POS_LINKED}
     RETURNING ${DELETED_ENTRY_COLS}`,
    [id, userId],
  );
  if (rows[0]) {
    await auditEntryChange(userId, "entry_deleted", { entryId: id, kind: "income", ...mapDeleted(rows[0]) });
    return true;
  }
  await assertNotPosLinked(userId, id);
  return false;
}

export async function updateIncomeCategory(
  userId: string,
  id: string,
  category: string,
): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE income_entries SET category = $3
     WHERE id = $1 AND user_id = $2 AND ${NOT_POS_LINKED}`,
    [id, userId, category],
  );
  if ((rowCount ?? 0) > 0) return true;
  await assertNotPosLinked(userId, id);
  return false;
}

export async function updateIncomePaymentMethod(
  userId: string,
  id: string,
  paymentMethod: string,
): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE income_entries SET payment_method = $3
     WHERE id = $1 AND user_id = $2 AND ${NOT_POS_LINKED}`,
    [id, userId, paymentMethod],
  );
  if ((rowCount ?? 0) > 0) return true;
  await assertNotPosLinked(userId, id);
  return false;
}

/**
 * C7 (T10) — แก้จำนวนเงิน/รายละเอียดจากการ์ด Rizq · amount เป็นสตริงทศนิยมที่ตรวจแล้ว (ไม่ผ่าน float)
 * รายการที่ผูกกับบิล POS แก้ไม่ได้ (throw PosLinkedEntryError เหมือนลบ)
 */
export async function updateIncomeAmountNote(
  userId: string,
  id: string,
  amount: string,
  note: string | null,
): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE income_entries SET amount = $3::numeric, note = $4
     WHERE id = $1 AND user_id = $2 AND voided_at IS NULL AND ${NOT_POS_LINKED}`,
    [id, userId, amount, note],
  );
  if ((rowCount ?? 0) > 0) return true;
  await assertNotPosLinked(userId, id);
  return false;
}

// ---- expense --------------------------------------------------------------

export async function createExpense(userId: string, input: ExpenseInput): Promise<Expense> {
  const entryDate = input.entryDate ?? today();
  const category = input.category ?? "expense_misc";
  const isAdvance = input.isAdvance === true;
  const payerName = isAdvance ? (input.payerName ?? null) : null;
  const payerKind = isAdvance ? (input.payerKind ?? "external") : null;
  const paymentMethod = input.paymentMethod ?? "cash";

  if (input.shopCategoryId) {
    const { rows } = await query<ExpenseRow>(
      `WITH selected AS (
         SELECT id, name FROM shop_categories
         WHERE user_id = $1 AND id = $10 AND kind = 'expense' AND NOT archived FOR SHARE
       ), inserted AS (
         INSERT INTO expense_entries (user_id, amount, category, payment_method, note, entry_date, is_advance, payer_name, payer_kind, shop_category_id)
         SELECT $1, $2, $3, $4, $5, $6::date, $7, $8, $9, id FROM selected
         RETURNING *
       )
       SELECT inserted.*, selected.name AS shop_category_name FROM inserted JOIN selected ON inserted.shop_category_id = selected.id`,
      [userId, input.amount.toFixed(2), "expense_misc", paymentMethod, input.note ?? null, entryDate, isAdvance, payerName, payerKind, input.shopCategoryId],
    );
    if (!rows[0]) throw new InactiveShopCategoryError();
    return mapExpense(rows[0]);
  }
  try {
    const { rows } = await query<ExpenseRow>(
      `INSERT INTO expense_entries (user_id, amount, category, payment_method, note, entry_date, is_advance, payer_name, payer_kind)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9)
       RETURNING id, amount, category, payment_method, note, entry_date::text AS entry_date, created_at,
         is_advance, payer_name, payer_kind`,
      [
        userId,
        input.amount.toFixed(2),
        category,
        paymentMethod,
        input.note ?? null,
        entryDate,
        isAdvance,
        payerName,
        payerKind,
      ],
    );
    return mapExpense(rows[0]);
  } catch (err) {
    if (!isUndefinedColumnError(err)) throw err;
  }

  if (isAdvance) {
    try {
      const { rows } = await query<ExpenseRow>(
        `INSERT INTO expense_entries (user_id, amount, category, note, entry_date, is_advance, payer_name)
         VALUES ($1, $2, $3, $4, $5::date, true, $6)
         RETURNING id, amount, category, note, entry_date::text AS entry_date, created_at,
           is_advance, payer_name`,
        [userId, input.amount.toFixed(2), category, input.note ?? null, entryDate, payerName],
      );
      return mapExpense(rows[0]);
    } catch (err) {
      if (!isUndefinedColumnError(err)) throw err;
    }
  }

  const { rows } = await query<ExpenseRow>(
    `INSERT INTO expense_entries (user_id, amount, category, note, entry_date)
     VALUES ($1, $2, $3, $4, $5::date)
     RETURNING id, amount, category, note, entry_date::text AS entry_date, created_at`,
    [userId, input.amount.toFixed(2), category, input.note ?? null, entryDate],
  );
  return mapExpense(rows[0]);
}

export async function listExpenseByDate(userId: string, date: string): Promise<Expense[]> {
  const { rows } = await query<ExpenseRow>(
    `SELECT entry.id, amount, category, payment_method, note, shop_category_id, custom.name AS shop_category_name, entry_date::text AS entry_date, created_at
     FROM expense_entries entry LEFT JOIN shop_categories custom ON custom.id = entry.shop_category_id AND custom.user_id = entry.user_id
     WHERE entry.user_id = $1 AND entry_date = $2
     ORDER BY created_at DESC`,
    [userId, date],
  );
  return rows.map(mapExpense);
}

export async function listExpenseInPeriod(
  userId: string,
  start: string,
  end: string,
): Promise<Expense[]> {
  const { rows } = await query<ExpenseRow>(
    `SELECT entry.id, amount, category, payment_method, note, shop_category_id, custom.name AS shop_category_name, entry_date::text AS entry_date, created_at
     FROM expense_entries entry LEFT JOIN shop_categories custom ON custom.id = entry.shop_category_id AND custom.user_id = entry.user_id
     WHERE entry.user_id = $1 AND entry_date >= $2 AND entry_date <= $3
     ORDER BY entry_date DESC, created_at DESC`,
    [userId, start, end],
  );
  return rows.map(mapExpense);
}

export async function deleteExpense(userId: string, id: string): Promise<boolean> {
  const { rows } = await query<DeletedEntryRow>(
    `DELETE FROM expense_entries WHERE id = $1 AND user_id = $2
     RETURNING ${DELETED_ENTRY_COLS}`,
    [id, userId],
  );
  if (!rows[0]) return false;
  await auditEntryChange(userId, "entry_deleted", { entryId: id, kind: "expense", ...mapDeleted(rows[0]) });
  return true;
}

/** C7 (T10) — ดู updateIncomeAmountNote */
export async function updateExpenseAmountNote(
  userId: string,
  id: string,
  amount: string,
  note: string | null,
): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE expense_entries SET amount = $3::numeric, note = $4
     WHERE id = $1 AND user_id = $2`,
    [id, userId, amount, note],
  );
  return (rowCount ?? 0) > 0;
}

export async function updateExpenseCategory(
  userId: string,
  id: string,
  category: string,
): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE expense_entries SET category = $3
     WHERE id = $1 AND user_id = $2`,
    [id, userId, category],
  );
  return (rowCount ?? 0) > 0;
}

export async function updateExpensePaymentMethod(
  userId: string,
  id: string,
  paymentMethod: string,
): Promise<boolean> {
  const { rowCount } = await query(
    `UPDATE expense_entries SET payment_method = $3
     WHERE id = $1 AND user_id = $2`,
    [id, userId, paymentMethod],
  );
  return (rowCount ?? 0) > 0;
}

// ---- money transfers (shop cash↔transfer) ------------------------------------

type TransferRow = {
  id: string;
  amount: string;
  direction: string;
  note: string | null;
  entry_date: string;
  created_at: Date | string;
};

function mapTransfer(r: TransferRow): MoneyTransfer {
  return {
    id: r.id,
    amount: r.amount,
    direction: r.direction as MoneyTransfer["direction"],
    note: r.note,
    entryDate: r.entry_date,
    createdAt: toIso(r.created_at),
  };
}

export async function createTransfer(userId: string, input: TransferInput): Promise<MoneyTransfer> {
  const entryDate = input.entryDate ?? today();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const { rows } = await client.query<TransferRow>(
      `INSERT INTO money_transfers (user_id, amount, direction, note, entry_date)
       VALUES ($1, $2, $3, $4, $5::date)
       RETURNING id, amount, direction, note, entry_date::text AS entry_date, created_at`,
      [userId, input.amount.toFixed(2), input.direction, input.note ?? null, entryDate],
    );

    const transfer = mapTransfer(rows[0]!);

    await postTransferJournal(client, {
      id: transfer.id,
      userId,
      amount: transfer.amount,
      direction: transfer.direction,
      entryDate: transfer.entryDate,
    });

    await client.query("COMMIT");
    return transfer;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteTransfer(userId: string, id: string): Promise<boolean> {
  const { rowCount } = await query(`DELETE FROM money_transfers WHERE id = $1 AND user_id = $2`, [
    id,
    userId,
  ]);
  return (rowCount ?? 0) > 0;
}

export async function listTransfersInPeriod(
  userId: string,
  start: string,
  end: string,
): Promise<MoneyTransfer[]> {
  const { rows } = await query<TransferRow>(
    `SELECT id, amount, direction, note, entry_date::text AS entry_date, created_at
     FROM money_transfers
     WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3
     ORDER BY entry_date DESC, created_at DESC`,
    [userId, start, end],
  );
  return rows.map(mapTransfer);
}

function balanceQuery<T extends Record<string, unknown>>(
  client: PoolClient | undefined,
  text: string,
  params: unknown[],
) {
  return client ? client.query<T>(text, params as never[]) : query<T>(text, params);
}

/** All-time transfer totals by direction — for cash/transfer on-hand balance. */
export async function allTimeTransfersByDirection(
  userId: string,
  client?: PoolClient,
): Promise<{ cashToTransfer: string; transferToCash: string }> {
  const { rows } = await balanceQuery<{ cash_to_transfer: string; transfer_to_cash: string }>(
    client,
    `SELECT
       COALESCE(SUM(CASE WHEN direction = 'cash_to_transfer' THEN amount ELSE 0 END), 0)::text AS cash_to_transfer,
       COALESCE(SUM(CASE WHEN direction = 'transfer_to_cash' THEN amount ELSE 0 END), 0)::text AS transfer_to_cash
     FROM money_transfers
     WHERE user_id = $1`,
    [userId],
  );
  const r = rows[0];
  return { cashToTransfer: r.cash_to_transfer, transferToCash: r.transfer_to_cash };
}

export async function allTimeSummary(userId: string): Promise<AllTimeSummary> {
  const { rows } = await query<{
    income: string;
    expense: string;
    income_count: string;
    expense_count: string;
  }>(
    `SELECT
       COALESCE((SELECT SUM(amount) FROM income_entries  WHERE user_id = $1 AND voided_at IS NULL), 0)::text AS income,
       COALESCE((SELECT SUM(amount) FROM expense_entries WHERE user_id = $1), 0)::text AS expense,
       (SELECT COUNT(*) FROM income_entries  WHERE user_id = $1 AND voided_at IS NULL)::text AS income_count,
       (SELECT COUNT(*) FROM expense_entries WHERE user_id = $1)::text AS expense_count`,
    [userId],
  );
  const r = rows[0];
  return {
    income: r.income,
    expense: r.expense,
    profit: computeProfit(r.income, r.expense),
    incomeCount: Number(r.income_count),
    expenseCount: Number(r.expense_count),
  };
}

/** Calendar month-to-date (day 1 → today, Asia/Bangkok) — regular shop only. */
export async function monthToDateSummary(userId: string): Promise<AllTimeSummary> {
  const month = currentMonth();
  const { start } = monthRange(month);
  const end = today();
  const { rows } = await query<{
    income: string;
    expense: string;
    income_count: string;
    expense_count: string;
  }>(
    `SELECT
       COALESCE((SELECT SUM(amount) FROM income_entries
                 WHERE user_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date AND voided_at IS NULL), 0)::text AS income,
       COALESCE((SELECT SUM(amount) FROM expense_entries
                 WHERE user_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date), 0)::text AS expense,
       (SELECT COUNT(*) FROM income_entries
        WHERE user_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date AND voided_at IS NULL)::text AS income_count,
       (SELECT COUNT(*) FROM expense_entries
        WHERE user_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date)::text AS expense_count`,
    [userId, start, end],
  );
  const r = rows[0];
  return {
    income: r.income,
    expense: r.expense,
    profit: computeProfit(r.income, r.expense),
    incomeCount: Number(r.income_count),
    expenseCount: Number(r.expense_count),
  };
}

export async function periodSummary(userId: string, period: PeriodKey): Promise<PeriodSummary> {
  const { start, end } = periodRange(period);
  return { period, ...(await rangeSummary(userId, start, end)) };
}

/** S9 (T14) — ยอดรวมของช่วงวันที่ใด ๆ · periodSummary (Rizq/API) ใช้ตัวเดียวกัน ตัวเลขจึงตรงกันทุกหน้า */
export async function rangeSummary(
  userId: string,
  start: string,
  end: string,
): Promise<Omit<PeriodSummary, "period">> {
  const { rows } = await query<{
    income: string;
    expense: string;
    income_count: string;
    expense_count: string;
  }>(
    `SELECT
       COALESCE((SELECT SUM(amount) FROM income_entries
                 WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3 AND voided_at IS NULL), 0)::text AS income,
       COALESCE((SELECT SUM(amount) FROM expense_entries
                 WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3), 0)::text AS expense,
       (SELECT COUNT(*) FROM income_entries
        WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3 AND voided_at IS NULL)::text AS income_count,
       (SELECT COUNT(*) FROM expense_entries
        WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3)::text AS expense_count`,
    [userId, start, end],
  );
  const r = rows[0];
  return {
    start,
    end,
    income: r.income,
    expense: r.expense,
    profit: computeProfit(r.income, r.expense),
    incomeCount: Number(r.income_count),
    expenseCount: Number(r.expense_count),
  };
}

function mapBreakdownRows(
  rows: { category: string; amount: string; count: string; label?: string }[],
): CategoryBreakdownItem[] {
  return rows
    .map((r) => ({
      category: r.category,
      label: r.label ?? undefined,
      amount: r.amount,
      count: Number(r.count),
    }))
    .filter((r) => r.count > 0 && toCents(r.amount) !== 0)
    .sort((a, b) => toCents(b.amount) - toCents(a.amount));
}

/** Per-category income/expense totals for a date range — regular tables only. */
export async function categoryBreakdown(
  userId: string,
  start: string,
  end: string,
): Promise<CategoryBreakdown> {
  const [incomeRes, expenseRes] = await Promise.all([
    query<{ category: string; amount: string; count: string }>(
      `SELECT COALESCE(entry.shop_category_id::text, entry.category) AS category, custom.name AS label,
              COALESCE(SUM(amount), 0)::text AS amount,
              COUNT(*)::text AS count
       FROM income_entries entry LEFT JOIN shop_categories custom ON custom.id = entry.shop_category_id AND custom.user_id = entry.user_id
       WHERE entry.user_id = $1 AND entry_date >= $2 AND entry_date <= $3 AND voided_at IS NULL
       GROUP BY 1, 2`,
      [userId, start, end],
    ),
    query<{ category: string; amount: string; count: string }>(
      `SELECT COALESCE(entry.shop_category_id::text, entry.category) AS category, custom.name AS label,
              COALESCE(SUM(amount), 0)::text AS amount,
              COUNT(*)::text AS count
       FROM expense_entries entry LEFT JOIN shop_categories custom ON custom.id = entry.shop_category_id AND custom.user_id = entry.user_id
       WHERE entry.user_id = $1 AND entry_date >= $2 AND entry_date <= $3
       GROUP BY 1, 2`,
      [userId, start, end],
    ),
  ]);

  return {
    start,
    end,
    income: mapBreakdownRows(incomeRes.rows),
    expense: mapBreakdownRows(expenseRes.rows),
  };
}

/** Cash vs transfer income totals for a date range — regular shop only. */
export async function periodIncomeByCashTransfer(
  userId: string,
  start: string,
  end: string,
): Promise<{ cashIncome: string; transferIncome: string }> {
  const { rows } = await query<{ cash_income: string; transfer_income: string }>(
    `SELECT
       COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0)::text AS cash_income,
       COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN amount ELSE 0 END), 0)::text AS transfer_income
     FROM income_entries
     WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3 AND voided_at IS NULL`,
    [userId, start, end],
  );
  const r = rows[0];
  return { cashIncome: r.cash_income, transferIncome: r.transfer_income };
}

/** All-time cash vs transfer income — regular shop only. */
export async function allTimeIncomeByCashTransfer(
  userId: string,
  client?: PoolClient,
): Promise<{ cashIncome: string; transferIncome: string }> {
  const { rows } = await balanceQuery<{ cash_income: string; transfer_income: string }>(
    client,
    `SELECT
       COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0)::text AS cash_income,
       COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN amount ELSE 0 END), 0)::text AS transfer_income
     FROM income_entries
     WHERE user_id = $1 AND voided_at IS NULL`,
    [userId],
  );
  const r = rows[0];
  return { cashIncome: r.cash_income, transferIncome: r.transfer_income };
}

/** Cash vs transfer expense totals for a date range — regular shop only. */
export async function periodExpenseByCashTransfer(
  userId: string,
  start: string,
  end: string,
): Promise<{ cashExpense: string; transferExpense: string }> {
  const { rows } = await query<{ cash_expense: string; transfer_expense: string }>(
    `SELECT
       COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0)::text AS cash_expense,
       COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN amount ELSE 0 END), 0)::text AS transfer_expense
     FROM expense_entries
     WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3`,
    [userId, start, end],
  );
  const r = rows[0];
  return { cashExpense: r.cash_expense, transferExpense: r.transfer_expense };
}

/** All-time cash vs transfer expense — EXCLUDING advance (paid by others, not shop cash). */
export async function allTimeExpenseByCashTransfer(
  userId: string,
  client?: PoolClient,
): Promise<{ cashExpense: string; transferExpense: string }> {
  const { rows } = await balanceQuery<{ cash_expense: string; transfer_expense: string }>(
    client,
    `SELECT
       COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN amount ELSE 0 END), 0)::text AS cash_expense,
       COALESCE(SUM(CASE WHEN payment_method = 'transfer' THEN amount ELSE 0 END), 0)::text AS transfer_expense
     FROM expense_entries
     WHERE user_id = $1
       AND (is_advance = false OR is_advance IS NULL)`,
    [userId],
  );
  const r = rows[0];
  return { cashExpense: r.cash_expense, transferExpense: r.transfer_expense };
}

/** Fixed vs variable expense totals for a date range — derived from category via isFixed(). */
export async function periodExpenseByFixedVariable(
  userId: string,
  start: string,
  end: string,
): Promise<{ fixedExpense: string; variableExpense: string; hasRentOrWage: boolean }> {
  const { rows } = await query<{ amount: string; category: string }>(
    `SELECT amount, category FROM expense_entries
     WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3`,
    [userId, start, end],
  );
  let fixedCents = 0;
  let variableCents = 0;
  for (const row of rows) {
    const cents = toCents(row.amount);
    if (isFixed(row.category)) fixedCents += cents;
    else variableCents += cents;
  }
  return {
    fixedExpense: centsToDecimalString(fixedCents),
    variableExpense: centsToDecimalString(variableCents),
    // S2 (T14) — "อุปกรณ์" ก็นับเป็นคงที่ ซื้อเทปม้วนเดียวต้องไม่ทำให้คำเตือนค่าเช่า/ค่าแรงหาย
    hasRentOrWage: rows.some((row) => row.category === "rent" || row.category === "wage"),
  };
}

/** Per-day income/expense/profit for a date range — missing days filled with zero. */
export async function dailyProfitSeries(
  userId: string,
  start: string,
  end: string,
): Promise<DailyProfitPoint[]> {
  const { rows } = await query<{ entry_date: string; income: string; expense: string }>(
    `WITH combined AS (
       SELECT entry_date, amount, 'income' AS type FROM income_entries
       WHERE user_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date AND voided_at IS NULL
       UNION ALL
       SELECT entry_date, amount, 'expense' AS type FROM expense_entries
       WHERE user_id = $1 AND entry_date >= $2::date AND entry_date <= $3::date
     )
     SELECT
       to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income,
       COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense
     FROM combined
     GROUP BY entry_date
     ORDER BY entry_date ASC`,
    [userId, start, end],
  );

  const byDate = new Map(rows.map((r) => [r.entry_date, { income: r.income, expense: r.expense }]));
  const series: DailyProfitPoint[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const row = byDate.get(d) ?? { income: "0.00", expense: "0.00" };
    series.push({
      date: d,
      income: row.income,
      expense: row.expense,
      profit: computeProfit(row.income, row.expense),
    });
  }
  return series;
}

export async function dailySummary(userId: string, date: string): Promise<DailySummary> {
  const { rows } = await query<{
    income: string;
    expense: string;
    income_count: string;
    expense_count: string;
  }>(
    `SELECT
       COALESCE((SELECT SUM(amount) FROM income_entries  WHERE user_id = $1 AND entry_date = $2 AND voided_at IS NULL), 0)::text AS income,
       COALESCE((SELECT SUM(amount) FROM expense_entries WHERE user_id = $1 AND entry_date = $2), 0)::text AS expense,
       (SELECT COUNT(*) FROM income_entries  WHERE user_id = $1 AND entry_date = $2 AND voided_at IS NULL)::text AS income_count,
       (SELECT COUNT(*) FROM expense_entries WHERE user_id = $1 AND entry_date = $2)::text AS expense_count`,
    [userId, date],
  );
  const r = rows[0];
  return {
    date,
    income: r.income,
    expense: r.expense,
    profit: computeProfit(r.income, r.expense),
    incomeCount: Number(r.income_count),
    expenseCount: Number(r.expense_count),
  };
}

export async function monthlySummary(userId: string, month: string): Promise<MonthlySummary> {
  const { start, endExclusive } = monthRange(month);
  const { rows } = await query<{ date: string; income: string; expense: string }>(
    `WITH inc AS (
       SELECT entry_date, SUM(amount) AS income FROM income_entries
       WHERE user_id = $1 AND entry_date >= $2 AND entry_date < $3 AND voided_at IS NULL
       GROUP BY entry_date
     ),
     exp AS (
       SELECT entry_date, SUM(amount) AS expense FROM expense_entries
       WHERE user_id = $1 AND entry_date >= $2 AND entry_date < $3
       GROUP BY entry_date
     )
     SELECT
       to_char(COALESCE(inc.entry_date, exp.entry_date), 'YYYY-MM-DD') AS date,
       COALESCE(inc.income, 0)::text  AS income,
       COALESCE(exp.expense, 0)::text AS expense
     FROM inc FULL OUTER JOIN exp ON inc.entry_date = exp.entry_date
     ORDER BY date DESC`,
    [userId, start, endExclusive],
  );

  const days: MonthlyDay[] = rows.map((r) => ({
    date: r.date,
    income: r.income,
    expense: r.expense,
    profit: computeProfit(r.income, r.expense),
  }));

  const income = sumDecimals(...days.map((d) => d.income), 0);
  const expense = sumDecimals(...days.map((d) => d.expense), 0);

  return {
    month,
    income,
    expense,
    profit: computeProfit(income, expense),
    days,
  };
}

/** Recent months with income/expense activity — for month history list. */
export async function monthsWithActivity(
  userId: string,
  limit = 12,
): Promise<MonthActivity[]> {
  const { rows } = await query<{ month: string; income: string; expense: string }>(
    `WITH combined AS (
       SELECT to_char(entry_date, 'YYYY-MM') AS month, amount, 'income' AS type
       FROM income_entries WHERE user_id = $1 AND voided_at IS NULL
       UNION ALL
       SELECT to_char(entry_date, 'YYYY-MM'), amount, 'expense'
       FROM expense_entries WHERE user_id = $1
     )
     SELECT
       month,
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income,
       COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense
     FROM combined
     GROUP BY month
     ORDER BY month DESC
     LIMIT $2`,
    [userId, limit],
  );

  return rows.map((r) => ({
    month: r.month,
    income: r.income,
    expense: r.expense,
    profit: computeProfit(r.income, r.expense),
  }));
}

/** Per-month income/expense for a calendar year — zero-filled Jan through current month (or Dec for past years). */
export async function yearMonthlySeries(
  userId: string,
  year?: number,
): Promise<MonthlyProfitPoint[]> {
  const calendarYear = Number(today().slice(0, 4));
  const y = year ?? calendarYear;
  const yearStr = String(y);

  const { rows } = await query<{ month: string; income: string; expense: string }>(
    `WITH combined AS (
       SELECT to_char(entry_date, 'YYYY-MM') AS month, amount, 'income' AS type
       FROM income_entries
       WHERE user_id = $1 AND to_char(entry_date, 'YYYY') = $2 AND voided_at IS NULL
       UNION ALL
       SELECT to_char(entry_date, 'YYYY-MM'), amount, 'expense'
       FROM expense_entries
       WHERE user_id = $1 AND to_char(entry_date, 'YYYY') = $2
     )
     SELECT
       month,
       COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income,
       COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense
     FROM combined
     GROUP BY month
     ORDER BY month ASC`,
    [userId, yearStr],
  );

  const byMonth = new Map(rows.map((r) => [r.month, { income: r.income, expense: r.expense }]));
  const endMonth = y === calendarYear ? currentMonth() : `${y}-12`;

  const series: MonthlyProfitPoint[] = [];
  for (let m = `${y}-01`; m <= endMonth; m = addMonths(m, 1)) {
    const row = byMonth.get(m) ?? { income: "0.00", expense: "0.00" };
    series.push({
      month: m,
      income: row.income,
      expense: row.expense,
      profit: computeProfit(row.income, row.expense),
    });
  }
  return series;
}
