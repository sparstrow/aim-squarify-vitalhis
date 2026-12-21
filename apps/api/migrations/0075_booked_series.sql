-- 0075_booked_series: which booked sessions belong to one weekly series ("Repeats weekly" in the
-- booking form). Clockify has no notion of a series, so the link lives here, keyed by the Clockify
-- entry (our copy of it arrives with the next sync). Sessions made from a standing session are
-- linked through draft_sessions already and are not listed here. Ids only, no PHI.
--   series_id          shared by every session booked in the same request.
--   clockify_entry_id  follows the session when it is re-created for another therapist.

CREATE TABLE booked_series_entries (
  workspace_id      text NOT NULL,
  clockify_entry_id text NOT NULL,
  series_id         uuid NOT NULL,
  created_by        uuid REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  PRIMARY KEY (workspace_id, clockify_entry_id)
);
CREATE INDEX booked_series_entries_series ON booked_series_entries (series_id) WHERE deleted_at IS NULL;
CREATE TRIGGER booked_series_entries_set_updated_at BEFORE UPDATE ON booked_series_entries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
