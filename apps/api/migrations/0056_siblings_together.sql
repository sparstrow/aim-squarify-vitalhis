-- 0056_siblings_together: the clinic-wide rule that linked siblings have the same drop-off and pick-up.
-- On: sessions that break it are flagged, and Recommend schedule tries to keep it. Off: neither.
-- Not PHI.

ALTER TABLE clinic_settings ADD COLUMN siblings_together boolean NOT NULL DEFAULT true;
