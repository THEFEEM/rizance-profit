import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { getUserId } from "@/lib/session";
import { shopIcons } from "@/lib/shop-categories";

const categorySchema = z.object({
  name: z.string().trim().min(1).max(50),
  icon: z.enum(shopIcons),
  pinned: z.boolean(),
});

async function write(req: Request, update: boolean) {
  const userId = await getUserId();
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });

  const schema = update
    ? categorySchema.extend({ id: z.string().uuid(), archived: z.boolean() })
    : categorySchema.extend({ kind: z.enum(["income", "expense"]) });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { message: "ตรวจชื่อและไอคอนหมวดอีกครั้ง" } }, { status: 400 });
  const data = parsed.data;

  try {
    const base = [userId, data.name, data.icon, data.pinned];
    const result = "id" in data
      ? await query(
          `UPDATE shop_categories SET name = $2, icon = $3, pinned = $4, archived = $5
           WHERE user_id = $1 AND id = $6 RETURNING id, kind, name, icon, pinned, archived`,
          [...base, data.archived, data.id],
        )
      : await query(
          `INSERT INTO shop_categories (user_id, name, icon, pinned, kind)
           VALUES ($1, $2, $3, $4, $5) RETURNING id, kind, name, icon, pinned, archived`,
          [...base, data.kind],
        );
    if (!result.rows[0]) return NextResponse.json({ error: { message: "ไม่พบหมวดนี้" } }, { status: 404 });
    return NextResponse.json({ data: result.rows[0] }, { status: update ? 200 : 201 });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json({ error: { message: "มีชื่อหมวดนี้แล้ว ลองตรวจในหมวดที่เก็บเข้าคลัง" } }, { status: 409 });
    }
    throw error;
  }
}

export function POST(req: Request) {
  return write(req, false);
}

export function PATCH(req: Request) {
  return write(req, true);
}
