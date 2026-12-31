-- 0116_no_tags: the app no longer reads or shows Clockify's tags. The Session Status, Session Type and
-- service say what they said, so the settings about tags go.
UPDATE clinic_settings
   SET name_rules = name_rules - 'cancellationTags' - 'settingTags' - 'coverageTags',
       invoicing = invoicing - 'skipTags';

-- A changed tag is no news for the therapist.
CREATE OR REPLACE FUNCTION session_snapshot(e clockify_time_entries) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN e.deleted_in_source_at IS NULL THEN jsonb_build_object(
    'start', e.start_at, 'end', e.end_at, 'projectId', e.clockify_project_id, 'service', e.task_name,
    'location', e.location, 'room', e.room, 'status', e.session_status) END
$$;
DROP TRIGGER clockify_time_entries_note_update ON clockify_time_entries;
CREATE TRIGGER clockify_time_entries_note_update
  AFTER UPDATE OF clockify_user_id, start_at, end_at, clockify_project_id, task_name, location, room, session_status, deleted_in_source_at
  ON clockify_time_entries
  FOR EACH ROW EXECUTE FUNCTION note_session_change();

-- Kept so the version still running while this one starts keeps working; dropped in a later migration.
COMMENT ON COLUMN clockify_time_entries.tags IS 'Not used since 0116. Clockify''s own are in raw.';
COMMENT ON COLUMN programs.clockify_tag_id IS 'Not used since 0116.';
COMMENT ON COLUMN programs.clockify_tag_name IS 'Not used since 0116.';

-- Saved Appointments views that sorted or filtered by tags would be refused: those parts go, the rest stays.
UPDATE table_views v
   SET config = (CASE WHEN v.config #>> '{sort,key}' = 'tags' THEN v.config - 'sort' ELSE v.config END)
       || CASE WHEN v.config ? 'filter' THEN jsonb_build_object('filter', jsonb_set(v.config -> 'filter', '{items}', (
            SELECT coalesce(jsonb_agg(i.item ORDER BY i.n), '[]'::jsonb)
              FROM (SELECT n, CASE WHEN item ? 'conditions' THEN jsonb_set(item, '{conditions}', (
                               SELECT coalesce(jsonb_agg(c.cond ORDER BY c.m), '[]'::jsonb)
                                 FROM jsonb_array_elements(item -> 'conditions') WITH ORDINALITY AS c(cond, m)
                                WHERE c.cond ->> 'field' <> 'tags')) ELSE item END AS item
                      FROM jsonb_array_elements(v.config #> '{filter,items}') WITH ORDINALITY AS x(item, n)
                     WHERE x.item ->> 'field' IS DISTINCT FROM 'tags') i
             WHERE i.item -> 'conditions' IS DISTINCT FROM '[]'::jsonb))) ELSE '{}'::jsonb END
 WHERE v.table_key = 'appointments'
   AND (v.config #>> '{sort,key}' = 'tags' OR v.config @? '$.filter.items[*] ? (@.field == "tags" || @.conditions[*].field == "tags")');
