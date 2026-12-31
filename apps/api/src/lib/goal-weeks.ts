import { goalCounts, otherGoalWeek, type ClientGoal, type WeekGoal } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { stoppedSql } from './client-left.ts';
import { cancelledSql, loadNameRules } from './clinic-settings.ts';
import { onWeekSql } from './repeat.ts';

/**
 * A goal that is for 2 weeks is met by the sessions of both: adds the ones in the other week of its period, for
 * looking at the week of `weekStart` (a Monday). Counted there: sessions in Clockify that weren't cancelled,
 * drafts, and recurring sessions still to be made (one somebody took off isn't). PHI: callers check permission and audit.
 */
export async function withOtherWeek(q: DbClient, config: Config, goals: readonly ClientGoal[], weekStart: string): Promise<WeekGoal[]> {
  const two = goals.flatMap((g) => {
    const monday = otherGoalWeek(g, weekStart);
    return monday ? [{ g, monday }] : [];
  });
  if (!two.length) return [...goals];
  const rules = await loadNameRules(q);
  const { rows } = await q.query<{ client: string; monday: string; service: string; minutes: number }>(
    `WITH g AS (SELECT DISTINCT client, monday FROM unnest($1::uuid[], $2::date[]) AS u(client, monday))
     SELECT x.client, to_char(x.monday, 'YYYY-MM-DD') AS monday, x.service, x.minutes FROM (
       SELECT g.client, g.monday, e.task_name AS service, (extract(epoch FROM e.end_at - e.start_at) / 60)::int AS minutes
         FROM g JOIN clients c ON c.id = g.client
         JOIN clockify_time_entries e ON e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
          AND e.start_at >= (g.monday::timestamp AT TIME ZONE $3) AND e.start_at < ((g.monday + 7)::timestamp AT TIME ZONE $3) AND NOT ${cancelledSql('e', rules)}
       UNION ALL
       SELECT g.client, g.monday, sv.name, d.minutes
         FROM g JOIN draft_sessions d ON d.client_id = g.client AND d.on_date BETWEEN g.monday AND g.monday + 6 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL
         JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL
         JOIN services sv ON sv.id = d.service_id
       UNION ALL
       SELECT g.client, g.monday, sv.name, ss.minutes
         FROM g JOIN clients c ON c.id = g.client
         JOIN standing_sessions ss ON ss.client_id = g.client AND ss.deleted_at IS NULL
        CROSS JOIN LATERAL (SELECT g.monday + (ss.weekday - 1) AS d) x
         JOIN services sv ON sv.id = ss.service_id
        WHERE x.d >= ss.starts_on AND (ss.ends_on IS NULL OR x.d <= ss.ends_on) AND ${onWeekSql('ss', 'x.d')} AND NOT ${stoppedSql('c', 'ss.service_id', 'x.d')}
          AND (x.d + ss.start_time) AT TIME ZONE $3 > now()
          AND NOT EXISTS (SELECT 1 FROM draft_sessions d WHERE d.standing_session_id = ss.id AND d.on_date BETWEEN g.monday AND g.monday + 6)
          AND NOT EXISTS (SELECT 1 FROM clockify_time_entries e WHERE e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id AND e.deleted_in_source_at IS NULL
                             AND e.task_name = sv.name AND e.start_at = (x.d + ss.start_time) AT TIME ZONE $3)
     ) x`,
    [two.map((t) => t.g.clientId), two.map((t) => t.monday), config.timeZone],
  );
  const other = new Map(two.map(({ g, monday }) => [g.id, rows.filter((r) => r.client === g.clientId && r.monday === monday && goalCounts(g, r.service)).map((r) => r.minutes)]));
  return goals.map((g) => (other.has(g.id) ? { ...g, otherWeek: other.get(g.id)! } : g));
}
