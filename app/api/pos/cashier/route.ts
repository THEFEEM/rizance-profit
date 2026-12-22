import { NextRequest, NextResponse } from "next/server";
import { posErrorResponse, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { requestHostname } from "@/lib/jwt";
import { authRateLimitExceeded, clientIp } from "@/lib/rate-limit";
import { CASHIER_COOKIE, cashierCookieOptions, clearCashierCookieOptions, signCashier } from "@/lib/pos-cashier";
import { getCashierSettings, listCashiers, resolveCashier, verifyEmployeePin } from "@/lib/pos-cashier-queries";
import { writeAudit } from "@/lib/pos-owner-alerts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A9 (T13) — GET คนขายของเครื่องนี้ + รายชื่อให้เลือก (ไม่มี PIN/hash) */
export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const [current, cashiers, settings] = await Promise.all([
    resolveCashier(req, userId),
    listCashiers(userId),
    getCashierSettings(userId),
  ]);
  return NextResponse.json({ data: { current, cashiers, required: settings.requireCashierPin } });
}

/** POST { employeeId, pin } — เข้ากะคนขาย (ตั้งคุกกี้ 12 ชม.) */
export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;

  const retryAfter = authRateLimitExceeded(`cashier_pin:${clientIp(req)}`);
  if (retryAfter !== null) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
  }

  let employeeId = "";
  let pin = "";
  try {
    const body = (await req.json()) as { employeeId?: unknown; pin?: unknown };
    employeeId = typeof body?.employeeId === "string" ? body.employeeId : "";
    pin = typeof body?.pin === "string" ? body.pin.trim() : "";
  } catch {
    return posErrorResponse("invalid_json", 400);
  }
  if (!UUID_RE.test(employeeId)) return posErrorResponse("invalid_input", 400);

  const result = await verifyEmployeePin(userId, employeeId, pin);
  if (!result.ok) {
    if (result.reason === "not_found") return posErrorResponse("not_found", 404);
    if (result.reason === "not_set") return posErrorResponse("pin_not_set", 409);
    if (result.reason === "locked") {
      return NextResponse.json(
        { error: "too_many_attempts" },
        { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds ?? 300) } },
      );
    }
    return posErrorResponse("invalid_pin", 401);
  }

  await writeAudit(userId, "cashier_signed_in", { employeeName: result.name }, { kind: "staff", employeeId }).catch((err) =>
    console.error("[cashier] audit failed", err),
  );
  const res = NextResponse.json({ data: { current: { employeeId, name: result.name } } });
  res.cookies.set(CASHIER_COOKIE, await signCashier(userId, employeeId, result.version), cashierCookieOptions(requestHostname(req)));
  return res;
}

/** DELETE — ออกจากกะคนขาย (เครื่องนี้) */
export async function DELETE(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const res = NextResponse.json({ data: { current: null } });
  res.cookies.set(CASHIER_COOKIE, "", clearCashierCookieOptions(requestHostname(req)));
  return res;
}
