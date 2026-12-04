-- 0003_entry_location: clinic location for each session, read from a Clockify
-- time-entry custom field (CLOCKIFY_LOCATION_FIELD_ID). Derived from `raw` on
-- every sync, so changing the configured field re-derives all rows.

ALTER TABLE clockify_time_entries ADD COLUMN location text;

CREATE INDEX clockify_time_entries_location_idx
  ON clockify_time_entries (lower(location), start_at DESC)
  WHERE deleted_in_source_at IS NULL;
