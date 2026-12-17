-- 0053_client_dyad: can this client share a therapist with another client at the same time (a dyad)?
-- 'yes', or who said no: the parents or a clinician. NULL = not set, which never counts as yes.
-- Ours only, never sent to Clockify. PHI (on the clients row).

ALTER TABLE clients ADD COLUMN dyad text CHECK (dyad IN ('yes', 'no_parents', 'no_clinician'));
