import type { GroupAccountImpact } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { clinicToday } from './clinic-time.ts';
import { cancelledSql, loadNameRules } from './clinic-settings.ts';

/**
 * Accounts that group program clients are booked under (clinic setting groupStaffIds). While one is
 * on the list, its clients at the same time aren't a double-booking (clashingSessions in
 * packages/shared/src/dyad.ts). This counts its sessions ahead that are at the same time as another
 * client's: the ones that are checked again when it's taken off.
 */
export async function groupAccountImpact(q: DbClient, timeZone: string, staffId: string): Promise<GroupAccountImpact> {
  const rules = await loadNameRules(q);
  const { rows } = await q.query<GroupAccountImpact>(
    `WITH s AS (SELECT id, workspace_id, clockify_user_id FROM staff WHERE id = $1),
     entries AS (
       SELECT e.id, e.clockify_project_id AS project, e.start_at, e.end_at
         FROM clockify_time_entries e JOIN s ON s.workspace_id = e.workspace_id AND s.clockify_user_id = e.clockify_user_id
        WHERE e.deleted_in_source_at IS NULL AND e.start_at >= now() AND e.end_at IS NOT NULL AND NOT ${cancelledSql('e', rules)}
     ), drafts AS (
       SELECT d.id, c.clockify_project_id AS project, (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
              (d.on_date + d.start_time) AT TIME ZONE $2 + make_interval(mins => d.minutes) AS end_at
         FROM draft_sessions d
         JOIN s ON s.id = d.staff_id
         JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL
         JOIN clients c ON c.id = d.client_id
        WHERE d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date >= $3::date
     ), planned AS (SELECT * FROM entries UNION ALL SELECT * FROM drafts),
     weekly AS (
       SELECT ss.id, ss.client_id, ss.weekday, ss.start_time, ss.minutes, ss.starts_on, coalesce(ss.ends_on, 'infinity'::date) AS ends_on
         FROM standing_sessions ss JOIN s ON s.id = ss.staff_id
        WHERE ss.deleted_at IS NULL AND coalesce(ss.ends_on, 'infinity'::date) >= $3::date
     )
     SELECT
       (SELECT count(*)::int FROM entries e WHERE EXISTS (
          SELECT 1 FROM entries o WHERE o.project IS DISTINCT FROM e.project AND o.start_at < e.end_at AND e.start_at < o.end_at)) AS booked,
       (SELECT count(*)::int FROM drafts d WHERE EXISTS (
          SELECT 1 FROM planned o WHERE o.project IS DISTINCT FROM d.project AND o.start_at < d.end_at AND d.start_at < o.end_at)) AS drafts,
       (SELECT count(*)::int FROM weekly w WHERE EXISTS (
          SELECT 1 FROM weekly o
           WHERE o.client_id <> w.client_id AND o.weekday = w.weekday
             AND o.start_time < w.start_time + make_interval(mins => w.minutes) AND w.start_time < o.start_time + make_interval(mins => o.minutes)
             AND o.starts_on <= w.ends_on AND w.starts_on <= o.ends_on)) AS standing`,
    [staffId, timeZone, clinicToday(timeZone)],
  );
  return rows[0]!;
}
