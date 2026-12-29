import { goalWeekHours, isSupervisionService, serviceKey, supervisionNeeded, type ClientGoal, type ClientSupervision } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { cancelledSql, loadClinicSettings } from './clinic-settings.ts';
import { clinicInstant, clinicToday } from './clinic-time.ts';

/**
 * A client's supervision this month, per discipline (packages/shared/src/supervision.ts): the hours the
 * goal in effect today calls for, and the supervision hours recorded in Clockify since the 1st. Supervisors
 * record them with a timer; a running one counts when it stops. PHI: the caller checks `schedule.plan` and audits.
 */
export async function loadSupervision(q: DbClient, timeZone: string, client: { id: string; workspace_id: string; clockify_project_id: string }, goals: readonly ClientGoal[], now = new Date()): Promise<ClientSupervision[]> {
  const today = clinicToday(timeZone, now);
  const running = goals.filter((g) => g.disciplineId && g.startsOn <= today && (g.endsOn === null || g.endsOn >= today));
  if (!running.length) return [];
  const { nameRules: rules, supervisionHours } = await loadClinicSettings(q);
  const { rows: services } = await q.query<{ name: string; discipline_id: string }>(
    `SELECT name, discipline_id FROM services WHERE kind = 'client' AND workspace_id = $1 AND discipline_id = ANY($2::uuid[])`,
    [client.workspace_id, running.map((g) => g.disciplineId)],
  );
  const supervision = services.filter((s) => isSupervisionService(s.name, rules));
  if (!supervision.length) return [];
  const month = today.slice(0, 7);
  const { rows: recorded } = await q.query<{ service: string; minutes: number }>(
    `SELECT e.task_name AS service, sum(extract(epoch FROM e.end_at - e.start_at) / 60)::float8 AS minutes
       FROM clockify_time_entries e
      WHERE e.workspace_id = $1 AND e.clockify_project_id = $2 AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
        AND e.start_at >= $3 AND e.start_at <= $4 AND NOT ${cancelledSql('e', rules)}
        AND lower(regexp_replace(btrim(e.task_name), '[[:space:]]+', ' ', 'g')) = ANY($5::text[])
      GROUP BY e.task_name`,
    [client.workspace_id, client.clockify_project_id, clinicInstant(timeZone, `${month}-01`, 0), now, supervision.map((s) => serviceKey(s.name))],
  );
  return running.flatMap((g) => {
    const names = supervision.filter((s) => s.discipline_id === g.disciplineId).map((s) => serviceKey(s.name));
    if (!names.length) return [];
    const hours = goalWeekHours(g);
    const minutes = recorded.filter((r) => names.includes(serviceKey(r.service))).reduce((n, r) => n + r.minutes, 0);
    return [{ disciplineId: g.disciplineId!, month, needed: hours === null ? null : supervisionNeeded(supervisionHours, hours), done: Math.round((minutes / 60) * 100) / 100 }];
  });
}
