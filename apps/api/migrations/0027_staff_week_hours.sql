-- 0027_staff_week_hours: scheduling assistant step 4. Each therapist's weekly hours goal: the least
-- and most hours a week they should be booked for. Either can be left empty. Shown under their name
-- in the Staff week view. Not PHI (no client data).

ALTER TABLE staff
  ADD COLUMN min_week_hours numeric(4, 1) CHECK (min_week_hours >= 0 AND min_week_hours <= 80 AND min_week_hours * 2 = trunc(min_week_hours * 2)),
  ADD COLUMN max_week_hours numeric(4, 1) CHECK (max_week_hours > 0 AND max_week_hours <= 80 AND max_week_hours * 2 = trunc(max_week_hours * 2)),
  ADD CONSTRAINT staff_week_hours_order CHECK (min_week_hours IS NULL OR max_week_hours IS NULL OR min_week_hours <= max_week_hours);
