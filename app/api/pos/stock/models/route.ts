import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse } from "@/lib/pos-auth";
import { writeAudit } from "@/lib/pos-owner-alerts";
import { listStockModels, saveStockModel } from "@/lib/stock-models";
import { requireStockModels, stockModelErrorResponse } from "@/lib/stock-model-http";
import { saveStockModelSchema } from "@/lib/stock-model-validation";

/** GET /api/pos/stock/models — รุ่น + สีทั้งร้าน (T17) · พนักงานดูได้ แต่ต้นทุนเป็น null */
export async function GET(req: NextRequest) {
  const auth = await requireStockModels(req, { write: false });
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ data: await listStockModels(auth.userId, { includeCost: auth.unlocked }) });
}

/** POST /api/pos/stock/models — สร้างรุ่น (ผู้จัดการ) */
export async function POST(req: NextRequest) {
  const auth = await requireStockModels(req, { write: true });
  if (auth instanceof NextResponse) return auth;
  const parsed = saveStockModelSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return posErrorResponse("invalid_input", 400);
  try {
    const { model } = await saveStockModel(auth.userId, null, parsed.data);
    await writeAudit(auth.userId, "stock_model_created", { code: model.code, name: model.name }, auth.actor)
      .catch((err) => console.error("[stock-models] audit failed", err));
    return NextResponse.json({ data: model }, { status: 201 });
  } catch (err) {
    return stockModelErrorResponse(err);
  }
}
