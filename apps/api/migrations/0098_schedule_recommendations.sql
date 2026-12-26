-- 0098_schedule_recommendations: auto scheduling changes made to a week's draft, kept so one click puts
-- the draft back (lib/auto-schedule.ts finds them, routes/auto-schedule.ts applies and undoes). PHI:
-- `changes` holds ids, days and times: [{ id, kind: change | add | remove, before, after }].
CREATE TABLE schedule_recommendations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_id     uuid NOT NULL REFERENCES schedule_weeks (id),
  strategy    text NOT NULL CHECK (strategy IN ('fewest_changes', 'familiar', 'even_hours')),
  -- For one client or therapist only; both null: the whole clinic.
  client_id   uuid REFERENCES clients (id),
  staff_id    uuid REFERENCES staff (id),
  changes     jsonb NOT NULL CHECK (jsonb_typeof(changes) = 'array'),
  created_by  uuid REFERENCES users (id),
  undone_at   timestamptz,
  undone_by   uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (client_id IS NULL OR staff_id IS NULL)
);
CREATE INDEX schedule_recommendations_week_idx ON schedule_recommendations (week_id, created_at DESC) WHERE undone_at IS NULL AND deleted_at IS NULL;
CREATE TRIGGER schedule_recommendations_set_updated_at
  BEFORE UPDATE ON schedule_recommendations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
