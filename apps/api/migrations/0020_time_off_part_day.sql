-- 0020_time_off_part_day: time off for part of a day ("off after 2 PM"). Both times or neither
-- (neither = the whole day), only on a single day, start before end. Workforce data, not PHI.
ALTER TABLE staff_time_off
  ADD COLUMN start_time time,
  ADD COLUMN end_time time,
  ADD CONSTRAINT staff_time_off_part_day_both CHECK ((start_time IS NULL) = (end_time IS NULL)),
  ADD CONSTRAINT staff_time_off_part_day_one_day CHECK (start_time IS NULL OR starts_on = ends_on),
  ADD CONSTRAINT staff_time_off_part_day_order CHECK (start_time IS NULL OR end_time = '24:00' OR start_time < end_time);
