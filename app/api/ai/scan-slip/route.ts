import { NextRequest, NextResponse } from "next/server";
import { scanSlip } from "@/lib/ai-slip";
import { checkImageInput } from "@/lib/ai/input-limits";
import { aiInputErrorResponse, aiRateLimitedResponse } from "@/lib/ai/route-responses";
import { aiRateLimitExceeded } from "@/lib/rate-limit";
import { getCurrentUser } from "@/lib/session";
import {
  getActiveSubscriptionPlan,
  tokenQuotaExceededResponse,
} from "@/lib/subscription-user";
import { checkAndDeductTokens, resolveTokenScope } from "@/lib/token-budget";

/**
 * สแกนสลิปแบบคืนผลอย่างเดียว (ไม่บันทึกรายการ)
 * เดิมเรียก OpenAI โดยไม่หัก token และไม่มี rate limit (AI-4) — ตอนนี้ผ่านด่านเดียวกับ /api/chat/scan:
 * auth → validate → ขนาดรูป → rate limit ต่อผู้ใช้ → token budget (scan_slip) → AI
 */

type ScanSlipBody = {
  imageBase64?: unknown;
  mediaType?: unknown;
  kind?: unknown;
  slipType?: unknown;
};

function isSupportedMediaType(value: unknown): value is "image/jpeg" | "image/png" {
  return value === "image/jpeg" || value === "image/png";
}

function isSupportedKind(value: unknown): value is "income" | "expense" {
  return value === "income" || value === "expense";
}

function isSupportedSlipType(value: unknown): value is "transfer" | "receipt" {
  return value === "transfer" || value === "receipt";
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: ScanSlipBody;
  try {
    body = (await req.json()) as ScanSlipBody;
  } catch {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  const { imageBase64, mediaType, kind, slipType } = body;
  if (
    typeof imageBase64 !== "string" ||
    imageBase64.trim() === "" ||
    !isSupportedKind(kind)
  ) {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  if (mediaType != null && !isSupportedMediaType(mediaType)) {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  if (slipType != null && !isSupportedSlipType(slipType)) {
    return NextResponse.json({ error: "invalid input" }, { status: 400 });
  }

  const inputViolation = checkImageInput({ imageBase64 });
  if (inputViolation) return aiInputErrorResponse(inputViolation);

  const retryAfter = aiRateLimitExceeded(user.id);
  if (retryAfter !== null) return aiRateLimitedResponse(retryAfter);

  const activePlan = await getActiveSubscriptionPlan(user.id);
  const scope = resolveTokenScope("regular", activePlan);
  const check = await checkAndDeductTokens(user.id, scope, "scan_slip");
  if (!check.allowed) {
    return tokenQuotaExceededResponse(check);
  }

  const result = await scanSlip(
    imageBase64,
    isSupportedMediaType(mediaType) ? mediaType : "image/jpeg",
    kind,
    isSupportedSlipType(slipType) ? slipType : "transfer",
  );

  if (result.unavailable) {
    // ไม่ส่งรายละเอียด upstream ออกไป — log ฝั่ง server อยู่ใน lib/ai/openai-client
    return NextResponse.json({ error: "scan unavailable" }, { status: 503 });
  }

  return NextResponse.json({ ok: true, result });
}
