-- 0095_client_date_of_birth: a client's date of birth, from the registration form. The age is never
-- stored: it is worked out from this wherever it's shown, so it stays right. NULL = not set. PHI (on the
-- clients row). A date in the future is refused by the route (a CHECK can't use today's date).

ALTER TABLE clients ADD COLUMN date_of_birth date CHECK (date_of_birth >= '1900-01-01');
