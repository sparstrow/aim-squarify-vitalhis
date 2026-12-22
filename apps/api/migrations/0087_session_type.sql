-- 0087_session_type: what kind of session it is (the Session Type custom field in Clockify: Standing,
-- One-time, Coverage), kept like session_status, and who was covered (kept here only).

ALTER TABLE clockify_time_entries ADD COLUMN session_type text;

-- Which names mean which type, and the tags that meant coverage before the field.
UPDATE clinic_settings
   SET name_rules = '{"sessionTypes": {"standing": ["Standing"], "one_time": ["One-time"], "coverage": ["Coverage"]}, "coverageTags": ["Coverage"]}'::jsonb || name_rules;

-- The therapist whose session it was. Follows the session when a new therapist makes Clockify replace
-- the entry. Not needed when the session belongs to someone else's standing session (that says it).
CREATE TABLE session_coverage (
  entry_id         uuid PRIMARY KEY REFERENCES clockify_time_entries (id),
  covered_staff_id uuid NOT NULL REFERENCES staff (id),
  created_by       uuid REFERENCES users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
CREATE INDEX session_coverage_staff_idx ON session_coverage (covered_staff_id) WHERE deleted_at IS NULL;
CREATE TRIGGER session_coverage_set_updated_at BEFORE UPDATE ON session_coverage FOR EACH ROW EXECUTE FUNCTION set_updated_at();
