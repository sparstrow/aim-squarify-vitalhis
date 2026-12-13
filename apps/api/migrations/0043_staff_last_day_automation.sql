-- 0043_staff_last_day_automation: when a therapist's last day has passed they're set to inactive
-- and their app account is turned off, once per last day (a job, and right away when a past last
-- day is saved). Owners and admins get a notification, which a clinic-wide setting can turn off.
-- Workforce data, not PHI.

-- The last day already acted on. Acting again needs a different last day, so turning someone back
-- on by hand sticks.
ALTER TABLE staff ADD COLUMN last_day_done date;

-- A second kind of notification: staff_left, about a staff member, with no service.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('service_review', 'staff_left'));
ALTER TABLE notifications ALTER COLUMN service_id DROP NOT NULL;
ALTER TABLE notifications ADD CONSTRAINT notifications_service_kind CHECK ((kind = 'service_review') = (service_id IS NOT NULL));
-- staff_left: what happened, ids and flags only.
ALTER TABLE notifications ADD COLUMN details jsonb;

-- Which notifications the clinic gets, one row per kind (no row = on).
CREATE TABLE notification_settings (
  kind       text PRIMARY KEY CHECK (kind IN ('staff_left')),
  enabled    boolean NOT NULL,
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
