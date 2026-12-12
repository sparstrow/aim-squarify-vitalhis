-- 0005_clients: clients and the services catalogue.
-- Clients are created and named in Clockify (one project per client) and synced in. What Clockify
-- can't hold lives here: today, the services each client takes (used for scheduling).

-- One row per Clockify project. name/archived follow Clockify on every sync. PHI.
CREATE TABLE clients (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        text NOT NULL REFERENCES clockify_workspaces (id),
  clockify_project_id text NOT NULL,
  name                text NOT NULL,
  archived            boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Set when the project disappears from Clockify; cleared if it comes back. Never hard-deleted.
  deleted_at          timestamptz,
  UNIQUE (workspace_id, clockify_project_id)
);
CREATE INDEX clients_name_idx ON clients (lower(name)) WHERE deleted_at IS NULL;

CREATE TRIGGER clients_set_updated_at
  BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Services offered, from the task names on Clockify projects (one name, many tasks). Not PHI.
-- active = an active task on an active project still carries the name.
CREATE TABLE services (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES clockify_workspaces (id),
  name         text NOT NULL,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, name)
);

CREATE TRIGGER services_set_updated_at
  BEFORE UPDATE ON services
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Services a client takes. Ours only (not written to Clockify). PHI. Removing one sets deleted_at;
-- adding it back clears it.
CREATE TABLE client_services (
  client_id  uuid NOT NULL REFERENCES clients (id),
  service_id uuid NOT NULL REFERENCES services (id),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  PRIMARY KEY (client_id, service_id)
);
CREATE INDEX client_services_service_idx ON client_services (service_id) WHERE deleted_at IS NULL;

CREATE TRIGGER client_services_set_updated_at
  BEFORE UPDATE ON client_services
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
