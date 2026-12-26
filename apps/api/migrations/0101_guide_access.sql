-- 0101_guide_access: the Scheduling procedures and the Knowledge center were open to everyone signed in.
-- They're for the admin team: therapists don't get them (DEFAULT_GRANTS in packages/shared/src/rbac.ts),
-- and Roles & access can change that.
INSERT INTO role_permissions (role, permission)
SELECT r.key, p.permission
  FROM roles r CROSS JOIN (VALUES ('procedures.read'), ('knowledge.read')) AS p (permission)
 WHERE r.key IN ('owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler')
ON CONFLICT DO NOTHING;
