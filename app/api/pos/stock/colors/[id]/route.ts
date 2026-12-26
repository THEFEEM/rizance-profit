import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse } from "@/lib/pos-auth";
import { writeAudit } from "@/lib/pos-owner-alerts";
import { saveStockColor } from "@/lib/stock-models";
import { requireStockModels, stockModelErrorResponse } from "@/lib/stock-model-http";
import { saveStockColorSchema } from "@/lib/stock-model-validation";

/** PUT /api/pos/stock/colors/:id — แก้รหัส/ชื่อสี (ผู้จัดการ) · รหัสและชื่อ SKU ที่ใช้สีนี้เปลี่ยนตาม */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireStockModels(req, { write: true });
  if (auth instanceof NextResponse) return auth;
  const parsed = saveStockColorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return posErrorResponse("invalid_input", 400);
  try {
    const color = await saveStockColor(auth.userId, (await params).id, parsed.data);
    await writeAudit(auth.userId, "stock_color_updated", { code: color.code, name: color.name }, auth.actor)
      .catch((err) => console.error("[stock-colors] audit failed", err));
    return NextResponse.json({ data: color });
  } catch (err) {
    return stockModelErrorResponse(err);
  }
}
