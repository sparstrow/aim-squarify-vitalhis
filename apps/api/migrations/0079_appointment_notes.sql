-- 0079_appointment_notes: notes on appointments too. entity_id is the session's row in
-- clockify_time_entries, which keeps its id through every sync and is never hard-deleted.
-- Giving a session a new therapist replaces it with a new entry in Clockify, so its notes must follow
-- it: that is the only new change the trigger allows. Text, author, time and status still can't change.

ALTER TABLE notes DROP CONSTRAINT notes_entity_type_check;
ALTER TABLE notes ADD CONSTRAINT notes_entity_type_check CHECK (entity_type IN ('client', 'staff', 'location', 'service', 'appointment'));

CREATE OR REPLACE FUNCTION notes_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'notes are append-only: they cannot be deleted';
  END IF;
  IF OLD.entity_type = 'appointment' AND NEW.entity_id <> OLD.entity_id
     AND (NEW.id, NEW.entity_type, NEW.body, NEW.author_user_id, NEW.created_at, NEW.status, NEW.invalid_reason, NEW.invalidated_by, NEW.invalidated_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.entity_type, OLD.body, OLD.author_user_id, OLD.created_at, OLD.status, OLD.invalid_reason, OLD.invalidated_by, OLD.invalidated_at) THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF OLD.status <> 'valid' OR NEW.status <> 'invalid'
     OR NEW.id <> OLD.id OR NEW.entity_type <> OLD.entity_type OR NEW.entity_id <> OLD.entity_id
     OR NEW.body <> OLD.body OR NEW.author_user_id <> OLD.author_user_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'notes are append-only: only marking a valid note invalid is allowed';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
