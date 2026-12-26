-- 0100_cover_again: a cover that fell through (its therapist cancelled) is remembered when somebody else
-- takes the session, so the cancelled one still says whose it was for and who has it now.
ALTER TABLE session_time_off_decisions ADD COLUMN fell_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX session_time_off_decisions_fell_idx ON session_time_off_decisions USING gin (fell_ids);
