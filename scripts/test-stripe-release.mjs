import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test, after } from "node:test";
import Stripe from "stripe";
import { pgClientOptions } from "./pg-config.mjs";

const db = new URL(process.env.DATABASE_URL ?? "missing:");
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.pathname, "/rizance_stripe_release_test");
pgClientOptions(process.env.DATABASE_URL, { allowProduction: false });

const root = fileURLToPath(new URL("..", import.meta.url));
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return next("data:text/javascript,export%20%7B%7D", context);
    if (specifier === "next/server") return next("next/server.js", context);
    if (specifier.startsWith("@/")) {
      for (const suffix of [".ts", "/index.ts"]) {
        const path = resolve(root, specifier.slice(2) + suffix);
        if (existsSync(path)) return next(pathToFileURL(path).href, context);
      }
    }
    return next(specifier, context);
  },
});

process.env.STRIPE_SECRET_KEY = "sk_test_local_stripe-release_only";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_local_stripe-release_only";
const { pool } = await import("../lib/db.ts");
const { POST } = await import("../app/api/webhooks/stripe/route.ts");
const { getStripe } = await import("../lib/stripe.ts");
const stripe = getStripe();
const subscriptions = new Map();
const userIds = [];
const eventIds = [];
const now = Math.floor(Date.now() / 1000);
const price = {
  id: "price_local", product: "prod_local", unit_amount: 9900,
  currency: "thb", recurring: { interval: "month", interval_count: 1 },
};

stripe.subscriptions.retrieve = async (subId) => {
  const sub = subscriptions.get(subId);
  if (sub instanceof Error) throw sub;
  assert.ok(sub);
  return sub;
};
stripe.checkout.sessions.listLineItems = async () => ({ data: [{ quantity: 1, price }] });

async function makeUser() {
  const customer = "cus_" + randomUUID();
  const { rows: [user] } = await pool.query(
    "INSERT INTO users (email, shop_name, stripe_customer_id) VALUES ($1, 'Stripe Release QA', $2) RETURNING id",
    [randomUUID() + "@stripe-release.invalid", customer],
  );
  userIds.push(user.id);
  return { ...user, customer };
}

async function checkout(user, created = now) {
  const id = "cs_test_" + randomUUID();
  const subId = "sub_" + randomUUID();
  await pool.query(
    "INSERT INTO stripe_payments (user_id, stripe_session_id, plan, amount, expires_at) VALUES ($1, $2, 'business', 9900, now())",
    [user.id, id],
  );
  subscriptions.set(subId, { id: subId, customer: user.customer, status: "active", livemode: false,
    items: { has_more: false, data: [{ quantity: 1, price }] } });
  return { id, customer: user.customer, subscription: subId, status: "complete", created, mode: "subscription",
    amount_total: 9900, currency: "thb", payment_status: "paid", metadata: { userId: user.id, plan: "business" } };
}

function makeEvent(type, object, created = now, livemode = false) {
  const id = "evt_" + randomUUID();
  eventIds.push(id);
  return { id, type, created, livemode, data: { object } };
}

function send(event, invalidSignature = false) {
  const body = JSON.stringify(event);
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload: body, secret: process.env.STRIPE_WEBHOOK_SECRET,
  });
  return POST(new Request("http://127.0.0.1/api/webhooks/stripe", {
    method: "POST", body, headers: { "stripe-signature": invalidSignature ? "invalid" : signature },
  }));
}

async function account(user) {
  const { rows: [row] } = await pool.query(
    "SELECT subscription_plan AS plan, subscription_expires_at AS expiry, stripe_subscription_id AS sub FROM users WHERE id = $1",
    [user.id],
  );
  return row;
}

after(async () => {
  try {
    await pool.query("DELETE FROM stripe_webhook_events WHERE event_id = ANY($1::text[])", [eventIds]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[]) AND email LIKE '%@stripe-release.invalid'", [userIds]);
  } finally {
    await pool.end();
  }
});

test("verified mode, amount, payment state, active subscription and customer are required", async () => {
  const user = await makeUser();
  const owner = await makeUser();
  const session = await checkout(user);
  for (const fields of [
    { payment_status: "unpaid" }, { payment_status: "no_payment_required" },
    { amount_total: 100 }, { customer: owner.customer },
  ]) {
    assert.equal((await send(makeEvent("checkout.session.completed", { ...session, ...fields }))).status, 200);
    assert.equal((await account(user)).plan, "free");
  }
  const event = makeEvent("checkout.session.completed", session);
  assert.equal((await send(event, true)).status, 400);
  assert.equal((await send(makeEvent(event.type, session, now, true))).status, 400);
  const sub = subscriptions.get(session.subscription);
  subscriptions.set(session.subscription, { ...sub, status: "canceled" });
  assert.equal((await send(makeEvent(event.type, session))).status, 200);
  assert.equal((await account(user)).plan, "free");
  subscriptions.set(session.subscription, sub);
  assert.equal((await send(event)).status, 200);
  assert.equal((await account(user)).plan, "business");
});

