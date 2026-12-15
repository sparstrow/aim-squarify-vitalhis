-- 0051_client_service_locations: some clients take services at different clinics (e.g. ABA at one,
-- OT at the other). Off by default; when on, each of the client's services can have its own location,
-- which booking and standing sessions fill in and check. Ours only; rates still come from Clockify.
ALTER TABLE clients ADD COLUMN per_service_locations boolean NOT NULL DEFAULT false;
ALTER TABLE client_services ADD COLUMN location_id uuid REFERENCES locations (id);
