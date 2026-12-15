-- 0052_standing_sessions_views: saved table views on the Standing sessions page.
ALTER TABLE table_views DROP CONSTRAINT table_views_table_key_check;
ALTER TABLE table_views ADD CONSTRAINT table_views_table_key_check
  CHECK (table_key IN ('appointments', 'clients', 'services', 'staff', 'standing_sessions'));
