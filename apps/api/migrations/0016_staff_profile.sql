-- 0016_staff_profile: staff primary location, weekly availability blocks, and time off.
-- Workforce scheduling data, not PHI. Changes are audited in application code.

ALTER TABLE staff
  ADD COLUMN primary_location text
  CHECK (primary_location IS NULL OR (btrim(primary_location) <> '' AND length(primary_location) <= 120));

-- ─── Weekly availability ────────────────────────────────────────────────────
-- Replace-all semantics: PUT /api/staff/:id/availability deletes all blocks for
-- that staff member and inserts the new set inside one transaction. Availability
-- is a schedule template (not PHI), so hard-deleting replaced blocks is intentional.

CREATE TABLE staff_availability (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id   uuid NOT NULL REFERENCES staff (id),
  location   text CHECK (location IS NULL OR (btrim(location) <> '' AND length(location) <= 120)),
  weekday    smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time   time NOT NULL,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (start_time < end_time)
);

CREATE INDEX staff_availability_staff_idx
  ON staff_availability (staff_id, weekday, start_time);

CREATE TRIGGER staff_availability_set_updated_at
  BEFORE UPDATE ON staff_availability
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── Time off ───────────────────────────────────────────────────────────────
-- Soft-deleted so history stays intact and referenced by the audit log.

CREATE TABLE staff_time_off (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id   uuid NOT NULL REFERENCES staff (id),
  kind       text NOT NULL CHECK (kind IN ('vacation', 'sick', 'personal', 'training', 'other')),
  starts_on  date NOT NULL,
  ends_on    date NOT NULL,
  note       text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK (starts_on <= ends_on)
);

CREATE INDEX staff_time_off_staff_starts_idx
  ON staff_time_off (staff_id, starts_on DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER staff_time_off_set_updated_at
  BEFORE UPDATE ON staff_time_off
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
