-- 0001_foundation: roles, users, sessions, audit log.
-- Standard PostgreSQL 15+ only (no Supabase-specific schemas, roles or
-- extensions) so the database can move to AWS RDS unchanged.

-- ─── Helpers ────────────────────────────────────────────────────────────────

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ─── Roles ──────────────────────────────────────────────────────────────────
-- What each role may do lives in packages/shared/src/rbac.ts. This table only
-- pins the set of valid role keys so a typo can't create an unknown role.

CREATE TABLE roles (
  key   text PRIMARY KEY,
  label text NOT NULL
);

INSERT INTO roles (key, label) VALUES
  ('owner', 'Owner'),
  ('admin', 'Admin'),
  ('staff', 'Staff');

-- ─── Users (people who sign in to the app) ──────────────────────────────────

CREATE TABLE users (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email              text NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  name               text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  role               text NOT NULL REFERENCES roles (key),
  password_hash      text NOT NULL,
  is_active          boolean NOT NULL DEFAULT true,
  failed_login_count integer NOT NULL DEFAULT 0,
  locked_until       timestamptz,
  last_login_at      timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- Soft delete: users are referenced by the audit log forever.
  deleted_at         timestamptz
);

CREATE UNIQUE INDEX users_email_active_key ON users (email) WHERE deleted_at IS NULL;

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ─── Sessions ───────────────────────────────────────────────────────────────
-- The browser holds a random token; only its SHA-256 hash is stored, so a
-- database leak doesn't hand out live sessions.

CREATE TABLE sessions (
  token_hash   text PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  ip_address   inet,
  user_agent   text
);

CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

-- ─── Audit log (append-only) ────────────────────────────────────────────────
-- Records security events and every read/write of PHI. metadata must never
-- contain PHI: ids only, no names, notes or clinical text.

CREATE TABLE audit_log (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users (id),
  actor_email   text,
  action        text NOT NULL,
  outcome       text NOT NULL CHECK (outcome IN ('success', 'failure', 'denied')),
  entity_type   text,
  entity_id     text,
  ip_address    inet,
  user_agent    text,
  request_id    text,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX audit_log_occurred_at_idx ON audit_log (occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_user_id, occurred_at DESC);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, occurred_at DESC);

CREATE FUNCTION audit_log_reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;

CREATE TRIGGER audit_log_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_reject_change();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_reject_change();
