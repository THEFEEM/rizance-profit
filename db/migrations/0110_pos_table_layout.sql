BEGIN;

CREATE TABLE IF NOT EXISTS public.pos_table_zones (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(trim(label)) BETWEEN 1 AND 40),
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  UNIQUE (user_id, id)
);
ALTER TABLE public.pos_table_zones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_table_zones FROM PUBLIC;

ALTER TABLE public.pos_tables
  ADD COLUMN IF NOT EXISTS zone_id uuid,
  ADD COLUMN IF NOT EXISTS layout_cell smallint,
  ADD COLUMN IF NOT EXISTS seat_count smallint NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS layout_shape text NOT NULL DEFAULT 'rect';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pos_tables'::regclass AND conname = 'pos_tables_layout_zone') THEN
    ALTER TABLE public.pos_tables
      ADD CONSTRAINT pos_tables_layout_zone FOREIGN KEY (user_id, zone_id) REFERENCES public.pos_table_zones (user_id, id) DEFERRABLE,
      ADD CONSTRAINT pos_tables_layout_cell_check CHECK (
        (zone_id IS NULL AND layout_cell IS NULL) OR
        (zone_id IS NOT NULL AND layout_cell IS NOT NULL AND layout_cell BETWEEN 0 AND 11)
      ),
      ADD CONSTRAINT pos_tables_seat_count_check CHECK (seat_count BETWEEN 1 AND 100),
      ADD CONSTRAINT pos_tables_shape_check CHECK (layout_shape IN ('rect', 'round')),
      ADD CONSTRAINT pos_tables_layout_position UNIQUE (user_id, zone_id, layout_cell) DEFERRABLE INITIALLY DEFERRED;
  END IF;
END;
$$;

COMMIT;
