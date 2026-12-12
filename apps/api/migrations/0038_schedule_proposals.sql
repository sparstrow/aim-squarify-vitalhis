-- 0038_schedule_proposals: scheduling plan step 11. A weekly schedule for a new client, recommended
-- and adjusted (11b), proposed to the family and revised in versions (11c), then accepted as
-- standing sessions (11d). Ours only (never written to Clockify). PHI: the family's replies.
CREATE TABLE schedule_proposals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients (id),
  status      text NOT NULL DEFAULT 'drafting'
              CHECK (status IN ('drafting', 'proposed', 'changes_requested', 'accepted', 'declined', 'withdrawn')),
  -- While proposed, its slots are held for the therapists until this day (clinic time).
  hold_until  date,
  created_by  uuid REFERENCES users (id),
  updated_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
-- One open proposal per client (accepted, declined and withdrawn ones stay as history).
CREATE UNIQUE INDEX schedule_proposals_open ON schedule_proposals (client_id)
  WHERE deleted_at IS NULL AND status IN ('drafting', 'proposed', 'changes_requested');
CREATE INDEX schedule_proposals_status_idx ON schedule_proposals (status) WHERE deleted_at IS NULL;
CREATE TRIGGER schedule_proposals_set_updated_at
  BEFORE UPDATE ON schedule_proposals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE schedule_proposal_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proposal_id  uuid NOT NULL REFERENCES schedule_proposals (id),
  number       smallint NOT NULL CHECK (number >= 1),
  status       text NOT NULL DEFAULT 'drafting'
               CHECK (status IN ('drafting', 'proposed', 'changes_requested', 'accepted', 'declined', 'withdrawn')),
  -- The week the checks run against while planning (a Monday).
  week_of      date NOT NULL CHECK (extract(isodow FROM week_of) = 1),
  -- What Recommend schedule couldn't place, per service: [{serviceId, note}] (system text, no PHI).
  notes        jsonb NOT NULL DEFAULT '[]'::jsonb,
  proposed_at  timestamptz,
  proposed_by  uuid REFERENCES users (id),
  reply_at     timestamptz,
  reply_by     uuid REFERENCES users (id),
  reply_note   text CHECK (reply_note IS NULL OR char_length(reply_note) <= 1000),
  start_date   date,
  created_by   uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proposal_id, number)
);
CREATE TRIGGER schedule_proposal_versions_set_updated_at
  BEFORE UPDATE ON schedule_proposal_versions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE schedule_proposal_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  uuid NOT NULL REFERENCES schedule_proposal_versions (id),
  weekday     smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time  time NOT NULL,
  end_time    time NOT NULL,
  service_id  uuid NOT NULL REFERENCES services (id),
  staff_id    uuid REFERENCES staff (id),
  setting     text CHECK (setting IN ('clinic', 'in_home', 'online', 'community', 'school')),
  location    text CHECK (location IS NULL OR (btrim(location) <> '' AND length(location) <= 120)),
  -- Ticked from the family's reply: they can't do this one.
  cant_do     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (start_time < end_time)
);
CREATE INDEX schedule_proposal_sessions_version_idx ON schedule_proposal_sessions (version_id) WHERE deleted_at IS NULL;
CREATE INDEX schedule_proposal_sessions_staff_idx ON schedule_proposal_sessions (staff_id, weekday) WHERE deleted_at IS NULL;
CREATE TRIGGER schedule_proposal_sessions_set_updated_at
  BEFORE UPDATE ON schedule_proposal_sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
