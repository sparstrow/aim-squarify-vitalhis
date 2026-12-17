-- 0060_admin_no_billing: an Admin who never sees dollar values or which sessions are billable.

INSERT INTO roles (key, label) VALUES ('admin_no_billing', 'Admin (no billing)')
ON CONFLICT (key) DO NOTHING;

-- Seeing (and setting) whether a session is billable becomes its own permission. Every role could do
-- it until now, so they all keep it; it can be taken away on the Roles & access page.
INSERT INTO role_permissions (role, permission)
SELECT key, 'billing.status' FROM roles WHERE key <> 'admin_no_billing'
ON CONFLICT DO NOTHING;

-- Starts with Admin's defaults (DEFAULT_GRANTS in packages/shared/src/rbac.ts) minus the billing ones,
-- which the app never allows on this role (NEVER_GRANTED there).
INSERT INTO role_permissions (role, permission)
SELECT 'admin_no_billing', p
  FROM unnest(ARRAY[
    'audit.read', 'appointments.read', 'appointments.create', 'appointments.edit', 'appointments.delete',
    'clients.read', 'clients.edit', 'services.read', 'services.edit', 'staff.read', 'staff.edit',
    'locations.read', 'locations.edit', 'time_off.request', 'time_off.approve', 'clockify.sync',
    'schedule.plan', 'schedule.publish', 'users.manage', 'data.export', 'ai_chat.use']) AS p
ON CONFLICT DO NOTHING;
