-- 0069_jobs: Settings -> Organization -> Scheduled jobs. One row per automatic job (on/off and its
-- schedule preset) and a history of runs. Not PHI: ids, schedules and counts only.
-- The clockify_sync row is created at start-up from CLOCKIFY_SYNC_CRON the first time; after that the
-- schedule lives here, not in env.

CREATE TABLE job_settings (
  job text PRIMARY KEY CHECK (job IN ('auto_sessions', 'clockify_sync', 'last_days')),
  enabled boolean NOT NULL,
  schedule jsonb NOT NULL,
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO job_settings (job, enabled, schedule) VALUES
  ('last_days', true, '{"kind":"daily","time":"00:05"}'),
  ('auto_sessions', false, '{"kind":"weekly","weekday":7,"time":"01:00"}');

CREATE TABLE job_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job text NOT NULL CHECK (job IN ('auto_sessions', 'clockify_sync', 'last_days')),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome text CHECK (outcome IN ('success', 'failed', 'skipped')),
  counts jsonb NOT NULL DEFAULT '{}',
  error_code text,
  triggered_by uuid REFERENCES users (id)
);
CREATE INDEX job_runs_job_started_idx ON job_runs (job, started_at DESC);
