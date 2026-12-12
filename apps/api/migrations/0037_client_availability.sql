-- 0037_client_availability: scheduling plan step 11a. When a client can come (weekly windows, each
-- with a setting and, for clinic, a location; optional dates), and the therapists the family prefers.
-- Ours only (never written to Clockify). PHI.
CREATE TABLE client_availability (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time  time NOT NULL,
  end_time    time NOT NULL,
  setting     text CHECK (setting IN ('clinic', 'in_home', 'online', 'community', 'school')),
  location    text CHECK (location IS NULL OR (btrim(location) <> '' AND length(location) <= 120)),
  starts_on   date,
  ends_on     date,
  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (start_time < end_time),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR starts_on <= ends_on)
);
CREATE INDEX client_availability_client_idx ON client_availability (client_id, weekday) WHERE deleted_at IS NULL;
CREATE TRIGGER client_availability_set_updated_at
  BEFORE UPDATE ON client_availability
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE client_preferred_staff (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  staff_id    uuid NOT NULL REFERENCES staff (id),
  note        text CHECK (note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 200)),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX client_preferred_staff_pair ON client_preferred_staff (client_id, staff_id) WHERE deleted_at IS NULL;
CREATE TRIGGER client_preferred_staff_set_updated_at
  BEFORE UPDATE ON client_preferred_staff
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
