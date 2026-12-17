-- 0059_users_page: accounts made on the Users page, before the person has chosen a password.

-- Null until the person sets a password with their set-up link. Nobody can sign in without one.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- A link is either an invite for a staff member (accepting it makes the account) or the set-up link
-- of an account that already exists (accepting it sets the password).
ALTER TABLE user_invites ALTER COLUMN staff_id DROP NOT NULL;
ALTER TABLE user_invites ADD COLUMN user_id uuid REFERENCES users (id);
ALTER TABLE user_invites ADD CONSTRAINT user_invites_one_target CHECK (num_nonnulls(staff_id, user_id) = 1);

-- At most one open set-up link per account: a new one cancels the old.
CREATE UNIQUE INDEX user_invites_open_user_key ON user_invites (user_id) WHERE accepted_at IS NULL AND revoked_at IS NULL;
