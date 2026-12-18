import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { lockShopUser } from "@/lib/shop-profit-withdrawal-queries";

export const tableRoundsEnabled = () => process.env.POS_TABLE_ROUNDS === "1";

export class PosTableRoundError extends Error {
  constructor(public readonly code: "table_round_closed" | "table_round_changed" | "table_round_pending" | "table_round_checkout_required" | "table_round_legacy_orders" | "table_round_unpaid") {
    super(code);
  }
}

export async function openTableRound(
  userId: string,
  tableId: string,
  details?: { guestCount: number; customerName?: string },
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockShopUser(client, userId);
    const outstanding = await client.query(
      `SELECT 1 FROM pos_orders o JOIN pos_tables t ON t.user_id = o.user_id AND t.code = o.table_code
       WHERE t.id = $2 AND t.user_id = $1 AND o.table_round_id IS NULL AND o.bill_id IS NULL
         AND o.status NOT IN ('cancelled', 'completed') AND o.order_type = 'dine_in' LIMIT 1`,
      [userId, tableId],
    );
    if (outstanding.rowCount) throw new PosTableRoundError("table_round_legacy_orders");
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO pos_table_rounds (user_id, table_id, guest_count, customer_name)
       SELECT user_id, id, $3, $4 FROM pos_tables WHERE user_id = $1 AND id = $2 AND is_active
       ON CONFLICT (table_id) WHERE closed_at IS NULL DO UPDATE SET table_id = EXCLUDED.table_id
       RETURNING id`,
      [userId, tableId, details?.guestCount ?? null, details?.customerName ?? null],
    );
    await client.query("COMMIT");
    return rows[0]?.id ?? null;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function findTableRound(userId: string, tableCode: string, db: Pick<PoolClient, "query"> = pool) {
  const { rows } = await db.query<{ id: string | null }>(
    `SELECT CASE WHEN r.closed_at IS NULL THEN r.id ELSE NULL END AS id
     FROM pos_tables t JOIN pos_table_rounds r ON r.table_id = t.id AND r.user_id = t.user_id
     WHERE t.user_id = $1 AND upper(t.code) = upper($2) AND t.is_active
     ORDER BY r.closed_at NULLS FIRST LIMIT 1`, [userId, tableCode],
  );
  return rows[0];
}

export async function lockOpenRound(client: PoolClient, userId: string, roundId: string, tableCode?: string) {
  const { rows } = await client.query<{ id: string }>(
    `SELECT r.id FROM pos_table_rounds r JOIN pos_tables t ON t.id = r.table_id AND t.user_id = r.user_id
     WHERE r.user_id = $1 AND r.id = $2 AND r.closed_at IS NULL
       AND ($3::text IS NULL OR (upper(t.code) = upper($3) AND t.is_active))
     FOR UPDATE OF r`,
    [userId, roundId, tableCode ?? null],
  );
  if (!rows[0]) throw new PosTableRoundError("table_round_closed");
}

export async function listTableRounds(userId: string) {
  const { rows } = await pool.query<{
    id: string; code: string; label: string; roundId: string | null; billRequested: boolean;
    guestCount: number | null; customerName: string | null;
    orders: {
      id: string; orderNo: string; status: string; total: string;
      billId: string | null; billNo: string | null; billStatus: string | null; paymentMethod: string | null;
      items: { productName: string; quantity: string; lineTotal: string; note: string | null; modifiers: { modifierName: string }[] }[];
    }[];
  }>(
    `SELECT t.id, t.code, t.label, r.id AS "roundId", (r.bill_requested_at IS NOT NULL) AS "billRequested",
       r.guest_count AS "guestCount", r.customer_name AS "customerName",
       COALESCE((SELECT json_agg(json_build_object('id', o.id, 'orderNo', o.order_no,
         'status', o.status, 'total', o.total_amount::text,
         'billId', b.id, 'billNo', b.bill_no, 'billStatus', b.status, 'paymentMethod', b.payment_method,
         'items', COALESCE((SELECT json_agg(json_build_object('productName', i.product_name,
           'quantity', i.quantity::text, 'lineTotal', i.line_total::text, 'note', i.note,
           'modifiers', COALESCE((SELECT json_agg(json_build_object('modifierName', m.modifier_name)
             ORDER BY m.sort_order, m.id) FROM pos_order_item_modifiers m WHERE m.order_item_id = i.id), '[]'))
           ORDER BY i.sort_order, i.id) FROM pos_order_items i WHERE i.order_id = o.id), '[]'))
           ORDER BY o.created_at, o.id)
         FROM pos_orders o LEFT JOIN pos_bills b ON b.id = o.bill_id AND b.user_id = o.user_id
         WHERE o.user_id = t.user_id AND o.table_round_id = r.id), '[]') AS orders
     FROM pos_tables t LEFT JOIN pos_table_rounds r ON r.table_id = t.id
       AND r.user_id = t.user_id AND r.closed_at IS NULL
     WHERE t.user_id = $1 AND (t.is_active OR r.id IS NOT NULL)
     ORDER BY t.sort_order, t.code`,
    [userId],
  );
  return rows;
}

export async function requestRoundBill(orderAccessToken: string) {
  const result = await pool.query(
    `UPDATE pos_table_rounds r SET bill_requested_at = COALESCE(r.bill_requested_at, now())
     FROM pos_orders o WHERE o.access_token = $1 AND o.user_id = r.user_id AND o.table_round_id = r.id
       AND o.status <> 'cancelled' AND r.closed_at IS NULL
       AND EXISTS (SELECT 1 FROM pos_orders due WHERE due.user_id = r.user_id
         AND due.table_round_id = r.id AND due.status <> 'cancelled' AND due.bill_id IS NULL)`,
    [orderAccessToken],
  );
  return Boolean(result.rowCount);
}

export async function summarizeTableVisits(userId: string, date: string) {
  const { rows } = await pool.query<{ visits: number; guests: number; missingGuestCount: number }>(
    `SELECT count(*)::int AS visits, COALESCE(sum(guest_count), 0)::int AS guests,
       count(*) FILTER (WHERE guest_count IS NULL)::int AS "missingGuestCount"
     FROM pos_table_rounds
     WHERE user_id = $1 AND opened_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Bangkok')
       AND opened_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Bangkok')`,
    [userId, date],
  );
  return rows[0];
}

export async function releaseSettledTableRound(userId: string, roundId: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockShopUser(client, userId);
    await lockOpenRound(client, userId, roundId);
    const { rowCount } = await client.query(
      `UPDATE pos_table_rounds SET closed_at = now()
       WHERE user_id = $1 AND id = $2 AND NOT EXISTS (
         SELECT 1 FROM pos_orders WHERE user_id = $1 AND table_round_id = $2
           AND status <> 'cancelled' AND bill_id IS NULL
       )`,
      [userId, roundId],
    );
    if (!rowCount) throw new PosTableRoundError("table_round_unpaid");
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
