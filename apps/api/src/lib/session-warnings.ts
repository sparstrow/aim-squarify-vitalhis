import type { BookingStatus, DraftWarning, NameRules, WorkSetting } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { checkDrafts, type DraftToCheck } from './draft-checks.ts';
import { cancelledSql, loadNameRules, workSettingsSql } from './clinic-settings.ts';
import { excludedSql } from './exclusions.ts';
import { coveredStaffSql, sessionTypeSql } from './session-type.ts';
import { therapistOffSql, therapistOutSql, timeOffStateSql } from './time-off-sessions.ts';

/**
 * Warnings for sessions already in Clockify: the same checks as draft sessions (`checkDrafts`), run on
 * client sessions read from `clockify_time_entries`. A session is never checked against itself.
 * Not checked (no warnings): running timers, deleted or cancelled sessions, and work that isn't a
 * client session (no client project, client service or known staff member).
 */

interface Row {
  id: string;
  client_id: string;
  service_id: string;
  project_id: string;
  staff_id: string;
  workspace_id: string;
  clockify_user_id: string;
  staff_starts_on: string | null;
  last_day: string | null;
  booking_status: BookingStatus;
  service_name: string;
  discipline: string | null;
  work_settings: WorkSetting[];
  excluded: boolean;
  date: string;
  start: string;
  minutes: number;
  start_at: Date;
  end_at: Date;
  location: string | null;
  room: string | null;
}

/** Sessions by id, on clinic-local dates (both included), or starting from an instant up to another. */
export type SessionScope = { ids: readonly string[] } | { from: string; to: string } | { startingFrom: string; startingBefore: string };

/** Warnings per session id, for the sessions in scope that have a client, service and staff member. */
export async function sessionWarnings(
  q: DbClient,
  ws: readonly string[],
  timeZone: string,
  scope: SessionScope,
): Promise<Map<string, DraftWarning[]>> {
  const rules = await loadNameRules(q);
  const where =
    'ids' in scope
      ? `e.id = ANY($3::uuid[])`
      : 'startingFrom' in scope
        ? `e.start_at >= $3::timestamptz AND e.start_at < $4::timestamptz`
        : `e.start_at >= ($3::date)::timestamp AT TIME ZONE $2 AND e.start_at < (($4::date) + 1)::timestamp AT TIME ZONE $2`;
  const params = 'ids' in scope ? [ws, timeZone, [...scope.ids]] : 'startingFrom' in scope ? [ws, timeZone, scope.startingFrom, scope.startingBefore] : [ws, timeZone, scope.from, scope.to];
  const { rows } = await q.query<Row>(
    `SELECT e.id, c.id AS client_id, sv.id AS service_id, c.clockify_project_id AS project_id, st.id AS staff_id, e.workspace_id, e.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.booking_status,
            sv.name AS service_name, dp.name AS discipline, ${workSettingsSql('st.work_settings')} AS work_settings,
            ${excludedSql('st.id', 'c.id')} AS excluded,
            to_char(e.start_at AT TIME ZONE $2, 'YYYY-MM-DD') AS date, to_char(e.start_at AT TIME ZONE $2, 'HH24:MI') AS start,
            greatest(1, round(extract(epoch FROM e.end_at - e.start_at) / 60))::int AS minutes,
            e.start_at, e.end_at, NULLIF(e.location, '') AS location, NULLIF(e.room, '') AS room
       FROM clockify_time_entries e
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
       JOIN services sv ON sv.workspace_id = e.workspace_id AND sv.name = e.task_name AND sv.kind = 'client'
       LEFT JOIN disciplines dp ON dp.id = sv.discipline_id AND dp.deleted_at IS NULL
      WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL
        AND NOT ${cancelledSql('e', rules)} AND ${where}
      ORDER BY e.start_at, e.id`,
    params,
  );
  const sessions: DraftToCheck[] = rows.map((r) => ({
    id: r.id,
    entryId: r.id,
    clientId: r.client_id,
    serviceId: r.service_id,
    projectId: r.project_id,
    staffId: r.staff_id,
    workspaceId: r.workspace_id,
    clockifyUserId: r.clockify_user_id,
    staffStartsOn: r.staff_starts_on,
    lastDay: r.last_day,
    bookingStatus: r.booking_status,
    serviceName: r.service_name,
    discipline: r.discipline,
    workSettings: r.work_settings,
    excluded: r.excluded,
    date: r.date,
    start: r.start,
    minutes: r.minutes,
    startAt: r.start_at,
    endAt: r.end_at,
    location: r.location,
    room: r.room,
  }));
  const out = await checkDrafts(q, ws, timeZone, sessions);
  for (const id of await coverageAgain(q, rows.map((r) => r.id), rules, timeZone)) out.get(id)?.push({ kind: 'coverage_again' });
  for (const [id, w] of await timeOffWarnings(q, where, params, rules)) out.set(id, [...(out.get(id) ?? []), w]);
  return out;
}

