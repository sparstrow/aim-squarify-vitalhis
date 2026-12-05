-- 0007_table_views: per-user saved table views.
-- config can hold filter values (e.g. client names), so saved views are stored
-- server-side only (never in localStorage), treated as PHI, and soft-deleted.

CREATE TABLE table_views (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users (id),
  table_key  text NOT NULL CHECK (table_key IN ('appointments', 'clients', 'services')),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  is_default boolean NOT NULL DEFAULT false,
  config     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX table_views_user_table_idx
  ON table_views (user_id, table_key, created_at)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX table_views_one_default_idx
  ON table_views (user_id, table_key)
  WHERE is_default AND deleted_at IS NULL;

CREATE TRIGGER table_views_set_updated_at
  BEFORE UPDATE ON table_views
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
