-- 0010_staff_user_link: link Clockify staff to app accounts, so a Staff-role user sees their own sessions.
-- One account may be linked to several staff (e.g. someone with two Clockify accounts); each staff
-- member has at most one account.
ALTER TABLE staff ADD COLUMN user_id uuid REFERENCES users (id);
CREATE INDEX staff_user_id_idx ON staff (user_id) WHERE user_id IS NOT NULL AND deleted_at IS NULL;
