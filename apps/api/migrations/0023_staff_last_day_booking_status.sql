-- 0023_staff_last_day_booking_status: who is leaving, and who can be booked.
-- The start date is the existing clinic_start_on ("Joined the clinic").
-- status_note is a short note for the team ("Leaving, hand over by Dec 17"): never health details.
ALTER TABLE staff
  ADD COLUMN last_day date,
  ADD COLUMN booking_status text NOT NULL DEFAULT 'open'
    CHECK (booking_status IN ('open', 'no_new_clients', 'not_bookable')),
  ADD COLUMN status_note text CHECK (char_length(status_note) <= 200);
