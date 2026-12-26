import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { centsToDecimalString, toCents } from "@/lib/money";
import { writeAudit, type AuditActor } from "@/lib/pos-owner-alerts";

/**
 * B6 + B7 (T15 · demo-1226) — สต็อก "สินค้าขาย" (pos_products) ในหน้าคลัง
 *
 * นับเฉพาะสินค้าที่ไม่ได้ผูกสูตร — สินค้าที่มีสูตรตัดสต็อกที่วัตถุดิบ ถ้านับที่นี่ด้วยมูลค่าจะซ้ำ
 * ต้นทุน = pos_products.cost_price ตัวเดียวกับที่ closeBill ใช้คิดกำไรขั้นต้น
 */

const HAS_RECIPE = `EXISTS (SELECT 1 FROM pos_product_ingredients r WHERE r.product_id = p.id)`;
export const DEFAULT_GOODS_UNIT = "ชิ้น";

export type GoodsStockItem = {
  id: string;
  name: string;
  unit: string;
  imageUrl: string | null;
  isActive: boolean;
  trackStock: boolean;
  stockQty: string;
  /** null = ยังไม่ปลดล็อกผู้จัดการ (ต้นทุนเป็นข้อมูลเจ้าของ) */
  costPrice: string | null;
  stockValue: string | null;
};

export class GoodsNotFoundError extends Error {
  constructor() {
    super("product_not_found");
    this.name = "GoodsNotFoundError";
  }
}

/** สินค้านี้ผูกสูตรแล้ว — ต้องรับ/นับที่วัตถุดิบ */
export class GoodsHasRecipeError extends Error {
  constructor(public productName: string) {
    super("product_has_recipe");
    this.name = "GoodsHasRecipeError";
  }
}

export async function listGoodsStock(
  userId: string,
  opts: { includeCost: boolean },
): Promise<{ items: GoodsStockItem[]; totalValue: string | null; missingCost: number | null }> {
  const { rows } = await pool.query<{
    id: string; name: string; unit: string; image_url: string | null; is_active: boolean;
    track_stock: boolean; stock_qty: string; cost_price: string; stock_value: string;
  }>(
    `SELECT p.id, p.name, COALESCE(NULLIF(btrim(p.unit), ''), $2) AS unit, p.image_url, p.is_active,
            p.track_stock, p.stock_qty::text AS stock_qty, p.cost_price::text AS cost_price,
            CASE WHEN p.track_stock
                 THEN ROUND(GREATEST(p.stock_qty, 0) * p.cost_price, 2) ELSE 0 END::text AS stock_value
     FROM pos_products p
     WHERE p.user_id = $1 AND p.model_id IS NULL AND NOT ${HAS_RECIPE}
       AND (p.is_active OR (p.track_stock AND p.stock_qty <> 0))
     ORDER BY p.name ASC, p.id ASC`,
    [userId, DEFAULT_GOODS_UNIT],
  );
  const items = rows.map((r) => ({
    id: r.id,
    name: r.name,
    unit: r.unit,
    imageUrl: r.image_url,
    isActive: r.is_active,
    trackStock: r.track_stock,
    stockQty: r.stock_qty,
    costPrice: opts.includeCost ? r.cost_price : null,
    stockValue: opts.includeCost ? r.stock_value : null,
  }));
  if (!opts.includeCost) return { items, totalValue: null, missingCost: null };
  return {
    items,
    totalValue: centsToDecimalString(rows.reduce((sum, r) => sum + toCents(r.stock_value), 0)),
    missingCost: rows.filter((r) => r.track_stock && Number(r.stock_qty) > 0 && toCents(r.cost_price) === 0).length,
  };
}

export type GoodsRow = {
  id: string; name: string; unit: string; stock_qty: string; cost_price: string;
  track_stock: boolean; has_recipe: boolean;
};

/** ล็อกแถวสินค้า (เรียง id) — เรียกก่อนล็อกวัตถุดิบเสมอ ลำดับเดียวกับการปิดบิล กัน deadlock */
export async function lockGoods(client: PoolClient, userId: string, ids: string[]): Promise<GoodsRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await client.query<GoodsRow>(
    `SELECT p.id, p.name, COALESCE(NULLIF(btrim(p.unit), ''), $3) AS unit, p.stock_qty::text AS stock_qty,
            p.cost_price::text AS cost_price, p.track_stock, ${HAS_RECIPE} AS has_recipe
     FROM pos_products p
     WHERE p.user_id = $1 AND p.id = ANY($2::uuid[]) AND p.model_id IS NULL
     ORDER BY p.id
     FOR UPDATE OF p`,
    [userId, ids, DEFAULT_GOODS_UNIT],
  );
  if (rows.length !== ids.length) throw new GoodsNotFoundError();
  const recipe = rows.find((r) => r.has_recipe);
  if (recipe) throw new GoodsHasRecipeError(recipe.name);
  return rows;
}

