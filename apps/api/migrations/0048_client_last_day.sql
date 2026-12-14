-- 0048_client_last_day: a client's last day of service. The day after it, the app sets their status
-- to stopped service ('discharged') and notifies owners and admins (a setting can turn the
-- notification off). Once per last day, like the therapists' last day (0043). PHI (on the clients row).

ALTER TABLE clients ADD COLUMN last_day date;
-- The last day already acted on. Acting again needs a different last day, so setting someone back
-- to active by hand sticks.
ALTER TABLE clients ADD COLUMN last_day_done date;

ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('service_review', 'staff_left', 'client_left'));

ALTER TABLE notification_settings DROP CONSTRAINT notification_settings_kind_check;
ALTER TABLE notification_settings ADD CONSTRAINT notification_settings_kind_check CHECK (kind IN ('staff_left', 'client_left'));
