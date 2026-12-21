import { NextRequest, NextResponse } from "next/server";
import { setMerchantLogoUrl } from "@/lib/pos-branding-queries";
import { deleteOldPublicImage, readImageFromForm, uploadPublicImage } from "@/lib/pos-image-upload";
import { getUserId } from "@/lib/session";

/**
 * E2 (T12) — โลโก้ร้านจากหน้าข้อมูลร้านในแอปบัญชี (เจ้าของ · คุกกี้แอปบัญชี)
 * เก็บที่เดียวกับ /api/pos/branding/logo (brand_logo_url) → ใบเสร็จ · บัตรกำนัล ใช้โลโก้เดียวกัน
 */
export async function POST(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  const img = await readImageFromForm(req);
  if (img instanceof NextResponse) return img;
  const url = await uploadPublicImage(`brand/${userId}/logo-${Date.now()}.${img.ext}`, img.file);
  if (url instanceof NextResponse) return url;
  const { branding, previousUrl } = await setMerchantLogoUrl(userId, url);
  deleteOldPublicImage(previousUrl);
  return NextResponse.json({ data: { logoUrl: branding.logoUrl } }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const userId = await getUserId(req);
  if (!userId) return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401 });
  const { previousUrl } = await setMerchantLogoUrl(userId, null);
  deleteOldPublicImage(previousUrl);
  return NextResponse.json({ data: { logoUrl: null } });
}
