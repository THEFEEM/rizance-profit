import "server-only";

/**
 * OpenAI client กลาง — ทุกการเรียก OpenAI ของ Rizance ต้องผ่าน callOpenAI()
 *
 * · Responses API (`responses.create`) — GPT-6 family ต้องใช้ Responses สำหรับ tool calling
 * · store:false — ไม่ให้ OpenAI เก็บ response ไว้ดึงภายหลัง
 * · timeout / max_output_tokens / retry ตามงาน (AI_TASK_LIMITS) — ไม่มี retry ไม่จำกัด
 * · error → ClassifiedAiError (kind/status/code/requestId) — ไม่ log message ดิบ ไม่ log prompt/รูป
 * · model มาจาก env ผ่าน resolveModel() เท่านั้น — client ฝั่งเบราว์เซอร์เลือก model ไม่ได้
 */
import OpenAI from "openai";
import type {
  FunctionTool,
  ResponseCreateParamsNonStreaming,
  ResponseInput,
  ToolChoiceFunction,
} from "openai/resources/responses/responses";
import {
  AI_MAX_RETRIES,
  AI_TASK_LIMITS,
  aiError,
  classifyAiError,
  resolveApiKey,
  resolveModel,
  resolveReasoningEffort,
  type AiTask,
  type ClassifiedAiError,
} from "@/lib/ai/openai-config";

/** รูปร่างขั้นต่ำของ response ที่ใช้ — ทำให้ inject fake ใน test ได้ */
export type AiResponseLike = {
  status?: string | null;
  output_text?: string | null;
  output?: Array<{
    type: string;
    name?: string;
    arguments?: string;
    content?: Array<{ type: string; text?: string }>;
  }>;
};

export type AiResponsesApi = {
  create(
    body: ResponseCreateParamsNonStreaming,
    options: { timeout: number; maxRetries: number },
  ): Promise<AiResponseLike>;
};

let cachedKey: string | null = null;
let cachedApi: AiResponsesApi | null = null;
let testApi: AiResponsesApi | null = null;

/** test-only: แทนที่ Responses API ด้วย fake (ไม่มี network) · ส่ง null เพื่อคืนค่าเดิม */
export function __setAiResponsesApiForTests(api: AiResponsesApi | null): void {
  testApi = api;
}

function getResponsesApi(apiKey: string): AiResponsesApi {
  if (testApi) return testApi;
  if (cachedApi && cachedKey === apiKey) return cachedApi;
  const client = new OpenAI({ apiKey, maxRetries: AI_MAX_RETRIES });
  cachedKey = apiKey;
  cachedApi = {
    create: (body, options) => client.responses.create(body, options) as Promise<AiResponseLike>,
  };
  return cachedApi;
}

/** แปลง JSON schema เป็น function tool ของ Responses API (strict:false = พฤติกรรมเดียวกับ Chat Completions เดิม) */
export function functionTool(
  name: string,
  description: string,
  parameters: Record<string, unknown>,
): FunctionTool {
  return { type: "function", name, description, parameters, strict: false };
}

export type AiFunctionCall = { name: string; args: Record<string, unknown> };

export type AiCallResult =
  | { ok: true; model: string; functionCall: AiFunctionCall | null; text: string | null }
  | { ok: false; error: ClassifiedAiError };

export type AiCallRequest = {
  instructions?: string;
  input: string | ResponseInput;
  tools?: FunctionTool[];
  toolChoice?: "auto" | "required" | ToolChoiceFunction;
};

function parseArgs(json: string | undefined): Record<string, unknown> {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function extractFunctionCall(res: AiResponseLike): AiFunctionCall | null {
  const item = res.output?.find((o) => o.type === "function_call" && typeof o.name === "string");
  if (!item || !item.name) return null;
  return { name: item.name, args: parseArgs(item.arguments) };
}

function extractText(res: AiResponseLike): string | null {
  if (typeof res.output_text === "string" && res.output_text.trim() !== "") {
    return res.output_text.trim();
  }
  const parts: string[] = [];
  for (const item of res.output ?? []) {
    if (item.type !== "message") continue;
    for (const c of item.content ?? []) {
      if (c.type === "output_text" && typeof c.text === "string") parts.push(c.text);
    }
  }
  const joined = parts.join("").trim();
  return joined === "" ? null : joined;
}

let warnedNotConfigured = false;

function logFailure(task: AiTask, model: string | null, error: ClassifiedAiError): void {
  if (error.kind === "not_configured") {
    if (warnedNotConfigured) return;
    warnedNotConfigured = true;
  }
  // เฉพาะ metadata — ห้ามใส่ err.message, prompt, รูป หรือ key
  console.error(
    "[ai] openai request failed",
    JSON.stringify({ task, model, kind: error.kind, status: error.status, code: error.code, requestId: error.requestId }),
  );
}

export async function callOpenAI(task: AiTask, req: AiCallRequest): Promise<AiCallResult> {
  if (process.env.RIZQ_FREE_PREVIEW === "1") {
    return { ok: false, error: aiError("not_configured") };
  }
  const apiKey = resolveApiKey();
  const model = resolveModel(task);
  if (!apiKey || !model) {
    const error = aiError("not_configured");
    logFailure(task, model, error);
    return { ok: false, error };
  }

  const limits = AI_TASK_LIMITS[task];
  const effort = resolveReasoningEffort();

  const body: ResponseCreateParamsNonStreaming = {
    model,
    input: req.input,
    store: false,
    max_output_tokens: limits.maxOutputTokens,
    ...(req.instructions ? { instructions: req.instructions } : {}),
    ...(req.tools && req.tools.length > 0
      ? { tools: req.tools, tool_choice: req.toolChoice ?? "auto" }
      : {}),
    ...(effort ? { reasoning: { effort } } : {}),
  };

  try {
    const res = await getResponsesApi(apiKey).create(body, {
      timeout: limits.timeoutMs,
      maxRetries: AI_MAX_RETRIES,
    });
    const functionCall = extractFunctionCall(res);
    const text = extractText(res);
    if (!functionCall && !text && res.status === "incomplete") {
      const error = aiError("incomplete");
      logFailure(task, model, error);
      return { ok: false, error };
    }
    return { ok: true, model, functionCall, text };
  } catch (err) {
    const error = classifyAiError(err);
    logFailure(task, model, error);
    return { ok: false, error };
  }
}
