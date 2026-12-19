-- 0062_session_status: the Session Status custom field of a Clockify time entry (Completed, No Show,
-- a cancellation, To Be Confirmed...), kept like location and room. Blank until someone sets it or
-- the sync reads it. Not PHI on its own.

ALTER TABLE clockify_time_entries ADD COLUMN session_status text;

-- Which statuses mean completed, cancelled or still to confirm: part of the clinic's name rules.
-- Rules already edited keep their values; only the new keys are added.
UPDATE clinic_settings
   SET name_rules = '{"completedStatus": "Completed", "cancelledStatuses": ["Cancellation", "Free Emergency Cancellation", "Therapist Cancellation"], "unconfirmedStatuses": ["To Be Confirmed"]}'::jsonb || name_rules;
