-- 0099_client_away_sessions: a recurring session the client is away for goes on the schedule as cancelled
-- by the client (the "enough notice" status of the cancellation policy), instead of being left out. When
-- the clinic was told too late for that status, it goes on as usual with a warning: a person decides.
ALTER TABLE clinic_settings ADD COLUMN mark_client_away_sessions boolean NOT NULL DEFAULT true;

-- A supervising therapist's services: they sit in on the client's session with someone else, so the two
-- aren't a double booking.
UPDATE clinic_settings
   SET name_rules = '{"supervisionServices": ["ABA Supervision"]}'::jsonb || name_rules;
