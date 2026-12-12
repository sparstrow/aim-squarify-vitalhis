-- 0025_client_goals: scheduling assistant step 2. Each client's agreed weekly goal per service, as
-- settled with the family: an amount in hours or sessions, and optionally the agreed session length.
-- Ours only, never written to Clockify. PHI: soft-deleted, every read and write audited.
-- One client's goals for a service may not overlap in dates (checked in application code, under a
-- lock on the client row). starts_on is required; ends_on NULL = ongoing.

CREATE TABLE client_goals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id       uuid NOT NULL REFERENCES clients (id),
  service_id      uuid NOT NULL REFERENCES services (id),
  unit            text NOT NULL CHECK (unit IN ('hours', 'sessions')),
  amount          numeric(5, 2) NOT NULL CHECK (amount > 0 AND amount <= 80),
  session_minutes integer CHECK (session_minutes BETWEEN 5 AND 720),
  starts_on       date NOT NULL,
  ends_on         date,
  note            text CHECK (note IS NULL OR (btrim(note) <> '' AND char_length(note) <= 200)),
  created_by      uuid REFERENCES users (id),
  updated_by      uuid REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  CHECK (ends_on IS NULL OR starts_on <= ends_on),
  CHECK (unit = 'hours' OR amount = trunc(amount))
);
CREATE INDEX client_goals_client_idx ON client_goals (client_id, service_id, starts_on) WHERE deleted_at IS NULL;
CREATE INDEX client_goals_dates_idx ON client_goals (starts_on, ends_on) WHERE deleted_at IS NULL;
CREATE TRIGGER client_goals_set_updated_at
  BEFORE UPDATE ON client_goals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
