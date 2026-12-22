-- 0085_assistant_time_off: the Assistant role can also enter and change staff time off, always waiting
-- for approval. As in 0084, the owner asked for the assistant already connected to have it too, so
-- its active full keys get it here.

INSERT INTO role_permissions (role, permission) VALUES ('assistant', 'time_off.edit')
ON CONFLICT DO NOTHING;

UPDATE api_keys k
   SET permissions = array_append(k.permissions, 'time_off.edit'), updated_at = now()
  FROM users u
 WHERE u.id = k.user_id AND u.role = 'assistant' AND k.revoked_at IS NULL
   AND k.permissions @> ARRAY['staff.read', 'staff.hours', 'time_off.read', 'schedule.plan']
   AND NOT 'time_off.edit' = ANY (k.permissions);
