-- 0067_client_start_date: the day a client starts service (the counterpart of last_day, 0048).
-- Standing sessions start from it by default and sessions made ahead automatically never come
-- before it. NULL = no start date set. PHI (on the clients row).

ALTER TABLE clients ADD COLUMN start_date date;
ALTER TABLE clients ADD CONSTRAINT clients_start_before_last_day CHECK (start_date IS NULL OR last_day IS NULL OR start_date <= last_day);
