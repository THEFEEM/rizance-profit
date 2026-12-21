import { NextRequest, NextResponse } from "next/server";
import { getUserId } from "@/lib/session";
import { getShopProfile, shopProfilePatchSchema, updateShopProfile } from "@/lib/shop-profile-queries";

/** E2 (T12) — GET/PATCH /api/shop/profile ข้อมูลร้าน (ชื่อ · โลโก้ · ที่อยู่ · เบอร์ · เลขผู้เสียภาษี) */
export async function GET(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  const profile = await getShopProfile(userId);
  if (!profile) return NextResponse.json({ error: { message: "Not found" } }, { status: 404 });
  return NextResponse.json({ data: { profile } });
}

export async function PATCH(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400 });
  }
  const parsed = shopProfilePatchSchema.safeParse(body);
  if (!parsed.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      (fields[key] ??= []).push(issue.message);
    }
    return NextResponse.json(
      { error: { code: "invalid_input", message: Object.values(fields)[0]?.[0] ?? "ข้อมูลไม่ถูกต้อง", fields } },
      { status: 400 },
    );
  }
  const profile = await updateShopProfile(userId, parsed.data);
  return NextResponse.json({ data: { profile } });
}
