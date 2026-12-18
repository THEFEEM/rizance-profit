BEGIN;
CREATE TABLE pos_table_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  table_id uuid NOT NULL REFERENCES pos_tables(id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL DEFAULT now(),
  bill_requested_at timestamptz,
  closed_at timestamptz,
  bill_id uuid UNIQUE REFERENCES pos_bills(id) ON DELETE SET NULL,
  UNIQUE (user_id, id)
);
CREATE UNIQUE INDEX pos_table_rounds_one_open
  ON pos_table_rounds (table_id) WHERE closed_at IS NULL;
ALTER TABLE pos_table_rounds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pos_table_rounds FROM PUBLIC;

ALTER TABLE pos_orders
  ADD COLUMN table_round_id uuid,
  ADD COLUMN table_request_id uuid,
  ADD CONSTRAINT pos_orders_table_round_owner
    FOREIGN KEY (user_id, table_round_id)
    REFERENCES pos_table_rounds(user_id, id) ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT pos_orders_table_request_has_round
    CHECK ((table_round_id IS NULL) = (table_request_id IS NULL));
CREATE UNIQUE INDEX pos_orders_table_round_request
  ON pos_orders (table_round_id, table_request_id) WHERE table_round_id IS NOT NULL;
COMMIT;
