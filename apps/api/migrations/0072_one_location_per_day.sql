-- 0072_one_location_per_day: a therapist's preference to work at one location per day. A session at
-- another location the same day is then flagged (a warning), whatever the travel time between them.
ALTER TABLE staff ADD COLUMN one_location_per_day boolean NOT NULL DEFAULT false;
