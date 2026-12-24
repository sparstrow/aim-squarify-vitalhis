-- 0096_weekly_programs: a program that repeats every week (e.g. a skills group every Monday), beside
-- the dated ones (camps). The pattern is on the program; its dates are ordinary program_days, made a few
-- weeks ahead by the "Make sessions ahead" job, so one date can still be changed on its own.

ALTER TABLE programs
  -- ISO weekday (1 = Monday). NULL: a program on set dates.
  ADD COLUMN weekday          smallint CHECK (weekday BETWEEN 1 AND 7),
  ADD COLUMN weekly_start     time,
  ADD COLUMN weekly_minutes   integer CHECK (weekly_minutes BETWEEN 5 AND 720),
  ADD COLUMN weekly_starts_on date,
  -- The last date it may run (NULL: no end).
  ADD COLUMN weekly_ends_on   date,
  ADD COLUMN lead_staff_id    uuid REFERENCES staff (id),
  -- Set the first time somebody books it: from then on the job books its new dates too.
  ADD COLUMN book_weekly      boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT programs_weekly_whole CHECK (
    num_nonnulls(weekday, weekly_start, weekly_minutes, weekly_starts_on, lead_staff_id) IN (0, 5)
    AND (weekday IS NOT NULL OR (weekly_ends_on IS NULL AND NOT book_weekly))
  ),
  ADD CONSTRAINT programs_weekly_ends CHECK (weekly_ends_on >= weekly_starts_on),
  ADD CONSTRAINT programs_weekly_midnight CHECK (extract(epoch FROM weekly_start) / 60 + weekly_minutes <= 1440);
CREATE INDEX programs_lead_staff_idx ON programs (lead_staff_id) WHERE lead_staff_id IS NOT NULL AND deleted_at IS NULL;

-- The weekly date this day stands for. It stays when the day is moved or removed by hand, so the job
-- never makes that week again; a change of the pattern clears it on the days it takes away.
ALTER TABLE program_days ADD COLUMN weekly_on date;

ALTER TABLE program_clients
  -- Weekly programs, regular session clients: what each new date starts with. No staff_id: the lead.
  ADD COLUMN staff_id   uuid REFERENCES staff (id),
  ADD COLUMN service_id uuid REFERENCES services (id),
  -- Weekly programs: not in the group from this date on. The row stays, for the dates they came.
  ADD COLUMN left_on    date;
CREATE INDEX program_clients_staff_idx ON program_clients (staff_id) WHERE staff_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX program_clients_service_idx ON program_clients (service_id) WHERE service_id IS NOT NULL AND deleted_at IS NULL;
