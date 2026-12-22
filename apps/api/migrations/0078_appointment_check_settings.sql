-- 0078_appointment_check_settings: checks and time windows that were fixed in code become clinic
-- settings (Settings, Scheduling rules). Every default is what the app did before.
--   check_*                 which checks give a warning on appointments.
--   warning_weeks           how far ahead a profile's upcoming appointment warnings look.
--   goal_tolerance_minutes  how far booked time may be from a goal and still meet it.
--   proposal_check_weeks    how many weeks a proposed schedule is checked over.
--   resume_reminder_days    how long before a paused service's return date the reminder is raised.
--   leaving_soon_days       how soon before their last day a therapist counts as leaving soon.
--   hours_end_soon_days     how soon before their weekly hours run out the badge shows.
ALTER TABLE clinic_settings
  ADD COLUMN check_hours boolean NOT NULL DEFAULT true,
  ADD COLUMN check_work_location boolean NOT NULL DEFAULT true,
  ADD COLUMN check_pending_time_off boolean NOT NULL DEFAULT true,
  ADD COLUMN check_client_availability boolean NOT NULL DEFAULT true,
  ADD COLUMN warning_weeks integer NOT NULL DEFAULT 4 CHECK (warning_weeks BETWEEN 1 AND 12),
  ADD COLUMN goal_tolerance_minutes integer NOT NULL DEFAULT 5 CHECK (goal_tolerance_minutes BETWEEN 0 AND 60),
  ADD COLUMN proposal_check_weeks integer NOT NULL DEFAULT 4 CHECK (proposal_check_weeks BETWEEN 1 AND 12),
  ADD COLUMN resume_reminder_days integer NOT NULL DEFAULT 7 CHECK (resume_reminder_days BETWEEN 1 AND 60),
  ADD COLUMN leaving_soon_days integer NOT NULL DEFAULT 30 CHECK (leaving_soon_days BETWEEN 1 AND 180),
  ADD COLUMN hours_end_soon_days integer NOT NULL DEFAULT 21 CHECK (hours_end_soon_days BETWEEN 1 AND 180);
