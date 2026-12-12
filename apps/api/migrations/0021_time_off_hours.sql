-- 0021_time_off_hours: part-day time off can have several time blocks on its day (off 9–11 and
-- after 2 PM). They move from staff_time_off.start_time / end_time into their own rows; an entry
-- with none is the whole day(s). Blocks only go with a single-day entry (checked in application
-- code, which writes both in one transaction). Workforce data, not PHI.
CREATE TABLE staff_time_off_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  time_off_id uuid NOT NULL REFERENCES staff_time_off (id),
  start_time time NOT NULL,
  end_time time NOT NULL,
  CHECK (start_time < end_time)
);
CREATE INDEX staff_time_off_hours_entry_idx ON staff_time_off_hours (time_off_id, start_time);

INSERT INTO staff_time_off_hours (time_off_id, start_time, end_time)
SELECT id, start_time, end_time FROM staff_time_off WHERE start_time IS NOT NULL;

ALTER TABLE staff_time_off
  DROP CONSTRAINT staff_time_off_part_day_both,
  DROP CONSTRAINT staff_time_off_part_day_one_day,
  DROP CONSTRAINT staff_time_off_part_day_order,
  DROP COLUMN start_time,
  DROP COLUMN end_time;
