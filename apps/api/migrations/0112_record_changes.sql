-- 0112_record_changes: what changed, field by field, with the value before and after.
-- audit_log says who did what and keeps ids and counts only. This table holds the values, so it is
-- read only through the Audit log page's permissions and the record's own. One row per changed field,
-- written by a trigger so no save can skip it. Free text (notes, descriptions) and secrets are not
-- kept: the row shows that the field changed. Changes made before this migration have no values.
-- Append-only, like audit_log. Standard Postgres 15+.

CREATE TABLE record_changes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  -- Who was signed in, and where the change came from. Set per transaction by the API.
  actor_email text,
  source      text,
  table_name  text NOT NULL,
  -- The row's primary key (composite keys joined with ':').
  record_key  text NOT NULL,
  -- record_key's parts plus the ids of what the row belongs to (client, staff, ...), so that
  -- searching one client's id brings up their services, contacts and sessions too.
  keys        text[] NOT NULL,
  change_type text NOT NULL CHECK (change_type IN ('insert', 'update', 'delete')),
  field       text NOT NULL,
  old_value   text,
  new_value   text
);

CREATE INDEX record_changes_keys_idx ON record_changes USING gin (keys);
CREATE INDEX record_changes_record_idx ON record_changes (record_key);
CREATE INDEX record_changes_changed_at_idx ON record_changes (changed_at DESC);

CREATE FUNCTION record_changes_reject_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'record_changes is append-only';
END;
$$;

CREATE TRIGGER record_changes_no_update_delete
  BEFORE UPDATE OR DELETE ON record_changes
  FOR EACH ROW EXECUTE FUNCTION record_changes_reject_change();

CREATE TRIGGER record_changes_no_truncate
  BEFORE TRUNCATE ON record_changes
  FOR EACH STATEMENT EXECUTE FUNCTION record_changes_reject_change();

-- Arguments: primary key columns, columns whose values are not kept, columns not logged at all.
CREATE FUNCTION record_field_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o       jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  n       jsonb := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  r       jsonb;
  pk      text[] := string_to_array(TG_ARGV[0], ',');
  hidden  text[] := string_to_array(TG_ARGV[1], ',');
  skipped text[] := string_to_array(TG_ARGV[2], ',') || ARRAY['id', 'workspace_id', 'created_at', 'updated_at', 'created_by', 'updated_by'];
  changed text[];
  rkey    text;
  ids     text[];
BEGIN
  r := CASE WHEN TG_OP = 'DELETE' THEN o ELSE n END;

  SELECT array_agg(c.name ORDER BY c.name) INTO changed
    FROM jsonb_object_keys(r) AS c(name)
   WHERE NOT c.name = ANY(skipped)
     AND CASE TG_OP WHEN 'UPDATE' THEN (o -> c.name) IS DISTINCT FROM (n -> c.name)
                    ELSE (r ->> c.name) IS NOT NULL END;
  IF changed IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT string_agg(r ->> k.name, ':' ORDER BY k.i) INTO rkey FROM unnest(pk) WITH ORDINALITY AS k(name, i);

  -- Both sides, so a session moved to another therapist shows up under each of them.
  ids := ARRAY(
    SELECT DISTINCT side.doc ->> k.name
      FROM (VALUES (o), (n)) AS side(doc)
     CROSS JOIN unnest(pk || ARRAY['client_id', 'staff_id', 'user_id', 'entry_id', 'standing_session_id', 'week_id',
                                   'proposal_id', 'version_id', 'program_id', 'day_id', 'invoice_id', 'location_id',
                                   'time_off_id', 'clockify_id']) AS k(name)
     WHERE side.doc ->> k.name IS NOT NULL);

  -- A session names its client and therapist by their Clockify ids.
  IF TG_TABLE_NAME = 'clockify_time_entries' THEN
    ids := ids
      || ARRAY(SELECT id::text FROM clients
                WHERE workspace_id::text = r ->> 'workspace_id'
                  AND clockify_project_id IN (o ->> 'clockify_project_id', n ->> 'clockify_project_id'))
      || ARRAY(SELECT id::text FROM staff
                WHERE workspace_id::text = r ->> 'workspace_id'
                  AND clockify_user_id IN (o ->> 'clockify_user_id', n ->> 'clockify_user_id'));
  END IF;

  INSERT INTO record_changes (actor_email, source, table_name, record_key, keys, change_type, field, old_value, new_value)
  SELECT NULLIF(current_setting('vitalhis.actor', true), ''),
         NULLIF(current_setting('vitalhis.source', true), ''),
         TG_TABLE_NAME, rkey, ids, lower(TG_OP), c.name,
         CASE WHEN c.name = ANY(hidden) AND (o ->> c.name) IS NOT NULL THEN '(not kept)' ELSE o ->> c.name END,
         CASE WHEN c.name = ANY(hidden) AND (n ->> c.name) IS NOT NULL THEN '(not kept)' ELSE n ->> c.name END
    FROM unnest(changed) AS c(name);
  RETURN NULL;
