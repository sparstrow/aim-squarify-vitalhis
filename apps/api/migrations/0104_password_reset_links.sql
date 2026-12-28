-- 0104_password_reset_links: a one-time link can also reset the password of an account that has one.

-- 'setup': an invite, or the link of an account with no password yet. 'reset': choose a new password.
ALTER TABLE user_invites ADD COLUMN purpose text NOT NULL DEFAULT 'setup' CHECK (purpose IN ('setup', 'reset'));
ALTER TABLE user_invites ADD CONSTRAINT user_invites_reset_has_account CHECK (purpose = 'setup' OR user_id IS NOT NULL);
