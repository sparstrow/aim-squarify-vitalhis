import type { DbClient } from '../db/pool.ts';

/**
 * Keeps, for every service on a client or staff profile, how many stored sessions use it, and opens
 * or closes "needs review" notifications. A service needs review when sessions added it (source =
 * 'sessions') and no session uses it any more, e.g. a session logged under the wrong service and then
 * corrected in Clockify. Run inside the transaction that changed sessions or services.
 *
 * Sessions match a client on the Clockify project and a staff member on the Clockify user; the
 * session's task name matches the service name (trimmed, inner spaces collapsed, any case).
 */

const TASK_KEY = `lower(regexp_replace(btrim(e.task_name), '\s+', ' ', 'g'))`;
const SERVICE_KEY = `lower(regexp_replace(btrim(sv.name), '\s+', ' ', 'g'))`;

export interface ReviewRefreshResult {
  opened: number;
  resolved: number;
}

/** Recount session usage for the workspace's service links. Only rows whose numbers change are written. */
export async function refreshServiceUsage(db: DbClient, workspaceId: string): Promise<void> {
  await db.query(
    `WITH usage AS (
       SELECT e.clockify_project_id, ${TASK_KEY} AS task, count(*)::int AS n, max(e.start_at) AS last_at
         FROM clockify_time_entries e
        WHERE e.workspace_id = $1 AND e.deleted_in_source_at IS NULL AND e.task_name IS NOT NULL
        GROUP BY 1, 2
     ), next AS (
       SELECT cs.client_id, cs.service_id, coalesce(u.n, 0) AS n, u.last_at
         FROM client_services cs
         JOIN clients c ON c.id = cs.client_id AND c.workspace_id = $1
         JOIN services sv ON sv.id = cs.service_id
         LEFT JOIN usage u ON u.clockify_project_id = c.clockify_project_id AND u.task = ${SERVICE_KEY}
     )
     UPDATE client_services cs SET session_count = next.n, last_session_at = next.last_at
       FROM next
      WHERE cs.client_id = next.client_id AND cs.service_id = next.service_id
        AND (cs.session_count IS DISTINCT FROM next.n OR cs.last_session_at IS DISTINCT FROM next.last_at)`,
    [workspaceId],
  );
  await db.query(
    `WITH usage AS (
       SELECT e.clockify_user_id, ${TASK_KEY} AS task, count(*)::int AS n, max(e.start_at) AS last_at
         FROM clockify_time_entries e
        WHERE e.workspace_id = $1 AND e.deleted_in_source_at IS NULL AND e.task_name IS NOT NULL
        GROUP BY 1, 2
     ), next AS (
       SELECT ss.staff_id, ss.service_id, coalesce(u.n, 0) AS n, u.last_at
         FROM staff_services ss
         JOIN staff st ON st.id = ss.staff_id AND st.workspace_id = $1
         JOIN services sv ON sv.id = ss.service_id
         LEFT JOIN usage u ON u.clockify_user_id = st.clockify_user_id AND u.task = ${SERVICE_KEY}
     )
     UPDATE staff_services ss SET session_count = next.n, last_session_at = next.last_at
       FROM next
      WHERE ss.staff_id = next.staff_id AND ss.service_id = next.service_id
        AND (ss.session_count IS DISTINCT FROM next.n OR ss.last_session_at IS DISTINCT FROM next.last_at)`,
    [workspaceId],
  );
}

/** Links that need review now, as (subject_type, subject_id, service_id). */
const NEEDS_REVIEW = `
  SELECT 'client'::text AS subject_type, cs.client_id AS subject_id, cs.service_id
    FROM client_services cs JOIN clients c ON c.id = cs.client_id
   WHERE c.workspace_id = $1 AND c.deleted_at IS NULL
     AND cs.deleted_at IS NULL AND cs.source = 'sessions' AND cs.session_count = 0
  UNION ALL
  SELECT 'staff', ss.staff_id, ss.service_id
    FROM staff_services ss JOIN staff st ON st.id = ss.staff_id
   WHERE st.workspace_id = $1 AND st.deleted_at IS NULL
     AND ss.deleted_at IS NULL AND ss.source = 'sessions' AND ss.session_count = 0`;

/**
 * Open a notification for each link that needs review and has none open; close open ones that no
 * longer need review, saying why (removed, kept, in use again, or the profile is gone). Closings
 * made by a person (Remove / Keep) are recorded by the caller before this runs.
 */
export async function refreshServiceReviews(db: DbClient, workspaceId: string): Promise<ReviewRefreshResult> {
  const opened = await db.query(
    `INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, service_id)
     SELECT $1, 'service_review', subject_type, subject_id, service_id FROM (${NEEDS_REVIEW}) r
     ON CONFLICT (kind, subject_type, subject_id, service_id) WHERE resolved_at IS NULL DO NOTHING`,
    [workspaceId],
  );
  const resolved = await db.query(
    `WITH open AS (
       SELECT n.id, n.subject_type, n.subject_id, n.service_id FROM notifications n
        WHERE n.workspace_id = $1 AND n.kind = 'service_review' AND n.resolved_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM (${NEEDS_REVIEW}) r
                           WHERE r.subject_type = n.subject_type AND r.subject_id = n.subject_id AND r.service_id = n.service_id)
     ), why AS (
       SELECT o.id,
              CASE
                WHEN o.subject_type = 'client' AND NOT EXISTS (SELECT 1 FROM clients c WHERE c.id = o.subject_id AND c.deleted_at IS NULL) THEN 'gone'
                WHEN o.subject_type = 'staff' AND NOT EXISTS (SELECT 1 FROM staff s WHERE s.id = o.subject_id AND s.deleted_at IS NULL) THEN 'gone'
                WHEN l.deleted_at IS NOT NULL OR l.source IS NULL THEN 'removed'
                WHEN l.source = 'user' THEN 'kept'
                ELSE 'in_use_again'
              END AS resolution
         FROM open o
         LEFT JOIN LATERAL (
           SELECT cs.deleted_at, cs.source FROM client_services cs
            WHERE o.subject_type = 'client' AND cs.client_id = o.subject_id AND cs.service_id = o.service_id
           UNION ALL
           SELECT ss.deleted_at, ss.source FROM staff_services ss
            WHERE o.subject_type = 'staff' AND ss.staff_id = o.subject_id AND ss.service_id = o.service_id
         ) l ON true
     )
     UPDATE notifications n SET resolved_at = now(), resolution = why.resolution
       FROM why WHERE n.id = why.id`,
    [workspaceId],
  );
  return { opened: opened.rowCount ?? 0, resolved: resolved.rowCount ?? 0 };
}

/** Recount usage, then open and close review notifications. */
export async function refreshServiceState(db: DbClient, workspaceId: string): Promise<ReviewRefreshResult> {
  await refreshServiceUsage(db, workspaceId);
  return refreshServiceReviews(db, workspaceId);
}
