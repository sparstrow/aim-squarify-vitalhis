-- 0088_regular_weeks: when a client without a standing session counts as a therapist's regular client:
-- seen in at least this many of the last 4 weeks (coverage doesn't count). 0 = off: only standing sessions do.
ALTER TABLE clinic_settings ADD COLUMN regular_weeks integer NOT NULL DEFAULT 0 CHECK (regular_weeks BETWEEN 0 AND 4);
