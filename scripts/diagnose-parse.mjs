// Dev diagnostic: one forced function call through the Responses API (real API call — costs tokens).
// Prefer `npm run smoke:openai -- --confirm` (end-to-end through lib/ai). This script is the bare-SDK check.
// Usage: node scripts/diagnose-parse.mjs
// · model มาจาก OPENAI_MODEL_ROUTINE → OPENAI_MODEL (ไม่ hard-code)
// · โหลดเฉพาะตัวแปร OPENAI_* จาก .env.local (ไม่แตะ DATABASE_URL)
// · ไม่พิมพ์ key และไม่พิมพ์ error message ดิบ (อาจมีเศษ key)
import { readFileSync } from "node:fs";
import OpenAI from "openai";

for (const file of [".env.local", ".env"]) {
  try {
    const raw = readFileSync(file, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*(OPENAI_[A-Z_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      let val = m[2].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(m[1] in process.env)) process.env[m[1]] = val;
    }
  } catch {
    // ignore
  }
}

const apiKey = process.env.OPENAI_API_KEY?.trim();
const model = process.env.OPENAI_MODEL_ROUTINE?.trim() || process.env.OPENAI_MODEL?.trim();
if (!apiKey || !model) {
  console.error("NOT CONFIGURED — set OPENAI_API_KEY and OPENAI_MODEL (or OPENAI_MODEL_ROUTINE) in .env.local");
  process.exit(1);
}

const client = new OpenAI({ apiKey, maxRetries: 1, timeout: 20_000 });

try {
  const response = await client.responses.create({
    model,
    store: false,
    max_output_tokens: 1000,
    reasoning: { effort: "low" },
    tools: [
      {
        type: "function",
        name: "record_entry",
        description: "test",
        strict: false,
        parameters: {
          type: "object",
          properties: {
            kind: { type: ["string", "null"], enum: ["income", "expense", null] },
            amount: { type: ["number", "null"] },
            confidence: { type: "string", enum: ["low", "medium", "high"] },
          },
          required: ["kind", "amount", "confidence"],
          additionalProperties: false,
        },
      },
    ],
    tool_choice: { type: "function", name: "record_entry" },
    input: 'ผู้ใช้พิมพ์: "ซื้อกาแฟ 100"',
  });
  const call = response.output.find((o) => o.type === "function_call");
  console.log("OK", model, call?.type === "function_call" ? call.arguments : "(no function call)");
} catch (err) {
  console.error("ERR", JSON.stringify({
    model,
    status: err?.status ?? null,
    code: err?.code ?? null,
    type: err?.type ?? null,
    requestId: err?.requestID ?? null,
  }));
  process.exit(1);
}
