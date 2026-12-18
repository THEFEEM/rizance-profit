/**
 * A-3.4 — ยกเลิก Stripe subscription **ก่อน** ลบบัญชี
 *
 * ทำไมต้องก่อน: stripe_customer_id / stripe_subscription_id อยู่บนแถว users
 * ถ้าลบ DB ก่อน เราจะไม่เหลือทางรู้ว่าต้องยกเลิกอะไร และ Stripe จะตัดบัตรรอบถัดไปต่อ
 * (webhook invoice.payment_succeeded จะ UPDATE 0 แถวแล้วตอบ 200 เงียบ ๆ — A-3.3 §3)
 *
 * กติกา
 *   · ไม่มี customer และไม่มี subscription id → ไม่ต้องทำอะไร
 *   · หา subscription ที่ยังไม่จบ **ทุกตัว** ของ customer (ไม่เชื่อ stripe_subscription_id ตัวเดียว
 *     เพราะสมัครซ้ำแล้วค่าเดิมอาจถูกทับ) แล้วยกเลิกทันที (ไม่ใช่ cancel_at_period_end)
 *   · ยกเลิกไปแล้ว / ไม่มีแล้ว (resource_missing) = สำเร็จ
 *   · idempotency key ผูกกับ requestId + subscriptionId → กดซ้ำ/retry ไม่ยิงซ้ำ
 *   · ล้ม / timeout / ไม่มี key → คืน failure ให้ผู้เรียก **ห้ามลบ DB**
 *   · ไม่คืนเงิน ไม่แก้ราคา/แผน ไม่ log รายละเอียดของ Stripe
 */

/** subscription ที่ยังเก็บเงินได้ / อาจเก็บเงินได้ในอนาคต */
const LIVE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid", "incomplete", "paused"]);

export type StripeCancelOutcome =
  | { ok: true; action: "none" | "cancelled" | "already_cancelled"; cancelledCount: number }
  | { ok: false; code: "stripe_unavailable" | "stripe_not_configured" };

type SubLike = { id: string; status: string };

/** ส่วนเล็กที่สุดของ Stripe SDK ที่ต้องใช้ — ให้เทสใส่ของปลอมได้ */
export type StripeSubscriptionsApi = {
  list(params: { customer: string; status: "all"; limit: number }): Promise<{ data: SubLike[] }>;
  retrieve(id: string): Promise<SubLike>;
  cancel(id: string, params: Record<string, never>, options: { idempotencyKey: string }): Promise<SubLike>;
};

export const STRIPE_DELETION_TIMEOUT_MS = 10_000;

function isMissingResource(err: unknown): boolean {
  const e = err as { code?: string; statusCode?: number; type?: string };
  return e?.code === "resource_missing" || e?.statusCode === 404;
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("stripe_timeout"), { code: "stripe_timeout" })), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function deletionIdempotencyKey(requestId: string, subscriptionId: string): string {
  return `acct-del:${requestId}:${subscriptionId}`;
}

async function defaultApi(): Promise<StripeSubscriptionsApi | null> {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  const { stripe } = await import("@/lib/stripe");
  return stripe.subscriptions as unknown as StripeSubscriptionsApi;
}

export async function cancelSubscriptionsForDeletion(params: {
  requestId: string;
  customerId: string | null;
  subscriptionId: string | null;
  api?: StripeSubscriptionsApi | null;
  timeoutMs?: number;
}): Promise<StripeCancelOutcome> {
  const { requestId, customerId, subscriptionId } = params;
  if (!customerId && !subscriptionId) return { ok: true, action: "none", cancelledCount: 0 };

  const api = params.api === undefined ? await defaultApi() : params.api;
  // มีร่องรอย billing แต่ไม่มี key = ยืนยันไม่ได้ว่าจะไม่ถูกเก็บเงินต่อ → ห้ามลบ
  if (!api) return { ok: false, code: "stripe_not_configured" };
  const timeout = params.timeoutMs ?? STRIPE_DELETION_TIMEOUT_MS;

  try {
    // 1 · รวบรวม subscription ที่ต้องพิจารณา
    const candidates = new Map<string, SubLike>();
    if (customerId) {
      try {
        const list = await withTimeout(api.list({ customer: customerId, status: "all", limit: 100 }), timeout);
        for (const s of list.data) candidates.set(s.id, s);
      } catch (err) {
        // customer ถูกลบใน Stripe ไปแล้ว = ไม่มีอะไรให้เก็บเงิน
        if (!isMissingResource(err)) throw err;
      }
    }
    if (subscriptionId && !candidates.has(subscriptionId)) {
      try {
        const s = await withTimeout(api.retrieve(subscriptionId), timeout);
        candidates.set(s.id, s);
      } catch (err) {
        if (!isMissingResource(err)) throw err;
      }
    }

    const live = [...candidates.values()].filter((s) => LIVE_STATUSES.has(s.status));
    if (live.length === 0) {
      return { ok: true, action: candidates.size > 0 ? "already_cancelled" : "none", cancelledCount: 0 };
    }

    // 2 · ยกเลิกทันทีทุกตัว (idempotent ต่อ request + subscription)
    let cancelled = 0;
    for (const s of live) {
      try {
        await withTimeout(api.cancel(s.id, {}, { idempotencyKey: deletionIdempotencyKey(requestId, s.id) }), timeout);
        cancelled++;
      } catch (err) {
        if (isMissingResource(err)) continue; // หายไปแล้วระหว่างทาง = สำเร็จ
        throw err;
      }
    }
    return { ok: true, action: cancelled > 0 ? "cancelled" : "already_cancelled", cancelledCount: cancelled };
  } catch {
    // ไม่ส่งรายละเอียดของ Stripe ออกไป
    return { ok: false, code: "stripe_unavailable" };
  }
}
