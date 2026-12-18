import { NextResponse } from "next/server";
import { AI_RATE_LIMIT_MESSAGE, type AiInputViolation } from "@/lib/ai/input-limits";

/** รูปแบบ error เดียวกับ route แชทเดิม `{ error: { code, message } }` — ChatView แสดง message */
export function aiInputErrorResponse(violation: AiInputViolation) {
  return NextResponse.json(
    { error: { code: violation.code, message: violation.message } },
    { status: violation.status },
  );
}

export function aiRateLimitedResponse(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: { code: "rate_limited", message: AI_RATE_LIMIT_MESSAGE } },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}
