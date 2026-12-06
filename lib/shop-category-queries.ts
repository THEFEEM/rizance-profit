import { query } from "@/lib/db";
import type { ShopCategory } from "@/lib/shop-categories";

export class InactiveShopCategoryError extends Error {}

export async function listShopCategories(userId: string, start: string, end: string): Promise<ShopCategory[]> {
  const { rows } = await query<ShopCategory>(
    `SELECT c.id, c.kind, c.name, c.icon, c.pinned, c.archived,
        CASE WHEN c.kind = 'income' THEN
          (SELECT count(*) FROM income_entries e WHERE e.user_id = c.user_id AND e.shop_category_id = c.id AND e.entry_date BETWEEN $2 AND $3 AND e.voided_at IS NULL)
        ELSE
          (SELECT count(*) FROM expense_entries e WHERE e.user_id = c.user_id AND e.shop_category_id = c.id AND e.entry_date BETWEEN $2 AND $3)
        END::int AS uses
     FROM shop_categories c WHERE c.user_id = $1
     ORDER BY c.pinned DESC, uses DESC, c.name`,
    [userId, start, end],
  );
  return rows;
}
