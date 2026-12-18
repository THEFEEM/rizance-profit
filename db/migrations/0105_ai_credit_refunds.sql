BEGIN;

CREATE TABLE token_consumptions (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  period TEXT,
  action TEXT NOT NULL,
  tokens_consumed INTEGER NOT NULL CHECK (tokens_consumed > 0),
  balance_before INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id),
  CHECK (balance_before - balance_after = tokens_consumed)
);
ALTER TABLE token_consumptions ENABLE ROW LEVEL SECURITY;

COMMIT;
