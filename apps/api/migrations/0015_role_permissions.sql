-- 0015_role_permissions: what each role can do, editable by owners and admins (Roles & access page).
-- Permission keys are defined in packages/shared/src/rbac.ts; these rows are the defaults
-- (DEFAULT_GRANTS there). The owner role always has every permission, whatever is stored here.

CREATE TABLE role_permissions (
  role       text NOT NULL REFERENCES roles (key),
  permission text NOT NULL CHECK (permission ~ '^[a-z_]+\.[a-z_]+$'),
  granted_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, permission)
);

INSERT INTO role_permissions (role, permission)
SELECT r.role, p.permission
  FROM (VALUES ('owner'), ('admin')) AS r (role)
 CROSS JOIN (VALUES
   ('audit.read'), ('appointments.read'), ('appointments.edit'), ('appointments.delete'),
   ('clients.read'), ('clients.edit'), ('services.read'), ('services.edit'),
   ('staff.read'), ('staff.edit'), ('clockify.sync'),
   ('billing.read'), ('billing.edit'), ('users.manage')) AS p (permission);

INSERT INTO role_permissions (role, permission)
SELECT r.role, p.permission
  FROM (VALUES ('accountant'), ('scheduler')) AS r (role)
 CROSS JOIN (VALUES
   ('appointments.read'), ('appointments.edit'), ('clients.read'), ('clients.edit'),
   ('services.read'), ('staff.read'), ('clockify.sync')) AS p (permission);

INSERT INTO role_permissions (role, permission) VALUES
  ('accountant', 'billing.read'),
  ('accountant', 'billing.edit'),
  ('staff', 'appointments.read_own');
