import "server-only";

import { pool } from "@/lib/db";
import { randomUUID } from "node:crypto";
import { planExpiresAt, resolveActivePlan } from "@/lib/subscription-plan";

export const TOKEN_COSTS = {
  rizq_chat: 1500,
  scan_slip: 800,
  scan_receipt: 3000,
} as const;

export type TokenAction = keyof typeof TOKEN_COSTS;

const FREE_CREDIT_UNIT = 1000;

function actionCost(scope: string, action: TokenAction): number {
  return scope === "free"
    ? FREE_CREDIT_UNIT * (action === "scan_receipt" ? 2 : 1)
    : TOKEN_COSTS[action];
}

export const PLAN_TOKEN_BUDGETS = {
  free: 60_000,
  personal_plus: 300_000,
  business: 900_000,
  event_pass: 200_000,
} as const;

export type TokenBudgetCheckResult =
  | { allowed: true; tokensRemaining: number; creditsDisplay: number }
  | {
      allowed: false;
      tokensUsed: number;
      tokensTotal: number;
      upgradeMessage: string;
    };

export type AppContextMode = "regular" | "personal" | "booth" | "project";

export function getCurrentPeriod(now = new Date()): string {
  const bangkok = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return bangkok.toISOString().slice(0, 7);
}

export function tokensToCredits(tokensRemaining: number, action: TokenAction): number {
  return Math.floor(tokensRemaining / TOKEN_COSTS[action]);
}

export function resolveTokenScope(
  mode: AppContextMode,
  plan: string,
  boothId?: string,
): string {
  // Preserve the previous quota only for accounts with an active legacy pass.
  if (mode === "booth" && boothId && plan === "event_pass") return `booth:${boothId}`;
  if (mode === "regular" && (plan === "business" || plan === "business_pro")) return "business";
  if (mode === "personal" && plan === "personal_plus") return "personal_plus";
  return "free";
}

function budgetPeriod(scope: string): string | null {
  if (scope === "free" || scope === "business" || scope === "personal_plus") return getCurrentPeriod();
  return null;
}

function nextFreeReset(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1, -7)).toISOString();
}

function tokensTotalForScope(scope: string): number {
  if (scope === "free") return PLAN_TOKEN_BUDGETS.free;
  if (scope === "business") return PLAN_TOKEN_BUDGETS.business;
  if (scope === "personal_plus") return PLAN_TOKEN_BUDGETS.personal_plus;
  if (scope.startsWith("booth:")) return PLAN_TOKEN_BUDGETS.event_pass;
  return PLAN_TOKEN_BUDGETS.free;
}

function boothExpiresAt(): Date {
  return planExpiresAt("event_pass");
}

type BudgetRow = {
  tokens_used: number;
  tokens_total: number;
  expires_at: Date | string | null;
};

async function ensureBudgetRow(
  client: import("pg").PoolClient,
  userId: string,
  scope: string,
  period: string | null,
): Promise<void> {
  const periodMatch = period ?? "none";
  const total = tokensTotalForScope(scope);
  const expiresAt = scope.startsWith("booth:") ? boothExpiresAt().toISOString() : null;

  await client.query(
    `INSERT INTO token_budgets (user_id, scope, tokens_total, period, expires_at)
     SELECT $1, $2, $3, $4, $5
     WHERE NOT EXISTS (
       SELECT 1 FROM token_budgets
       WHERE user_id = $1
         AND scope = $2
         AND COALESCE(period, 'none') = $6
     )
     ON CONFLICT DO NOTHING`,
    [userId, scope, total, period, expiresAt, periodMatch],
  );
}

async function lockBudgetRow(
  client: import("pg").PoolClient,
  userId: string,
  scope: string,
  periodMatch: string,
): Promise<BudgetRow | null> {
  const { rows } = await client.query<BudgetRow>(
    `SELECT tokens_used, tokens_total, expires_at
     FROM token_budgets
     WHERE user_id = $1
       AND scope = $2
       AND COALESCE(period, 'none') = $3
     FOR UPDATE`,
    [userId, scope, periodMatch],
  );
  return rows[0] ?? null;
}

export class DuplicateAiRequest extends Error {}

type ConsumptionOptions = {
  requestId?: string;
  mode: AppContextMode;
  boothId?: string;
  expenseReceipt?: boolean;
};

