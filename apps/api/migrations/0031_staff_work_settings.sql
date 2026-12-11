-- Where they work (scheduling plan step 5): the settings a therapist works in. Empty = not set
-- (nothing is checked). Locations come from their availability hours; the preferred location is the
-- existing staff.primary_location.
ALTER TABLE staff
  ADD COLUMN work_settings text[] NOT NULL DEFAULT '{}'
    CHECK (work_settings <@ ARRAY['clinic', 'in_home', 'online', 'community', 'school']::text[]);
