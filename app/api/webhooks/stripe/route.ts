import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { pool } from "@/lib/db";
import { isPaidStripePlan, planExpiresAt, type PaidStripePlan } from "@/lib/subscription-plan";
import { stripe } from "@/lib/stripe";

function sessionSubscriptionId(
  subscription: Stripe.Checkout.Session["subscription"],
): string | null {
  if (!subscription) return null;
  return typeof subscription === "string" ? subscription : subscription.id;
}

function sessionPlan(metadata: Stripe.Metadata | null): PaidStripePlan | null {
  const plan = metadata?.plan;
  if (plan && isPaidStripePlan(plan)) return plan;
  return null;
}

export async function POST(req: NextRequest) {
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    return NextResponse.json({ error: { message: "Missing stripe-signature" } }, { status: 400 });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: { message: "STRIPE_WEBHOOK_SECRET is not configured" } },
      { status: 500 },
    );
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, webhookSecret);
  } catch {
    return NextResponse.json({ error: { message: "Invalid signature" } }, { status: 400 });
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.userId;
      const plan = sessionPlan(session.metadata);
      if (!userId || !plan || session.payment_status !== "paid") break;

      let expiresAt = planExpiresAt(plan, new Date(event.created * 1000));
      const subscriptionId = sessionSubscriptionId(session.subscription);
      if (subscriptionId) {
        const sub = await stripe.subscriptions.retrieve(subscriptionId);
        if (sub.status === "canceled" || sub.status === "incomplete_expired") break;
        expiresAt = new Date(sub.items.data[0].current_period_end * 1000);
      }
      const client = await pool.connect();

      try {
        await client.query("BEGIN");
        const payment = await client.query(
          "SELECT status FROM stripe_payments WHERE stripe_session_id = $1 AND user_id = $2 AND plan = $3 AND amount = $4 AND currency = $5 FOR UPDATE",
          [session.id, userId, plan, session.amount_total, session.currency],
        );
        if (!payment.rowCount) throw new Error("Matching checkout ledger entry unavailable");
        if (payment.rows[0].status !== "pending") {
          await client.query("COMMIT");
          break;
        }
        await client.query(
          `UPDATE users SET
             subscription_plan = $1,
             subscription_expires_at = $2,
             stripe_subscription_id = $3
           WHERE id = $4`,
          [plan, expiresAt.toISOString(), subscriptionId, userId],
        );
        await client.query(
          `UPDATE stripe_payments
           SET status = 'completed', expires_at = $1
           WHERE stripe_session_id = $2`,
          [expiresAt.toISOString(), session.id],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      break;
    }

    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      await pool.query(
        "UPDATE stripe_payments SET status = 'failed' WHERE stripe_session_id = $1 AND status = 'pending'",
        [session.id],
      );
      break;
    }
    case "invoice.payment_succeeded": {
      const invoice = event.data.object as Stripe.Invoice;
      const customerId =
        typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
      if (!customerId) break;

      const reference = invoice.parent?.subscription_details?.subscription;
      const subscriptionId = typeof reference === "string" ? reference : reference?.id;
      if (!subscriptionId) break;
      const periods = invoice.lines.data.filter(line =>
        line.parent?.subscription_item_details?.subscription === subscriptionId &&
        !line.parent.subscription_item_details.proration
      ).map(line => line.period.end);
      if (!periods.length) break;
      await pool.query(
        `UPDATE users SET subscription_expires_at = GREATEST(subscription_expires_at, $1)
         WHERE stripe_customer_id = $2 AND stripe_subscription_id = $3`,
        [new Date(Math.max(...periods) * 1000), customerId, subscriptionId],
      );
      break;
    }

    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer?.id;
      if (!customerId) break;

      await pool.query(
        `UPDATE users SET
           subscription_plan = 'free',
           subscription_expires_at = NULL,
           stripe_subscription_id = NULL
         WHERE stripe_customer_id = $1 AND stripe_subscription_id = $2`,
        [customerId, sub.id],
      );
      break;
    }
  }

  return NextResponse.json({ received: true });
}
