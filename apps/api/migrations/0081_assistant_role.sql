-- 0081_assistant_role: the role for a program that signs in with an API key (docs/api-keys), so the
-- owner can change what it does without changing what the schedulers can do.

INSERT INTO roles (key, label) VALUES ('assistant', 'Assistant')
ON CONFLICT (key) DO NOTHING;

-- Its defaults (DEFAULT_GRANTS in packages/shared/src/rbac.ts): no delete, no standing sessions.
INSERT INTO role_permissions (role, permission)
SELECT 'assistant', p
  FROM unnest(ARRAY[
    'appointments.read', 'appointments.create', 'appointments.edit', 'clients.read', 'services.read',
    'staff.read', 'locations.read']) AS p
ON CONFLICT DO NOTHING;
