-- 0018_staff_details_time_off_requests: profile header details, and time off that therapists
-- request themselves for the scheduling team to approve. Workforce data, not PHI; changes are
-- audited in application code.

-- ─── Header details ─────────────────────────────────────────────────────────
-- Career start is a year with an optional month (years of experience are worked out from it, and
-- entering "N years" stores the year and month N years back). Clinic start is a date.
ALTER TABLE staff
  ADD COLUMN job_title text CHECK (job_title IS NULL OR (btrim(job_title) <> '' AND length(job_title) <= 80)),
  ADD COLUMN clinic_start_on date,
  ADD COLUMN career_start_year smallint CHECK (career_start_year BETWEEN 1940 AND 2100),
  ADD COLUMN career_start_month smallint CHECK (career_start_month BETWEEN 1 AND 12),
  ADD CONSTRAINT staff_career_month_needs_year CHECK (career_start_month IS NULL OR career_start_year IS NOT NULL);

-- ─── Time off requests ──────────────────────────────────────────────────────
-- Entries added on a profile (staff.edit) are approved as they are entered. A therapist's own
-- request (time_off.request) starts pending until someone with time_off.approve decides.
ALTER TABLE staff_time_off
  ADD COLUMN status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'declined')),
  ADD COLUMN decided_by uuid REFERENCES users (id),
  ADD COLUMN decided_at timestamptz;

CREATE INDEX staff_time_off_pending_idx ON staff_time_off (starts_on) WHERE status = 'pending' AND deleted_at IS NULL;
CREATE INDEX staff_time_off_dates_idx ON staff_time_off (starts_on, ends_on) WHERE deleted_at IS NULL;

INSERT INTO role_permissions (role, permission) VALUES
  ('owner', 'time_off.request'), ('owner', 'time_off.approve'),
  ('admin', 'time_off.request'), ('admin', 'time_off.approve'),
  ('scheduler', 'time_off.approve'),
  ('staff', 'time_off.request');
