import bcrypt from "bcryptjs";
import type { NextRequest } from "next/server";
import { pool } from "@/lib/db";
import { writeAudit } from "@/lib/pos-owner-alerts";
import { CASHIER_COOKIE, verifyCashierToken } from "@/lib/pos-cashier";

/**
 * A9 (T13 · demo-1226) — PIN คนขายต่อพนักงาน
 * PIN 4–6 หลัก เก็บเฉพาะ bcrypt · ผิดครบ 5 ครั้งล็อกคนนั้น 5 นาที (นับใน DB ข้ามเครื่องได้)
 */

export const CASHIER_PIN_RE = /^\d{4,6}$/;
const MAX_FAILED = 5;
const LOCK_MINUTES = 5;

// มิลลิวินาที (ไม่ใช่วินาที) — ตั้ง PIN ใหม่ภายในวินาทีเดียวกันก็ยังได้เวอร์ชันใหม่ → คุกกี้เก่าใช้ไม่ได้
const epoch = (v: Date | string) => new Date(v).getTime();

export type CashierOption = { id: string; name: string; nickname: string | null; hasPin: boolean };
export type CurrentCashier = { employeeId: string; name: string };

export async function listCashiers(userId: string): Promise<CashierOption[]> {
  const { rows } = await pool.query<{ id: string; name: string; nickname: string | null; has_pin: boolean }>(
    `SELECT id, name, nickname, (pos_pin_hash IS NOT NULL) AS has_pin
     FROM employees WHERE user_id = $1 AND status = 'active'
     ORDER BY (pos_pin_hash IS NULL), name`,
    [userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, nickname: r.nickname, hasPin: r.has_pin }));
}

export async function getCashierSettings(userId: string): Promise<{ requireCashierPin: boolean; discountAlertPct: string | null }> {
  const { rows } = await pool.query<{ require_cashier_pin: boolean; discount_alert_pct: string | null }>(
    `SELECT require_cashier_pin, discount_alert_pct::text AS discount_alert_pct FROM pos_shop_settings WHERE user_id = $1`,
    [userId],
  );
  return {
    requireCashierPin: rows[0]?.require_cashier_pin === true,
    // ไม่มีแถว settings = ค่าเริ่มต้นของคอลัมน์ (20)
    discountAlertPct: rows[0] ? rows[0].discount_alert_pct : "20.00",
  };
}

