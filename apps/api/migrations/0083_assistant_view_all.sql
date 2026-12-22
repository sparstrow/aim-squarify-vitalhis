-- 0083_assistant_view_all: the Assistant role can also plan schedules, and look at (never change)
-- dollar values, time off requests, Settings and the audit log. A key made before this doesn't carry
-- them: make a new one.

INSERT INTO role_permissions (role, permission) VALUES
  ('assistant', 'schedule.plan'),
  ('assistant', 'billing.read'),
  ('assistant', 'time_off.read'),
  ('assistant', 'settings.read'),
  ('assistant', 'audit.read')
ON CONFLICT DO NOTHING;
