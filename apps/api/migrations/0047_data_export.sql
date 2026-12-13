-- 0047_data_export: downloading the Clients and Staff tables as Excel files. A bulk copy of PHI
-- leaves the app, so it has its own permission: Owner and Admin by default (DEFAULT_GRANTS in
-- packages/shared/src/rbac.ts); others can be given it on the Roles & access page.
INSERT INTO role_permissions (role, permission)
VALUES ('owner', 'data.export'), ('admin', 'data.export')
ON CONFLICT DO NOTHING;
