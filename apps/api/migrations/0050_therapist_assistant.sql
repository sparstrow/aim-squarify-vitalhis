-- 0050_therapist_assistant: some clients need a therapist assistant alongside certain services. The
-- assistant is booked as their own session (the "Therapy Assistance" service) at the same time, with
-- its own charge. Ours only, never sent to Clockify.
CREATE TABLE client_assistant_services (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  service_id  uuid NOT NULL REFERENCES services (id),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX client_assistant_services_pair ON client_assistant_services (client_id, service_id) WHERE deleted_at IS NULL;
CREATE TRIGGER client_assistant_services_set_updated_at
  BEFORE UPDATE ON client_assistant_services
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE client_preferred_assistants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  staff_id    uuid NOT NULL REFERENCES staff (id),
  note        text CHECK (note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 200)),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE UNIQUE INDEX client_preferred_assistants_pair ON client_preferred_assistants (client_id, staff_id) WHERE deleted_at IS NULL;
CREATE TRIGGER client_preferred_assistants_set_updated_at
  BEFORE UPDATE ON client_preferred_assistants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- How much of the session the assistant attends. Only the whole session for now.
ALTER TABLE clinic_settings ADD COLUMN assistant_coverage text NOT NULL DEFAULT 'whole' CHECK (assistant_coverage IN ('whole'));
