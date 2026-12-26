import { NextRequest, NextResponse } from "next/server";
import { requireStockModels, uploadStockImage } from "@/lib/stock-model-http";

/** POST — อัปโหลดรูป (ผู้จัดการ · T17) */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireStockModels(req, { write: true });
  if (auth instanceof NextResponse) return auth;
  return uploadStockImage(req, auth.userId, "color", (await params).id);
}
