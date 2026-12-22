import { pool } from "@/lib/db";
import { centsToDecimalString, formatMoney, toCents } from "@/lib/money";
import { pushStaff } from "@/lib/pos-push-queries";
import { createNote } from "@/lib/store-note-queries";

/**
 * A10 (T13 · demo-1226) — บันทึกและแจ้งเจ้าของ
 *
 * ช่องทางเดียวกับการยกเลิกบิล (A1 · pos-void-notify): hr_audit_logs + สมุดร้าน (owner_manager) + push เครื่องผู้จัดการ
 * เรียกหลัง COMMIT เท่านั้น — การแจ้งล้มต้องไม่ทำให้บิล/การปิดเงินสดพัง แต่ห้ามเงียบ: log ทุกช่องทางที่ล้ม
 */

export type AuditActor = { kind: "owner" | "staff"; employeeId?: string | null };

/** บันทึกถาวร — ห้ามใส่ PIN/hash/token ลง detail */
export async function writeAudit(
  userId: string,
  action: string,
  detail: Record<string, unknown>,
  actor: AuditActor = { kind: "owner" },
): Promise<void> {
  await pool.query(
    `INSERT INTO hr_audit_logs (user_id, actor, employee_id, action, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, actor.kind, actor.employeeId ?? null, action, JSON.stringify(detail)],
  );
}

async function fanOut(
  tag: string,
  jobs: { name: string; run: () => Promise<unknown> }[],
): Promise<void> {
  const results = await Promise.allSettled(jobs.map((j) => j.run()));
  results.forEach((r, i) => {
    if (r.status === "rejected") console.error(`[owner-alert] ${tag} ${jobs[i].name} failed`, r.reason);
  });
}

/** ปิดเงินสดแล้วเงินขาด (difference < 0) — audit 'cash_check_completed' มีแล้วใน transaction ปิดเงินสด */
export async function notifyCashShortage(
  userId: string,
  info: { businessDate: string; difference: string; reason: string | null; countedBy: string },
): Promise<void> {
  if (toCents(info.difference) >= 0) return;
  const short = formatMoney(centsToDecimalString(Math.abs(toCents(info.difference))));
  const title = `เงินสดขาด ${short} · ${info.businessDate}`;
  const body = `ผู้นับ: ${info.countedBy}\nเหตุผล: ${info.reason ?? "-"}`;
  await fanOut("cash_shortage", [
    {
      name: "store_note",
      run: () => createNote(userId, { title, body, type: "problem", priority: "urgent", visibility: "owner_manager", source: "manager" }),
    },
    {
      name: "push",
      run: () => pushStaff(userId, { title: `💸 ${title}`, body: `${info.countedBy} · ${info.reason ?? "-"}`, tag: `cash-short-${info.businessDate}` }, { managerOnly: true, path: "/cash" }),
    },
  ]);
}

export type DiscountCheck = {
  billNo: string;
  gross: string;
  total: string;
  discount: string;
  pct: string;
  thresholdPct: string;
  cashierName: string | null;
};

/**
 * ส่วนลดเกินเกณฑ์ — เทียบราคาป้าย (Σ COALESCE(list_unit_price, unit_sell_price) × qty) กับยอดที่จ่ายจริง
 * ครอบทุกแหล่ง: แคมเปญ คอมโบ หุ้นส่วน บัตรกำนัล · คืน null = ไม่เกินเกณฑ์/ปิดการแจ้ง
 */
export async function checkDiscountOverLimit(userId: string, billId: string): Promise<DiscountCheck | null> {
  const { rows } = await pool.query<{
    bill_no: string; total: string; gross: string; threshold: string | null; cashier_name: string | null;
  }>(
    `SELECT b.bill_no, b.total_amount::text AS total, b.cashier_name,
            COALESCE((SELECT SUM(ROUND(COALESCE(i.list_unit_price, i.unit_sell_price) * i.quantity, 2))
                      FROM pos_bill_items i WHERE i.bill_id = b.id), 0)::text AS gross,
            (SELECT s.discount_alert_pct::text FROM pos_shop_settings s WHERE s.user_id = b.user_id) AS threshold
     FROM pos_bills b WHERE b.id = $1 AND b.user_id = $2 AND b.status = 'paid'`,
    [billId, userId],
  );
  const r = rows[0];
  if (!r || r.threshold == null) return null;
  const grossCents = toCents(r.gross);
  const discountCents = grossCents - toCents(r.total);
  if (grossCents <= 0 || discountCents <= 0) return null;
  // เทียบด้วยจำนวนเต็ม: discount × 100 > threshold × gross (threshold ทศนิยม 2 ตำแหน่ง → ×100 อีกชั้น)
  if (discountCents * 10000 <= toCents(r.threshold) * grossCents) return null;
  const tenths = Math.round((discountCents * 1000) / grossCents);
  return {
    billNo: r.bill_no,
    gross: r.gross,
    total: r.total,
    discount: centsToDecimalString(discountCents),
    pct: `${Math.floor(tenths / 10)}.${tenths % 10}`,
    thresholdPct: r.threshold,
    cashierName: r.cashier_name,
  };
}

export async function notifyDiscountIfOverLimit(userId: string, billId: string): Promise<DiscountCheck | null> {
  const hit = await checkDiscountOverLimit(userId, billId);
  if (!hit) return null;
  const title = `ส่วนลด ${hit.pct}% บิล ${hit.billNo} · ลด ${formatMoney(hit.discount)}`;
  const body = `ราคาป้าย ${formatMoney(hit.gross)} → จ่าย ${formatMoney(hit.total)}\nเกณฑ์แจ้งเตือน ${Number(hit.thresholdPct)}%${hit.cashierName ? `\nคนขาย: ${hit.cashierName}` : ""}`;
  await fanOut("discount", [
    { name: "audit_log", run: () => writeAudit(userId, "pos_discount_over_limit", { billId, ...hit }) },
    {
      name: "store_note",
      run: () => createNote(userId, { title, body, type: "problem", priority: "important", visibility: "owner_manager", source: "manager" }),
    },
    {
      name: "push",
      run: () => pushStaff(userId, { title: `🏷️ ${title}`, body: hit.cashierName ? `คนขาย: ${hit.cashierName}` : `เกณฑ์ ${Number(hit.thresholdPct)}%`, tag: `pos-discount-${billId}` }, { managerOnly: true, path: "/history" }),
    },
  ]);
  return hit;
}

/** ลบ/แก้รายการในแอปบัญชี — บันทึกถาวรอย่างเดียว (แอปบัญชีมีแต่เจ้าของ ไม่ต้องเด้งแจ้งตัวเอง) */
export async function auditEntryChange(
  userId: string,
  action: "entry_deleted" | "entry_updated",
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    await writeAudit(userId, action, detail);
  } catch (err) {
    console.error(`[owner-alert] ${action} audit failed`, { userId, err });
  }
}
