-- 0028_draft_weeks: scheduling assistant step 5. A week (Monday–Sunday) planned in VitalHIS before it
-- goes to Clockify: built from standing sessions, from last week's Clockify sessions, from another
-- draft, or empty, then changed in the Staff and Client week views. Ours only until it's published
-- (step 7). PHI (ties clients to therapists and times): soft-deleted, every read and write audited.
-- Dates and times are clinic-local wall-clock values, like standing sessions.

CREATE TABLE schedule_weeks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start   date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready', 'published')),
  -- How it was started: standing sessions, last week in Clockify, another draft, or empty.
  source       text NOT NULL CHECK (source IN ('standing', 'last_week', 'draft', 'empty')),
  created_by   uuid REFERENCES users (id),
  updated_by   uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE UNIQUE INDEX schedule_weeks_week_start ON schedule_weeks (week_start) WHERE deleted_at IS NULL;
CREATE TRIGGER schedule_weeks_updated_at BEFORE UPDATE ON schedule_weeks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE draft_sessions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_id              uuid NOT NULL REFERENCES schedule_weeks (id),
  -- The standing session it was built from (null when added or copied by hand). "From now on"
  -- changes go back to it.
  standing_session_id  uuid REFERENCES standing_sessions (id),
  client_id            uuid NOT NULL REFERENCES clients (id),
  service_id           uuid NOT NULL REFERENCES services (id),
  staff_id             uuid NOT NULL REFERENCES staff (id),
  on_date              date NOT NULL,
  start_time           time NOT NULL,
  minutes              integer NOT NULL CHECK (minutes BETWEEN 5 AND 720),
  location             text CHECK (char_length(location) <= 120),
  room                 text CHECK (char_length(room) <= 120),
  -- Set once created in Clockify (step 7); a retry only creates those still missing.
  clockify_entry_id    text,
  publish_error        text,
  created_by           uuid REFERENCES users (id),
  updated_by           uuid REFERENCES users (id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  deleted_at           timestamptz,
  CHECK (extract(epoch FROM start_time) / 60 + minutes <= 1440)
);
CREATE INDEX draft_sessions_week ON draft_sessions (week_id) WHERE deleted_at IS NULL;
CREATE INDEX draft_sessions_standing ON draft_sessions (standing_session_id) WHERE standing_session_id IS NOT NULL;
CREATE TRIGGER draft_sessions_updated_at BEFORE UPDATE ON draft_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
