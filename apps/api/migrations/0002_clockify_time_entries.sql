-- 0002_clockify_time_entries: sessions synced from Clockify's detailed report.
-- Clockify stays the system of record for time entries; this is a read copy
-- the app can query, filter and join. Project name = client, task = service.
-- These rows are PHI.

-- Workspaces we sync (names refreshed from Clockify on every sync).
CREATE TABLE clockify_workspaces (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER clockify_workspaces_set_updated_at
  BEFORE UPDATE ON clockify_workspaces
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE clockify_time_entries (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         text NOT NULL REFERENCES clockify_workspaces (id),
  clockify_id          text NOT NULL,

  clockify_user_id     text,
  user_name            text,
  clockify_project_id  text,
  project_name         text,
  clockify_client_id   text,
  client_name          text,
  clockify_task_id     text,
  task_name            text,
  description          text,

  start_at             timestamptz NOT NULL,
  end_at               timestamptz,
  duration_seconds     integer,
  billable             boolean NOT NULL DEFAULT false,
  rate_cents           bigint,
  amount_cents         bigint,
  currency             text,
  tags                 text[] NOT NULL DEFAULT '{}',

  -- The entry as Clockify returned it, for fields we don't model yet.
  raw                  jsonb NOT NULL,
  -- Hash of raw: lets the sync skip rows that haven't changed.
  source_hash          text NOT NULL,

  first_synced_at      timestamptz NOT NULL DEFAULT now(),
  last_changed_at      timestamptz NOT NULL DEFAULT now(),
  -- Set when the entry disappears from Clockify; cleared if it comes back.
  deleted_in_source_at timestamptz,

  UNIQUE (workspace_id, clockify_id)
);

CREATE INDEX clockify_time_entries_start_idx
  ON clockify_time_entries (start_at DESC, id DESC)
  WHERE deleted_in_source_at IS NULL;
CREATE INDEX clockify_time_entries_ws_start_idx
  ON clockify_time_entries (workspace_id, start_at);
CREATE INDEX clockify_time_entries_user_idx
  ON clockify_time_entries (clockify_user_id, start_at);
CREATE INDEX clockify_time_entries_project_idx
  ON clockify_time_entries (clockify_project_id, start_at);

-- One row per sync of one workspace. error holds a safe summary, never PHI.
CREATE TABLE clockify_sync_runs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id  text NOT NULL,
  trigger       text NOT NULL CHECK (trigger IN ('schedule', 'manual', 'cli')),
  triggered_by  uuid REFERENCES users (id),
  status        text NOT NULL CHECK (status IN ('running', 'succeeded', 'failed')),
  window_start  timestamptz NOT NULL,
  window_end    timestamptz NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  fetched_count integer NOT NULL DEFAULT 0,
  inserted_count integer NOT NULL DEFAULT 0,
  updated_count integer NOT NULL DEFAULT 0,
  removed_count integer NOT NULL DEFAULT 0,
  error         text
);

CREATE INDEX clockify_sync_runs_ws_idx ON clockify_sync_runs (workspace_id, id DESC);
