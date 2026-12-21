import type { SeriesKind } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { madeColumns, type MadeRow } from './standing-scope.ts';

/**
 * Weekly series booked with "Repeats weekly": the sessions of one booking share a series id in
 * `booked_series_entries`, keyed by their Clockify entry (migration 0075). Sessions made from a standing
 * session are linked through `draft_sessions` instead (`lib/standing-scope.ts`). Ids only, no PHI.
 */

/** Links a session just created in Clockify to its series. */
export async function linkBooked(q: DbClient, workspaceId: string, clockifyId: string, seriesId: string, userId: string): Promise<void> {
  await q.query(
    `INSERT INTO booked_series_entries (workspace_id, clockify_entry_id, series_id, created_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (workspace_id, clockify_entry_id) DO UPDATE SET series_id = EXCLUDED.series_id, deleted_at = NULL`,
    [workspaceId, clockifyId, seriesId, userId],
  );
}

/** A session re-created for another therapist (a new Clockify entry) stays in its series. */
export async function relinkBooked(q: DbClient, workspaceId: string, oldClockifyId: string, newClockifyId: string): Promise<void> {
  await q.query(
    `UPDATE booked_series_entries SET clockify_entry_id = $3 WHERE workspace_id = $1 AND clockify_entry_id = $2 AND deleted_at IS NULL`,
    [workspaceId, oldClockifyId, newClockifyId],
  );
}

/** The booked series of a session, or null. */
export async function bookedOfEntry(q: DbClient, workspaceId: string, clockifyId: string): Promise<string | null> {
  const { rows } = await q.query<{ series_id: string }>(
    `SELECT series_id FROM booked_series_entries WHERE workspace_id = $1 AND clockify_entry_id = $2 AND deleted_at IS NULL`,
    [workspaceId, clockifyId],
  );
  return rows[0]?.series_id ?? null;
}

/** The sessions of a booked series still in Clockify, earliest first. */
export async function loadBooked(q: DbClient, seriesId: string, workspaceIds: readonly string[]): Promise<MadeRow[]> {
  const { rows } = await q.query<MadeRow>(
    `SELECT ${madeColumns('NULL::uuid')}
       FROM booked_series_entries b
       JOIN clockify_time_entries e ON e.workspace_id = b.workspace_id AND e.clockify_id = b.clockify_entry_id
      WHERE b.series_id = $1 AND b.deleted_at IS NULL AND e.workspace_id = ANY($2::text[])
        AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
      ORDER BY e.start_at, e.id`,
    [seriesId, workspaceIds],
  );
  return rows;
}

/**
 * Which of these sessions (our row ids) are part of a recurring series, and which kind. One query for a
 * page of the appointments table.
 */
export async function seriesKinds(q: DbClient, ids: readonly string[]): Promise<Map<string, SeriesKind>> {
  if (!ids.length) return new Map();
  const { rows } = await q.query<{ id: string; kind: SeriesKind }>(
    `SELECT e.id,
            CASE WHEN EXISTS (SELECT 1 FROM draft_sessions d JOIN standing_sessions s ON s.id = d.standing_session_id AND s.deleted_at IS NULL
                               WHERE d.clockify_entry_id = e.clockify_id AND d.deleted_at IS NULL)
                 THEN 'standing'
                 WHEN EXISTS (SELECT 1 FROM booked_series_entries b
                               WHERE b.workspace_id = e.workspace_id AND b.clockify_entry_id = e.clockify_id AND b.deleted_at IS NULL)
                 THEN 'booked' END AS kind
       FROM clockify_time_entries e
      WHERE e.id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.filter((r) => r.kind).map((r) => [r.id, r.kind]));
}
