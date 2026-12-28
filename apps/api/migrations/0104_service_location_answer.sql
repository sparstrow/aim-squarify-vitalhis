-- 0104_service_location_answer: every service a client takes says where they have it, so a session's
-- location is filled in from one place. `no_fixed_location` is the answer "nowhere in particular"
-- (in-home, online); location_id NULL without it = not answered yet, which counts as missing.
-- clients.per_service_locations (the switch before this) is no longer read; a later migration can
-- drop it. Locations saved while it was off are used from now on.
ALTER TABLE client_services
  ADD COLUMN no_fixed_location boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT client_services_location_answer_check CHECK (NOT no_fixed_location OR location_id IS NULL);
