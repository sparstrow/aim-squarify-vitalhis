-- 0113_add_clients_permission: adding a client gets its own permission. Until now it took Change client
-- price groups (billing.edit), so Admin (no billing) could never do it. Every role that could add
-- clients still can, and Admin (no billing) now can too. DEFAULT_GRANTS in packages/shared/src/rbac.ts;
-- Roles & access can change it.
INSERT INTO role_permissions (role, permission)
SELECT e.role, 'clients.create'
  FROM role_permissions e
 WHERE e.permission = 'clients.edit'
   AND (e.role = 'admin_no_billing'
        OR EXISTS (SELECT 1 FROM role_permissions b WHERE b.role = e.role AND b.permission = 'billing.edit'))
ON CONFLICT DO NOTHING;