test("duplicate concurrency and out-of-order checkout and cancellation preserve the latest entitlement", async () => {
  const user = await makeUser();
  const older = await checkout(user, now - 20);
  const newer = await checkout(user, now - 10);
  const event = makeEvent("checkout.session.async_payment_succeeded", newer);
  const deliveries = await Promise.all(Array.from({ length: 5 }, () => send(event)));
  assert.ok(deliveries.every((response) => response.status === 200));
  const count = await pool.query("SELECT count(*)::int count FROM stripe_webhook_events WHERE event_id = $1", [event.id]);
  assert.equal(count.rows[0].count, 1);
  const newerExpiry = (await account(user)).expiry;
  await send(makeEvent("checkout.session.completed", newer, now + 30));
  await send(makeEvent("checkout.session.completed", older, now + 60));
  assert.deepEqual(await account(user), { plan: "business", expiry: newerExpiry, sub: newer.subscription });
  await send(makeEvent("customer.subscription.deleted", subscriptions.get(older.subscription)));
  assert.equal((await account(user)).sub, newer.subscription);
  await send(makeEvent("customer.subscription.deleted", subscriptions.get(newer.subscription)));
  assert.equal((await account(user)).plan, "free");
});

test("failed/expired checkout stays free and provider failure rolls back event reservation", async () => {
  const user = await makeUser();
  const session = await checkout(user);
  for (const type of ["checkout.session.async_payment_failed", "checkout.session.expired"]) {
    await send(makeEvent(type, session));
    assert.equal((await account(user)).plan, "free");
  }
  const event = makeEvent("checkout.session.async_payment_succeeded", session);
  const sub = subscriptions.get(session.subscription);
  subscriptions.set(session.subscription, new Error("QA temporary provider failure"));
  await assert.rejects(send(event), /QA temporary provider failure/);
  assert.equal((await pool.query("SELECT 1 FROM stripe_webhook_events WHERE event_id = $1", [event.id])).rowCount, 0);
  subscriptions.set(session.subscription, sub);
  await send(event);
  assert.equal((await account(user)).plan, "business");
});

test("paid renewal is monotonic and failed renewal preserves the prior expiry", async () => {
  const user = await makeUser();
  const session = await checkout(user);
  await send(makeEvent("checkout.session.completed", session));
  const paid = {
    customer: user.customer, parent: { subscription_details: { subscription: session.subscription } },
    status: "paid", amount_paid: 9900, billing_reason: "subscription_cycle",
  };
  const changes = (seconds) => ({ ...paid, status_transitions: { paid_at: seconds } });
  await send(makeEvent("invoice.paid", changes(now + 300)));
  const expiry = (await account(user)).expiry;
  assert.equal(expiry.getTime(), (now + 300 + 30 * 86400) * 1000);
  await send(makeEvent("invoice.payment_succeeded", changes(now + 100)));
  await send(makeEvent("invoice.payment_failed", changes(now + 500)));
  assert.deepEqual((await account(user)).expiry, expiry);
});

test("a complimentary Business entitlement survives an unrelated Stripe cancellation", async () => {
  const user = await makeUser();
  await pool.query(
    "UPDATE users SET subscription_plan = 'business', subscription_expires_at = now() + interval '30 days' WHERE id = $1",
    [user.id],
  );
  const previous = await account(user);
  const response = await send(makeEvent("customer.subscription.deleted", {
    id: "sub_" + randomUUID(), customer: user.customer,
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await account(user), previous);
});

test("a session fulfilled before migration cannot extend the existing entitlement on replay", async () => {
  const user = await makeUser();
  const session = await checkout(user, now - 1800);
  await pool.query(
    "UPDATE users SET subscription_plan = 'business', subscription_expires_at = now() + interval '20 days', stripe_subscription_id = $2 WHERE id = $1",
    [user.id, session.subscription],
  );
  await pool.query("UPDATE stripe_payments SET status = 'completed' WHERE stripe_session_id = $1", [session.id]);
  const previous = await account(user);
  assert.equal((await send(makeEvent("checkout.session.completed", session))).status, 200);
  assert.deepEqual(await account(user), previous);
});
