-- 0035_notice_and_hours_requests (scheduling plan step 9): the clinic's notice rule, and new hours
-- that therapists send for approval.
--  * clinic_settings.notice_days: how much notice time off and new hours need (default 14 days).
--    Time-off requests inside it show "Short notice"; therapists' new hours can't start sooner.
--  * staff_availability_schedules.status: a schedule a therapist sends waits ('pending') until the
--    scheduling team approves it; only approved schedules count anywhere. Existing ones are approved.
--  * locked_until: the clinic's lock on a schedule (for example six months); therapists can't send
--    new hours starting before it ends.
-- Workforce data, not PHI. The note is the therapist's own words to the team (short).

ALTER TABLE clinic_settings ADD COLUMN notice_days smallint NOT NULL DEFAULT 14 CHECK (notice_days BETWEEN 0 AND 90);

ALTER TABLE staff_availability_schedules
  ADD COLUMN status       text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'declined')),
  ADD COLUMN locked_until date,
  ADD COLUMN note         text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 300),
  ADD COLUMN decided_by   uuid REFERENCES users (id),
  ADD COLUMN decided_at   timestamptz;
CREATE INDEX staff_availability_schedules_pending ON staff_availability_schedules (staff_id) WHERE status = 'pending';
