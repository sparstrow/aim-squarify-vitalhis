-- 0070_service_dyad: which services a dyad can happen in. Two overlapping sessions on one therapist
-- are only a dyad when both are the same service and that service has dyad_allowed. Group programs,
-- supervision, speech, OT and everything else stay one-on-one (an overlap is a double-booking).
-- Ours only, never sent to Clockify. Catalog data, not PHI.

ALTER TABLE services ADD COLUMN IF NOT EXISTS dyad_allowed boolean NOT NULL DEFAULT false;

-- From the clinic's past Clockify sessions: dyads are ABA Direct in the clinic, and at home for
-- siblings living together.
UPDATE services SET dyad_allowed = true WHERE lower(btrim(name)) IN ('aba direct - clinic', 'aba direct - in home');
