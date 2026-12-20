-- 0074_gender_rule: clinic rule "a male therapist isn't booked with a female client".
--   staff.gender / clients.gender  female or male; NULL = not set, and nothing is checked. The client's is PHI.
--   clinic_settings.gender_rule    the rule's switch on the Settings page (on: the clinic's policy).
ALTER TABLE staff ADD COLUMN gender text CHECK (gender IN ('female', 'male'));
ALTER TABLE clients ADD COLUMN gender text CHECK (gender IN ('female', 'male'));
ALTER TABLE clinic_settings ADD COLUMN gender_rule boolean NOT NULL DEFAULT true;
