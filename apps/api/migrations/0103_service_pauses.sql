-- 0103_service_pauses: every pause of a client's service, with its dates, so a family that pauses and comes
-- back several times has a history (docs/service-hold). PHI.
--   starts_on      the first day without sessions (can be ahead: sessions before it stay)
--   expected_back  when the family thinks they restart; null = not known. A pause never ends on it by itself.
--   resumed_on     the first day back, once somebody confirmed it (can be ahead); null = still open
--   reminded       the "confirm they're ready" reminder was raised for this expected_back
--   service_ended  it closed because the service ended or was taken off the client, not because they came back
-- A pause covers the days from starts_on up to, not including, resumed_on.
CREATE TABLE client_service_pauses (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id      uuid NOT NULL,
  service_id     uuid NOT NULL,
  starts_on      date NOT NULL,
  expected_back  date,
  resumed_on     date,
  reminded       boolean NOT NULL DEFAULT false,
  service_ended  boolean NOT NULL DEFAULT false,
  created_by     uuid REFERENCES users (id),
  updated_by     uuid REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  FOREIGN KEY (client_id, service_id) REFERENCES client_services (client_id, service_id),
  CHECK (expected_back > starts_on),
  CHECK (resumed_on > starts_on),
  CHECK (NOT service_ended OR resumed_on IS NOT NULL)
);
CREATE INDEX client_service_pauses_service_idx ON client_service_pauses (client_id, service_id, starts_on) WHERE deleted_at IS NULL;
-- One open pause at a time. The app also refuses pauses that overlap.
CREATE UNIQUE INDEX client_service_pauses_open_idx ON client_service_pauses (client_id, service_id) WHERE resumed_on IS NULL AND deleted_at IS NULL;
CREATE TRIGGER client_service_pauses_set_updated_at
  BEFORE UPDATE ON client_service_pauses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- What was paused before this, from the audit log: the day each pause was saved, and the day it was resumed or
-- ended. A pause saved again without a new date is the same pause.
CREATE TEMP TABLE pause_spans ON COMMIT DROP AS
WITH events AS (
  SELECT a.id, a.action, a.actor_user_id, a.entity_id::uuid AS client_id, (a.metadata->>'serviceId')::uuid AS service_id,
         (a.occurred_at AT TIME ZONE 'America/Toronto')::date AS on_day,
         lag(a.action) OVER (PARTITION BY a.entity_id, a.metadata->>'serviceId' ORDER BY a.id) AS before
    FROM audit_log a
   WHERE a.outcome = 'success' AND a.entity_type = 'clients'
     AND ((a.action = 'client.service_held' AND a.metadata->>'changedDate' = 'false')
       OR a.action = 'client.service_resumed'
       OR (a.action = 'client.service_ended' AND a.metadata->>'wasHeld' = 'true'))
)
SELECT client_id, service_id, action, actor_user_id, on_day,
       lead(action) OVER w AS next_action, lead(on_day) OVER w AS next_day
  FROM events
 WHERE action <> 'client.service_held' OR before IS DISTINCT FROM 'client.service_held'
WINDOW w AS (PARTITION BY client_id, service_id ORDER BY id);

INSERT INTO client_service_pauses (client_id, service_id, starts_on, resumed_on, service_ended, created_by)
SELECT s.client_id, s.service_id, s.on_day, s.next_day, s.next_action = 'client.service_ended', s.actor_user_id
  FROM pause_spans s JOIN client_services cs ON cs.client_id = s.client_id AND cs.service_id = s.service_id
 WHERE s.action = 'client.service_held' AND s.next_day > s.on_day;

-- What is paused now. It starts the day it was saved, as far as the audit log knows, else today.
INSERT INTO client_service_pauses (client_id, service_id, starts_on, expected_back, reminded, created_by)
SELECT cs.client_id, cs.service_id, x.starts_on, CASE WHEN cs.hold_until > x.starts_on THEN cs.hold_until END, cs.hold_reminded, s.actor_user_id
  FROM client_services cs
  LEFT JOIN pause_spans s ON s.client_id = cs.client_id AND s.service_id = cs.service_id AND s.action = 'client.service_held' AND s.next_action IS NULL
  CROSS JOIN LATERAL (SELECT coalesce(s.on_day, (now() AT TIME ZONE 'America/Toronto')::date) AS starts_on) x
 WHERE cs.on_hold AND cs.deleted_at IS NULL;

-- client_services.on_hold, hold_until and hold_reminded are no longer read. They stay for now, so the version
-- before this one still runs while this one is going live; a service can be paused ahead and ended meanwhile.
ALTER TABLE client_services DROP CONSTRAINT client_services_hold_or_ended;
