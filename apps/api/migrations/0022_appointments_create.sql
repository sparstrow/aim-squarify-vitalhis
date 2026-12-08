-- 0022_appointments_create: booking new sessions (saved to Clockify). Granted to every role that
-- can already edit sessions (Owner, Admin, Accountant and Scheduler by default).
INSERT INTO role_permissions (role, permission)
SELECT role, 'appointments.create' FROM role_permissions WHERE permission = 'appointments.edit'
ON CONFLICT DO NOTHING;
