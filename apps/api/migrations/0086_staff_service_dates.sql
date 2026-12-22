-- 0086_staff_service_dates: the services a therapist offers are kept by hand, with optional dates.
-- The Clockify sync no longer adds them; a session for a service they don't offer opens a
-- notification instead (Add it, or Ignore it as a one-off). Nobody's list changes here.

-- NULL = no limit. Both days are included. reviewed_at: when someone last added, dated or removed it,
-- so sessions they already knew about don't open a notification.
ALTER TABLE staff_services
  ADD COLUMN starts_on date,
  ADD COLUMN ends_on date,
  ADD COLUMN reviewed_at timestamptz,
  ADD CONSTRAINT staff_services_dates_check CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on);

-- When a session got its current therapist and service. Sessions stored before today stay NULL: they
-- never open a notification.
ALTER TABLE clockify_time_entries ADD COLUMN assigned_at timestamptz;
ALTER TABLE clockify_time_entries ALTER COLUMN assigned_at SET DEFAULT now();
CREATE FUNCTION set_entry_assigned_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.assigned_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER clockify_time_entries_assigned_at
  BEFORE UPDATE ON clockify_time_entries
  FOR EACH ROW WHEN (OLD.task_name IS DISTINCT FROM NEW.task_name OR OLD.clockify_user_id IS DISTINCT FROM NEW.clockify_user_id)
  EXECUTE FUNCTION set_entry_assigned_at();

-- service_not_offered: about a staff member and a service. details = { sessions, firstOn, lastOn }.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('service_review', 'staff_left', 'client_left', 'service_resume', 'service_not_offered'));
ALTER TABLE notifications DROP CONSTRAINT notifications_service_kind;
ALTER TABLE notifications ADD CONSTRAINT notifications_service_kind CHECK ((kind IN ('service_review', 'service_resume', 'service_not_offered')) = (service_id IS NOT NULL));
ALTER TABLE notifications DROP CONSTRAINT notifications_resolution_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_resolution_check CHECK (resolution IN ('removed', 'kept', 'in_use_again', 'gone', 'resumed', 'rescheduled', 'added', 'ignored', 'not_used'));
