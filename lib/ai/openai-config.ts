/**
 * OpenAI configuration — จุดเดียวที่กำหนด model / limits / การจัดประเภท error
 *
 * · pure module (ไม่มี "server-only", ไม่สร้าง client) เพื่อให้ unit test ด้วย tsx ได้
 * · อ่าน env ฝั่ง server เท่านั้น — ห้ามมี NEXT_PUBLIC_* และห้ามคืนค่า key ออกไปที่ไหน
 * · model ID มาจาก env เท่านั้น (ไม่มี hard-coded fallback) → ไม่ได้ตั้ง = AI ปิดแบบปลอดภัย
 *
 * Env (ดู docs/ai/openai-setup.md):
 *   OPENAI_API_KEY           server-only secret
 *   OPENAI_MODEL             model หลัก (งานวิเคราะห์ / primary tier)
 *   OPENAI_MODEL_ROUTINE     ไม่บังคับ — งาน routine (parse แชท, อ่านสลิป/ใบเสร็จ) · ไม่ตั้ง = ใช้ OPENAI_MODEL
 *   OPENAI_REASONING_EFFORT  ไม่บังคับ — ค่าเริ่มต้น "low" · "off" = ไม่ส่งพารามิเตอร์ reasoning
 */
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "openai";

export type AiTask = "chat_parse" | "slip_scan" | "receipt_scan" | "analysis";
export type AiTier = "routine" | "primary";

/** งานปัจจุบันทั้งหมดเป็นงานดึงข้อมูลแบบ routine · "analysis" สำรองไว้สำหรับฟีเจอร์อธิบายผลในอนาคต */
export const AI_TASK_TIER: Record<AiTask, AiTier> = {
  chat_parse: "routine",
  slip_scan: "routine",
  receipt_scan: "routine",
  analysis: "primary",
};

export type AiTaskLimits = {
  /** timeout ต่อ 1 attempt (ms) */
  timeoutMs: number;
  /** เพดาน output รวม reasoning tokens (Responses API `max_output_tokens`) */
  maxOutputTokens: number;
};

/**
 * เพดานต่องาน — ต่ำกว่าเพดานของ model มาก (GPT-6 family: 128K output) โดยตั้งใจ
 * เพื่อคุมค่าใช้จ่ายและเวลา serverless · ปรับที่นี่ที่เดียว
 */
export const AI_TASK_LIMITS: Record<AiTask, AiTaskLimits> = {
  chat_parse: { timeoutMs: 20_000, maxOutputTokens: 2_000 },
  slip_scan: { timeoutMs: 45_000, maxOutputTokens: 2_000 },
  receipt_scan: { timeoutMs: 60_000, maxOutputTokens: 4_000 },
  analysis: { timeoutMs: 60_000, maxOutputTokens: 4_000 },
};

/** retry ซ้ำได้สูงสุด 1 ครั้ง (SDK retry เฉพาะ error ที่ retry ได้ เช่น 429 ชั่วคราว / 5xx / timeout) */
export const AI_MAX_RETRIES = 1;

type Env = Record<string, string | undefined>;

const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,99}$/;

export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh"] as const;
export type AiReasoningEffort = (typeof REASONING_EFFORTS)[number];
const DEFAULT_REASONING_EFFORT: AiReasoningEffort = "low";

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function isValidModelId(id: string): boolean {
  return MODEL_ID_PATTERN.test(id);
}

/** คืน model สำหรับงานนั้น หรือ null ถ้ายังไม่ได้ตั้งค่า/รูปแบบผิด (fail-closed) */
export function resolveModel(task: AiTask, env: Env = process.env): string | null {
  const primary = clean(env.OPENAI_MODEL);
  const routine = clean(env.OPENAI_MODEL_ROUTINE);
  const chosen = AI_TASK_TIER[task] === "routine" ? (routine ?? primary) : primary;
  if (!chosen || !isValidModelId(chosen)) return null;
  return chosen;
}

export function resolveApiKey(env: Env = process.env): string | null {
  return clean(env.OPENAI_API_KEY);
}

/** null = ไม่ส่งพารามิเตอร์ reasoning (OPENAI_REASONING_EFFORT=off) · ค่าผิดรูปแบบ → ค่าเริ่มต้น */
export function resolveReasoningEffort(env: Env = process.env): AiReasoningEffort | null {
  const raw = clean(env.OPENAI_REASONING_EFFORT)?.toLowerCase();
  if (!raw) return DEFAULT_REASONING_EFFORT;
  if (raw === "off") return null;
  return (REASONING_EFFORTS as readonly string[]).includes(raw)
    ? (raw as AiReasoningEffort)
    : DEFAULT_REASONING_EFFORT;
}

/** สรุปการตั้งค่าแบบปลอดภัย (ไม่มีค่า key) — ใช้ใน smoke test / diagnostics */
export function describeAiConfig(env: Env = process.env): {
  apiKeyConfigured: boolean;
  primaryModel: string | null;
  routineModel: string | null;
  reasoningEffort: AiReasoningEffort | "off";
} {
  return {
    apiKeyConfigured: resolveApiKey(env) !== null,
    primaryModel: resolveModel("analysis", env),
    routineModel: resolveModel("chat_parse", env),
    reasoningEffort: resolveReasoningEffort(env) ?? "off",
  };
}

// ── Error classification ─────────────────────────────────────────────

export type AiErrorKind =
  | "not_configured"
  | "auth"
  | "forbidden"
  | "model_unavailable"
  | "insufficient_quota"
  | "rate_limited"
  | "timeout"
  | "connection"
  | "bad_request"
  | "upstream"
  | "incomplete"
  | "unknown";

/** ข้อมูล error ที่ log/คืนได้อย่างปลอดภัย — ไม่มี message ดิบ (อาจมีเศษ key หรือเนื้อหาผู้ใช้) */
export type ClassifiedAiError = {
  kind: AiErrorKind;
  status: number | null;
  code: string | null;
  requestId: string | null;
};

export function aiError(kind: AiErrorKind): ClassifiedAiError {
  return { kind, status: null, code: null, requestId: null };
}

export function classifyAiError(err: unknown): ClassifiedAiError {
  if (err instanceof APIConnectionTimeoutError || err instanceof APIUserAbortError) {
    return aiError("timeout");
  }
  if (err instanceof APIConnectionError) return aiError("connection");

  if (err instanceof APIError) {
    const status = typeof err.status === "number" ? err.status : null;
    const code = typeof err.code === "string" ? err.code : null;
    const requestId = typeof err.requestID === "string" ? err.requestID : null;
    const base = { status, code, requestId };

    if (status === 401) return { kind: "auth", ...base };
    if (status === 403) return { kind: "forbidden", ...base };
    if (status === 404 || code === "model_not_found") return { kind: "model_unavailable", ...base };
    if (status === 429) {
      return { kind: code === "insufficient_quota" ? "insufficient_quota" : "rate_limited", ...base };
    }
    if (status === 400 || status === 422) return { kind: "bad_request", ...base };
    if (status !== null && status >= 500) return { kind: "upstream", ...base };
    return { kind: "unknown", ...base };
  }

  return aiError("unknown");
}
