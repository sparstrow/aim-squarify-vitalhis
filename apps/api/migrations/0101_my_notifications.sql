-- Personal notifications: what changed on someone's own schedule, time off and hours, and what each
-- person wants to be told about (docs/my-notifications).

-- One row per person who changed something; anyone else has the defaults in packages/shared/src/my-notifications.ts.
CREATE TABLE user_notification_settings (
  user_id     uuid PRIMARY KEY REFERENCES users (id),
  -- { kind: 'off' | 'app' | 'phone' }, checked by myNotificationSettingsSchema. A kind left out has its default.
  levels      jsonb NOT NULL DEFAULT '{}'::jsonb,
  quiet       boolean NOT NULL DEFAULT true,
  quiet_from  time NOT NULL DEFAULT '21:00',
  quiet_to    time NOT NULL DEFAULT '07:00',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER user_notification_settings_set_updated_at
  BEFORE UPDATE ON user_notification_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- `details` holds ids, dates, times, places and services. Client names are looked up when it is read.
CREATE TABLE user_notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users (id),
  kind        text NOT NULL CHECK (kind IN ('session_booked', 'session_changed', 'session_cancelled', 'time_off', 'hours')),
  details     jsonb NOT NULL,
  -- none: not wanted on the phone. waiting: to send, now or when quiet hours end. done: sent, or too late.
  phone       text NOT NULL DEFAULT 'none' CHECK (phone IN ('none', 'waiting', 'done')),
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX user_notifications_user_idx ON user_notifications (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX user_notifications_phone_idx ON user_notifications (created_at) WHERE phone = 'waiting';
CREATE TRIGGER user_notifications_set_updated_at
  BEFORE UPDATE ON user_notifications
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Sessions that changed and whose therapist hasn't been told yet. One row per session and therapist,
-- holding the session as it was before the first change (null: it wasn't theirs), so several quick
-- edits become one notification and a change that is undone becomes none.
CREATE TABLE session_change_queue (
  entry_id          uuid NOT NULL REFERENCES clockify_time_entries (id) ON DELETE CASCADE,
  workspace_id      text NOT NULL,
  clockify_user_id  text NOT NULL,
  before            jsonb,
  first_at          timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (entry_id, clockify_user_id)
);
CREATE INDEX session_change_queue_who_idx ON session_change_queue (workspace_id, clockify_user_id);

CREATE FUNCTION session_snapshot(e clockify_time_entries) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN e.deleted_in_source_at IS NULL THEN jsonb_build_object(
    'start', e.start_at, 'end', e.end_at, 'projectId', e.clockify_project_id, 'service', e.task_name,
    'location', e.location, 'room', e.room, 'status', e.session_status, 'tags', to_jsonb(e.tags)) END
$$;

-- Every way a session changes (the app, a bulk edit, a job, the Clockify sync) ends in this table, so it's
-- noted here rather than in each of them. Only coming sessions of therapists who can sign in.
CREATE FUNCTION note_session_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  was jsonb := CASE WHEN TG_OP = 'UPDATE' THEN session_snapshot(OLD) END;
  now_is jsonb := session_snapshot(NEW);
BEGIN
  IF TG_OP = 'UPDATE' AND was IS NOT DISTINCT FROM now_is AND OLD.clockify_user_id IS NOT DISTINCT FROM NEW.clockify_user_id THEN
    RETURN NULL;
  END IF;
  IF greatest(NEW.start_at, CASE WHEN TG_OP = 'UPDATE' THEN OLD.start_at END) <= now() THEN
    RETURN NULL;
  END IF;
  INSERT INTO session_change_queue (entry_id, workspace_id, clockify_user_id, before)
  SELECT NEW.id, NEW.workspace_id, w.who, CASE WHEN TG_OP = 'UPDATE' AND w.who = OLD.clockify_user_id THEN was END
    FROM (SELECT NEW.clockify_user_id AS who UNION SELECT CASE WHEN TG_OP = 'UPDATE' THEN OLD.clockify_user_id END) w
   WHERE EXISTS (SELECT 1 FROM staff s WHERE s.workspace_id = NEW.workspace_id AND s.clockify_user_id = w.who AND s.user_id IS NOT NULL AND s.deleted_at IS NULL)
  ON CONFLICT (entry_id, clockify_user_id) DO UPDATE SET last_at = clock_timestamp();
  RETURN NULL;
END $$;

CREATE TRIGGER clockify_time_entries_note_insert
  AFTER INSERT ON clockify_time_entries
  FOR EACH ROW EXECUTE FUNCTION note_session_change();
CREATE TRIGGER clockify_time_entries_note_update
  AFTER UPDATE OF clockify_user_id, start_at, end_at, clockify_project_id, task_name, location, room, session_status, tags, deleted_in_source_at
  ON clockify_time_entries
  FOR EACH ROW EXECUTE FUNCTION note_session_change();
