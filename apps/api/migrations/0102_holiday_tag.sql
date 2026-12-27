-- 0102_holiday_tag: the tag a session gets when the app makes it on a day the clinic is closed, beside the
-- holiday status. Recurring sessions on a clinic holiday now go on the schedule so, not billed, instead of
-- being left out.
UPDATE clinic_settings
   SET name_rules = '{"holidayTag": "Holiday"}'::jsonb || name_rules;
