-- 0014_roles_invites: Scheduler and Accountant roles, and invites that link a new account to a staff member.
-- What each role may do lives in packages/shared/src/rbac.ts.

INSERT INTO roles (key, label) VALUES
  ('accountant', 'Accountant'),
  ('scheduler', 'Scheduler');

-- The 'staff' role is for therapists; "Staff" alone was ambiguous next to the Staff page.
UPDATE roles SET label = 'Therapist' WHERE key = 'staff';

-- An invite to create an account. The emailed link carries a random token; only its SHA-256 hash is
-- stored. Accepting creates the user with this role and links them to the staff member.
CREATE TABLE user_invites (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id         uuid NOT NULL REFERENCES staff (id),
  email            text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  role             text NOT NULL REFERENCES roles (key),
  token_hash       text NOT NULL UNIQUE,
  invited_by       uuid REFERENCES users (id),
  expires_at       timestamptz NOT NULL,
  accepted_at      timestamptz,
  accepted_user_id uuid REFERENCES users (id),
  revoked_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- At most one open invite per staff member: sending a new one cancels the old.
CREATE UNIQUE INDEX user_invites_open_staff_key ON user_invites (staff_id) WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE TRIGGER user_invites_set_updated_at
  BEFORE UPDATE ON user_invites
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
