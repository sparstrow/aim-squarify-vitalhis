-- 0029_publish_weeks: scheduling assistant step 7. A draft week is marked ready, then published to
-- Clockify. Who and when for both; a short claim so two people can't publish the same week at once.
-- Each draft session already keeps its Clockify entry id (set the moment it's created) and the reason
-- it failed, so a retry creates only the ones still missing.

ALTER TABLE schedule_weeks
  ADD COLUMN ready_by      uuid REFERENCES users (id),
  ADD COLUMN ready_at      timestamptz,
  ADD COLUMN published_by  uuid REFERENCES users (id),
  ADD COLUMN published_at  timestamptz,
  -- Set while a publish runs; a stale claim (over 10 minutes) may be taken over.
  ADD COLUMN publishing_at timestamptz;

-- One draft session becomes at most one Clockify entry.
CREATE UNIQUE INDEX draft_sessions_clockify_entry ON draft_sessions (clockify_entry_id) WHERE clockify_entry_id IS NOT NULL;
