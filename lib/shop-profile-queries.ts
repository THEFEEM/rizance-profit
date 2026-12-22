import { z } from "zod";
import { pool } from "@/lib/db";

/**
 * E2 (T12 · demo-1226) — ข้อมูลร้าน แยกจากบัญชีผู้ใช้
 * ชื่อร้าน = users.shop_name (source of truth เดิม) · โลโก้ = pos_shop_settings.brand_logo_url (0095)
 * ที่อยู่/เบอร์/เลขผู้เสียภาษี = 0114 · ใช้บนใบเสร็จดิจิทัล POS
 */

export type ShopProfile = {
  shopName: string;
  logoUrl: string | null;
  address: string | null;
  phone: string | null;
  taxId: string | null;
};

const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v),
    z.string().max(max).nullable().optional(),
  );

export const shopProfilePatchSchema = z
  .object({
    shopName: z.preprocess(
      (v) => (typeof v === "string" ? v.trim() : v),
      z.string().min(1, "กรุณาระบุชื่อร้าน").max(120).optional(),
    ),
    address: optionalText(300),
    phone: z.preprocess(
      (v) => (typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v),
      z.string().max(30).regex(/^[0-9+\-\s()]+$/, "เบอร์โทรใช้ได้เฉพาะตัวเลข + - ( ) และเว้นวรรค").nullable().optional(),
    ),
    taxId: z.preprocess(
      (v) => (typeof v === "string" ? (v.replace(/[\s-]/g, "") === "" ? null : v.replace(/[\s-]/g, "")) : v),
      z.string().regex(/^[0-9]{13}$/, "เลขผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก").nullable().optional(),
    ),
  })
  .strict();
export type ShopProfilePatch = z.infer<typeof shopProfilePatchSchema>;

type Row = {
  shop_name: string;
  brand_logo_url: string | null;
  shop_address: string | null;
  shop_phone: string | null;
  shop_tax_id: string | null;
};

/** B7 (T14) — โลโก้ร้านสำหรับหัวจอทุกหน้า · อ่านไม่ได้ = ใช้ตัวอักษรแรกของชื่อร้าน (หัวจอห้ามทำทั้งแอปล่ม) */
export async function getShopLogoUrl(userId: string): Promise<string | null> {
  try {
    const { rows } = await pool.query<{ brand_logo_url: string | null }>(
      `SELECT brand_logo_url FROM pos_shop_settings WHERE user_id = $1`,
      [userId],
    );
    return rows[0]?.brand_logo_url ?? null;
  } catch (err) {
    console.error("[shop-logo] load failed", { userId, err });
    return null;
  }
}

export async function getShopProfile(userId: string): Promise<ShopProfile | null> {
  const { rows } = await pool.query<Row>(
    `SELECT u.shop_name, s.brand_logo_url, s.shop_address, s.shop_phone, s.shop_tax_id
     FROM users u LEFT JOIN pos_shop_settings s ON s.user_id = u.id
     WHERE u.id = $1`,
    [userId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    shopName: r.shop_name,
    logoUrl: r.brand_logo_url ?? null,
    address: r.shop_address ?? null,
    phone: r.shop_phone ?? null,
    taxId: r.shop_tax_id ?? null,
  };
}

/** undefined = ไม่แตะ · null = ล้าง */
export async function updateShopProfile(userId: string, input: ShopProfilePatch): Promise<ShopProfile | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (input.shopName !== undefined) {
      await client.query(`UPDATE users SET shop_name = $2, updated_at = now() WHERE id = $1`, [userId, input.shopName]);
    }
    await client.query(
      `INSERT INTO pos_shop_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId],
    );
    await client.query(
      `UPDATE pos_shop_settings SET
         shop_address = CASE WHEN $2 THEN $3 ELSE shop_address END,
         shop_phone   = CASE WHEN $4 THEN $5 ELSE shop_phone END,
         shop_tax_id  = CASE WHEN $6 THEN $7 ELSE shop_tax_id END,
         updated_at = now()
       WHERE user_id = $1`,
      [
        userId,
        input.address !== undefined, input.address ?? null,
        input.phone !== undefined, input.phone ?? null,
        input.taxId !== undefined, input.taxId ?? null,
      ],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  return getShopProfile(userId);
}
