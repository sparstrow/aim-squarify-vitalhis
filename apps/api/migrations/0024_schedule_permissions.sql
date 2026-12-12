-- 0024_schedule_permissions: the scheduling assistant (agreed schedules, standing sessions, weekly
-- drafts, publishing a week to Clockify). Granted by default to Owner, Admin and Scheduler (the
-- scheduling coordinator), matching DEFAULT_GRANTS in packages/shared/src/rbac.ts. Therapists never.
INSERT INTO role_permissions (role, permission)
SELECT r.role, p.permission
  FROM (VALUES ('owner'), ('admin'), ('scheduler')) AS r (role)
 CROSS JOIN (VALUES ('schedule.plan'), ('schedule.publish')) AS p (permission)
ON CONFLICT DO NOTHING;