async function addMovement(client: PoolClient, userId: string, productId: string, type: "adjustment" | "restock", change: number) {
  await client.query(
    `INSERT INTO pos_stock_movements (user_id, product_id, movement_type, qty_change) VALUES ($1, $2, $3, $4)`,
    [userId, productId, type, change.toFixed(3)],
  );
}

/**
 * รับสินค้า 1 บรรทัดเข้าคลัง (ใน transaction ของ receivePurchase)
 * ต้นทุนเฉลี่ยถ่วงน้ำหนักแบบเดียวกับวัตถุดิบ: (ของเดิมที่เหลือ × ต้นทุนเดิม + ราคารอบนี้) ÷ จำนวนรวม
 *   · ยังไม่เคยใส่ต้นทุน → ใช้ราคารอบนี้ · ไม่ใส่ราคา → ต้นทุนเดิม · สต็อกติดลบนับเป็น 0
 * คิดเป็นสตางค์ × หนึ่งในพันหน่วย ปัดครั้งเดียวตอนจบ
 */
export async function applyReceiveGoodsLine(
  client: PoolClient,
  userId: string,
  row: GoodsRow,
  opts: { qtyIn: number; lineCents: number },
): Promise<{ qtyBefore: number; qtyAfter: number; unitCost: number | null }> {
  // ไม่เคยเปิดนับสต็อก = ตัวเลขเดิมเชื่อไม่ได้ → เริ่มนับจาก 0
  const stale = row.track_stock ? 0 : Number(row.stock_qty);
  if (stale !== 0) await addMovement(client, userId, row.id, "adjustment", -stale);
  const qtyBefore = row.track_stock ? Number(row.stock_qty) : 0;

  let newCostCents: number | null = null;
  if (opts.lineCents > 0) {
    const oldCents = toCents(row.cost_price);
    const inMilli = Math.round(opts.qtyIn * 1000);
    const keepMilli = oldCents > 0 ? Math.round(Math.max(qtyBefore, 0) * 1000) : 0;
    newCostCents = Math.round((keepMilli * oldCents + opts.lineCents * 1000) / (keepMilli + inMilli));
  }

  const qtyAfter = Number((qtyBefore + opts.qtyIn).toFixed(3));
  await client.query(
    `UPDATE pos_products
     SET stock_qty = $3, track_stock = true, cost_price = COALESCE($4::numeric, cost_price), updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [row.id, userId, qtyAfter.toFixed(3), newCostCents == null ? null : centsToDecimalString(newCostCents)],
  );
  await addMovement(client, userId, row.id, "restock", opts.qtyIn);
  // สินค้าเดียวกัน 2 บรรทัดในใบเดียว → บรรทัดถัดไปต้องคิดต่อจากยอดใหม่
  row.stock_qty = qtyAfter.toFixed(3);
  row.track_stock = true;
  if (newCostCents != null) row.cost_price = centsToDecimalString(newCostCents);
  return { qtyBefore, qtyAfter, unitCost: opts.lineCents > 0 ? opts.lineCents / 100 / opts.qtyIn : null };
}

/** ตรวจนับสินค้า — ตั้งเป็นจำนวนจริงที่นับได้ · ไม่ลงรายจ่าย · บันทึกย้อนหลังให้เจ้าของเห็น */
export async function countGoods(
  userId: string,
  productId: string,
  actualQty: number,
  actor: AuditActor,
): Promise<{ id: string; stockQty: string }> {
  const client = await pool.connect();
  let row: GoodsRow;
  let stockQty: string;
  try {
    await client.query("BEGIN");
    [row] = await lockGoods(client, userId, [productId]);
    const { rows } = await client.query<{ stock_qty: string }>(
      `UPDATE pos_products SET stock_qty = $3, track_stock = true, updated_at = now()
       WHERE id = $1 AND user_id = $2 RETURNING stock_qty::text AS stock_qty`,
      [productId, userId, actualQty.toFixed(3)],
    );
    stockQty = rows[0].stock_qty;
    const diff = Number(stockQty) - Number(row.stock_qty);
    if (Math.abs(diff) >= 0.0005) await addMovement(client, userId, productId, "adjustment", diff);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  if (Number(stockQty) !== Number(row.stock_qty)) {
    await writeAudit(userId, "product_stock_counted", {
      productId, name: row.name, unit: row.unit, before: row.stock_qty, after: stockQty,
    }, actor).catch((err) => console.error("[goods-count] audit failed", { userId, productId, err }));
  }
  return { id: productId, stockQty };
}
