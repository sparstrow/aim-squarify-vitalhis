-- 0097_service_prices: what a service costs per hour from which day, per price group or per client on
-- custom rates. price_group_rates and client_rates stay the copy of Clockify as it is now; this table
-- remembers what the price was, so a price change doesn't alter earlier sessions (lib/pricing.ts).
-- Until sessions are kept in VitalHIS the sync writes it. Client rows are PHI.
CREATE TABLE service_prices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  price_group_id uuid REFERENCES price_groups (id),
  client_id      uuid REFERENCES clients (id),
  service_id     uuid NOT NULL REFERENCES services (id),
  -- The first day it applies (clinic day). NULL: from the beginning, the first price we knew.
  starts_on      date,
  -- Cents per hour. NULL: no price from that day on.
  rate_cents     integer CHECK (rate_cents >= 0),
  currency       text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CHECK (num_nonnulls(price_group_id, client_id) = 1)
);
-- One price per owner, service and day.
CREATE UNIQUE INDEX service_prices_owner_key
  ON service_prices (coalesce(price_group_id, client_id), service_id, starts_on) NULLS NOT DISTINCT
  WHERE deleted_at IS NULL;
CREATE INDEX service_prices_group_idx ON service_prices (price_group_id) WHERE price_group_id IS NOT NULL;
CREATE INDEX service_prices_client_idx ON service_prices (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX service_prices_service_idx ON service_prices (service_id);

CREATE TRIGGER service_prices_set_updated_at
  BEFORE UPDATE ON service_prices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO service_prices (price_group_id, service_id, rate_cents, currency)
SELECT price_group_id, service_id, rate_cents, currency FROM price_group_rates WHERE deleted_at IS NULL;
INSERT INTO service_prices (client_id, service_id, rate_cents, currency)
SELECT client_id, service_id, rate_cents, currency FROM client_rates WHERE deleted_at IS NULL;
