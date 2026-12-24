-- 0089_time_off_sessions: a session during its therapist's time off stays, marked with a Session Status
-- ("Therapist time off"), and what was decided for it is kept here (Clockify can't hold it).

-- No row: marked, but nothing decided yet. The session it was replaced by may be moved, cancelled or
-- deleted later, so what to show is worked out when read (lib/time-off-sessions.ts).
CREATE TABLE session_time_off_decisions (
  entry_id       uuid PRIMARY KEY REFERENCES clockify_time_entries (id),
  -- cover: another therapist has it. move: another time with their own therapist. declined: the family doesn't want cover.
  action         text NOT NULL CHECK (action IN ('cover', 'move', 'declined')),
  replacement_id uuid REFERENCES clockify_time_entries (id),
  decided_by     uuid REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CHECK ((action = 'declined') = (replacement_id IS NULL)),
  CHECK (replacement_id <> entry_id)
);
-- A session replaces one other at most.
CREATE UNIQUE INDEX session_time_off_decisions_replacement_key ON session_time_off_decisions (replacement_id) WHERE deleted_at IS NULL AND replacement_id IS NOT NULL;
CREATE TRIGGER session_time_off_decisions_set_updated_at BEFORE UPDATE ON session_time_off_decisions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Sessions made (the job, or publishing a week) during approved time off are marked as they are made.
ALTER TABLE clinic_settings ADD COLUMN mark_time_off_sessions boolean NOT NULL DEFAULT true;

-- The status's name, and which statuses mean the therapist (not the family) cancelled.
UPDATE clinic_settings
   SET name_rules = '{"therapistOffStatus": "Therapist time off", "therapistCancelStatuses": ["Therapist Cancellation"]}'::jsonb || name_rules;
