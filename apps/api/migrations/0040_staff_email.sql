-- 0040_staff_email: a staff member's email, saved before they're invited (or without inviting them at
-- all). Workforce contact data, not PHI. The invite form starts from it, and sending an invite saves it.
ALTER TABLE staff ADD COLUMN email text CHECK (email = lower(email) AND length(email) <= 254);
