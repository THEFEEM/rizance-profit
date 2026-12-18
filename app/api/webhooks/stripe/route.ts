import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { applyStripeEvent } from "@/lib/stripe-entitlements";
import { stripe } from "@/lib/stripe";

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

  if (event.livemode !== /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY ?? "")) {
    return NextResponse.json({ error: { message: "Unexpected Stripe event mode" } }, { status: 400 });
  }
  await applyStripeEvent(event);
  return NextResponse.json({ received: true });
}
