import OpenAI from "openai";
import { NextResponse } from "next/server";

/**
 * C3 · T3 — เหตุผลที่ AI ทำงานไม่สำเร็จ แยกจาก "อ่านภาพไม่ชัด" (ซึ่งเป็นคำตอบปกติของ AI)
 * เดิม error ทุกแบบถูกกลืนแล้วกลายเป็น "ใช้งานไม่ได้" / "อ่านสลิปไม่ชัด" จนหาสาเหตุไม่ได้
 */
export type AiFailureReason =
  | "timeout"
  | "rate_limit"
  | "quota"
  | "config"
  | "network"
  | "service"
  | "bad_response";

const REASON_MESSAGE: Record<AiFailureReason, string> = {
  timeout: "Rizq ใช้เวลาคิดนานเกินไป (หมดเวลา) กดลองใหม่ได้เลยครับ",
  rate_limit: "ระบบ AI มีคนใช้เยอะในตอนนี้ รอสักครู่แล้วกดลองใหม่ครับ",
  quota: "โควตาระบบ AI ของ Rizance หมดชั่วคราว ทีมงานกำลังแก้ไขครับ",
  config: "ระบบ AI ยังตั้งค่าไม่ครบ ทีมงานกำลังแก้ไขครับ",
  network: "เชื่อมต่อระบบ AI ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วกดลองใหม่ครับ",
  service: "ระบบ AI ขัดข้องชั่วคราว กดลองใหม่ได้เลยครับ",
  bad_response: "Rizq ตอบกลับมาในรูปแบบที่อ่านไม่ได้ กดลองใหม่ได้เลยครับ",
};

/** เหตุที่ผู้ใช้กดลองใหม่แล้วมีโอกาสสำเร็จ */
const RETRYABLE: ReadonlySet<AiFailureReason> = new Set(["timeout", "rate_limit", "network", "service", "bad_response"]);

export class AiUnavailableError extends Error {
  readonly reason: AiFailureReason;
  readonly detail: string;
  constructor(reason: AiFailureReason, detail: string) {
    super(`ai_unavailable:${reason} ${detail}`);
    this.name = "AiUnavailableError";
    this.reason = reason;
    this.detail = detail;
  }
}

export function classifyAiError(error: unknown): AiUnavailableError {
  if (error instanceof AiUnavailableError) return error;
  if (error instanceof OpenAI.APIConnectionTimeoutError) return new AiUnavailableError("timeout", error.message);
  if (error instanceof OpenAI.APIConnectionError) return new AiUnavailableError("network", error.message);
  if (error instanceof OpenAI.APIError) {
    const status = error.status;
    const code = typeof error.code === "string" ? error.code : "";
    const detail = `status=${status ?? "-"} code=${code || "-"} ${error.message}`;
    if (status === 429) return new AiUnavailableError(code === "insufficient_quota" ? "quota" : "rate_limit", detail);
    if (status === 401 || status === 403 || status === 404) return new AiUnavailableError("config", detail);
    if (status === 408) return new AiUnavailableError("timeout", detail);
    if (status !== undefined && status >= 500) return new AiUnavailableError("service", detail);
    return new AiUnavailableError("bad_response", detail);
  }
  if (error instanceof SyntaxError) return new AiUnavailableError("bad_response", error.message);
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return new AiUnavailableError("service", message);
}

/** log ของจริงไว้หาเหตุใน Vercel logs แล้วคืน error ที่จัดประเภทแล้ว */
export function reportAiError(where: string, error: unknown): AiUnavailableError {
  const classified = classifyAiError(error);
  console.error(`[rizq-ai] ${where} reason=${classified.reason} ${classified.detail}`);
  return classified;
}

export function aiUnavailableMessage(reason: AiFailureReason): string {
  return REASON_MESSAGE[reason];
}

/**
 * ตอบ 503 — consumeAiRequest จะ ROLLBACK ทั้งข้อความแชทที่เพิ่งบันทึกและเครดิตที่หักไว้
 * หน้าแชทใช้ retryable เพื่อโชว์ปุ่ม "ลองใหม่"
 */
export function aiUnavailableResponse(error: AiUnavailableError): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "ai_unavailable",
        reason: error.reason,
        retryable: RETRYABLE.has(error.reason),
        message: `${REASON_MESSAGE[error.reason]} (คำขอนี้ไม่เสียเครดิต)`,
      },
    },
    { status: 503 },
  );
}
