-- 0100_invoices: client invoices made in Square (lib/invoicing.ts, docs/invoices). Sandbox and
-- production rows are kept apart by `environment`, so trying it out never mixes with real invoices.
-- Lines keep what was billed when the invoice was made: a later change to a session or a price
-- doesn't alter them. PHI.

-- The Square customer a client's invoices go to. Siblings can share one.
CREATE TABLE client_square_customers (
  client_id   uuid NOT NULL REFERENCES clients (id),
  environment text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  customer_id text NOT NULL CHECK (char_length(customer_id) BETWEEN 1 AND 191),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  PRIMARY KEY (client_id, environment)
);
CREATE TRIGGER client_square_customers_set_updated_at
  BEFORE UPDATE ON client_square_customers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Off: this client's sessions are never put on an invoice (paid another way, or not a real client).
ALTER TABLE clients ADD COLUMN invoiced boolean NOT NULL DEFAULT true;

CREATE TABLE invoices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id         uuid NOT NULL REFERENCES clients (id),
  environment       text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  -- late_fees: only late cancellation fees, never therapy.
  kind              text NOT NULL CHECK (kind IN ('sessions', 'late_fees')),
  -- The invoice group's name in Settings (ABA, OT…) when it was made; '' for late fees.
  group_name        text NOT NULL,
  -- The Monday of the week it bills.
  week              date NOT NULL CHECK (EXTRACT(ISODOW FROM week) = 1),
  title             text NOT NULL,
  description       text NOT NULL,
  due_date          date NOT NULL,
  currency          text NOT NULL,
  total_cents       integer NOT NULL CHECK (total_cents > 0),
  paid_cents        integer NOT NULL DEFAULT 0,
  -- creating: Square didn't confirm it yet. Trying again uses the same request keys (made from id),
  -- so Square never makes it twice.
  status            text NOT NULL DEFAULT 'creating' CHECK (status IN ('creating', 'draft', 'sent', 'part_paid', 'paid', 'refunded', 'cancelled')),
  square_customer_id text NOT NULL,
  square_order_id   text,
  square_invoice_id text,
  square_number     text,
  checked_at        timestamptz,
  sent_at           timestamptz,
  sent_by           uuid REFERENCES users (id),
  created_by        uuid REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  -- Set when Square refused to make it: nothing exists there.
  deleted_at        timestamptz
);
CREATE INDEX invoices_client_idx ON invoices (client_id);
CREATE INDEX invoices_week_idx ON invoices (environment, week) WHERE deleted_at IS NULL;
CREATE INDEX invoices_open_idx ON invoices (environment, due_date) WHERE deleted_at IS NULL AND status IN ('creating', 'draft', 'sent', 'part_paid');
CREATE UNIQUE INDEX invoices_square_key ON invoices (environment, square_invoice_id) WHERE square_invoice_id IS NOT NULL;
CREATE TRIGGER invoices_set_updated_at
  BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE invoice_lines (
  invoice_id   uuid NOT NULL REFERENCES invoices (id),
  position     integer NOT NULL,
  name         text NOT NULL,
  on_date      date NOT NULL,
  -- Hours for therapy, 1 for a fee.
  quantity     numeric(7, 2) NOT NULL CHECK (quantity > 0),
  rate_cents   integer NOT NULL CHECK (rate_cents > 0),
  amount_cents integer NOT NULL,
  PRIMARY KEY (invoice_id, position)
);

-- The sessions an invoice bills, as they were billed (to notice a later change).
CREATE TABLE invoice_sessions (
  invoice_id     uuid NOT NULL REFERENCES invoices (id),
  entry_id       uuid NOT NULL REFERENCES clockify_time_entries (id),
  environment    text NOT NULL CHECK (environment IN ('sandbox', 'production')),
  start_at         timestamptz NOT NULL,
  duration_seconds integer NOT NULL,
  service_name     text,
  rate_cents       bigint,
  cancelled        boolean NOT NULL,
  -- Set when the invoice is cancelled or was never made: the session can be billed again.
  released_at    timestamptz,
  PRIMARY KEY (invoice_id, entry_id)
);
-- A session is on one live invoice at most.
CREATE UNIQUE INDEX invoice_sessions_live_key ON invoice_sessions (environment, entry_id) WHERE released_at IS NULL;
CREATE INDEX invoice_sessions_entry_idx ON invoice_sessions (entry_id);

-- Titles, due days, rounding and service names on invoices (packages/shared/src/invoices.ts).
ALTER TABLE clinic_settings
  ADD COLUMN invoicing jsonb NOT NULL DEFAULT '{
  "title": "Aim Pediatric Therapy - {group} Therapy Week of {date}",
  "feeTitle": "Aim Pediatric Therapy - Late Cancellation Fees Week of {date}",
  "dueDays": 0,
  "roundMinutes": 15,
  "skipTags": [
    "Booked off",
    "Cancellation - 24hr Notice (Non-Billable)",
    "Free Emergency Cancellation",
    "Holiday",
    "Therapist Cancellation",
    "Waive off",
    "Invoice: Non-Billable",
    "Paid"
  ],
  "skipServices": [
    "Floater Session"
  ],
  "groups": [
    {
      "name": "ABA",
      "description": "",
      "services": [
        {
          "service": "ABA Direct - Clinic",
          "label": "ABA Services (Clinic)"
        },
        {
          "service": "ABA Direct - Online",
          "label": "ABA Services (Online)"
        },
        {
          "service": "ABA Direct - In home",
          "label": "ABA Services (In-home)"
        },
        {
          "service": "ABA Supervision",
          "label": "ABA Services (Supervision)"
        },
        {
          "service": "Assessment - ABA",
          "label": "Assessment (ABA)"
        },
        {
          "service": "Therapy Assistance",
          "label": "ABA Services (Therapy Assistance)"
        },
        {
          "service": "Late Pick-up",
          "label": "Late Pick-up"
        }
      ]
    },
    {
      "name": "OT",
      "description": "",
      "services": [
        {
          "service": "Occupational Therapy - Clinic",
          "label": "Occupational Therapy (Clinic)"
        },
        {
          "service": "Occupational Therapy - In home",
          "label": "Occupational Therapy (In-home)"
        },
        {
          "service": "Assessment - OT",
          "label": "Assessment (OT)"
        }
      ]
    },
    {
      "name": "SLP",
      "description": "",
      "services": [
        {
          "service": "Speech Therapy - Clinic",
          "label": "Speech-Language Pathology (Clinic)"
        },
        {
          "service": "Speech Therapy - In home",
          "label": "Speech-Language Pathology (In-home)"
        },
        {
          "service": "Assessment - SLP",
          "label": "Assessment (SLP)"
        }
      ]
    },
    {
      "name": "RC",
      "description": "Respite Care Services",
      "services": [
        {
          "service": "Respite Care",
          "label": "Respite Care"
        }
      ]
    }
  ]
}'::jsonb;

-- For people who already see dollar values (DEFAULT_GRANTS). Never Admin (no billing).
INSERT INTO role_permissions (role, permission)
SELECT r.key, p.permission
  FROM roles r CROSS JOIN (VALUES ('invoices.read'), ('invoices.prepare'), ('invoices.send')) AS p (permission)
 WHERE r.key IN ('owner', 'admin', 'accountant')
ON CONFLICT DO NOTHING;
