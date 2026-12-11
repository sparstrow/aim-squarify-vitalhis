-- Clinic-wide settings: one row. Each column turns a feature on or off.
-- where_they_work: the "Where they work" card and its setting checks (booking, session form,
-- calendars, standing and draft sessions). Off by default; therapists' saved settings are kept.
CREATE TABLE clinic_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  where_they_work boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id)
);
INSERT INTO clinic_settings (id) VALUES (true);
