import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse } from "@/lib/pos-auth";
import { writeAudit } from "@/lib/pos-owner-alerts";
import { saveStockColor } from "@/lib/stock-models";
import { requireStockModels, stockModelErrorResponse } from "@/lib/stock-model-http";
import { saveStockColorSchema } from "@/lib/stock-model-validation";

/** POST /api/pos/stock/colors — เพิ่มสี (ผู้จัดการ · T17) */
export async function POST(req: NextRequest) {
  const auth = await requireStockModels(req, { write: true });
  if (auth instanceof NextResponse) return auth;
  const parsed = saveStockColorSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return posErrorResponse("invalid_input", 400);
  try {
    const color = await saveStockColor(auth.userId, null, parsed.data);
    await writeAudit(auth.userId, "stock_color_created", { code: color.code, name: color.name }, auth.actor)
      .catch((err) => console.error("[stock-colors] audit failed", err));
    return NextResponse.json({ data: color }, { status: 201 });
  } catch (err) {
    return stockModelErrorResponse(err);
  }
}
