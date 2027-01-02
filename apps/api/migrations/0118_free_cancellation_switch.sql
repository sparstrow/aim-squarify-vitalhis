-- 0118_free_cancellation_switch: the client's free emergency cancellation as an on/off field of its
-- own in Clockify, beside the Session Status, so the status keeps saying why the session was cancelled.
-- True only when the switch is on and the status is a late one. The sync works it out from `raw`.
ALTER TABLE clockify_time_entries ADD COLUMN free_cancellation boolean NOT NULL DEFAULT false;
