-- 0110_price_group_new_clients: which price groups a new client can be made from (Clients, Add client).
-- True while the group's Clockify project is marked as a template there; kept by the sync, so an old
-- price list that is still in use by some clients isn't offered for new ones. False until the next sync.
ALTER TABLE price_groups ADD COLUMN for_new_clients boolean NOT NULL DEFAULT false;
