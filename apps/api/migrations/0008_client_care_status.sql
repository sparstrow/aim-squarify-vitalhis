-- 0008_client_care_status: where a client is with the clinic, set here (never by the Clockify sync).
--   active     = currently receiving services
--   on_hold    = paused, expected to return
--   discharged = stopped services
-- Separate from `archived`, which mirrors the Clockify project. PHI (on the clients row).
ALTER TABLE clients
  ADD COLUMN care_status text NOT NULL DEFAULT 'active'
    CHECK (care_status IN ('active', 'on_hold', 'discharged'));
