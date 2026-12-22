-- 0076_contact_phone: a phone number for each parent or guardian. Optional, kept as typed
-- (the check only keeps out text that can't be a number). PHI, like the rest of the contact.

ALTER TABLE client_contacts
  ADD COLUMN phone text CHECK (phone IS NULL OR (char_length(phone) <= 40 AND phone ~ '[0-9]'));
