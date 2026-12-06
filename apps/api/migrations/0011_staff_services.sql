-- 0011_staff_services: the services each staff member offers. Ours only (not written to Clockify).
-- Same shape as client_services: removing one sets deleted_at, adding it back clears it, so a fill
-- from the detailed report never re-adds one that was removed on purpose.
CREATE TABLE staff_services (
  staff_id   uuid NOT NULL REFERENCES staff (id),
  service_id uuid NOT NULL REFERENCES services (id),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (staff_id, service_id)
);
CREATE INDEX staff_services_service_idx ON staff_services (service_id) WHERE deleted_at IS NULL;

CREATE TRIGGER staff_services_set_updated_at
  BEFORE UPDATE ON staff_services
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
