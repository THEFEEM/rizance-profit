import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import type { SaveStockColorInput, SaveStockModelInput } from "@/lib/stock-model-validation";
import { isValidFaceSize } from "@/lib/stock-model-validation";

/**
 * T17 (0117 · สเปก 10 ข้อ 1.1) — รุ่น สี ไซซ์ ขนาดหน้า ราคา
 *
 * 1) ราคา/ต้นทุนตัวจริงอยู่ที่ stock_model_sizes (รุ่น + ไซซ์) · แก้ที่เดียวมีผลทุกสีทุกหน้า
 * 2) SKU = แถวใน pos_products · สร้างด้วย ensureSku เมื่อ นับ/รับ/ขาย ครั้งแรก
 * 3) ทุกครั้งที่รุ่น/สีเปลี่ยน เรียก syncSkus ใน transaction เดียวกัน (ชื่อ รหัส ราคา เปิดขาย)
 *    บิลเก่าไม่เปลี่ยน เพราะ pos_bill_items เก็บชื่อและราคาไว้เอง
 */

export type StockModelSize = { code: string; price: string | null; cost: string | null };
export type StockModel = {
  id: string;
  code: string;
  name: string;
  imageUrl: string | null;
  hasFaceSize: boolean;
  isActive: boolean;
  sizes: StockModelSize[];
  colorIds: string[];
  /** มี SKU แล้ว → เปลี่ยน "มีขนาดหน้า" ไม่ได้ */
  skuCount: number;
};
export type StockColor = { id: string; code: string; name: string; imageUrl: string | null };

/** code = รหัส error ที่ API ส่งต่อ */
export class StockModelError extends Error {
  constructor(
    public readonly code:
      | "not_found" | "model_code_exists" | "color_code_exists" | "sku_exists"
      | "color_not_found" | "face_size_locked" | "invalid_sku",
  ) {
    super(code);
    this.name = "StockModelError";
  }
}

const UNIQUE_CODES: Record<string, StockModelError["code"]> = {
  stock_models_user_id_code_key: "model_code_exists",
  stock_colors_user_id_code_key: "color_code_exists",
  pos_products_user_sku_unique: "sku_exists",
};

async function tx<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await work(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    await client.query("ROLLBACK");
    const e = err as { code?: string; constraint?: string };
    const mapped = e?.code === "23505" && e.constraint ? UNIQUE_CODES[e.constraint] : undefined;
    throw mapped ? new StockModelError(mapped) : err;
  } finally {
    client.release();
  }
}

/** เปิดใช้จริง = ร้านขายของ + เจ้าของเปิดสวิตช์ (เปลี่ยนเป็นร้านอาหาร = ปิดเอง ข้อมูลยังอยู่) */
export async function isCentralStockOn(userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ ok: boolean }>(
    `SELECT (shop_type = 'goods' AND central_stock_enabled) AS ok FROM pos_shop_settings WHERE user_id = $1`,
    [userId],
  );
  return rows[0]?.ok === true;
}

