import { pool } from "@/lib/db";
import { formatMoney } from "@/lib/money";

/**
 * A10 (T13 · demo-1226) — หน้า "บันทึกย้อนหลัง" ของเจ้าของ (อ่าน hr_audit_logs)
 * important = เรื่องเงิน/สิทธิ์ที่เจ้าของควรเห็น · ที่เหลือ (ปลดล็อกผู้จัดการทุกครั้ง ฯลฯ) ดูได้เมื่อเลือก "ทั้งหมด"
 */

export const IMPORTANT_ACTIONS = [
  "pos_bill_voided",
  "pos_discount_over_limit",
  "cash_check_completed",
  "entry_deleted",
  "entry_updated",
  "manager_pin_failed",
  "manager_pin_changed",
  "cashier_pin_set",
  "cashier_pin_cleared",
  "cashier_pin_failed",
  "stock_model_updated",
] as const;

const LABELS: Record<string, string> = {
  pos_bill_voided: "ยกเลิกบิล POS",
  pos_discount_over_limit: "ส่วนลดเกินเกณฑ์",
  cash_check_completed: "ปิดเงินสด",
  cash_counted: "นับเงินสด",
  entry_deleted: "ลบรายการ",
  entry_updated: "แก้รายการ",
  manager_pin_failed: "ใส่ PIN ผู้จัดการผิด",
  manager_pin_changed: "เปลี่ยน PIN ผู้จัดการ",
  manager_pin_created: "ตั้ง PIN ผู้จัดการ",
  manager_pin_verified: "ปลดล็อกโหมดผู้จัดการ",
  manager_locked: "ล็อกโหมดผู้จัดการ",
  manager_unlock_extended: "ต่อเวลาโหมดผู้จัดการ",
  cashier_pin_set: "ตั้ง PIN คนขาย",
  cashier_pin_cleared: "ลบ PIN คนขาย",
  cashier_pin_failed: "ใส่ PIN คนขายผิด",
  cashier_signed_in: "เข้ากะคนขาย",
  pos_orders_closed_paid: "ปิดออเดอร์ที่จ่ายแล้ว",
  partner_created: "เพิ่มหุ้นส่วน",
  partner_updated: "แก้หุ้นส่วน",
  purchase_received: "รับของเข้า",
  product_stock_counted: "ตรวจนับสินค้า",
  attendance_adjusted: "แก้เวลาเข้างาน",
  stock_model_created: "สร้างรุ่นสินค้า",
  stock_model_updated: "แก้รุ่นสินค้า",
  stock_color_created: "เพิ่มสี",
  stock_color_updated: "แก้สี",
};

export type AuditEntry = {
  id: string;
  at: string;
  action: string;
  label: string;
  summary: string;
  who: string;
  important: boolean;
};

const KIND_TH: Record<string, string> = { income: "รายรับ", expense: "รายจ่าย" };
const money = (v: unknown) => (typeof v === "string" || typeof v === "number" ? formatMoney(String(v)) : "");

function summarize(action: string, d: Record<string, unknown>): string {
  switch (action) {
    case "pos_bill_voided":
      return `บิล ${d.billNo ?? ""} ${money(d.total)} · ${d.reason ?? ""}`;
    case "pos_discount_over_limit":
      return `บิล ${d.billNo ?? ""} ลด ${d.pct ?? ""}% (${money(d.discount)}) · เกณฑ์ ${Number(d.thresholdPct ?? 0)}%${d.cashierName ? ` · ${d.cashierName}` : ""}`;
    case "cash_check_completed": {
      const diff = String(d.difference ?? "0");
      return `วันที่ ${d.businessDate ?? ""} · ควรมี ${money(d.expected)} นับได้ ${money(d.actual)} · ${diff.startsWith("-") ? `ขาด ${money(diff.slice(1))}` : diff === "0.00" ? "ตรง" : `เกิน ${money(diff)}`}`;
    }
    case "entry_deleted":
      return `${KIND_TH[String(d.kind)] ?? ""} ${money(d.amount)} · ${d.note || d.category || ""} · วันที่ ${d.entryDate ?? ""}`;
    case "entry_updated":
      return `${KIND_TH[String(d.kind)] ?? ""} ${money(d.amountBefore)} → ${money(d.amountAfter)}${d.source === "rizq" ? " (Rizq)" : ""}`;
    case "product_stock_counted":
      return `${d.name ?? ""} ${Number(d.before ?? 0)} → ${Number(d.after ?? 0)} ${d.unit ?? ""}`;
    case "purchase_received":
      return `${d.documentNo ?? ""} ${money(d.total)}${d.expenseRecorded === false && Number(d.total) > 0 ? " · ไม่ได้ลงรายจ่าย" : ""}`;
    case "stock_model_updated": {
      const changes = Array.isArray(d.priceChanges) ? (d.priceChanges as { size: string; before: string | null; after: string | null }[]) : [];
      const price = (v: string | null) => (v === null ? "รอราคา" : money(v));
      return [`${d.code ?? ""} ${d.name ?? ""}`, ...changes.map((c) => `${c.size} ${price(c.before)} → ${price(c.after)}`)].join(" · ");
    }
    case "stock_model_created":
    case "stock_color_created":
    case "stock_color_updated":
      return `${d.code ?? ""} ${d.name ?? ""}`;
    case "pos_orders_closed_paid":
      return `${d.count ?? 0} ออเดอร์`;
    case "cashier_pin_set":
    case "cashier_pin_cleared":
    case "cashier_pin_failed":
    case "cashier_signed_in":
      return String(d.employeeName ?? "");
    default:
      return "";
  }
}

export async function listAuditEntries(userId: string, opts: { all?: boolean; limit?: number } = {}): Promise<AuditEntry[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const { rows } = await pool.query<{
    id: string; created_at: Date | string; action: string; actor: string; detail: Record<string, unknown> | null; employee_name: string | null;
  }>(
    `SELECT l.id, l.created_at, l.action, l.actor, l.detail, e.name AS employee_name
     FROM hr_audit_logs l LEFT JOIN employees e ON e.id = l.employee_id
     WHERE l.user_id = $1 ${opts.all ? "" : "AND l.action = ANY($3::text[])"}
     ORDER BY l.created_at DESC
     LIMIT $2`,
    opts.all ? [userId, limit] : [userId, limit, IMPORTANT_ACTIONS as unknown as string[]],
  );
  return rows.map((r) => {
    const d = r.detail ?? {};
    return {
      id: r.id,
      at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      action: r.action,
      label: LABELS[r.action] ?? r.action,
      summary: summarize(r.action, d),
      who: r.employee_name ?? (r.actor === "owner" ? "เจ้าของ/ผู้จัดการ" : "พนักงาน"),
      important: (IMPORTANT_ACTIONS as readonly string[]).includes(r.action),
    };
  });
}
