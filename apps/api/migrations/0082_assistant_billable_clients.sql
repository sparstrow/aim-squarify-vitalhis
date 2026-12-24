-- 0082_assistant_billable_clients: the Assistant role can also see and set whether a session is
-- billable, and edit clients. Never dollar values. A key made before this doesn't carry them: make a new one.

INSERT INTO role_permissions (role, permission) VALUES
  ('assistant', 'billing.status'),
  ('assistant', 'clients.edit')
ON CONFLICT DO NOTHING;
