-- 0093_time_off_clinic_cancelled: a fourth answer for a session during its therapist's time off:
-- the clinic cancelled it (not the family). Like "declined", no session is booked in its place.
ALTER TABLE session_time_off_decisions
  DROP CONSTRAINT session_time_off_decisions_action_check,
  DROP CONSTRAINT session_time_off_decisions_check,
  ADD CONSTRAINT session_time_off_decisions_action_check CHECK (action IN ('cover', 'move', 'declined', 'clinic_cancelled')),
  ADD CONSTRAINT session_time_off_decisions_replacement_check CHECK ((action IN ('declined', 'clinic_cancelled')) = (replacement_id IS NULL));