/** คืน false = ไม่ใช่ร้านขายของ เปิดไม่ได้ */
export async function setCentralStock(userId: string, enabled: boolean): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE pos_shop_settings SET central_stock_enabled = $2, updated_at = now()
     WHERE user_id = $1 AND ($2 = false OR shop_type = 'goods')`,
    [userId, enabled],
  );
  return (rowCount ?? 0) > 0;
}

export async function listStockModels(
  userId: string,
  opts: { includeCost: boolean; modelId?: string },
): Promise<{ models: StockModel[]; colors: StockColor[] }> {
  const [models, colors] = await Promise.all([
    pool.query<{
      id: string; code: string; name: string; image_url: string | null; has_face_size: boolean; is_active: boolean;
      sizes: StockModelSize[] | null; color_ids: string[] | null; sku_count: number;
    }>(
      `SELECT m.id, m.code, m.name, m.image_url, m.has_face_size, m.is_active,
              (SELECT json_agg(json_build_object('code', s.size_code, 'price', s.sell_price::text, 'cost', s.cost_price::text)
                               ORDER BY s.sort_order, s.size_code)
               FROM stock_model_sizes s WHERE s.model_id = m.id AND s.is_active) AS sizes,
              (SELECT array_agg(mc.color_id ORDER BY c.code) FROM stock_model_colors mc
               JOIN stock_colors c ON c.id = mc.color_id WHERE mc.model_id = m.id AND mc.is_active) AS color_ids,
              (SELECT count(*)::int FROM pos_products p WHERE p.model_id = m.id) AS sku_count
       FROM stock_models m
       WHERE m.user_id = $1 AND ($2::uuid IS NULL OR m.id = $2)
       ORDER BY m.is_active DESC, m.code`,
      [userId, opts.modelId ?? null],
    ),
    pool.query<{ id: string; code: string; name: string; image_url: string | null }>(
      `SELECT id, code, name, image_url FROM stock_colors WHERE user_id = $1 ORDER BY code`,
      [userId],
    ),
  ]);
  return {
    models: models.rows.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      imageUrl: m.image_url,
      hasFaceSize: m.has_face_size,
      isActive: m.is_active,
      sizes: (m.sizes ?? []).map((s) => (opts.includeCost ? s : { ...s, cost: null })),
      colorIds: m.color_ids ?? [],
      skuCount: m.sku_count,
    })),
    colors: colors.rows.map((c) => ({ id: c.id, code: c.code, name: c.name, imageUrl: c.image_url })),
  };
}

// ═══ SKU ═════════════════════════════════════════════════════

/** ใช้ทั้งตอนสร้างและตอนซิงก์ — รหัส N20-CR59-M-11.5 · ชื่อมีครบ รุ่น สี (รหัส) ไซซ์ หน้า */
const skuCodeSql = (face: string) =>
  `m.code || '-' || c.code || '-' || s.size_code || COALESCE('-' || trim_scale(${face})::text, '')`;
const skuNameSql = (face: string) =>
  `m.code || ' ' || m.name || ' ' || c.name || ' (' || c.code || ') ' || s.size_code
   || COALESCE(' หน้า ' || trim_scale(${face})::text, '')`;
const ACTIVE_SQL = `(m.is_active AND s.is_active AND mc.is_active AND s.sell_price IS NOT NULL)`;

async function syncSkus(client: PoolClient, userId: string, by: { modelId: string } | { colorId: string }): Promise<void> {
  const [column, id] = "modelId" in by ? ["model_id", by.modelId] : ["color_id", by.colorId];
  await client.query(
    `UPDATE pos_products p
     SET sku = ${skuCodeSql("p.face_size")}, name = ${skuNameSql("p.face_size")},
         sell_price = COALESCE(s.sell_price, 0), cost_price = COALESCE(s.cost_price, 0),
         is_active = ${ACTIVE_SQL}, updated_at = now()
     FROM stock_models m, stock_model_sizes s, stock_model_colors mc, stock_colors c
     WHERE p.user_id = $1 AND p.${column} = $2
       AND m.id = p.model_id AND s.model_id = m.id AND s.size_code = p.size_code
       AND mc.model_id = m.id AND mc.color_id = p.color_id AND c.id = p.color_id`,
    [userId, id],
  );
}

export type SkuKey = { modelId: string; colorId: string; size: string; face: number | null };

/**
 * หา SKU หรือสร้างถ้ายังไม่มี — เรียกใน transaction ของ นับ/รับ/ขาย · เรียกซ้ำหรือพร้อมกันได้ตัวเดิม
 * ไม่ต้องรอราคา: ไซซ์ที่ราคาว่างได้ SKU ที่ยังปิดขาย
 */
export async function ensureSku(
  client: PoolClient,
  userId: string,
  key: SkuKey,
): Promise<{ id: string; sku: string; name: string; sellable: boolean }> {
  const face = key.face;
  if (face !== null && !isValidFaceSize(face)) throw new StockModelError("invalid_sku");
  const params = [userId, key.modelId, key.colorId, key.size, face === null ? null : face.toFixed(1)];
  // FOR SHARE ที่รุ่น: กันราคา/ชื่อเปลี่ยนระหว่างสร้าง (saveStockModel ล็อก FOR UPDATE)
  const { rows: model } = await client.query<{ id: string }>(
    `SELECT m.id FROM stock_models m
     JOIN stock_model_sizes s ON s.model_id = m.id AND s.size_code = $4
     JOIN stock_model_colors mc ON mc.model_id = m.id AND mc.color_id = $3
     WHERE m.id = $2 AND m.user_id = $1 AND m.has_face_size = ($5::numeric IS NOT NULL)
     FOR SHARE OF m`,
    params,
  );
  if (!model[0]) throw new StockModelError("invalid_sku");
  await client.query(
    `INSERT INTO pos_products (user_id, name, sku, sell_price, cost_price, stock_qty, track_stock, is_active, unit,
                               model_id, color_id, size_code, face_size)
     SELECT $1, ${skuNameSql("$5::numeric")}, ${skuCodeSql("$5::numeric")},
            COALESCE(s.sell_price, 0), COALESCE(s.cost_price, 0), 0, false, ${ACTIVE_SQL}, 'ชิ้น',
            m.id, c.id, s.size_code, $5::numeric
     FROM stock_models m
     JOIN stock_model_sizes s ON s.model_id = m.id AND s.size_code = $4
     JOIN stock_model_colors mc ON mc.model_id = m.id AND mc.color_id = $3
     JOIN stock_colors c ON c.id = mc.color_id
     WHERE m.id = $2 AND m.user_id = $1
     ON CONFLICT (model_id, color_id, size_code, COALESCE(face_size, 0)) WHERE model_id IS NOT NULL DO NOTHING`,
    params,
  ).catch((err: { constraint?: string }) => {
    // รหัสไปชนกับ SKU ที่ร้านตั้งเองให้สินค้าทั่วไป
    throw err?.constraint === "pos_products_user_sku_unique" ? new StockModelError("sku_exists") : err;
  });
  const { rows } = await client.query<{ id: string; sku: string; name: string; is_active: boolean }>(
    `SELECT id, sku, name, is_active FROM pos_products
     WHERE user_id = $1 AND model_id = $2 AND color_id = $3 AND size_code = $4
       AND face_size IS NOT DISTINCT FROM $5::numeric`,
    params,
  );
  return { id: rows[0].id, sku: rows[0].sku, name: rows[0].name, sellable: rows[0].is_active };
}

// ═══ รุ่น ════════════════════════════════════════════════════

export type PriceChange = { size: string; before: string | null; after: string | null };

/** สร้าง (ไม่มี id) หรือบันทึกทั้งรุ่น · ไซซ์/สีที่เอาออกถูกปิด ไม่ลบ เพื่อให้ SKU และประวัติยังอ้างได้ */
export async function saveStockModel(
  userId: string,
  modelId: string | null,
  input: SaveStockModelInput,
): Promise<{ model: StockModel; priceChanges: PriceChange[] }> {
  const { id, priceChanges } = await tx(async (client) => {
    let id: string;
    let before = new Map<string, string | null>();
    if (modelId) {
      const { rows } = await client.query<{ has_face_size: boolean }>(
        `SELECT has_face_size FROM stock_models WHERE id = $2 AND user_id = $1 FOR UPDATE`,
        [userId, modelId],
      );
      if (!rows[0]) throw new StockModelError("not_found");
      if (rows[0].has_face_size !== input.hasFaceSize) {
        const used = await client.query(`SELECT 1 FROM pos_products WHERE model_id = $1 LIMIT 1`, [modelId]);
        if (used.rows.length > 0) throw new StockModelError("face_size_locked");
      }
      const old = await client.query<{ size_code: string; sell_price: string | null }>(
        `SELECT size_code, sell_price::text AS sell_price FROM stock_model_sizes WHERE model_id = $1 AND is_active`,
        [modelId],
      );
      before = new Map(old.rows.map((r) => [r.size_code, r.sell_price]));
      await client.query(
        `UPDATE stock_models SET code = $3, name = $4, has_face_size = $5, is_active = $6, updated_at = now()
         WHERE id = $2 AND user_id = $1`,
        [userId, modelId, input.code, input.name, input.hasFaceSize, input.isActive],
      );
      id = modelId;
    } else {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO stock_models (user_id, code, name, has_face_size, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [userId, input.code, input.name, input.hasFaceSize, input.isActive],
      );
      id = rows[0].id;
    }

    const colorIds = [...new Set(input.colorIds)];
    const owned = await client.query(`SELECT id FROM stock_colors WHERE user_id = $1 AND id = ANY($2::uuid[])`, [userId, colorIds]);
    if (owned.rows.length !== colorIds.length) throw new StockModelError("color_not_found");

    const money = (n: number | null) => (n === null ? null : n.toFixed(2));
    await client.query(
      `UPDATE stock_model_sizes SET is_active = false WHERE model_id = $1 AND size_code <> ALL($2::text[])`,
      [id, input.sizes.map((s) => s.code)],
    );
    for (const [i, s] of input.sizes.entries()) {
      await client.query(
        `INSERT INTO stock_model_sizes (model_id, size_code, sort_order, sell_price, cost_price) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (model_id, size_code) DO UPDATE SET
           sort_order = EXCLUDED.sort_order, sell_price = EXCLUDED.sell_price, cost_price = EXCLUDED.cost_price, is_active = true`,
        [id, s.code, i, money(s.price), money(s.cost)],
      );
    }
    await client.query(
      `UPDATE stock_model_colors SET is_active = false WHERE model_id = $1 AND color_id <> ALL($2::uuid[])`,
      [id, colorIds],
    );
    await client.query(
      `INSERT INTO stock_model_colors (model_id, color_id) SELECT $1, unnest($2::uuid[])
       ON CONFLICT (model_id, color_id) DO UPDATE SET is_active = true`,
      [id, colorIds],
    );
    await syncSkus(client, userId, { modelId: id });

    const priceChanges = input.sizes
      .map((s) => ({ size: s.code, before: before.get(s.code) ?? null, after: money(s.price) }))
      .filter((c) => c.before !== c.after);
    return { id, priceChanges };
  });
  const { models } = await listStockModels(userId, { includeCost: true, modelId: id });
  return { model: models[0], priceChanges };
}

// ═══ สี ══════════════════════════════════════════════════════

export async function saveStockColor(userId: string, colorId: string | null, input: SaveStockColorInput): Promise<StockColor> {
  return tx(async (client) => {
    const { rows } = colorId
      ? await client.query<{ id: string; code: string; name: string; image_url: string | null }>(
          `UPDATE stock_colors SET code = $3, name = $4, updated_at = now() WHERE id = $2 AND user_id = $1
           RETURNING id, code, name, image_url`,
          [userId, colorId, input.code, input.name],
        )
      : await client.query<{ id: string; code: string; name: string; image_url: string | null }>(
          `INSERT INTO stock_colors (user_id, code, name) VALUES ($1, $2, $3) RETURNING id, code, name, image_url`,
          [userId, input.code, input.name],
        );
    if (!rows[0]) throw new StockModelError("not_found");
    if (colorId) await syncSkus(client, userId, { colorId });
    return { id: rows[0].id, code: rows[0].code, name: rows[0].name, imageUrl: rows[0].image_url };
  });
}

// ═══ รูป ═════════════════════════════════════════════════════

const IMAGE_TABLE = { model: "stock_models", color: "stock_colors" } as const;
export type StockImageKind = keyof typeof IMAGE_TABLE;

/** undefined = ไม่ใช่ของร้านนี้ */
export async function getStockImageUrl(userId: string, kind: StockImageKind, id: string): Promise<string | null | undefined> {
  const { rows } = await pool.query<{ image_url: string | null }>(
    `SELECT image_url FROM ${IMAGE_TABLE[kind]} WHERE id = $2 AND user_id = $1`,
    [userId, id],
  );
  return rows[0] ? rows[0].image_url : undefined;
}

export async function setStockImageUrl(userId: string, kind: StockImageKind, id: string, url: string): Promise<void> {
  await pool.query(`UPDATE ${IMAGE_TABLE[kind]} SET image_url = $3, updated_at = now() WHERE id = $2 AND user_id = $1`, [userId, id, url]);
}
