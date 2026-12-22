import { pool } from "@/lib/db";
import { businessDate } from "@/lib/date";
import { writeAudit } from "@/lib/pos-owner-alerts";
import { getDayCutoffHour } from "@/lib/pos-settings-queries";

/**
 * B1 (T14 · feedback-08) — ปิดออเดอร์หน้าร้านที่จ่ายเงินแล้วแต่ยังค้างคิว
 *
 * แตะเฉพาะ: channel 'pos' · บิลที่ผูกอยู่สถานะ paid · ยังไม่ส่งมอบ/ยกเลิก
 * ไม่แตะ: ออเดอร์ที่ยังไม่จ่าย · ออเดอร์ QR/ออนไลน์/เดลิเวอรี · ออเดอร์ของโต๊ะ · บิล · รายรับ · สต็อก
 *
 * ขอบเขตให้ server ตัดสินจากประเภทร้าน (queue_after_payment):
 *   ร้านขายของ (false)      → ทุกออเดอร์ที่จ่ายแล้ว
 *   ร้านอาหาร/เครื่องดื่ม (true) → เฉพาะที่ค้างจากวันขายก่อน ๆ (ของวันนี้ครัวอาจกำลังทำอยู่)
 */
export type ClosePaidScope = "all" | "before_today";

const TARGET = `o.user_id = $1 AND o.channel = 'pos' AND o.status IN ('accepted', 'cooking', 'ready')
  AND o.table_code IS NULL AND COALESCE(o.order_type, 'pickup') <> 'delivery'
  AND EXISTS (SELECT 1 FROM pos_bills b
              WHERE b.id = o.bill_id AND b.user_id = o.user_id AND b.status = 'paid'
                AND ($2::date IS NULL OR b.entry_date < $2::date))`;

async function resolveScope(userId: string): Promise<{ scope: ClosePaidScope; before: string | null }> {
  const { rows } = await pool.query<{ q: boolean }>(
    `SELECT COALESCE((SELECT queue_after_payment FROM pos_shop_settings WHERE user_id = $1), true) AS q`,
    [userId],
  );
  if (rows[0]?.q === false) return { scope: "all", before: null };
  return { scope: "before_today", before: businessDate(await getDayCutoffHour(userId)) };
}

export async function countPaidOpenOrders(userId: string): Promise<{ count: number; scope: ClosePaidScope }> {
  const { scope, before } = await resolveScope(userId);
  const { rows } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pos_orders o WHERE ${TARGET}`,
    [userId, before],
  );
  return { count: rows[0]?.n ?? 0, scope };
}

export async function closePaidOpenOrders(userId: string): Promise<{ closed: number; scope: ClosePaidScope }> {
  const { scope, before } = await resolveScope(userId);
  const { rows } = await pool.query<{ order_no: string }>(
    `UPDATE pos_orders o SET status = 'completed', updated_at = now() WHERE ${TARGET} RETURNING o.order_no`,
    [userId, before],
  );
  if (rows.length > 0) {
    await writeAudit(userId, "pos_orders_closed_paid", {
      count: rows.length,
      scope,
      orderNos: rows.map((r) => r.order_no).slice(0, 50),
    }).catch((err) => console.error("[close-paid-orders] audit failed", { userId, err }));
  }
  return { closed: rows.length, scope };
}
