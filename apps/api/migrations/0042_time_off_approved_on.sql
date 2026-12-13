-- 0042_time_off_approved_on: the day the owner approved time off, entered by the team (often a
-- yes by email before it's entered). Optional: NULL = the day it was approved in the app
-- (decided_at in clinic time). Cleared when an entry goes back to waiting. Workforce data, not PHI.
ALTER TABLE staff_time_off ADD COLUMN approved_on date;
