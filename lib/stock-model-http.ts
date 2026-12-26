import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { resolveCashier } from "@/lib/pos-cashier-queries";
import type { AuditActor } from "@/lib/pos-owner-alerts";
import { StockModelError, getStockImageUrl, isCentralStockOn, setStockImageUrl, type StockImageKind } from "@/lib/stock-models";
import {
  SupabaseStorageError, deleteObject, isSupabaseStorageConfigured, objectPathFromPublicUrl, posMenuBucket, uploadPublicObject,
} from "@/lib/supabase-storage";

/** T17 — ด่านร่วมของ API รุ่น/สี: เซสชันร้าน + เปิดสต๊อกกลาง + (เขียน) ปลดล็อกผู้จัดการ */
export async function requireStockModels(
  req: NextRequest,
  opts: { write: boolean },
): Promise<NextResponse | { userId: string; unlocked: boolean; actor: AuditActor }> {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  if (!(await isCentralStockOn(userId))) return posErrorResponse("central_stock_off", 409);
  const gate = await requireManagerUnlock(req, userId);
  if (gate && opts.write) return gate;
  // มีคนเข้ากะด้วย PIN อยู่ → บันทึกชื่อคนนั้น
  const cashier = opts.write ? await resolveCashier(req, userId) : null;
  return { userId, unlocked: gate === null, actor: { kind: gate === null ? "owner" : "staff", employeeId: cashier?.employeeId ?? null } };
}

export function stockModelErrorResponse(err: unknown): NextResponse {
  if (!(err instanceof StockModelError)) throw err;
  const status = err.code === "not_found" ? 404 : err.code === "color_not_found" || err.code === "invalid_sku" ? 400 : 409;
  return posErrorResponse(err.code, status);
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** รูปรุ่น/รูปสี (multipart "file" ≤ 5MB) */
export async function uploadStockImage(req: NextRequest, userId: string, kind: StockImageKind, id: string): Promise<NextResponse> {
  if (!isSupabaseStorageConfigured()) return posErrorResponse("image_storage_not_configured", 501);
  const existing = await getStockImageUrl(userId, kind, id);
  if (existing === undefined) return posErrorResponse("not_found", 404);
  const file = (await req.formData().catch(() => null))?.get("file");
  if (!(file instanceof File)) return posErrorResponse("file_required", 400);
  const ext = EXT[file.type];
  if (!ext) return posErrorResponse("unsupported_image_type", 400);
  if (file.size === 0 || file.size > 5 * 1024 * 1024) return posErrorResponse("image_too_large", 400);
  try {
    const url = await uploadPublicObject(posMenuBucket(), `${userId}/stock-${kind}-${id}-${Date.now()}.${ext}`, await file.arrayBuffer(), file.type);
    await setStockImageUrl(userId, kind, id, url);
    const old = existing ? objectPathFromPublicUrl(posMenuBucket(), existing) : null;
    if (old) void deleteObject(posMenuBucket(), old).catch((err) => console.warn("[stock-image] cleanup failed", err));
    return NextResponse.json({ data: { imageUrl: url } });
  } catch (err) {
    if (err instanceof SupabaseStorageError) return posErrorResponse("image_upload_failed", 502);
    throw err;
  }
}