/**
 * Sessions ahead marked as their therapist's time off or cancelled by them (cancelled for every other check):
 * nobody decided yet what happens, or, when marked, the therapist has no time off then (a week copied in Clockify, or time off removed).
 */
async function timeOffWarnings(q: DbClient, where: string, params: readonly unknown[], rules: NameRules): Promise<[string, DraftWarning][]> {
  const { rows } = await q.query<{ id: string; away: boolean; undecided: boolean; cancelled: boolean }>(
    `SELECT x.id, x.away, x.undecided, x.cancelled FROM (
       SELECT e.id, ${timeOffStateSql('e', rules)} = 'undecided' AS undecided, NOT ${therapistOffSql('e', rules)} AS cancelled,
              EXISTS (SELECT 1 FROM staff_time_off t
                       WHERE t.staff_id = st.id AND t.deleted_at IS NULL AND t.status <> 'declined' AND l.at::date BETWEEN t.starts_on AND t.ends_on
                         AND (NOT EXISTS (SELECT 1 FROM staff_time_off_hours h WHERE h.time_off_id = t.id)
                              OR EXISTS (SELECT 1 FROM staff_time_off_hours h WHERE h.time_off_id = t.id AND l.at < l.at::date + h.end_time AND l.till > l.at::date + h.start_time))) AS away
         FROM clockify_time_entries e
         JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
         CROSS JOIN LATERAL (SELECT e.start_at AT TIME ZONE $2 AS at, e.end_at AT TIME ZONE $2 AS till) l
        WHERE e.workspace_id = ANY($1::text[]) AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND e.start_at > now()
          AND ${therapistOutSql('e', rules)} AND ${where}) x
      WHERE x.undecided OR NOT (x.away OR x.cancelled)`,
    params as unknown[],
  );
  return rows.map((r) => [r.id, r.cancelled ? { kind: 'time_off_undecided', therapistCancelled: true } : { kind: r.away ? 'time_off_undecided' : 'not_time_off' }]);
}

/**
 * Coverage that repeats last week's (same client, therapist, service and time): a week duplicated in
 * Clockify copies the type. Not when it belongs to someone's standing session, or whoever is covered is off that day.
 */
async function coverageAgain(q: DbClient, ids: readonly string[], rules: NameRules, timeZone: string): Promise<string[]> {
  if (!ids.length) return [];
  const { rows } = await q.query<{ id: string }>(
    `SELECT e.id FROM clockify_time_entries e
      WHERE e.id = ANY($1::uuid[]) AND e.start_at > now() AND ${sessionTypeSql('e', rules)} = 'coverage'
        AND NOT EXISTS (SELECT 1 FROM draft_sessions d JOIN standing_sessions s ON s.id = d.standing_session_id AND s.deleted_at IS NULL
                         WHERE d.clockify_entry_id = e.clockify_id AND d.deleted_at IS NULL)
        AND EXISTS (SELECT 1 FROM clockify_time_entries b
                     WHERE b.workspace_id = e.workspace_id AND b.clockify_project_id = e.clockify_project_id AND b.clockify_user_id = e.clockify_user_id
                       AND b.task_name = e.task_name AND b.deleted_in_source_at IS NULL AND NOT ${cancelledSql('b', rules)}
                       AND b.start_at AT TIME ZONE $2 = (e.start_at AT TIME ZONE $2) - interval '7 days' AND ${sessionTypeSql('b', rules)} = 'coverage')
        AND NOT EXISTS (SELECT 1 FROM staff_time_off t
                         WHERE t.staff_id = ${coveredStaffSql('e')} AND t.deleted_at IS NULL AND t.status <> 'declined'
                           AND (e.start_at AT TIME ZONE $2)::date BETWEEN t.starts_on AND t.ends_on)`,
    [ids, timeZone],
  );
  return rows.map((r) => r.id);
}
