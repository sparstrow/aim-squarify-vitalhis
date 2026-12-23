-- 0094_group_accounts: accounts that group program clients are booked under (clinic setting groupStaffIds).
-- Such an account isn't one person: several clients at the same time isn't a double-booking.
ALTER TABLE clinic_settings ADD COLUMN group_staff_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(group_staff_ids) <= 20);
-- The clinic books its group clients under this account today, so the list starts with it (nothing where it doesn't exist).
UPDATE clinic_settings SET group_staff_ids = ARRAY(SELECT id FROM staff WHERE deleted_at IS NULL AND lower(btrim(name)) = 'aim admin' ORDER BY id LIMIT 20);
