-- 0039_proposal_holds: scheduling plan step 11c. How many days a proposed schedule holds its slots
-- for the therapists while the family decides (a clinic setting, default 14).
ALTER TABLE clinic_settings ADD COLUMN proposal_hold_days smallint NOT NULL DEFAULT 14 CHECK (proposal_hold_days BETWEEN 1 AND 60);
