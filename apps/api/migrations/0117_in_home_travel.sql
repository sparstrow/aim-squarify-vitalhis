-- 0117_in_home_travel: minutes a therapist needs between a clinic session and an in-home one (policy,
-- so a setting). It is separate from travel_gap_minutes: an in-home session is often saved with the
-- clinic's location name, or none, so comparing locations never showed it. 0 turns the check off.
ALTER TABLE clinic_settings
  ADD COLUMN in_home_travel_minutes integer NOT NULL DEFAULT 20 CHECK (in_home_travel_minutes BETWEEN 0 AND 240);
