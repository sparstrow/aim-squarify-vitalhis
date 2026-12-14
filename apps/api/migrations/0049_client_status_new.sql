-- 0049_client_status_new: a client the Clockify sync has just created has no details yet, so they
-- start as 'new' (shown as New) until someone fills in their data and changes the status.
-- Clients already here keep the status they have.

ALTER TABLE clients DROP CONSTRAINT clients_care_status_check;
ALTER TABLE clients ADD CONSTRAINT clients_care_status_check CHECK (care_status IN ('new', 'active', 'on_hold', 'discharged'));
ALTER TABLE clients ALTER COLUMN care_status SET DEFAULT 'new';
