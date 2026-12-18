BEGIN;

CREATE TABLE profit_staff_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email))),
  branch_ids uuid[] NOT NULL CHECK (cardinality(branch_ids) > 0),
  actor_id uuid REFERENCES users(id) ON DELETE CASCADE,
  invite_digest text UNIQUE,
  invite_expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  revoked_at timestamptz,
  UNIQUE (owner_id, email),
  CHECK (actor_id IS NULL OR actor_id <> owner_id)
);

ALTER TABLE profit_staff_access ENABLE ROW LEVEL SECURITY;
CREATE INDEX profit_staff_access_actor_idx ON profit_staff_access (actor_id) WHERE revoked_at IS NULL;

ALTER TABLE branches ADD CONSTRAINT branches_owner_id_unique UNIQUE (user_id, id);
ALTER TABLE income_entries
  ADD COLUMN branch_id uuid,
  ADD COLUMN recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT income_entries_owner_branch_fk FOREIGN KEY (user_id, branch_id) REFERENCES branches(user_id, id);
ALTER TABLE expense_entries
  ADD COLUMN branch_id uuid,
  ADD COLUMN recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT expense_entries_owner_branch_fk FOREIGN KEY (user_id, branch_id) REFERENCES branches(user_id, id);

CREATE INDEX income_entries_staff_idx ON income_entries (user_id, branch_id, recorded_by, entry_date DESC) WHERE branch_id IS NOT NULL;
CREATE INDEX expense_entries_staff_idx ON expense_entries (user_id, branch_id, recorded_by, entry_date DESC) WHERE branch_id IS NOT NULL;

COMMIT;
