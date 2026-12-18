BEGIN;
ALTER TABLE pos_table_rounds
  ADD COLUMN guest_count integer CHECK (guest_count BETWEEN 1 AND 999),
  ADD COLUMN customer_name text CHECK (char_length(customer_name) BETWEEN 1 AND 100);
CREATE INDEX pos_table_rounds_user_opened_at ON pos_table_rounds (user_id, opened_at);
COMMIT;
