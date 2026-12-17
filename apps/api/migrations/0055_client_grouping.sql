-- 0055_client_grouping: how a client's week should be grouped.
-- session_days: 'stack' (therapies on the same day) or 'split' (OT and speech one day, ABA another).
-- sibling_group: clients with the same value are siblings and should come together.
-- Ours only, never sent to Clockify. PHI (on the client).

ALTER TABLE clients
  ADD COLUMN session_days text CHECK (session_days IN ('stack', 'split')),
  ADD COLUMN sibling_group uuid;

CREATE INDEX clients_sibling_group ON clients (sibling_group) WHERE sibling_group IS NOT NULL;
