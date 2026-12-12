-- 0034_exclusion_note: a short note on why a therapist and a client are kept apart (for example
-- "family asked by email, Dec 3"), so staff don't have to search old emails. Shown only on the two
-- profile cards, never in booking refusals or the audit log (audit records only that it changed).
ALTER TABLE staff_client_exclusions ADD COLUMN note text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 1000);
