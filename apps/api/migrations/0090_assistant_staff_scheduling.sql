-- 0090_assistant_staff_scheduling: the Assistant role can also change the services therapists offer,
-- their weekly hours limits, where they work and their booking status (and nothing else about staff).
-- As in 0084, the owner asked for the assistant already connected to have it too, so its active full
-- keys get it here; never one made with fewer permissions.

INSERT INTO role_permissions (role, permission) VALUES ('assistant', 'staff.scheduling')
ON CONFLICT DO NOTHING;

UPDATE api_keys k
   SET permissions = array_append(k.permissions, 'staff.scheduling'), updated_at = now()
  FROM users u
 WHERE u.id = k.user_id AND u.role = 'assistant' AND k.revoked_at IS NULL
   AND k.permissions @> ARRAY['staff.read', 'staff.hours', 'time_off.edit', 'schedule.plan']
   AND NOT 'staff.scheduling' = ANY (k.permissions);
