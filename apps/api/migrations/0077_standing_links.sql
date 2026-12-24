-- 0077_standing_links: a session already in Clockify can be joined to a standing session ("Add to
-- standing sessions", and the sessions booked with "Repeats weekly") without a planned week existing for
-- it. So a draft_sessions row may have no week when it is only that link (it has its Clockify entry), or
-- only remembers a date left out on purpose (deleted), so the "Make sessions ahead" job never makes it.

ALTER TABLE draft_sessions ALTER COLUMN week_id DROP NOT NULL;
ALTER TABLE draft_sessions
  ADD CONSTRAINT draft_sessions_week_or_link CHECK (week_id IS NOT NULL OR clockify_entry_id IS NOT NULL OR deleted_at IS NOT NULL);