export async function deductTokensInTransaction(
  client: import("pg").PoolClient,
  userId: string,
  scope: string,
  action: TokenAction,
  requestId: string,
  options?: ConsumptionOptions,
): Promise<TokenBudgetCheckResult> {
  // Serialize plan selection with Stripe updates, and deduplicate across modes and periods.
  const { rows: [user] } = await client.query<{
    subscription_plan: string; subscription_expires_at: Date | null;
  }>("SELECT subscription_plan, subscription_expires_at FROM users WHERE id = $1 FOR UPDATE", [userId]);
  if (!user) throw new Error("AI credit account no longer exists");
  const previous = await client.query(
    "SELECT 1 FROM token_consumptions WHERE user_id = $1 AND request_id = $2", [userId, requestId],
  );
  if (previous.rowCount) throw new DuplicateAiRequest();

  if (options) {
    const plan = resolveActivePlan(user.subscription_plan, user.subscription_expires_at);
    scope = resolveTokenScope(options.mode, plan, options.boothId);
    if (options.expenseReceipt && scope === "free") action = "scan_receipt";
  }
  const cost = actionCost(scope, action);
  const period = budgetPeriod(scope);
  const periodMatch = period ?? "none";
  await ensureBudgetRow(client, userId, scope, period);

  const row = await lockBudgetRow(client, userId, scope, periodMatch);
  if (!row) {
    return {
      allowed: false,
      tokensUsed: 0,
      tokensTotal: tokensTotalForScope(scope),
      upgradeMessage: "AI credits หมดแล้ว — อัพเกรดเพื่อใช้ต่อ",
    };
  }

  if (scope.startsWith("booth:") && row.expires_at) {
    const expires =
      row.expires_at instanceof Date ? row.expires_at : new Date(row.expires_at);
    if (!Number.isNaN(expires.getTime()) && expires <= new Date()) {
      return {
        allowed: false,
        tokensUsed: row.tokens_used,
        tokensTotal: row.tokens_total,
        upgradeMessage: "AI credits หมดแล้ว — อัพเกรดเพื่อใช้ต่อ",
      };
    }
  }

  const tokensUsed = Number(row.tokens_used);
  const tokensTotal = Number(row.tokens_total);

  if (tokensUsed + cost > tokensTotal) {
    return {
      allowed: false,
      tokensUsed,
      tokensTotal,
      upgradeMessage: "AI credits หมดแล้ว — อัพเกรดเพื่อใช้ต่อ",
    };
  }

  await client.query(
    `UPDATE token_budgets
     SET tokens_used = tokens_used + $1, updated_at = now()
     WHERE user_id = $2
       AND scope = $3
       AND COALESCE(period, 'none') = $4`,
    [cost, userId, scope, periodMatch],
  );

  const remaining = tokensTotal - tokensUsed - cost;
  await client.query(
    `INSERT INTO token_consumptions
      (user_id, request_id, scope, period, action, tokens_consumed, balance_before, balance_after)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [userId, requestId, scope, period, action, cost, tokensTotal - tokensUsed, remaining],
  );
  return {
    allowed: true,
    tokensRemaining: remaining,
    creditsDisplay: Math.floor(remaining / cost),
  };
}

export async function checkAndDeductTokens(
  userId: string,
  scope: string,
  action: TokenAction,
  options?: ConsumptionOptions,
): Promise<TokenBudgetCheckResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await deductTokensInTransaction(
      client, userId, scope, action, options?.requestId ?? randomUUID(), options,
    );
    await client.query(result.allowed ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export type TokenBudgetSummary = {
  used: number;
  total: number;
  remaining: number;
  creditsRemaining: Record<TokenAction, number>;
  freeMonthly?: { remaining: number; total: number; resetsAt: string };
  expiresAt?: string;
};

export async function getTokenBudgetSummary(
  userId: string,
  scope: string,
): Promise<TokenBudgetSummary> {
  const period = budgetPeriod(scope);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await ensureBudgetRow(client, userId, scope, period);
    const row = await lockBudgetRow(client, userId, scope, period ?? "none");
    await client.query("COMMIT");

    const used = row ? Number(row.tokens_used) : 0;
    const total = row ? Number(row.tokens_total) : tokensTotalForScope(scope);
    const expiresAt = row?.expires_at ? new Date(row.expires_at).toISOString() : undefined;
    const remaining = expiresAt && Date.parse(expiresAt) <= Date.now() ? 0 : Math.max(0, total - used);

    return {
      used,
      total,
      remaining,
      expiresAt,
      creditsRemaining: {
        rizq_chat: Math.floor(remaining / actionCost(scope, "rizq_chat")),
        scan_slip: Math.floor(remaining / actionCost(scope, "scan_slip")),
        scan_receipt: Math.floor(remaining / actionCost(scope, "scan_receipt")),
      },
      ...(scope === "free" && {
        freeMonthly: {
          remaining: Math.floor(remaining / FREE_CREDIT_UNIT),
          total: total / FREE_CREDIT_UNIT,
          resetsAt: nextFreeReset(period ?? getCurrentPeriod()),
        },
      }),
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
