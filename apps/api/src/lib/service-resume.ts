import { randomUUID } from 'node:crypto';
import { clientAwayAt, draftNotPublished, type ResumePreview, type ResumeSession } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';
import { HttpError } from './errors.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { clinicToday } from './clinic-time.ts';
import { cancelledSql, loadClinicSettings } from './clinic-settings.ts';
import { clientLeftSql, clientOnHoldSql } from './client-left.ts';
import { loadClientTimeOff } from './client-time-off.ts';
import { checkDrafts } from './draft-checks.ts';
import { draftToCheckRow, loadRowsToCheck, type RowToCheck } from './draft-rows.ts';
import { onWeekSql } from './repeat.ts';

/**
 * What a client is missing when a paused service is resumed: their recurring sessions from the first day
 * back to the last week that has a schedule, and the sessions cancelled because of the pause. The pause
 * remembers what it stopped (`stopped_entry_ids`, `stopped_draft_ids`); anything else cancelled or removed
 * during it is `unsure`. A cancelled session is still in Clockify, so it's restored, never made twice.
 * Reads only; callers audit.
 */

/** A pause of this client's service, also one that was taken off by resuming on its first day. */
export async function findAnyPause(q: DbClient, clientId: string, serviceId: string, pauseId: string) {
  const { rows } = await q.query<{ from: string; back: string | null; service_ended: boolean; stopped_entries: string[]; stopped_drafts: string[]; created_at: Date }>(
    `SELECT to_char(p.starts_on, 'YYYY-MM-DD') AS "from", to_char(CASE WHEN p.deleted_at IS NOT NULL THEN p.starts_on ELSE p.resumed_on END, 'YYYY-MM-DD') AS back,
            p.service_ended, p.stopped_entry_ids AS stopped_entries, p.stopped_draft_ids AS stopped_drafts, p.created_at
       FROM client_service_pauses p WHERE p.id = $1 AND p.client_id = $2 AND p.service_id = $3`,
    [pauseId, clientId, serviceId],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'This pause is no longer there. Reload the page.');
  return rows[0];
}

type Missing = RowToCheck & Pick<ResumeSession, 'key' | 'how' | 'entryId' | 'because' | 'toDraft'> & { weekId: string | null };

export interface MissingSession extends ResumeSession {
  weekId: string | null;
  minutes: number;
  start: string;
  room: string | null;
}

