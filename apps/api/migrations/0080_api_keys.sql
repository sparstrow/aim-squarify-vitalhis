-- API keys: let a trusted program (such as the clinic's AI assistant) use the API as one named
-- account, without a password or a browser session. Only the SHA-256 of a key is stored; the key
-- itself is shown once when it is made. A key can only use the permissions it was made with, and
-- never more than its account's role allows. Created and revoked from the server's command line.

CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users (id),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  key_prefix   text NOT NULL,
  key_hash     text NOT NULL UNIQUE,
  permissions  text[] NOT NULL CHECK (cardinality(permissions) > 0),
  expires_at   timestamptz,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX api_keys_user_id_idx ON api_keys (user_id);
