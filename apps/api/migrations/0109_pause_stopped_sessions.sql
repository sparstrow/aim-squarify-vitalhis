-- 0109_pause_stopped_sessions: what was taken off the schedule because of a pause (docs/service-hold), so Resume
-- can offer to bring exactly those back and not what was cancelled for another reason. Ids only.
--   stopped_entry_ids  booked sessions (clockify_time_entries.id) the pop-up was told to cancel or delete
--   stopped_draft_ids  unpublished draft sessions (draft_sessions.id) removed with it
ALTER TABLE client_service_pauses ADD COLUMN stopped_entry_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE client_service_pauses ADD COLUMN stopped_draft_ids uuid[] NOT NULL DEFAULT '{}';
