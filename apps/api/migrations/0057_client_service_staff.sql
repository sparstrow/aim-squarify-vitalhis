-- 0057_client_service_staff: a client's preferred therapists, and who must be kept, per service.
-- Before, "preferred therapists" and "keep this therapist" were two lists per client. A child often has
-- a different therapist for each service, so both now live on one row per client, service and therapist:
-- the therapist is preferred for that service, and keep = nobody else should cover that service.
-- Ours only, never sent to Clockify. PHI (on the client).
--
-- client_preferred_staff, client_kept_staff and clients.keep_therapist are no longer read. They are
-- left in place (nothing is dropped with data in it); a later migration can remove them.

CREATE TABLE client_service_staff (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  service_id  uuid NOT NULL REFERENCES services (id),
  staff_id    uuid NOT NULL REFERENCES staff (id),
  keep        boolean NOT NULL DEFAULT false,
  note        text CHECK (note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 200)),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX client_service_staff_trio ON client_service_staff (client_id, service_id, staff_id) WHERE deleted_at IS NULL;
CREATE INDEX client_service_staff_client_idx ON client_service_staff (client_id) WHERE deleted_at IS NULL;
CREATE TRIGGER client_service_staff_set_updated_at
  BEFORE UPDATE ON client_service_staff
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Preferred therapists: one row for each service the client takes that the therapist offers.
INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, note, created_by)
SELECT p.client_id, cs.service_id, p.staff_id, false, p.note, p.created_by
  FROM client_preferred_staff p
  JOIN client_services cs ON cs.client_id = p.client_id AND cs.deleted_at IS NULL
  JOIN services sv ON sv.id = cs.service_id AND sv.kind = 'client' AND lower(btrim(sv.name)) <> 'therapy assistance'
  JOIN staff_services ss ON ss.staff_id = p.staff_id AND ss.service_id = cs.service_id AND ss.deleted_at IS NULL
 WHERE p.deleted_at IS NULL
ON CONFLICT (client_id, service_id, staff_id) WHERE deleted_at IS NULL DO NOTHING;

-- Kept therapists (only while "keep this therapist" was on): the same services, with keep set.
INSERT INTO client_service_staff (client_id, service_id, staff_id, keep, created_by)
SELECT k.client_id, cs.service_id, k.staff_id, true, k.created_by
  FROM client_kept_staff k
  JOIN clients c ON c.id = k.client_id AND c.keep_therapist AND c.deleted_at IS NULL
  JOIN client_services cs ON cs.client_id = k.client_id AND cs.deleted_at IS NULL
  JOIN services sv ON sv.id = cs.service_id AND sv.kind = 'client' AND lower(btrim(sv.name)) <> 'therapy assistance'
  JOIN staff_services ss ON ss.staff_id = k.staff_id AND ss.service_id = cs.service_id AND ss.deleted_at IS NULL
 WHERE k.deleted_at IS NULL
ON CONFLICT (client_id, service_id, staff_id) WHERE deleted_at IS NULL DO UPDATE SET keep = true;
