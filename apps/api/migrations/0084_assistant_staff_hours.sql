-- 0084_assistant_staff_hours: the Assistant role can also change therapists' weekly hours (and
-- nothing else about staff). The owner asked for the assistant already connected to have this too, so
-- its active keys get it here; only full assistant keys, never one made with fewer permissions.

INSERT INTO role_permissions (role, permission) VALUES ('assistant', 'staff.hours')
ON CONFLICT DO NOTHING;

UPDATE api_keys k
   SET permissions = array_append(k.permissions, 'staff.hours'), updated_at = now()
  FROM users u
 WHERE u.id = k.user_id AND u.role = 'assistant' AND k.revoked_at IS NULL
   AND k.permissions @> ARRAY['staff.read', 'schedule.plan', 'clients.edit', 'settings.read']
   AND NOT 'staff.hours' = ANY (k.permissions);
