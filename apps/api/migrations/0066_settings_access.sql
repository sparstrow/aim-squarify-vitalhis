-- 0066_settings_access: the whole Settings area needs "Settings access", given to Owner and Admin only
-- (never to Admin (no billing): NEVER_GRANTED in packages/shared/src/rbac.ts).

INSERT INTO role_permissions (role, permission)
SELECT key, 'settings.access' FROM roles WHERE key IN ('owner', 'admin')
ON CONFLICT DO NOTHING;
