import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { CASHIER_PIN_RE, EmployeeNotFoundError, setEmployeePin } from "@/lib/pos-cashier-queries";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A9 (T13) — PUT { pin: "1234" | null } ตั้ง/ลบ PIN คนขายของพนักงาน
 * ต้องปลดล็อกโหมดผู้จัดการ · ไม่คืน PIN/hash
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const gate = await requireManagerUnlock(req, userId);
  if (gate) return gate;

  const { id } = await params;
  if (!UUID_RE.test(id)) return posErrorResponse("not_found", 404);

  let pin: string | null;
  try {
    const body = (await req.json()) as { pin?: unknown };
    if (body?.pin === null) pin = null;
    else if (typeof body?.pin === "string" && CASHIER_PIN_RE.test(body.pin.trim())) pin = body.pin.trim();
    else return posErrorResponse("invalid_pin_format", 400);
  } catch {
    return posErrorResponse("invalid_json", 400);
  }

  try {
    await setEmployeePin(userId, id, pin);
  } catch (err) {
    if (err instanceof EmployeeNotFoundError) return posErrorResponse("not_found", 404);
    throw err;
  }
  return NextResponse.json({ data: { hasPin: pin != null } });
}
