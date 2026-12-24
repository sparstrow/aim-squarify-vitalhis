import { normName } from '@vitalhis/shared';
import { loadNameRules, normNameSql } from './clinic-settings.ts';
import type { DbClient } from '../db/pool.ts';

/**
 * Therapist assistant helpers: who provides the assistant service in a workspace, and which synced
 * sessions need an assistant and have none covering them. Reads only; callers check permissions
 * and audit.
 */

/** Active staff in `workspaceId` who provide the assistant service (on their services and not ended, or, when it was never on them, a session of it in the last 180 days). */
export async function loadAssistantProviders(q: DbClient, workspaceId: string): Promise<{ id: string; name: string }[]> {
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ id: string; name: string }>(
    `SELECT st.id, st.name
       FROM staff st
      WHERE st.workspace_id = $1
        AND st.deleted_at IS NULL
        AND st.active
        AND (
          EXISTS (
            SELECT 1
              FROM staff_services ss
              JOIN services sv ON sv.id = ss.service_id
             WHERE ss.staff_id = st.id
               AND ss.deleted_at IS NULL
               AND (ss.ends_on IS NULL OR ss.ends_on >= current_date - 1) -- a day's slack for the time zone
               AND ${normNameSql('sv.name')} = $2
          )
          OR EXISTS (
            SELECT 1
              FROM clockify_time_entries e
             WHERE e.workspace_id = st.workspace_id
               AND e.clockify_user_id = st.clockify_user_id
               AND e.deleted_in_source_at IS NULL
               AND ${normNameSql('e.task_name')} = $2
               AND e.start_at >= now() - interval '180 days'
          )
          -- Taken off their services, or ended: past sessions don't bring them back.
          AND NOT EXISTS (
            SELECT 1 FROM staff_services ss JOIN services sv ON sv.id = ss.service_id
             WHERE ss.staff_id = st.id AND ${normNameSql('sv.name')} = $2
          )
        )
      ORDER BY lower(st.name), st.id`,
    [workspaceId, normName(rules.assistantService)],
  );
  return rows;
}

/**
 * Subset of `entryIds` that need a therapist assistant and have no assistant-service session from
 * another staff member covering them. Only sessions starting on or after the clinic-local date the
 * service was flagged, and never deleted sessions or assistant-service sessions themselves.
 */
export async function missingAssistantIds(q: DbClient, timeZone: string, entryIds: readonly string[]): Promise<Set<string>> {
  if (!entryIds.length) return new Set();
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ id: string }>(
    `SELECT DISTINCT e.id
       FROM clockify_time_entries e
       JOIN clients c
         ON c.workspace_id = e.workspace_id
        AND c.clockify_project_id = e.clockify_project_id
        AND c.deleted_at IS NULL
       JOIN services sv
         ON sv.workspace_id = e.workspace_id
        AND sv.kind = 'client'
        AND lower(regexp_replace(btrim(sv.name), '[[:space:]]+', ' ', 'g')) = lower(regexp_replace(btrim(e.task_name), '[[:space:]]+', ' ', 'g'))
       JOIN client_assistant_services cas
         ON cas.client_id = c.id
        AND cas.service_id = sv.id
        AND cas.deleted_at IS NULL
      WHERE e.id = ANY($1::uuid[])
        AND e.deleted_in_source_at IS NULL
        AND e.task_name IS NOT NULL
        AND ${normNameSql('e.task_name')} <> $2
        AND (e.start_at AT TIME ZONE $3)::date >= (cas.created_at AT TIME ZONE $3)::date
        AND NOT EXISTS (
          SELECT 1
            FROM clockify_time_entries a
           WHERE a.workspace_id = e.workspace_id
             AND a.clockify_project_id = e.clockify_project_id
             AND a.deleted_in_source_at IS NULL
             AND a.clockify_user_id IS NOT NULL
             AND a.clockify_user_id IS DISTINCT FROM e.clockify_user_id
             AND ${normNameSql('a.task_name')} = $2
             AND a.start_at <= e.start_at
             AND (
               (e.end_at IS NOT NULL AND a.end_at IS NOT NULL AND a.end_at >= e.end_at)
               OR (e.end_at IS NULL AND (a.end_at IS NULL OR a.end_at >= e.start_at))
             )
        )`,
    [entryIds, normName(rules.assistantService), timeZone],
  );
  return new Set(rows.map((r) => r.id));
}
