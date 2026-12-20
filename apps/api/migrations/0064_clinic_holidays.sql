-- 0064_clinic_holidays: one list of the days the clinic is closed (Settings > Holidays), for the
-- whole clinic or one location, the whole day or part of it. Replaces location_holidays, which had
-- one list per location and no effect on scheduling. Not PHI.

CREATE TABLE clinic_holidays (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 80),
  on_date        date NOT NULL,
  -- NULL = the whole clinic, in-home and online sessions included.
  location_id    uuid REFERENCES locations (id),
  -- The same day every year, from on_date on.
  repeats_yearly boolean NOT NULL DEFAULT false,
  -- Part-day closure; both NULL = the whole day. 24:00 = to the end of the day.
  start_time     time,
  end_time       time,
  created_by     uuid REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CHECK ((start_time IS NULL) = (end_time IS NULL)),
  CHECK (start_time < end_time)
);
-- One entry per day for the clinic, and one per location.
CREATE UNIQUE INDEX clinic_holidays_day_key
  ON clinic_holidays (on_date, coalesce(location_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE deleted_at IS NULL;
CREATE INDEX clinic_holidays_location_idx ON clinic_holidays (location_id) WHERE location_id IS NOT NULL;
CREATE TRIGGER clinic_holidays_set_updated_at BEFORE UPDATE ON clinic_holidays FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A day every location has under the same name becomes one for the whole clinic; the rest stay with their location.
WITH live AS (
  SELECT h.location_id, h.on_date, btrim(h.name) AS name, h.repeats_yearly
    FROM location_holidays h JOIN locations l ON l.id = h.location_id AND l.deleted_at IS NULL
), everywhere AS (
  SELECT on_date, lower(name) AS key, repeats_yearly, min(name) AS name
    FROM live GROUP BY on_date, lower(name), repeats_yearly
  HAVING count(*) = (SELECT count(*) FROM locations WHERE deleted_at IS NULL)
)
INSERT INTO clinic_holidays (name, on_date, location_id, repeats_yearly)
SELECT name, on_date, NULL, repeats_yearly FROM everywhere
UNION ALL
SELECT l.name, l.on_date, l.location_id, l.repeats_yearly
  FROM live l
 WHERE NOT EXISTS (SELECT 1 FROM everywhere e WHERE e.on_date = l.on_date AND e.key = lower(l.name) AND e.repeats_yearly = l.repeats_yearly);

DROP TABLE location_holidays;

-- The Session Status booked sessions get when the clinic closes that day: part of the name rules.
UPDATE clinic_settings SET name_rules = '{"holidayStatus": "Holiday"}'::jsonb || name_rules;
