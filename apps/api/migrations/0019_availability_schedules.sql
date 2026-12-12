-- 0019_availability_schedules: weekly availability grouped into dated schedules, so someone can
-- have one set of hours for this term and another for the next (e.g. "Fall 2026", Sep 9 – Dec 31).
-- starts_on NULL = from the start; ends_on NULL = ongoing. One person's schedules may not overlap
-- in dates (checked in application code, under a lock on the staff row). Workforce data, not PHI.
-- Schedules and their hours are settings: replaced ones are deleted, changes are audited.

CREATE TABLE staff_availability_schedules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id   uuid NOT NULL REFERENCES staff (id),
  label      text CHECK (label IS NULL OR (btrim(label) <> '' AND length(label) <= 60)),
  starts_on  date,
  ends_on    date,
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on)
);
CREATE INDEX staff_availability_schedules_staff_idx ON staff_availability_schedules (staff_id, starts_on NULLS FIRST);
CREATE TRIGGER staff_availability_schedules_set_updated_at
  BEFORE UPDATE ON staff_availability_schedules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE staff_availability ADD COLUMN schedule_id uuid REFERENCES staff_availability_schedules (id);

-- Hours already entered become one ongoing schedule per person.
INSERT INTO staff_availability_schedules (staff_id, created_by)
SELECT DISTINCT ON (staff_id) staff_id, created_by FROM staff_availability ORDER BY staff_id, created_at;

UPDATE staff_availability a SET schedule_id = s.id FROM staff_availability_schedules s WHERE s.staff_id = a.staff_id;

ALTER TABLE staff_availability ALTER COLUMN schedule_id SET NOT NULL;
CREATE INDEX staff_availability_schedule_idx ON staff_availability (schedule_id, weekday, start_time);