/** undefined = ไม่แตะ · discountAlertPct null = ปิดการแจ้ง */
export async function updateCashierSettings(
  userId: string,
  input: { requireCashierPin?: boolean; discountAlertPct?: string | null },
): Promise<void> {
  await pool.query(`INSERT INTO pos_shop_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [userId]);
  await pool.query(
    `UPDATE pos_shop_settings SET
       require_cashier_pin = CASE WHEN $2 THEN $3 ELSE require_cashier_pin END,
       discount_alert_pct  = CASE WHEN $4 THEN $5::numeric ELSE discount_alert_pct END,
       updated_at = now()
     WHERE user_id = $1`,
    [
      userId,
      input.requireCashierPin !== undefined, input.requireCashierPin ?? false,
      input.discountAlertPct !== undefined, input.discountAlertPct ?? null,
    ],
  );
}

export class EmployeeNotFoundError extends Error {
  constructor() {
    super("employee_not_found");
    this.name = "EmployeeNotFoundError";
  }
}

/** ตั้ง/เปลี่ยน/ลบ PIN (null = ลบ) — เปลี่ยนเวลา → คุกกี้คนขายใบเก่าของคนนี้ใช้ไม่ได้ */
export async function setEmployeePin(userId: string, employeeId: string, pin: string | null): Promise<void> {
  const hash = pin == null ? null : await bcrypt.hash(pin, 10);
  const { rows } = await pool.query<{ name: string }>(
    `UPDATE employees SET
       pos_pin_hash = $3::varchar,
       pos_pin_updated_at = CASE WHEN $3::varchar IS NULL THEN NULL ELSE now() END,
       pos_pin_failed_attempts = 0, pos_pin_locked_until = NULL,
       updated_at = now()
     WHERE id = $2 AND user_id = $1
     RETURNING name`,
    [userId, employeeId, hash],
  );
  if (!rows[0]) throw new EmployeeNotFoundError();
  await writeAudit(userId, pin == null ? "cashier_pin_cleared" : "cashier_pin_set", { employeeName: rows[0].name }, { kind: "owner", employeeId });
}

export type CashierVerify =
  | { ok: true; employeeId: string; name: string; version: number }
  | { ok: false; reason: "not_found" | "not_set" | "locked" | "invalid"; retryAfterSeconds?: number };

export async function verifyEmployeePin(userId: string, employeeId: string, pin: string): Promise<CashierVerify> {
  const { rows } = await pool.query<{
    name: string; status: string; pos_pin_hash: string | null; pos_pin_updated_at: Date | string | null; pos_pin_locked_until: Date | string | null;
  }>(
    `SELECT name, status, pos_pin_hash, pos_pin_updated_at, pos_pin_locked_until
     FROM employees WHERE id = $2 AND user_id = $1`,
    [userId, employeeId],
  );
  const e = rows[0];
  if (!e || e.status !== "active") return { ok: false, reason: "not_found" };
  if (!e.pos_pin_hash || !e.pos_pin_updated_at) return { ok: false, reason: "not_set" };
  const lockedUntil = e.pos_pin_locked_until ? new Date(e.pos_pin_locked_until).getTime() : 0;
  if (lockedUntil > Date.now()) {
    return { ok: false, reason: "locked", retryAfterSeconds: Math.ceil((lockedUntil - Date.now()) / 1000) };
  }
  // รูปแบบผิดก็นับเป็นการเดา 1 ครั้ง
  const matched = CASHIER_PIN_RE.test(pin) && (await bcrypt.compare(pin, e.pos_pin_hash));
  if (matched) {
    await pool.query(
      `UPDATE employees SET pos_pin_failed_attempts = 0, pos_pin_locked_until = NULL WHERE id = $1`,
      [employeeId],
    );
    return { ok: true, employeeId, name: e.name, version: epoch(e.pos_pin_updated_at) };
  }
  const { rows: upd } = await pool.query<{ locked_until: Date | string | null }>(
    `UPDATE employees SET
       pos_pin_failed_attempts = pos_pin_failed_attempts + 1,
       pos_pin_locked_until = CASE WHEN pos_pin_failed_attempts + 1 >= $2
                                   THEN now() + ($3 || ' minutes')::interval
                                   ELSE pos_pin_locked_until END
     WHERE id = $1
     RETURNING pos_pin_locked_until AS locked_until`,
    [employeeId, MAX_FAILED, String(LOCK_MINUTES)],
  );
  await writeAudit(userId, "cashier_pin_failed", { employeeName: e.name }, { kind: "staff", employeeId }).catch((err) =>
    console.error("[cashier] audit failed", err),
  );
  const until = upd[0]?.locked_until ? new Date(upd[0].locked_until).getTime() : 0;
  if (until > Date.now()) return { ok: false, reason: "locked", retryAfterSeconds: Math.ceil((until - Date.now()) / 1000) };
  return { ok: false, reason: "invalid" };
}

/** คนขายของเครื่องนี้ — คุกกี้ต้องเป็นของร้านนี้ · พนักงานยัง active · PIN เวอร์ชันเดิม */
export async function resolveCashier(req: NextRequest, userId: string): Promise<CurrentCashier | null> {
  const tok = await verifyCashierToken(req.cookies.get(CASHIER_COOKIE)?.value);
  if (!tok || tok.userId !== userId) return null;
  const { rows } = await pool.query<{ name: string; pos_pin_updated_at: Date | string | null }>(
    `SELECT name, pos_pin_updated_at FROM employees
     WHERE id = $2 AND user_id = $1 AND status = 'active' AND pos_pin_hash IS NOT NULL`,
    [userId, tok.employeeId],
  );
  const e = rows[0];
  if (!e || !e.pos_pin_updated_at || epoch(e.pos_pin_updated_at) !== tok.version) return null;
  return { employeeId: tok.employeeId, name: e.name };
}

/**
 * ด่านก่อนปิดบิล — ร้านเปิด "บังคับใส่ PIN คนขาย" แต่ยังไม่มีคนขาย → 'required'
 * ไม่บังคับ → คืนคนขาย (ถ้ามี) หรือ null
 */
export async function cashierForBill(
  req: NextRequest,
  userId: string,
): Promise<{ cashier: CurrentCashier | null; blocked: boolean }> {
  const [cashier, settings] = await Promise.all([resolveCashier(req, userId), getCashierSettings(userId)]);
  return { cashier, blocked: settings.requireCashierPin && !cashier };
}
