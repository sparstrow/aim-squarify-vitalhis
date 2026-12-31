-- 0111_every_two_weeks: a recurring session, a goal and a proposed session can be every 2 weeks.
-- Everything there is stays every week. `anchor_week` is the Monday of a week it's on; the weeks it's on are
-- that one and every second one before and after it. Standard Postgres, adds columns only.

ALTER TABLE standing_sessions
  ADD COLUMN every_weeks smallint NOT NULL DEFAULT 1 CHECK (every_weeks IN (1, 2)),
  ADD COLUMN anchor_week date CHECK (anchor_week IS NULL OR extract(isodow FROM anchor_week) = 1),
  ADD CONSTRAINT standing_sessions_anchor_check CHECK ((every_weeks = 1) = (anchor_week IS NULL));

-- The amount is for this many weeks. The 2-week periods run from the week the goal starts in.
ALTER TABLE client_goals ADD COLUMN every_weeks smallint NOT NULL DEFAULT 1 CHECK (every_weeks IN (1, 2));

ALTER TABLE schedule_proposal_sessions ADD COLUMN every_weeks smallint NOT NULL DEFAULT 1 CHECK (every_weeks IN (1, 2));