export async function missingAfterPause(q: DbClient, config: Config, clientId: string, serviceId: string, pauseId: string, on: string): Promise<{ sessions: MissingSession[] } & Pick<ResumePreview, 'through'>> {
  const tz = config.timeZone;
  const ws = config.clockify.workspaceIds;
  const pause = await findAnyPause(q, clientId, serviceId, pauseId);
  const { nameRules: rules, statusBilling } = await loadClinicSettings(q);
  const today = clinicToday(tz);
  const from = on > today ? on : today;

  // Cancelled in Clockify, still ahead, with nothing booked instead.
  const { rows: cancelled } = await q.query<RowToCheck & { by_pause: boolean }>(
    `SELECT e.id, NULL::uuid AS standing_session_id, c.id AS client_id, sv.id AS service_id, st.id AS staff_id, to_char(l.at, 'YYYY-MM-DD') AS date, to_char(l.at, 'HH24:MI') AS start,
            (extract(epoch FROM e.end_at - e.start_at) / 60)::int AS minutes, NULLIF(e.location, '') AS location, NULLIF(e.room, '') AS room, e.id = ANY($5::uuid[]) AS by_pause
       FROM clockify_time_entries e
       JOIN clients c ON c.id = $1 AND c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
       JOIN services sv ON sv.id = $2 AND sv.name = e.task_name
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL AND st.active
      CROSS JOIN LATERAL (SELECT e.start_at AT TIME ZONE $4 AS at) l
      WHERE e.deleted_in_source_at IS NULL AND e.end_at > e.start_at AND e.start_at > now() AND l.at::date >= $3::date
        AND ${cancelledSql('e', rules)} AND (e.id = ANY($5::uuid[]) OR (e.session_status = ANY($6::text[]) AND l.at::date >= $7::date))
        AND NOT ${clientLeftSql('c', 'l.at::date')} AND NOT ${clientOnHoldSql('c')}
        AND NOT EXISTS (SELECT 1 FROM clockify_time_entries o
                         WHERE o.workspace_id = e.workspace_id AND o.clockify_project_id = e.clockify_project_id AND o.task_name = e.task_name AND o.deleted_in_source_at IS NULL
                           AND o.start_at < e.end_at AND o.end_at > e.start_at AND NOT ${cancelledSql('o', rules)})`,
    [clientId, serviceId, from, tz, pause.stopped_entries, [statusBilling.clientCancelStatus, statusBilling.clientLateStatus], pause.from],
  );

  // Every week with a schedule from then on, and each recurring session's day in it.
  const { rows: weeks } = await q.query<{ through: string | null }>(
    `SELECT to_char(max(week_start) + 6, 'YYYY-MM-DD') AS through FROM schedule_weeks WHERE deleted_at IS NULL AND week_start + 6 >= $1::date`,
    [from],
  );
  const { rows: gaps } = await q.query<Omit<RowToCheck, 'id'> & { week_id: string; published: boolean; had: boolean; by_pause: boolean; since: boolean }>(
    `SELECT ss.id AS standing_session_id, ss.client_id, ss.service_id, ss.staff_id, to_char(x.d, 'YYYY-MM-DD') AS date, left(ss.start_time::text, 5) AS start, ss.minutes, ss.location, ss.room,
            w.id AS week_id, w.status = 'published' AS published, dead.n > 0 AS had, coalesce(dead.by_pause, false) AS by_pause, coalesce(dead.since, false) AS since
       FROM standing_sessions ss
       JOIN clients c ON c.id = ss.client_id
       JOIN services sv ON sv.id = ss.service_id
       JOIN schedule_weeks w ON w.deleted_at IS NULL AND w.week_start + 6 >= $3::date
      CROSS JOIN LATERAL (SELECT w.week_start + (ss.weekday - 1) AS d) x
      -- The rows it had in that week, all gone since (removed, or deleted in Clockify).
      CROSS JOIN LATERAL (
        SELECT count(*) AS n, bool_or(d.id = ANY($5::uuid[]) OR e.id = ANY($6::uuid[])) AS by_pause,
               bool_or(coalesce(d.deleted_at, e.deleted_in_source_at) >= $7) AS since,
               bool_or(d.deleted_at IS NULL AND (d.clockify_entry_id IS NULL OR (e.id IS NOT NULL AND e.deleted_in_source_at IS NULL))) AS there
          FROM draft_sessions d
          LEFT JOIN clockify_time_entries e ON e.workspace_id = c.workspace_id AND e.clockify_id = d.clockify_entry_id
         WHERE d.standing_session_id = ss.id AND d.on_date BETWEEN w.week_start AND w.week_start + 6) dead
      WHERE ss.client_id = $1 AND ss.service_id = $2 AND ss.deleted_at IS NULL
        AND x.d >= $3::date AND (x.d + ss.start_time) AT TIME ZONE $4 > now() AND x.d >= ss.starts_on AND (ss.ends_on IS NULL OR x.d <= ss.ends_on) AND ${onWeekSql('ss', 'x.d')}
        AND (c.start_date IS NULL OR c.start_date <= x.d) AND NOT ${clientLeftSql('c', 'x.d')} AND NOT ${clientOnHoldSql('c')}
        AND NOT coalesce(dead.there, false)
        -- In Clockify at its time already, cancelled or not.
        AND NOT EXISTS (SELECT 1 FROM clockify_time_entries o
                         WHERE o.workspace_id = c.workspace_id AND o.clockify_project_id = c.clockify_project_id AND o.task_name = sv.name AND o.deleted_in_source_at IS NULL
                           AND o.start_at = (x.d + ss.start_time) AT TIME ZONE $4)`,
    [clientId, serviceId, from, tz, pause.stopped_drafts, pause.stopped_entries, pause.created_at],
  );

  const away = await loadClientTimeOff(q, [clientId], from, null);
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const list: Missing[] = [
    ...cancelled
      // Cancelled because they're away, not because of the pause.
      .filter((r) => r.by_pause || !clientAwayAt(away, r.date, toMin(r.start), toMin(r.start) + r.minutes))
      .map((r): Missing => ({ ...r, key: `entry:${r.id}`, how: 'restore', entryId: r.id, because: r.by_pause ? 'pause' : 'unsure', toDraft: false, weekId: null })),
    ...gaps
      // Removed before the pause: somebody meant it.
      .filter((r) => !r.had || r.by_pause || r.since)
      .map((r): Missing => ({ ...r, id: randomUUID(), key: `standing:${r.standing_session_id}:${r.date}`, how: 'make', entryId: null, because: !r.had || r.by_pause ? 'pause' : 'unsure', toDraft: !r.published, weekId: r.week_id })),
  ];
  if (!list.length) return { sessions: [], through: weeks[0]!.through };

  const rows = await loadRowsToCheck(q, tz, list);
  const found = await checkDrafts(q, ws, tz, rows.map(draftToCheckRow));
  const byId = new Map(list.map((m) => [m.id, m]));
  return {
    through: weeks[0]!.through,
    sessions: rows.map((r) => {
      const m = byId.get(r.id)!;
      // The pause itself goes away by resuming.
      const warnings = (found.get(r.id) ?? []).filter((w) => w.kind !== 'service_held');
      return {
        key: m.key, how: m.how, entryId: m.entryId, standingSessionId: m.standing_session_id, date: r.date, startAt: r.start_at.toISOString(), endAt: r.end_at.toISOString(),
        staffId: r.staff_id, staffName: r.staff_name, location: r.location, toDraft: m.toDraft, because: m.because, warnings, blocked: draftNotPublished(warnings),
        weekId: m.weekId, minutes: r.minutes, start: r.start, room: r.room,
      };
    }),
  };
}
