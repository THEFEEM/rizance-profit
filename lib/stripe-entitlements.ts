import type Stripe from "stripe";
import type { PoolClient } from "pg";
import { pool } from "@/lib/db";
import { isPaidStripePlan, PLAN_CONFIG, planExpiresAt, type PaidStripePlan } from "@/lib/subscription-plan";
import { stripe } from "@/lib/stripe";

const checkoutEvents = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded",
  "checkout.session.async_payment_failed", "checkout.session.expired"]);

function objectId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}

function matchesPrice(price: Stripe.Price, plan: PaidStripePlan) {
  const config = PLAN_CONFIG[plan];
  return price.currency === "thb" && price.unit_amount === config.amount
    && (config.mode === "subscription"
      ? price.recurring?.interval === config.interval && price.recurring?.interval_count === 1
      : price.recurring === null);
}

async function fulfillCheckout(client: PoolClient, event: Stripe.Event) {
  const session = event.data.object as Stripe.Checkout.Session;
  const customer = objectId(session.customer);
  if (!customer) return;

  const { rows } = await client.query<{
    user_id: string; plan: string; amount: number; currency: string; status: string; stripe_checkout_created: string | null;
  }>(
    `SELECT p.user_id, p.plan, p.amount, p.currency, p.status, u.stripe_checkout_created
     FROM stripe_payments p JOIN users u ON u.id = p.user_id
     WHERE p.stripe_session_id = $1 AND u.stripe_customer_id = $2 FOR UPDATE OF u, p`,
    [session.id, customer],
  );
  const row = rows[0];
  if (rows.length !== 1 || !isPaidStripePlan(row.plan)
      || session.metadata?.userId !== row.user_id || session.metadata?.plan !== row.plan
      || row.status === "completed" || row.status === "refunded") return;

  if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    await client.query("UPDATE stripe_payments SET status = 'failed' WHERE stripe_session_id = $1", [session.id]);
    return;
  }
  // These plans have a positive price and no approved free trial.
  if (session.status !== "complete" || session.payment_status !== "paid"
      || session.mode !== PLAN_CONFIG[row.plan].mode || session.amount_total !== row.amount
      || session.currency !== row.currency || row.amount !== PLAN_CONFIG[row.plan].amount) return;

  const subId = objectId(session.subscription);
  if (!Number.isSafeInteger(session.created) || session.created <= 0
      || (row.stripe_checkout_created !== null && session.created <= Number(row.stripe_checkout_created))) return;

  if (row.plan !== "event_pass") {
    if (!subId) return;
    const ended = await client.query("SELECT 1 FROM stripe_webhook_events WHERE ended_subscription_id = $1", [subId]);
    if (ended.rowCount) return;
    const sub = await stripe.subscriptions.retrieve(subId);
    if (sub.status !== "active" || objectId(sub.customer) !== customer || sub.livemode !== event.livemode) return;
    const { data: lines } = await stripe.checkout.sessions.listLineItems(session.id, { limit: 2 });
    const item = sub.items.data[0];
    const price = lines[0]?.price;
    if (lines.length !== 1 || lines[0].quantity !== 1 || !price || !matchesPrice(price, row.plan)
        || sub.items.has_more || sub.items.data.length !== 1 || item.quantity !== 1
        || item.price.id !== price.id || objectId(item.price.product) !== objectId(price.product)) return;
  } else if (subId) return;

  const expires = planExpiresAt(row.plan, new Date(event.created * 1000));
  await client.query(
    `UPDATE users SET subscription_plan = $1, subscription_expires_at = $2,
       stripe_subscription_id = $3, stripe_checkout_created = $4 WHERE id = $5`,
    [row.plan, expires, subId ?? null, session.created, row.user_id],
  );
  await client.query("UPDATE stripe_payments SET status = 'completed', expires_at = $2 WHERE stripe_session_id = $1",
    [session.id, expires]);
}

async function renew(client: PoolClient, event: Stripe.Event) {
  const invoice = event.data.object as Stripe.Invoice;
  const customer = objectId(invoice.customer);
  const legacySubscription = (invoice as Stripe.Invoice & { subscription?: string | Stripe.Subscription | null }).subscription;
  const subId = objectId(invoice.parent?.subscription_details?.subscription ?? legacySubscription);
  const paidAt = invoice.status_transitions?.paid_at;
  if (!customer || !subId || !paidAt || invoice.status !== "paid" || invoice.amount_paid <= 0
      || invoice.billing_reason !== "subscription_cycle") return;

  const { rows } = await client.query<{ id: string; subscription_plan: string }>(
    `SELECT id, subscription_plan FROM users
     WHERE stripe_customer_id = $1 AND stripe_subscription_id = $2 FOR UPDATE`, [customer, subId],
  );
  const user = rows[0];
  if (rows.length !== 1 || !isPaidStripePlan(user.subscription_plan) || user.subscription_plan === "event_pass") return;
  const sub = await stripe.subscriptions.retrieve(subId);
  const item = sub.items.data[0];
  if (sub.status !== "active" || objectId(sub.customer) !== customer || sub.livemode !== event.livemode
      || sub.items.has_more || sub.items.data.length !== 1 || item.quantity !== 1
      || !matchesPrice(item.price, user.subscription_plan)) return;

  const expiry = planExpiresAt(user.subscription_plan, new Date(paidAt * 1000));
  await client.query(
    "UPDATE users SET subscription_expires_at = GREATEST(subscription_expires_at, $1) WHERE id = $2",
    [expiry, user.id],
  );
}

export async function applyStripeEvent(event: Stripe.Event) {
  const cancellation = event.type === "customer.subscription.deleted";
  if (!checkoutEvents.has(event.type) && event.type !== "invoice.payment_succeeded"
      && event.type !== "invoice.paid" && !cancellation) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const claim = await client.query(
      "INSERT INTO stripe_webhook_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT DO NOTHING",
      [event.id, event.type],
    );
    if (claim.rowCount) {
      if (checkoutEvents.has(event.type)) await fulfillCheckout(client, event);
      else if (cancellation) {
        const sub = event.data.object as Stripe.Subscription;
        const customer = objectId(sub.customer);
        if (customer) {
          await client.query("SELECT id FROM users WHERE stripe_customer_id = $1 FOR UPDATE", [customer]);
          await client.query("UPDATE stripe_webhook_events SET ended_subscription_id = $1 WHERE event_id = $2",
            [sub.id, event.id]);
          await client.query(
            `UPDATE users SET subscription_plan = 'free', subscription_expires_at = NULL, stripe_subscription_id = NULL
             WHERE stripe_customer_id = $1 AND stripe_subscription_id = $2`, [customer, sub.id],
          );
        }
      } else await renew(client, event);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
