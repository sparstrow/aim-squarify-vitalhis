-- 0009_staff: staff, found from the Clockify detailed report (limited members aren't in the users API).
-- Keyed on the Clockify user id, which never changes; the name follows Clockify on every sync.
CREATE TABLE staff (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     text NOT NULL REFERENCES clockify_workspaces (id),
  clockify_user_id text NOT NULL,
  name             text NOT NULL,
  -- Start of the newest session the name was read from. A name only replaces one read from an
  -- older-or-equal session, so a backfill of old history never overwrites a newer name.
  name_seen_at     timestamptz NOT NULL,
  -- Set here (or by importing Clockify's member list), never by the sync. New staff start active.
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  UNIQUE (workspace_id, clockify_user_id)
);
CREATE INDEX staff_name_idx ON staff (lower(name)) WHERE deleted_at IS NULL;

CREATE TRIGGER staff_set_updated_at
  BEFORE UPDATE ON staff
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Everyone in the sessions already synced.
INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at)
SELECT DISTINCT ON (workspace_id, clockify_user_id) workspace_id, clockify_user_id, user_name, start_at
  FROM clockify_time_entries
 WHERE clockify_user_id IS NOT NULL AND user_name IS NOT NULL AND btrim(user_name) <> ''
 ORDER BY workspace_id, clockify_user_id, start_at DESC;

-- Saved views for the Staff table.
ALTER TABLE table_views DROP CONSTRAINT table_views_table_key_check;
ALTER TABLE table_views ADD CONSTRAINT table_views_table_key_check
  CHECK (table_key IN ('appointments', 'clients', 'services', 'staff'));
