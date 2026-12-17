-- 0054_client_flags: two warnings set per client.
-- notice_before_change: the family hears before a session is moved or given to someone else.
-- keep_therapist: only the therapists in client_kept_staff should see them (nobody else covers).
-- Ours only, never sent to Clockify. PHI (on the client).

ALTER TABLE clients
  ADD COLUMN notice_before_change boolean NOT NULL DEFAULT false,
  ADD COLUMN keep_therapist boolean NOT NULL DEFAULT false;

CREATE TABLE client_kept_staff (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  staff_id    uuid NOT NULL REFERENCES staff (id),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX client_kept_staff_pair ON client_kept_staff (client_id, staff_id) WHERE deleted_at IS NULL;
CREATE TRIGGER client_kept_staff_set_updated_at
  BEFORE UPDATE ON client_kept_staff
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
