-- 0036_time_off_requested_on: the day time off was asked for. Therapists often ask by email, and
-- the scheduling team enters it later on the profile, so the notice (first day − asked on) comes
-- from this date, not from when the row was entered. NULL = the day it was entered (created_at in
-- clinic time), which is right for every existing row and for therapists' own requests.
-- Existing rows keep their status (approved unless a therapist's request is still waiting, see 0018).
-- Workforce data, not PHI.
ALTER TABLE staff_time_off ADD COLUMN requested_on date;
