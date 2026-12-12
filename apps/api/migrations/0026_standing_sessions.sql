-- 0026_standing_sessions: scheduling assistant step 3. How each client's agreed schedule is normally
-- booked: one row per weekly session (client, service, therapist, weekday, local start time, length,
-- optional location and room as Clockify values). Each week's draft is built from these (step 5).
-- Ours only, never written to Clockify. PHI: soft-deleted, every read and write audited.
-- Times are clinic-local wall-clock times; starts_on/ends_on (inclusive, ends_on NULL = ongoing)
-- bound which weeks a row applies to.

CREATE TABLE standing_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  service_id  uuid NOT NULL REFERENCES services (id),
  staff_id    uuid NOT NULL REFERENCES staff (id),
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time  time NOT NULL,
  minutes     integer NOT NULL CHECK (minutes BETWEEN 5 AND 720),
  location    text CHECK (location IS NULL OR (btrim(location) <> '' AND length(location) <= 120)),
  room        text CHECK (room IS NULL OR (btrim(room) <> '' AND length(room) <= 120)),
  starts_on   date NOT NULL,
  ends_on     date,
  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (ends_on IS NULL OR starts_on <= ends_on),
  -- Ends by midnight: start + length within the day.
  CHECK (extract(epoch FROM start_time) / 60 + minutes <= 1440)
);
CREATE INDEX standing_sessions_client_idx ON standing_sessions (client_id, weekday, start_time) WHERE deleted_at IS NULL;
CREATE INDEX standing_sessions_staff_idx ON standing_sessions (staff_id, weekday, start_time) WHERE deleted_at IS NULL;
CREATE TRIGGER standing_sessions_set_updated_at
  BEFORE UPDATE ON standing_sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
