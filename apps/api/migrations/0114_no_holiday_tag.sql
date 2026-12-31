-- 0114_no_holiday_tag: sessions on a closed day get the holiday status only, no longer a tag as well, so
-- the name rule for that tag (0102) goes.
UPDATE clinic_settings
   SET name_rules = name_rules - 'holidayTag';
