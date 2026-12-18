import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requestRoundBill, tableRoundsEnabled } from "@/lib/pos-table-rounds";
import { authRateLimitExceeded, clientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  if (!tableRoundsEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (authRateLimitExceeded(`table-bill:${clientIp(req)}`) !== null) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const input = z.object({ orderAccessToken: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  if (!(await requestRoundBill(input.data.orderAccessToken))) {
    return NextResponse.json({ error: "table_round_closed" }, { status: 409 });
  }
  return NextResponse.json({ data: { ok: true } });
}
