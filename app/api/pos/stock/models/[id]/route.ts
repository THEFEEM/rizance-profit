import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse } from "@/lib/pos-auth";
import { writeAudit } from "@/lib/pos-owner-alerts";
import { saveStockModel } from "@/lib/stock-models";
import { requireStockModels, stockModelErrorResponse } from "@/lib/stock-model-http";
import { saveStockModelSchema } from "@/lib/stock-model-validation";

/** PUT /api/pos/stock/models/:id — บันทึกทั้งรุ่น (ผู้จัดการ) · แก้ราคาไซซ์แล้ว SKU ทุกสีทุกหน้าเปลี่ยนพร้อมกัน */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireStockModels(req, { write: true });
  if (auth instanceof NextResponse) return auth;
  const parsed = saveStockModelSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return posErrorResponse("invalid_input", 400);
  try {
    const { model, priceChanges } = await saveStockModel(auth.userId, (await params).id, parsed.data);
    await writeAudit(auth.userId, "stock_model_updated", { code: model.code, name: model.name, priceChanges }, auth.actor)
      .catch((err) => console.error("[stock-models] audit failed", err));
    return NextResponse.json({ data: model });
  } catch (err) {
    return stockModelErrorResponse(err);
  }
}
