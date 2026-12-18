import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { query } from "@/lib/db";
import { periodRange, today } from "@/lib/date";

export const profitStaffEnabled = process.env.PROFIT_STAFF_ENABLED === "1";

const digest = (code: string) => createHash("sha256").update(code).digest("hex");

export async function saveStaffAccess(ownerId: string, email: string, branchIds: string[]) {
  const code = randomBytes(24).toString("base64url");
  const { rows } = await query<{ pending: boolean }>(
    `INSERT INTO profit_staff_access (owner_id, email, branch_ids, invite_digest)
     SELECT $1, $2, $3, $4
     WHERE (SELECT count(*) FROM branches WHERE user_id = $1 AND id = ANY($3::uuid[]) AND is_active) = cardinality($3)
       AND NOT EXISTS (SELECT 1 FROM users WHERE id = $1 AND lower(email) = $2)
     ON CONFLICT (owner_id, email) DO UPDATE SET
       branch_ids = EXCLUDED.branch_ids,
       actor_id = CASE WHEN profit_staff_access.revoked_at IS NULL THEN profit_staff_access.actor_id ELSE NULL END,
       invite_digest = CASE WHEN profit_staff_access.actor_id IS NULL OR profit_staff_access.revoked_at IS NOT NULL THEN EXCLUDED.invite_digest ELSE NULL END,
       invite_expires_at = EXCLUDED.invite_expires_at,
       revoked_at = NULL
     RETURNING actor_id IS NULL AS pending`,
    [ownerId, email, branchIds, digest(code)],
  );
  return rows[0] ? { code: rows[0].pending ? code : null } : null;
}

export async function revokeStaffAccess(ownerId: string, id: string) {
  const result = await query(
    `UPDATE profit_staff_access SET revoked_at = now(), invite_digest = NULL WHERE id = $1 AND owner_id = $2 AND revoked_at IS NULL`,
    [id, ownerId],
  );
  return result.rowCount === 1;
}

export async function acceptStaffAccess(actorId: string, code: string) {
  const result = await query(
    `UPDATE profit_staff_access a SET actor_id = u.id, invite_digest = NULL
     FROM users u
     WHERE u.id = $1 AND lower(u.email) = a.email AND u.id <> a.owner_id
       AND a.invite_digest = $2 AND a.invite_expires_at > now()
       AND a.actor_id IS NULL AND a.revoked_at IS NULL`,
    [actorId, digest(code)],
  );
  return result.rowCount === 1;
}

export async function listStaffAccess(ownerId: string) {
  const { rows } = await query<{ id: string; email: string; branch_ids: string[]; accepted: boolean }>(
    `SELECT id, email, branch_ids, actor_id IS NOT NULL AS accepted
     FROM profit_staff_access WHERE owner_id = $1 AND revoked_at IS NULL ORDER BY email`, [ownerId],
  );
  return rows;
}

export async function listStaffBranches(actorId: string) {
  const { rows } = await query<{ id: string; name: string; shop_name: string }>(
    `SELECT DISTINCT b.id, b.name, u.shop_name FROM profit_staff_access a
     JOIN branches b ON b.user_id = a.owner_id AND b.id = ANY(a.branch_ids)
     JOIN users u ON u.id = a.owner_id
     WHERE a.actor_id = $1 AND a.revoked_at IS NULL AND b.is_active ORDER BY u.shop_name, b.name`, [actorId],
  );
  return rows;
}

