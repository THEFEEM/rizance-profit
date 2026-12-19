import { randomUUID } from "node:crypto";
import { pool, runAiRequestQueries } from "@/lib/db";
import { NextResponse } from "next/server";
import { deductTokensInTransaction, DuplicateAiRequest, type AppContextMode, type TokenAction } from "@/lib/token-budget";
import { tokenQuotaExceededResponse } from "@/lib/subscription-user";
import { AiUnavailableError, aiUnavailableResponse } from "@/lib/ai-error";

export type NoAiResult = (message: string) => string;

const CREDIT_RESTORED = "คืนเครดิตสำหรับคำขอนี้แล้ว";

export async function consumeAiRequest(
  req: Request,
  userId: string,
  action: TokenAction,
  context: { mode: AppContextMode; boothId?: string; expenseReceipt?: boolean },
  work: (noResult: NoAiResult) => Promise<NextResponse>,
) {
  const requestId = req.headers.get("Idempotency-Key") ?? undefined;
  if (requestId !== undefined && !/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) {
    return NextResponse.json({ error: { message: "Invalid Idempotency-Key" } }, { status: 400 });
  }
  const id = requestId ?? randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const charge = await deductTokensInTransaction(client, userId, "free", action, id, context);
    if (!charge.allowed) {
      await client.query("ROLLBACK");
      return tokenQuotaExceededResponse(charge);
    }

    let noUsableResult = false;
    const noResult: NoAiResult = (message) => {
      noUsableResult = true;
      return `${message} · ${CREDIT_RESTORED}`;
    };
    let response: NextResponse;
    try {
      response = await runAiRequestQueries(client, () => work(noResult));
    } catch (workError) {
      await client.query("ROLLBACK");
      // C3 · บอกเหตุผลจริง (หมดเวลา / AI ไม่ว่าง / โควตา) แทนข้อความกลางๆ
      if (workError instanceof AiUnavailableError) return aiUnavailableResponse(workError);
      console.error(`[ai-request] ${action} failed`, workError);
      return NextResponse.json({
        error: { code: "ai_processing_failed", message: "ประมวลผลไม่สำเร็จ คำขอนี้ไม่เสียเครดิต ลองใหม่ได้เลย" },
      }, { status: 500 });
    }

    if (!response.ok) {
      await client.query("ROLLBACK");
      return response;
    }

    if (noUsableResult) {
      const restored = await client.query(
        `WITH refunded AS (
           UPDATE token_consumptions SET refunded_at = now()
           WHERE user_id = $1 AND request_id = $2 AND refunded_at IS NULL
           RETURNING user_id, scope, period, tokens_consumed
         )
         UPDATE token_budgets AS budget
         SET tokens_used = budget.tokens_used - refunded.tokens_consumed, updated_at = now()
         FROM refunded
         WHERE budget.user_id = refunded.user_id
           AND budget.scope = refunded.scope
           AND budget.period IS NOT DISTINCT FROM refunded.period`,
        [userId, id],
      );
      if (restored.rowCount !== 1) throw new Error("Could not restore reserved AI credit");
    }

    await client.query("COMMIT");
    return response;
  } catch (error) {
    await client.query("ROLLBACK");
    if (error instanceof DuplicateAiRequest) {
      return NextResponse.json({ error: { code: "duplicate_ai_request",
        message: "This request was already accepted. Check chat history before sending again." } }, { status: 409 });
    }
    throw error;
  } finally {
    client.release();
  }
}
