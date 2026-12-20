-- 0071_service_hold: a client can pause or end one service without touching the others
-- ("pausing ABA until January, no SLP/OT"). PHI (on client_services).
--   on_hold / hold_until  paused; hold_until is the day the family expects to restart (may be unknown).
--   hold_reminded         the "confirm they're ready" reminder was already raised for this hold.
--   ended_on              the service ended (kept as history, shown as "Ended on <date>"). Sessions
--                         after that day aren't made; the row stays so we know what they used to take.
-- A held or ended service is left out of new drafts. A hold never ends by itself: someone confirms
-- with the family and presses Resume (the reminder asks them a week before).

ALTER TABLE client_services ADD COLUMN on_hold boolean NOT NULL DEFAULT false;
ALTER TABLE client_services ADD COLUMN hold_until date;
ALTER TABLE client_services ADD COLUMN hold_reminded boolean NOT NULL DEFAULT false;
ALTER TABLE client_services ADD COLUMN ended_on date;
ALTER TABLE client_services ADD CONSTRAINT client_services_hold_check CHECK (on_hold OR (hold_until IS NULL AND NOT hold_reminded));
ALTER TABLE client_services ADD CONSTRAINT client_services_hold_or_ended CHECK (NOT (on_hold AND ended_on IS NOT NULL));

-- A third kind of notification: service_resume (a held service is due back soon), about a client and
-- a service. details = { resumeOn }.
ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check CHECK (kind IN ('service_review', 'staff_left', 'client_left', 'service_resume'));
ALTER TABLE notifications DROP CONSTRAINT notifications_service_kind;
ALTER TABLE notifications ADD CONSTRAINT notifications_service_kind CHECK ((kind IN ('service_review', 'service_resume')) = (service_id IS NOT NULL));
ALTER TABLE notifications DROP CONSTRAINT notifications_resolution_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_resolution_check CHECK (resolution IN ('removed', 'kept', 'in_use_again', 'gone', 'resumed', 'rescheduled'));
