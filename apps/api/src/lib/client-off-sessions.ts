import { BULK_EDIT_MAX, clientAwayAt, type ClientOffPlan, type ClientOffSession, type ClientTimeOff } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { loadClientTimeOff } from './client-time-off.ts';
import { cancelledSql, loadClinicSettings, startsWithAnySql } from './clinic-settings.ts';
import { localSpan } from './clinic-time.ts';

type Days = Pick<ClientTimeOff, 'startsOn' | 'endsOn' | 'start' | 'end'>;

/**
 * What a client's time off does to their sessions still to come, before it's saved: the ones to cancel
 * for them, by whether they told the clinic in time, and the ones to put back when it's changed or
 * removed. PHI: the caller checks the permission and audits.
 */
export async function clientOffPlan(q: DbClient, timeZone: string, client: { id: string; workspace_id: string; clockify_project_id: string }, change: { timeOffId?: string; to: Days | null }): Promise<ClientOffPlan> {
  const { nameRules: rules, statusBilling } = await loadClinicSettings(q);
  const entered = await loadClientTimeOff(q, [client.id], '1900-01-01', null);
  const old = entered.find((t) => t.id === change.timeOffId);
  const others = entered.filter((t) => t.id !== change.timeOffId);
  const days = [old, change.to].filter((t): t is Days => !!t);
  const plan: ClientOffPlan = {
    onTime: [],
    late: [],
    restore: [],
    drafts: 0,
    noticeHours: statusBilling.noticeHours,
    statuses: { onTime: statusBilling.clientCancelStatus, late: statusBilling.clientLateStatus, normal: rules.completedStatus },
  };
  if (!days.length) return plan;
  const from = days.map((t) => t.startsOn).sort()[0]!;
  const to = days.map((t) => t.endsOn).sort().at(-1)!;

  const { rows } = await q.query<{ id: string; start_at: Date; end_at: Date; service: string | null; staff: string | null; cancelled: boolean; by_client: boolean }>(
    `SELECT e.id, e.start_at, e.end_at, NULLIF(e.task_name, '') AS service, st.name AS staff, ${cancelledSql('e', rules)} AS cancelled,
            ${startsWithAnySql('e.session_status', [statusBilling.clientCancelStatus])} AS by_client
       FROM clockify_time_entries e
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE e.workspace_id = $1 AND e.clockify_project_id = $2 AND e.deleted_in_source_at IS NULL AND e.start_at > now() AND e.end_at > e.start_at
        AND e.start_at >= $3::date::timestamp AT TIME ZONE $5 AND e.start_at < ($4::date + 1)::timestamp AT TIME ZONE $5
        AND NOT ${startsWithAnySql('e.task_name', rules.feeServices)}
      ORDER BY e.start_at, e.id LIMIT $6`,
    [client.workspace_id, client.clockify_project_id, from, to, timeZone, BULK_EDIT_MAX],
  );
  const during = (r: { start_at: Date; end_at: Date }, off: readonly Days[]) => {
    const s = localSpan(r.start_at, r.end_at, timeZone);
    return !!clientAwayAt(off, s.date, s.startMin, s.endMin);
  };
  const next = change.to ? [change.to] : [];
  for (const r of rows) {
    const s: ClientOffSession = { id: r.id, startAt: r.start_at.toISOString(), endAt: r.end_at.toISOString(), serviceName: r.service, staffName: r.staff };
    if (r.by_client) {
      if (old && during(r, [old]) && !during(r, [...others, ...next])) plan.restore.push(s);
    } else if (!r.cancelled && during(r, next)) (r.start_at.getTime() - Date.now() < statusBilling.noticeHours * 3_600_000 ? plan.late : plan.onTime).push(s);
  }
  if (change.to) {
    const drafts = await q.query<{ date: string; from: number; minutes: number }>(
      `SELECT to_char(d.on_date, 'YYYY-MM-DD') AS date, (extract(epoch FROM d.start_time) / 60)::int AS "from", d.minutes
         FROM draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL
        WHERE d.client_id = $1 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date BETWEEN $2::date AND $3::date`,
      [client.id, change.to.startsOn, change.to.endsOn],
    );
    plan.drafts = drafts.rows.filter((d) => clientAwayAt(next, d.date, d.from, d.from + d.minutes)).length;
  }
  return plan;
}
