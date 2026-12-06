CREATE TABLE IF NOT EXISTS shop_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('income', 'expense')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 50),
  icon text NOT NULL DEFAULT 'tag',
  pinned boolean NOT NULL DEFAULT false,
  archived boolean NOT NULL DEFAULT false,
  UNIQUE (user_id, id)
);
ALTER TABLE shop_categories ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX IF NOT EXISTS shop_categories_unique_name
  ON shop_categories (user_id, kind, lower(name));
ALTER TABLE income_entries ADD COLUMN IF NOT EXISTS shop_category_id uuid
  REFERENCES shop_categories(id);
ALTER TABLE expense_entries ADD COLUMN IF NOT EXISTS shop_category_id uuid
  REFERENCES shop_categories(id);
CREATE INDEX IF NOT EXISTS income_entries_shop_category_idx ON income_entries (shop_category_id);
CREATE INDEX IF NOT EXISTS expense_entries_shop_category_idx ON expense_entries (shop_category_id);
