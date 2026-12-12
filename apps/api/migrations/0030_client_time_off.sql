-- 0030_client_time_off: days (or part of one day) a client is away, entered by the scheduling team
-- (families don't sign in). New drafts leave out standing sessions that fall in it, goals show
-- "Away" instead of short, and booking and draft checks warn. PHI (ties a client to absences):
-- soft-deleted, every read and change audited with ids and counts only (never the note).

CREATE TABLE client_time_off (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  -- Part of a day: both or neither, only on a single day.
  start_time  time,
  end_time    time,
  reason      text NOT NULL CHECK (reason IN ('vacation', 'sick', 'school', 'other')),
  note        text CHECK (char_length(note) <= 200),
  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (starts_on <= ends_on),
  CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CHECK (start_time IS NULL OR starts_on = ends_on),
  CHECK (start_time IS NULL OR end_time = '24:00' OR start_time < end_time)
);
CREATE INDEX client_time_off_client_dates ON client_time_off (client_id, starts_on, ends_on) WHERE deleted_at IS NULL;
CREATE TRIGGER client_time_off_updated_at BEFORE UPDATE ON client_time_off FOR EACH ROW EXECUTE FUNCTION set_updated_at();
