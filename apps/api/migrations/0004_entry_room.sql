-- Room for a session, read from a Clockify time-entry custom field (CLOCKIFY_ROOM_FIELD_ID).
-- NULL = not filled in yet.
ALTER TABLE clockify_time_entries ADD COLUMN room text;
CREATE INDEX clockify_time_entries_room_idx
  ON clockify_time_entries (lower(room), start_at DESC)
  WHERE deleted_in_source_at IS NULL;
