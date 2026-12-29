-- 0105_calendar_views: saved views on the calendars (Schedule, Staff view, Client view).
ALTER TABLE table_views DROP CONSTRAINT table_views_table_key_check;
ALTER TABLE table_views ADD CONSTRAINT table_views_table_key_check
  CHECK (table_key IN ('appointments', 'clients', 'services', 'staff', 'standing_sessions', 'calendar_schedule', 'calendar_staff', 'calendar_clients'));
