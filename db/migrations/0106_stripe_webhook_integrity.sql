BEGIN;

CREATE TABLE public.stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  ended_subscription_id TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX stripe_webhook_ended_subscription_idx
  ON public.stripe_webhook_events (ended_subscription_id)
  WHERE ended_subscription_id IS NOT NULL;

ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ADD COLUMN stripe_checkout_created BIGINT;

COMMIT;
