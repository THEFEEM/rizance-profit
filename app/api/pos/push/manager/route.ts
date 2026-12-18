import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { posErrorResponse, requireManagerUnlock, requirePosSessionAndPlan } from "@/lib/pos-auth";
import { managerPushEnabled, setManagerPushSub } from "@/lib/pos-push-queries";

/**
 * /api/pos/push/manager — "แจ้งเตือนผู้จัดการ" บนเครื่องนี้ (0112 · demo-1226)
 *
 * GET  ?endpoint=…            → { enabled } ของเครื่องนี้
 * POST { endpoint, keys, enabled } → เปิด/ปิด (ต้องปลดล็อกผู้จัดการ)
 *
 * เครื่องที่เปิดไว้จะได้แจ้งเตือนเรื่องเงิน (ยกเลิกบิล) · เครื่องอื่นของร้านไม่ได้
 */

const bodySchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({
    p256dh: z.string().min(10).max(300),
    auth: z.string().min(5).max(300),
  }),
  enabled: z.boolean(),
});

export async function GET(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const endpoint = req.nextUrl.searchParams.get("endpoint");
  if (!endpoint || endpoint.length > 1000) return posErrorResponse("invalid_input", 400);
  return NextResponse.json({ data: { enabled: await managerPushEnabled(userId, endpoint) } });
}

export async function POST(req: NextRequest) {
  const userId = await requirePosSessionAndPlan(req);
  if (userId instanceof NextResponse) return userId;
  const gate = await requireManagerUnlock(req, userId);
  if (gate) return gate;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return posErrorResponse("invalid_json", 400);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return posErrorResponse("invalid_input", 400);

  const { enabled, ...sub } = parsed.data;
  await setManagerPushSub(userId, sub, enabled);
  return NextResponse.json({ data: { enabled } });
}
