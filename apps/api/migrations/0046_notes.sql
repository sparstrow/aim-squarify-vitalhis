-- 0046_notes: an append-only notes thread on clients, staff, locations and services. Each note is
-- stamped with its author and time and can never be edited or deleted, by anyone; a wrong note is
-- marked invalid once, with a permanent reason, and stays on the record. Notes on clients are PHI.
-- No deleted_at: notes are never deleted, which is stronger than a soft delete.

CREATE TABLE notes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type    text NOT NULL CHECK (entity_type IN ('client', 'staff', 'location', 'service')),
  entity_id      uuid NOT NULL,
  body           text NOT NULL CHECK (btrim(body) <> '' AND length(body) <= 2000),
  author_user_id uuid NOT NULL REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'invalid')),
  invalid_reason text CHECK (btrim(invalid_reason) <> '' AND length(invalid_reason) <= 300),
  invalidated_by uuid REFERENCES users (id),
  invalidated_at timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notes_invalid_complete CHECK (
    (status = 'valid' AND invalid_reason IS NULL AND invalidated_by IS NULL AND invalidated_at IS NULL)
    OR (status = 'invalid' AND invalid_reason IS NOT NULL AND invalidated_by IS NOT NULL AND invalidated_at IS NOT NULL)
  )
);
CREATE INDEX notes_entity_idx ON notes (entity_type, entity_id, created_at DESC);
CREATE INDEX notes_created_idx ON notes (created_at DESC);

-- Append-only: no DELETE; the only UPDATE allowed is valid → invalid, leaving everything else as it was.
CREATE FUNCTION notes_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'notes are append-only: they cannot be deleted';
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

CREATE TRIGGER notes_append_only BEFORE UPDATE OR DELETE ON notes FOR EACH ROW EXECUTE FUNCTION notes_append_only();
