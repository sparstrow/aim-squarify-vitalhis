-- 0006_price_groups: service kinds, price groups and Clockify rates.
-- Prices are set in Clockify (task rates). A Clockify project named "Project Template - <name>" is a
-- price group's rate card, not a client. Each client is assigned a price group here: a template, or
-- the workspace's single "Custom rates" group (its own Clockify rates).

-- client = a service clients take and are charged for; internal = staff time not charged to clients
-- (admin, IT), paid to the therapist.
ALTER TABLE services ADD COLUMN kind text NOT NULL DEFAULT 'client' CHECK (kind IN ('client', 'internal'));

CREATE TABLE price_groups (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id        text NOT NULL REFERENCES clockify_workspaces (id),
  name                text NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('template', 'custom')),
  -- The template project (kind = template only).
  clockify_project_id text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  -- Set when the template project disappears from Clockify.
  deleted_at          timestamptz,
  UNIQUE (workspace_id, clockify_project_id),
  CHECK ((kind = 'template') = (clockify_project_id IS NOT NULL))
);
CREATE UNIQUE INDEX price_groups_one_custom ON price_groups (workspace_id) WHERE kind = 'custom';

CREATE TRIGGER price_groups_set_updated_at
  BEFORE UPDATE ON price_groups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A template's task rates (cents per hour), from Clockify. Not PHI.
CREATE TABLE price_group_rates (
  price_group_id uuid NOT NULL REFERENCES price_groups (id),
  service_id     uuid NOT NULL REFERENCES services (id),
  rate_cents     integer NOT NULL,
  currency       text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Set when the task (or its rate) is gone from the template; cleared if it comes back.
  deleted_at     timestamptz,
  PRIMARY KEY (price_group_id, service_id)
);

CREATE TRIGGER price_group_rates_set_updated_at
  BEFORE UPDATE ON price_group_rates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A client's own task rates in Clockify (cents per hour). Tied to a client, so treated as PHI.
CREATE TABLE client_rates (
  client_id  uuid NOT NULL REFERENCES clients (id),
  service_id uuid NOT NULL REFERENCES services (id),
  rate_cents integer NOT NULL,
  currency   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Set when the task (or its rate) is gone from the client's project; cleared if it comes back.
  deleted_at timestamptz,
  PRIMARY KEY (client_id, service_id)
);

CREATE TRIGGER client_rates_set_updated_at
  BEFORE UPDATE ON client_rates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE clients
  -- Chosen here (never set by the sync).
  ADD COLUMN price_group_id uuid REFERENCES price_groups (id),
  -- From the sync: what the client's Clockify rates say.
  --   template  = they equal exactly one template's rates (suggested = that template)
  --   custom    = they differ from every template (suggested = the Custom rates group)
  --   ambiguous = they equal more than one template
  --   none      = no rates comparable with a template
  ADD COLUMN rate_match text NOT NULL DEFAULT 'none' CHECK (rate_match IN ('template', 'custom', 'ambiguous', 'none')),
  ADD COLUMN suggested_price_group_id uuid REFERENCES price_groups (id);

CREATE INDEX clients_price_group_idx ON clients (price_group_id) WHERE deleted_at IS NULL;
