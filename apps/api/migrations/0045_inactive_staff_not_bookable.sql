-- 0045_inactive_staff_not_bookable: an inactive staff member is never bookable. Whatever sets them
-- inactive (the last-day job, a past last day saved, the Staff page, an import), booking becomes
-- not_bookable in the same write. Turning them back on leaves it at not_bookable until someone
-- changes it. Workforce data, not PHI.

CREATE FUNCTION staff_inactive_not_bookable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.active THEN
    NEW.booking_status := 'not_bookable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER staff_inactive_not_bookable
  BEFORE INSERT OR UPDATE OF active, booking_status ON staff
  FOR EACH ROW EXECUTE FUNCTION staff_inactive_not_bookable();

UPDATE staff SET booking_status = 'not_bookable' WHERE NOT active AND booking_status <> 'not_bookable';
