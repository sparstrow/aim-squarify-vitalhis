-- 0062_programs: Programs & events (step 1). A program (e.g. a camp) has days, each with therapists
-- (one Clockify entry per therapist per day on a shared project) and clients (prepaid: never billed;
-- session: a normal billable session on the client's own project with a therapist and service; null:
-- not chosen yet). Booking to Clockify is step 2; these tables hold its state.
-- PHI (ties clients to therapists and dates): soft-deleted, every read and write audited.
-- Dates and times are clinic-local wall-clock values, like draft weeks (0028).

CREATE TABLE programs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 120),
  -- The shared Clockify project for therapists' camp entries is a row in clients.
  client_id         uuid REFERENCES clients (id),
  service_id        uuid REFERENCES services (id),
  clockify_tag_id   text,
  clockify_tag_name text,
  location          text CHECK (char_length(location) <= 120),
  room              text CHECK (char_length(room) <= 120),
  -- Short claim while a booking run is in progress (step 2).
  booking_at        timestamptz,
  created_by        uuid REFERENCES users (id),
  updated_by        uuid REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);
CREATE INDEX programs_client_idx ON programs (client_id) WHERE client_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX programs_service_idx ON programs (service_id) WHERE service_id IS NOT NULL AND deleted_at IS NULL;
CREATE TRIGGER programs_updated_at BEFORE UPDATE ON programs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE program_days (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES programs (id),
  on_date    date NOT NULL,
  start_time time NOT NULL,
  minutes    integer NOT NULL CHECK (minutes BETWEEN 5 AND 720),
  label      text CHECK (char_length(label) <= 80),
  created_by uuid REFERENCES users (id),
  updated_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK (extract(epoch FROM start_time) / 60 + minutes <= 1440)
);
CREATE UNIQUE INDEX program_days_program_date_key ON program_days (program_id, on_date) WHERE deleted_at IS NULL;
CREATE TRIGGER program_days_updated_at BEFORE UPDATE ON program_days FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE program_day_staff (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day_id            uuid NOT NULL REFERENCES program_days (id),
  staff_id          uuid NOT NULL REFERENCES staff (id),
  clockify_entry_id text,
  book_error        text,
  book_error_at     timestamptz,
  created_by        uuid REFERENCES users (id),
  updated_by        uuid REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);
CREATE UNIQUE INDEX program_day_staff_day_staff_key ON program_day_staff (day_id, staff_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX program_day_staff_clockify_entry_key ON program_day_staff (clockify_entry_id) WHERE clockify_entry_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX program_day_staff_staff_idx ON program_day_staff (staff_id) WHERE deleted_at IS NULL;
CREATE TRIGGER program_day_staff_updated_at BEFORE UPDATE ON program_day_staff FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE program_clients (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES programs (id),
  client_id  uuid NOT NULL REFERENCES clients (id),
  billing    text CHECK (billing IN ('prepaid', 'session')),
  created_by uuid REFERENCES users (id),
  updated_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX program_clients_program_client_key ON program_clients (program_id, client_id) WHERE deleted_at IS NULL;
CREATE INDEX program_clients_client_idx ON program_clients (client_id) WHERE deleted_at IS NULL;
CREATE TRIGGER program_clients_updated_at BEFORE UPDATE ON program_clients FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE program_day_clients (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day_id            uuid NOT NULL REFERENCES program_days (id),
  program_client_id uuid NOT NULL REFERENCES program_clients (id),
  staff_id          uuid REFERENCES staff (id),
  service_id        uuid REFERENCES services (id),
  clockify_entry_id text,
  book_error        text,
  book_error_at     timestamptz,
  created_by        uuid REFERENCES users (id),
  updated_by        uuid REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz
);
CREATE UNIQUE INDEX program_day_clients_day_client_key ON program_day_clients (day_id, program_client_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX program_day_clients_clockify_entry_key ON program_day_clients (clockify_entry_id) WHERE clockify_entry_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX program_day_clients_program_client_idx ON program_day_clients (program_client_id) WHERE deleted_at IS NULL;
CREATE INDEX program_day_clients_staff_idx ON program_day_clients (staff_id) WHERE staff_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX program_day_clients_service_idx ON program_day_clients (service_id) WHERE service_id IS NOT NULL AND deleted_at IS NULL;
CREATE TRIGGER program_day_clients_updated_at BEFORE UPDATE ON program_day_clients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
