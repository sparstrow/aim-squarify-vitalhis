-- 0101_guide_access: the Scheduling procedures and the Knowledge center were open to everyone signed in.
-- The procedures are for the admin team: therapists don't get them. The Knowledge center lists only the
-- guides for what someone can use (`needs` on each guide). DEFAULT_GRANTS in packages/shared/src/rbac.ts;
-- Roles & access can change both.
INSERT INTO role_permissions (role, permission)
SELECT key, 'knowledge.read' FROM roles WHERE key IN ('owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler', 'staff')
UNION ALL
SELECT key, 'procedures.read' FROM roles WHERE key IN ('owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler')
ON CONFLICT DO NOTHING;
