import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "@/lib/db";
import { lockShopUser } from "@/lib/shop-profit-withdrawal-queries";

const label = z.string().trim().min(1).max(40);
const zone = z.object({ id: z.string().uuid(), label });
const table = z.object({
  id: z.string().uuid(), label, zoneId: z.string().uuid().nullable(),
  cell: z.number().int().min(0).max(11).nullable(),
  seats: z.number().int().min(1).max(100),
  shape: z.enum(["rect", "round"]),
});
export const layoutSaveSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  zones: z.array(zone).max(40),
  tables: z.array(table).max(600),
});
type LayoutSave = z.infer<typeof layoutSaveSchema>;
type LayoutTable = z.infer<typeof table> & { code: string; active: boolean };
type Queryable = Pick<PoolClient, "query">;

export class TableLayoutError extends Error {
  constructor(public code: "layout_changed" | "invalid_layout" | "position_taken") {
    super(code);
  }
}

export async function getTableLayout(userId: string, db: Queryable = pool, lock = false) {
  const zones = await db.query<z.infer<typeof zone>>(
    "SELECT id, label FROM pos_table_zones WHERE user_id = $1 ORDER BY sort_order, id", [userId],
  );
  const tables = await db.query<LayoutTable>(
    `SELECT id, code, label, zone_id AS "zoneId", layout_cell AS cell, seat_count AS seats,
       layout_shape AS shape, is_active AS active FROM pos_tables WHERE user_id = $1
       ORDER BY sort_order, code, id ${lock ? "FOR UPDATE" : ""}`, [userId],
  );
  const data = { zones: zones.rows, tables: tables.rows };
  return { ...data, revision: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
}

export async function saveTableLayout(userId: string, input: LayoutSave) {
  const zoneIds = new Set(input.zones.map(row => row.id));
  const tableIds = new Set(input.tables.map(row => row.id));
  const labels = new Set<string>();
  const zoneLabels = new Set(input.zones.map(row => row.label.toLocaleLowerCase("th")));
  const positions = new Set<string>();
  if (zoneIds.size !== input.zones.length || zoneLabels.size !== input.zones.length || tableIds.size !== input.tables.length) {
    throw new TableLayoutError("invalid_layout");
  }
  for (const row of input.tables) {
    const key = (row.zoneId ?? "") + ":" + row.label.toLocaleLowerCase("th");
    if (!row.zoneId) {
      if (row.cell !== null) throw new TableLayoutError("invalid_layout");
      continue;
    }
    if (!zoneIds.has(row.zoneId) || row.cell === null || labels.has(key)) throw new TableLayoutError("invalid_layout");
    labels.add(key);
    const position = row.zoneId + ":" + row.cell;
    if (positions.has(position)) throw new TableLayoutError("position_taken");
    positions.add(position);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockShopUser(client, userId);
    const current = await getTableLayout(userId, client, true);
    if (current.revision !== input.revision) throw new TableLayoutError("layout_changed");
    if (current.zones.some(row => !zoneIds.has(row.id)) || current.tables.some(row => !tableIds.has(row.id))) {
      throw new TableLayoutError("invalid_layout");
    }
    await client.query(
      `INSERT INTO pos_table_zones (id, user_id, label, sort_order)
       SELECT (entry->>'id')::uuid, $1, entry->>'label', (ordinality - 1)::int
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS z(entry, ordinality)
       ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order
       WHERE pos_table_zones.user_id = EXCLUDED.user_id`,
      [userId, JSON.stringify(input.zones)],
    ).then(result => {
      if (result.rowCount !== input.zones.length) throw new TableLayoutError("invalid_layout");
    });
    const existing = new Set(current.tables.map(row => row.id));
    const changed = await client.query(
      `UPDATE pos_tables t SET label = d.label, zone_id = d."zoneId", layout_cell = d.cell,
         seat_count = d.seats, layout_shape = d.shape
       FROM jsonb_to_recordset($2::jsonb) AS d(id uuid, label text, "zoneId" uuid, cell smallint, seats smallint, shape text)
       WHERE t.user_id = $1 AND t.id = d.id`,
      [userId, JSON.stringify(input.tables.filter(row => existing.has(row.id)))],
    );
    if (changed.rowCount !== existing.size) throw new TableLayoutError("layout_changed");
    await client.query(
      `INSERT INTO pos_tables (id, user_id, code, label, zone_id, layout_cell, seat_count, layout_shape)
       SELECT id, $1, 'L' || upper(substr(replace(id::text, '-', ''), 1, 9)), label, "zoneId", cell, seats, shape
       FROM jsonb_to_recordset($2::jsonb) AS d(id uuid, label text, "zoneId" uuid, cell smallint, seats smallint, shape text)`,
      [userId, JSON.stringify(input.tables.filter(row => !existing.has(row.id)))],
    );
    const result = await getTableLayout(userId, client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
