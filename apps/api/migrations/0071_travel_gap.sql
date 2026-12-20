-- 0071_travel_gap: minutes a therapist needs to travel between two clinic locations (policy, so a
-- setting). A session at another location than their nearest session that day, with less time
-- between, gets a warning. 0 turns the check off.
ALTER TABLE clinic_settings
  ADD COLUMN travel_gap_minutes integer NOT NULL DEFAULT 45 CHECK (travel_gap_minutes BETWEEN 0 AND 240);
