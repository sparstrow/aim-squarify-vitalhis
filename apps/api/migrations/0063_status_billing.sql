-- 0063_status_billing: the cancellation policy. What picking a Session Status does to a session's
-- billing (not billed, one free per month, or the cancellation fee service), validated by
-- statusBillingSchema (packages/shared/src/status-billing.ts). Off until the owner turns it on.
-- Service and status names only; not PHI.

ALTER TABLE clinic_settings
  ADD COLUMN status_billing jsonb NOT NULL DEFAULT '{
    "enabled": false,
    "notBilled": [
      "Cancellation - More than 24hr Notice",
      "Free Emergency Cancellation",
      "Therapist Cancellation",
      "Holiday"
    ],
    "lateFee": [
      "Cancellation - Less than 24hr Notice",
      "No Show"
    ],
    "freePerMonth": 1,
    "freeCovers": "day",
    "freeStatus": "Free Emergency Cancellation",
    "fees": [
      {
        "service": "ABA Direct - Clinic",
        "fee": "Cancellation Fee - ABA Clinic"
      },
      {
        "service": "ABA Direct - In home",
        "fee": "Cancellation Fee - ABA In home"
      },
      {
        "service": "ABA Direct - Online",
        "fee": "Cancellation Fee - ABA Online"
      },
      {
        "service": "ABA Supervision",
        "fee": "Cancellation Fee - Supervision"
      },
      {
        "service": "Occupational Therapy",
        "fee": "Cancellation Fee - OT"
      },
      {
        "service": "Speech Therapy",
        "fee": "Cancellation Fee - SLP"
      },
      {
        "service": "Therapy Assistance",
        "fee": "Cancellation Fee - Therapy Assistance"
      }
    ]
  }'::jsonb
  CHECK (jsonb_typeof(status_billing) = 'object');

-- What the policy changed on a session and what it was before, so a status picked by mistake can be
-- undone: {"before": {"taskId", "billable"}, "after": {"taskId", "billable"}}. Null: nothing to undo.
ALTER TABLE clockify_time_entries ADD COLUMN status_undo jsonb;

-- Holiday (a new Session Status) counts as cancelled: the therapist is free and needs no cover.
UPDATE clinic_settings
   SET name_rules = jsonb_set(name_rules, '{cancelledStatuses}', (name_rules -> 'cancelledStatuses') || '["Holiday"]'::jsonb)
 WHERE NOT (name_rules -> 'cancelledStatuses') @> '["Holiday"]'::jsonb
   AND jsonb_array_length(name_rules -> 'cancelledStatuses') < 20;
