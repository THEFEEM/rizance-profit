import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { centsToDecimalString, toCents } from "@/lib/money";
import { getCashierSettings, updateCashierSettings } from "@/lib/pos-cashier-queries";

/** A9/A10 (T13) — GET/PATCH { requireCashierPin?, discountAlertPct?: "20" | null } */
export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  return NextResponse.json({ data: await getCashierSettings(userId) });
}

export async function PATCH(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const gate = await requireManagerUnlock(req, userId);
  if (gate) return gate;

  let body: { requireCashierPin?: unknown; discountAlertPct?: unknown };
  try {
    body = (await req.json()) ?? {};
  } catch {
    return posErrorResponse("invalid_json", 400);
  }
  const input: { requireCashierPin?: boolean; discountAlertPct?: string | null } = {};
  if (body.requireCashierPin !== undefined) {
    if (typeof body.requireCashierPin !== "boolean") return posErrorResponse("invalid_input", 400);
    input.requireCashierPin = body.requireCashierPin;
  }
  if (body.discountAlertPct !== undefined) {
    if (body.discountAlertPct === null) input.discountAlertPct = null;
    else if (typeof body.discountAlertPct === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(body.discountAlertPct.trim())) {
      const cents = toCents(body.discountAlertPct.trim());
      if (cents <= 0 || cents > 10000) return posErrorResponse("invalid_input", 400);
      input.discountAlertPct = centsToDecimalString(cents);
    } else return posErrorResponse("invalid_input", 400);
  }
  await updateCashierSettings(userId, input);
  return NextResponse.json({ data: await getCashierSettings(userId) });
}