END;
$$;

-- Every table people's changes land in: (table, values not kept, columns not logged).
-- A new table needs a row here (in a new migration) or a place in the skip list of
-- apps/api/test/record-changes.test.ts.
DO $$
DECLARE
  t  record;
  pk text;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('users',                        'password_hash',            'failed_login_count,last_login_at'),
    ('user_invites',                 '',                         'token_hash'),
    ('api_keys',                     '',                         'key_hash,last_used_at'),
    ('role_permissions',             '',                         ''),
    ('clients',                      '',                         'rate_match,suggested_price_group_id'),
    ('client_services',              '',                         'session_count,last_session_at'),
    ('client_contacts',              '',                         ''),
    ('client_time_off',              'note',                     ''),
    ('client_availability',          'note',                     ''),
    ('client_goals',                 'note',                     ''),
    ('client_preferred_staff',       'note',                     ''),
    ('client_preferred_assistants',  'note',                     ''),
    ('client_kept_staff',            '',                         ''),
    ('client_assistant_services',    '',                         ''),
    ('client_service_staff',         'note',                     ''),
    ('client_service_pauses',        '',                         ''),
    ('client_rates',                 '',                         ''),
    ('client_square_customers',      '',                         ''),
    ('staff',                        'status_note',              'name_seen_at'),
    ('staff_services',               '',                         'session_count,last_session_at'),
    ('staff_availability',           '',                         ''),
    ('staff_availability_schedules', 'note',                     ''),
    ('staff_time_off',               'note',                     ''),
    ('staff_time_off_hours',         '',                         ''),
    ('staff_client_exclusions',      'note',                     ''),
    ('services',                     '',                         ''),
    ('disciplines',                  '',                         ''),
    ('price_groups',                 '',                         ''),
    ('price_group_rates',            '',                         ''),
    ('service_prices',               '',                         ''),
    ('locations',                    '',                         ''),
    ('location_units',               '',                         ''),
    ('rooms',                        '',                         ''),
    ('location_hours',               '',                         ''),
    ('clinic_holidays',              '',                         ''),
    ('clinic_settings',              '',                         ''),
    ('job_settings',                 '',                         ''),
    ('notification_settings',        '',                         ''),
    ('clockify_time_entries',        'description',              'raw,source_hash,first_synced_at,last_changed_at,assigned_at,status_undo,clockify_client_id,clockify_project_id,clockify_task_id,clockify_user_id,duration_seconds'),
    ('standing_sessions',            '',                         ''),
    ('schedule_weeks',               '',                         'publishing_at'),
    ('draft_sessions',               '',                         ''),
    ('schedule_recommendations',     '',                         'changes'),
    ('session_coverage',             '',                         ''),
    ('session_time_off_decisions',   '',                         ''),
    ('schedule_proposals',           '',                         ''),
    ('schedule_proposal_versions',   'notes,reply_note',         ''),
    ('schedule_proposal_sessions',   '',                         ''),
    ('programs',                     '',                         'booking_at'),
    ('program_days',                 '',                         ''),
    ('program_day_staff',            '',                         ''),
    ('program_clients',              '',                         ''),
    ('program_day_clients',          '',                         ''),
    ('invoices',                     'description',              'checked_at'),
    ('invoice_lines',                '',                         ''),
    ('notes',                        'body,invalid_reason',      '')
  ) AS v(name, hidden, skipped)
  LOOP
    SELECT string_agg(a.attname, ',' ORDER BY k.i) INTO pk
      FROM pg_index x
     CROSS JOIN LATERAL unnest(x.indkey) WITH ORDINALITY AS k(attnum, i)
      JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum
     WHERE x.indrelid = t.name::regclass AND x.indisprimary;
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION record_field_changes(%L, %L, %L)',
      t.name || '_record_changes', t.name, pk, t.hidden, t.skipped);
  END LOOP;
END;
$$;
