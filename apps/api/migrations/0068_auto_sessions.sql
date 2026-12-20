-- 0068_auto_sessions: sessions made ahead from standing sessions by the scheduled "Make sessions ahead"
-- job (and topped up on later runs).
-- clinic_settings.auto_session_weeks: how many weeks ahead the job looks (policy, so a setting).
-- schedule_weeks.made_by_job: the week was built by the job, so the job may also publish it. A week a
-- person started is only topped up, never published by the job.

ALTER TABLE clinic_settings
  ADD COLUMN auto_session_weeks integer NOT NULL DEFAULT 5 CHECK (auto_session_weeks BETWEEN 1 AND 12);

ALTER TABLE schedule_weeks ADD COLUMN made_by_job boolean NOT NULL DEFAULT false;
