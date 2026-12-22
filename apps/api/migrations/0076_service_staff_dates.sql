-- 0076_service_staff_dates: from when until when a therapist is on a client's service.
-- When a therapist leaves, their clients are switched to someone else from a day (often weeks ahead):
-- the old row ends the day before and the new one starts that day. Empty = no limit on that side.
-- Ours only, never sent to Clockify. PHI (on the client).

ALTER TABLE client_service_staff ADD COLUMN starts_on date;
ALTER TABLE client_service_staff ADD COLUMN ends_on date;
ALTER TABLE client_service_staff ADD CONSTRAINT client_service_staff_dates CHECK (starts_on IS NULL OR ends_on IS NULL OR starts_on <= ends_on);
-- A therapist's caseload is read by therapist.
CREATE INDEX client_service_staff_staff_idx ON client_service_staff (staff_id) WHERE deleted_at IS NULL;
