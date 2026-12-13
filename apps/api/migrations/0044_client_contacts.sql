-- 0044_client_contacts: parents and guardians of a client. The clinic writes to the parents, not the
-- child, so each client can list who they are and their email; the Clients search finds a client
-- from a parent's name or email. PHI: soft-deleted, every read and write audited (ids only).

CREATE TABLE client_contacts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid NOT NULL REFERENCES clients (id),
  name         text NOT NULL CHECK (btrim(name) <> '' AND char_length(name) <= 120),
  relationship text CHECK (relationship IS NULL OR (btrim(relationship) <> '' AND char_length(relationship) <= 40)),
  email        text CHECK (email IS NULL OR (char_length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  created_by   uuid REFERENCES users (id),
  updated_by   uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz
);
CREATE INDEX client_contacts_client_idx ON client_contacts (client_id) WHERE deleted_at IS NULL;
CREATE INDEX client_contacts_email_idx ON client_contacts (lower(email)) WHERE deleted_at IS NULL;
CREATE TRIGGER client_contacts_set_updated_at
  BEFORE UPDATE ON client_contacts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