export async function recordStaffEntry(actorId: string, entry: {
  branchId: string; kind: "income" | "expense"; amount: number;
  paymentMethod: "cash" | "transfer"; category?: string; note?: string; entryDate?: string;
}) {
  const table = entry.kind === "income" ? "income_entries" : "expense_entries";
  const fallback = entry.kind === "income" ? "other_income" : "expense_misc";
  const { rows } = await query<{ id: string }>(
    `WITH permitted AS (
       SELECT a.owner_id, b.id FROM profit_staff_access a
       JOIN branches b ON b.user_id = a.owner_id AND b.id = ANY(a.branch_ids)
       WHERE a.actor_id = $1 AND a.revoked_at IS NULL AND b.id = $2 AND b.is_active
       LIMIT 1 FOR SHARE OF a, b
     )
     INSERT INTO ${table} (user_id, branch_id, recorded_by, amount, payment_method, category, note, entry_date)
     SELECT owner_id, id, $1, $3, $4, $5, $6, $7 FROM permitted RETURNING id`,
    [actorId, entry.branchId, entry.amount.toFixed(2), entry.paymentMethod, entry.category ?? fallback,
      entry.note ?? null, entry.entryDate ?? today()],
  );
  return rows[0] ?? null;
}

export async function listStaffEntries(actorId: string) {
  const { rows } = await query<{ id: string; kind: string; amount: string; note: string | null; entry_date: string; branch: string }>(
    `WITH permitted AS (
       SELECT DISTINCT b.id, b.user_id, b.name FROM profit_staff_access a
       JOIN branches b ON b.user_id = a.owner_id AND b.id = ANY(a.branch_ids)
       WHERE a.actor_id = $1 AND a.revoked_at IS NULL AND b.is_active
     )
     SELECT * FROM (
       SELECT e.id, 'income' AS kind, e.amount, e.note, e.entry_date, b.name AS branch
       FROM income_entries e JOIN permitted b ON b.id = e.branch_id AND b.user_id = e.user_id
       WHERE e.recorded_by = $1 AND e.voided_at IS NULL
       UNION ALL
       SELECT e.id, 'expense', e.amount, e.note, e.entry_date, b.name
       FROM expense_entries e JOIN permitted b ON b.id = e.branch_id AND b.user_id = e.user_id
       WHERE e.recorded_by = $1
     ) entries ORDER BY entry_date DESC, id LIMIT 30`, [actorId],
  );
  return rows;
}

export async function ownerBranchMonth(ownerId: string) {
  const { start, end } = periodRange("month");
  const { rows } = await query<{ id: string; name: string; income: string; expense: string }>(
    `WITH income AS (
       SELECT branch_id, SUM(amount) AS amount FROM income_entries
       WHERE user_id = $1 AND branch_id IS NOT NULL AND entry_date BETWEEN $2 AND $3 AND voided_at IS NULL GROUP BY branch_id
     ), expense AS (
       SELECT branch_id, SUM(amount) AS amount FROM expense_entries
       WHERE user_id = $1 AND branch_id IS NOT NULL AND entry_date BETWEEN $2 AND $3 GROUP BY branch_id
     ) SELECT b.id, b.name, COALESCE(i.amount, 0) AS income, COALESCE(e.amount, 0) AS expense
     FROM branches b LEFT JOIN income i ON i.branch_id = b.id LEFT JOIN expense e ON e.branch_id = b.id
     WHERE b.user_id = $1 ORDER BY b.sort_order, b.name`, [ownerId, start, end],
  );
  return rows;
}

export async function ownerBranchEntries(ownerId: string, branchId: string) {
  const { start, end } = periodRange("month");
  const { rows } = await query<{ id: string; kind: string; amount: string; note: string | null; entry_date: string }>(
    `SELECT * FROM (
       SELECT id, 'income' AS kind, amount, note, entry_date FROM income_entries
       WHERE user_id = $1 AND branch_id = $2 AND entry_date BETWEEN $3 AND $4 AND voided_at IS NULL
       UNION ALL
       SELECT id, 'expense', amount, note, entry_date FROM expense_entries
       WHERE user_id = $1 AND branch_id = $2 AND entry_date BETWEEN $3 AND $4
     ) entries ORDER BY entry_date DESC, id LIMIT 50`, [ownerId, branchId, start, end],
  );
  return rows;
}
