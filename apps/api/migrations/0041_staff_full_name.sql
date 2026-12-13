-- 0041_staff_full_name: a staff member's full name. `name` stays the name Clockify shows (it follows
-- Clockify on every sync); full_name is ours, set on the profile. Workforce data, not PHI.
ALTER TABLE staff ADD COLUMN full_name text CHECK (full_name IS NULL OR (btrim(full_name) <> '' AND length(full_name) <= 120));
