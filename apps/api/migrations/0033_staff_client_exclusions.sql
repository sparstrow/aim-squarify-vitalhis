-- 0033_staff_client_exclusions: a therapist and a client who must never be booked together
-- (scheduling plan step 8: "clients to avoid" on the staff profile, "therapists to avoid" on the
-- client profile; one list). Booking, standing and draft sessions, session edits and publishing
-- refuse the pair. Only a reason category is kept, never free text. PHI (ties a client to a
-- therapist): soft-deleted, every read and change audited with ids and counts only.

CREATE TABLE staff_client_exclusions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    uuid NOT NULL REFERENCES staff (id),
  client_id   uuid NOT NULL REFERENCES clients (id),
  reason      text NOT NULL CHECK (reason IN ('safety', 'comfort', 'family_request', 'other')),
  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX staff_client_exclusions_pair ON staff_client_exclusions (staff_id, client_id) WHERE deleted_at IS NULL;
CREATE INDEX staff_client_exclusions_client ON staff_client_exclusions (client_id) WHERE deleted_at IS NULL;
CREATE TRIGGER staff_client_exclusions_updated_at BEFORE UPDATE ON staff_client_exclusions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
