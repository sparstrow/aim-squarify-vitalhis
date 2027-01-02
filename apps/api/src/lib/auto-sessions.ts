import {
  closedAt,
  draftToCheck,
  type DraftPerson,
  type DraftSource,
  type PublishError,
  type WeekStatus,
  type NameRules,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { writeAudit, type AuditInput } from '../audit/audit.ts';
import { HttpError } from './errors.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { clinicToday } from './clinic-time.ts';
import { clientLeftSql, clientOnHoldSql, stoppedSql } from './client-left.ts';
import { excludedSql } from './exclusions.ts';
import { genderBlockedSql } from './gender-rule.ts';
import { coveredStaffSql, fetchTypeLabels, NO_TYPE_LABELS, sessionTypeSql, saveCoverage, type TypeLabels } from './session-type.ts';
import { holidayOption, loadClosedDays } from './holidays.ts';
import { awayRule, byClient, cancelledByAway, loadClientTimeOff } from './client-time-off.ts';
import { during, offCancels, sickOption, inPlaceSql, loadApprovedOff, offOption } from './time-off-sessions.ts';
import { onWeekSql } from './repeat.ts';
import { runWeeklyPrograms } from './program-weeks.ts';
import { loadClinicSettings, loadNameRules } from './clinic-settings.ts';
import { fetchStatusOptions, pickStatus } from './session-status.ts';
import type { StatusUndo } from './status-billing.ts';
import { sessionWarnings } from './session-warnings.ts';
import { pausedSql, serviceOffSql } from './service-hold.ts';
import { ClockifyError, type ClockifyClient, type EntryUpdate } from '../clockify/client.ts';
import { mirrorCreatedEntry } from '../clockify/mirror.ts';

/**
 * Building draft weeks from standing sessions and publishing them to Clockify. Shared by the manual
 * flow (`POST /api/schedule/weeks`, `.../publish`) and the "Make sessions ahead" job
 * (`runAutoSessions`), so both do exactly the same thing.
 *
 * PHI: every change here writes its audit event in the same transaction, with ids and counts only.
 */

/** Who did it and from where, as `auditContext(req)` gives for a request. The job has a user id or none. */
export type AuditCtx = Pick<AuditInput, 'actorUserId' | 'actorEmail' | 'ipAddress' | 'userAgent' | 'requestId'>;

export interface WeekRow {
  id: string;
  status: WeekStatus;
  source: DraftSource;
  made_by_job: boolean;
  created_at: Date;
  ready_at: Date | null;
  published_at: Date | null;
}

export async function findWeek(q: DbClient, weekStart: string, lock = false): Promise<WeekRow | null> {
  const { rows } = await q.query<WeekRow>(
    `SELECT id, status, source, made_by_job, created_at, ready_at, published_at FROM schedule_weeks WHERE week_start = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [weekStart],
  );
  return rows[0] ?? null;
}

/**
 * The week to change, locked: it must exist and be in one of the `allowed` statuses. Sessions can be
 * changed in a draft, and in a published week (only those not in Clockify yet); a week marked ready
 * goes back to draft first.
 */
export async function editableWeek(q: DbClient, weekStart: string, allowed: readonly WeekStatus[] = ['draft', 'published']): Promise<WeekRow> {
  const week = await findWeek(q, weekStart, true);
  if (!week) throw new HttpError(404, 'no_week', 'There’s no draft for this week. Reload the page.');
  if (!allowed.includes(week.status)) {
    if (week.status === 'ready') throw new HttpError(409, 'week_ready', 'This week is marked ready. Move it back to draft to change it.');
    if (week.status === 'published') throw new HttpError(409, 'week_published', 'This week is published to Clockify.');
    throw new HttpError(409, 'week_not_draft', 'This week is no longer a draft.');
  }
  return week;
}

/** For the audit log: whose part of the week it was. */
export const personMeta = (p: DraftPerson | undefined) => (p ? { [p.kind === 'client' ? 'clientId' : 'staffId']: p.id } : {});

/** The type of an entry (`ty`) and the therapist it covered for when they still work here (`cv`). */
const typeJoin = (e: string, rules: NameRules) => `CROSS JOIN LATERAL (SELECT CASE WHEN ${e}.id IS NOT NULL THEN ${sessionTypeSql(e, rules)} END AS type, CASE WHEN ${e}.id IS NOT NULL THEN ${coveredStaffSql(e)} END AS covered) ty
      LEFT JOIN staff cv ON cv.id = ty.covered AND cv.deleted_at IS NULL AND cv.active`;
const COPIED = (rules: NameRules) => `CASE WHEN e.id IS NOT NULL AND ${inPlaceSql('e', rules)} THEN 'left_out' WHEN ty.type = 'one_time' OR (ty.type = 'coverage' AND cv.id IS NULL) THEN 'left_out' WHEN ty.type = 'coverage' THEN 'given_back' END`;

/**
 * The sessions a new draft starts with, as rows of (standing_session_id, client_id, service_id,
 * staff_id, on_date, start_time, minutes, location, room). Parameters: $1 week start, $2 time zone,
 * $3 workspaces, then $4 the week to copy (source 'draft'). The last column, `copied`, says what a copy
 * does with a session that was only for its day: 'left_out' (one-time, in place of one that is marked as
 * time off and comes back itself, or coverage for someone not known) or 'given_back' (coverage: it goes back to the therapist who was covered).
 * 'off_week': it comes from a recurring session that is every 2 weeks, and the new week is one it's off.
 */
export function sourceSql(source: Exclude<DraftSource, 'empty'>, rules: NameRules): string {
  if (source === 'standing') {
    // Each standing session in effect on its day this week, for a client who is receiving service
    // that day: not before their start date, not after their last day, not on hold or discharged.
    return `
      SELECT ss.id, ss.client_id, ss.service_id, ss.staff_id, x.d, ss.start_time, ss.minutes, ss.location, ss.room, NULL::text
        FROM standing_sessions ss
        CROSS JOIN LATERAL (SELECT $1::date + (ss.weekday - 1) AS d) x
        JOIN clients c ON c.id = ss.client_id AND c.deleted_at IS NULL
       WHERE ss.deleted_at IS NULL AND ss.starts_on <= x.d AND (ss.ends_on IS NULL OR ss.ends_on >= x.d) AND ${onWeekSql('ss', 'x.d')}
         AND (c.start_date IS NULL OR c.start_date <= x.d) AND (c.last_day IS NULL OR c.last_day >= x.d)
         AND c.care_status NOT IN ('on_hold', 'discharged')
         AND c.workspace_id = ANY($3::text[]) AND $2::text IS NOT NULL`;
  }
  if (source === 'last_week') {
    // Last week's finished client sessions in Clockify, a week later. Times are rounded to 5 minutes
    // (as the forms use); one that would run past midnight is left out.
    return `
      SELECT NULL::uuid, c.id, sv.id, CASE WHEN ty.type = 'coverage' THEN coalesce(cv.id, st.id) ELSE st.id END, (t.local::date + 7), t.local::time, t.minutes, NULLIF(e.location, ''), NULLIF(e.room, ''), CASE WHEN ls.id IS NOT NULL AND NOT ${onWeekSql('ls', '$1::date')} THEN 'off_week' ELSE ${COPIED(rules)} END
        FROM clockify_time_entries e
        JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
        JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        JOIN services sv ON sv.workspace_id = e.workspace_id AND sv.name = e.task_name AND sv.kind = 'client'
        LEFT JOIN draft_sessions ld ON ld.clockify_entry_id = e.clockify_id AND ld.deleted_at IS NULL
        LEFT JOIN standing_sessions ls ON ls.id = ld.standing_session_id AND ls.deleted_at IS NULL
        ${typeJoin('e', rules)}
        CROSS JOIN LATERAL (
          SELECT to_timestamp(round(extract(epoch FROM e.start_at AT TIME ZONE $2) / 300) * 300) AT TIME ZONE 'UTC' AS local,
                 least(720, greatest(5, (round(extract(epoch FROM e.end_at - e.start_at) / 300) * 5)::int)) AS minutes
        ) t
       WHERE e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND e.workspace_id = ANY($3::text[])
         AND e.start_at >= (($1::date - 7)::timestamp AT TIME ZONE $2) AND e.start_at < ($1::date::timestamp AT TIME ZONE $2)
         AND extract(epoch FROM t.local::time) / 60 + t.minutes <= 1440`;
  }
  // Another draft's sessions, moved to this week.
  return `
    SELECT d.standing_session_id, d.client_id, d.service_id,
           CASE WHEN ss.id IS NOT NULL THEN ss.staff_id WHEN ty.type = 'coverage' THEN coalesce(cv.id, d.staff_id) ELSE d.staff_id END,
           d.on_date + ($1::date - $4::date), d.start_time, d.minutes, d.location, d.room,
           CASE WHEN ss.id IS NOT NULL AND NOT ${onWeekSql('ss', '$1::date')} THEN 'off_week' WHEN ss.id IS NOT NULL THEN CASE WHEN ss.staff_id <> d.staff_id THEN 'given_back' END ELSE ${COPIED(rules)} END
      FROM draft_sessions d
      JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.week_start = $4::date
      JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
      LEFT JOIN standing_sessions ss ON ss.id = d.standing_session_id AND ss.deleted_at IS NULL
      LEFT JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id AND e.workspace_id = c.workspace_id AND e.deleted_in_source_at IS NULL
      ${typeJoin('e', rules)}
     WHERE d.deleted_at IS NULL AND c.workspace_id = ANY($3::text[]) AND $2::text IS NOT NULL`;
}

export interface FillCounts {
  /** Topping up only: left out because somebody removed them from this week. */
  removed: number;
  /** Draft sessions added. */
  created: number;
  /** Left out: already in Clockify that week. */
  linked: number;
  /** Left out: the client stopped service, the service is on hold or ended, or the client is away and it's a copy, or Settings leaves those out. */
  away: number;
  /** Among the ones created: recurring sessions in the client's time off. They're kept to show as cancelled. */
  clientAway: number;
  /** Among the ones created: recurring sessions on a day the clinic is closed. They're kept to show as a holiday. */
  holiday: number;
  /** Left out: a copy on a day the clinic is closed (holiday). */
  closed: number;
  /** Copies: left out because it was only for that day (one-time, or coverage for someone not known). */
  oneOff: number;
  /** Copies: left out because its recurring session is every 2 weeks and this is a week it's off. */
  offWeek: number;
  /** Copies: coverage, given back to the therapist who was covered (among the ones created). */
  givenBack: number;
}
const NOTHING: Readonly<FillCounts> = { created: 0, linked: 0, away: 0, clientAway: 0, holiday: 0, closed: 0, oneOff: 0, offWeek: 0, givenBack: 0, removed: 0 };

/**
 * Add the sessions of `source` to a week's draft. A candidate that's already in Clockify that week
 * (same client, therapist, service and start, for example from a weekly series) is left out and counted
 * as linked; one of a client who has stopped by then (copies: a recurring one isn't a candidate at all), or of
 * a service that's on hold or ended, is counted as away.
 * A recurring one on a clinic holiday is added, and saved with the holiday status, not billed, when it's
 * published. A copy is left out and counted as closed.
 * A recurring one in the client's time off is added, and saved as cancelled by them when it's published
 * (`client-time-off.ts`), unless the clinic setting `markClientAwaySessions` is off. A copy is left out.
 * `topUp`: only standing sessions that have no draft row at all in this week (not even a removed one),
 * so a session someone removed never comes back and a changed one is left as it is.
 * `restoreRemoved` (a person clicking Add missing recurring on a profile): with `topUp`, the ones removed
 * from the week are added again, as agreed. Not when a session was added by hand instead (same client,
 * service and day). Without it they are left out and counted as removed.
 * `recordLinked` (the job): a candidate already in Clockify is kept as a published row linked to that
 * session, so the job remembers it: if the session is later deleted or cancelled in Clockify, the next
 * run doesn't make it again. Without it (a person's New draft) it's only left out, as before.
 * `person`: only that client's, or that therapist's, sessions.
 */
export async function fillWeek(
  tx: DbClient,
  config: Config,
  week: { id: string; weekStart: string },
  source: Exclude<DraftSource, 'empty'>,
  opts: { copyFrom?: string | null; userId: string | null; topUp?: boolean; restoreRemoved?: boolean; recordLinked?: boolean; person?: DraftPerson },
): Promise<FillCounts> {
  const { nameRules: rules, markClientAwaySessions } = await loadClinicSettings(tx);
  const closedDays = await loadClosedDays(tx, week.weekStart, addDaysIso(week.weekStart, 6));
  const params: unknown[] = [week.weekStart, config.timeZone, config.clockify.workspaceIds, ...(source === 'draft' ? [opts.copyFrom] : [])];
  // A session joined to its standing session outside any week, or a date left out when it was booked
  // (lib/add-standing.ts): that week has it already.
  const only = [
    `NOT EXISTS (SELECT 1 FROM draft_sessions l WHERE l.week_id IS NULL AND l.standing_session_id = cand.standing_session_id AND l.on_date BETWEEN $1::date AND $1::date + 6)`,
  ];
  if (opts.person) {
    params.push(opts.person.id);
    only.push(`cand.${opts.person.kind === 'client' ? 'client_id' : 'staff_id'} = $${params.length}::uuid`);
  }
  let removed = 'false';
  if (opts.topUp) {
    params.push(week.id);
    const inWeek = `SELECT 1 FROM draft_sessions x WHERE x.week_id = $${params.length}::uuid`;
    removed = `EXISTS (${inWeek} AND x.standing_session_id = cand.standing_session_id)`;
    // A standing session falls on one day a week, so one row of it in the week is enough.
    only.push(`NOT EXISTS (${inWeek} AND x.standing_session_id = cand.standing_session_id AND x.deleted_at IS NULL)`);
    // Removed, and put back by hand with Add session: it isn't missing.
    only.push(`NOT (${removed} AND EXISTS (${inWeek} AND x.deleted_at IS NULL AND x.standing_session_id IS NULL
                AND x.client_id = cand.client_id AND x.service_id = cand.service_id AND x.on_date = cand.on_date))`);
  }
  const { rows: cands } = await tx.query<{
    standing_session_id: string | null;
    client_id: string;
    service_id: string;
    staff_id: string;
    date: string;
    start: string;
    minutes: number;
    location: string | null;
    room: string | null;
    copied: 'left_out' | 'given_back' | 'off_week' | null;
    linked: string | null;
    client_off: boolean;
    held: boolean;
    /** It was in this week and somebody removed it. */
    removed: boolean;
  }>(
    `WITH cand (standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, copied) AS (${sourceSql(source, rules)})
     SELECT cand.standing_session_id, cand.client_id, cand.service_id, cand.staff_id,
            to_char(cand.on_date, 'YYYY-MM-DD') AS date, left(cand.start_time::text, 5) AS start,
            cand.minutes, cand.location, cand.room, cand.copied,
            (
              SELECT e.clockify_id FROM clockify_time_entries e
                JOIN clients c ON c.id = cand.client_id
                JOIN staff st ON st.id = cand.staff_id
                JOIN services sv ON sv.id = cand.service_id
               WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = c.workspace_id
                 AND e.clockify_project_id = c.clockify_project_id AND e.clockify_user_id = st.clockify_user_id
                 AND e.task_name = sv.name AND e.start_at = ((cand.on_date + cand.start_time) AT TIME ZONE $2)
                 AND NOT EXISTS (SELECT 1 FROM draft_sessions u WHERE u.clockify_entry_id = e.clockify_id)
               ORDER BY e.clockify_id LIMIT 1
            ) AS linked,
            EXISTS (
              SELECT 1 FROM client_time_off t
               WHERE t.client_id = cand.client_id AND t.deleted_at IS NULL AND cand.on_date BETWEEN t.starts_on AND t.ends_on
                 AND (t.start_time IS NULL OR (t.start_time::interval < cand.start_time::interval + make_interval(mins => cand.minutes)
                      AND cand.start_time::interval < t.end_time::interval))
            ) AS client_off,
            (${serviceOffSql('cand.client_id', 'cand.service_id', 'cand.on_date')} OR ${stoppedSql('cl', 'cand.service_id', 'cand.on_date')}) AS held,
            ${removed} AS removed
       FROM cand JOIN clients cl ON cl.id = cand.client_id WHERE ${only.join(' AND ')}`,
    params,
  );
  const counts: FillCounts = { ...NOTHING };
  const toInsert: typeof cands = [];
  const toLink: typeof cands = [];
  for (const r of cands) {
    if (r.copied === 'left_out') {
      counts.oneOff++;
      continue;
    }
    if (r.copied === 'off_week') {
      counts.offWeek++;
      continue;
    }
    if (r.removed && !opts.restoreRemoved) {
      if (!r.linked && !r.held) counts.removed++;
      continue;
    }
    if (r.linked) {
      counts.linked++;
      if (opts.recordLinked) toLink.push(r);
      continue;
    }
    if (r.held || (r.client_off && !(markClientAwaySessions && r.standing_session_id))) {
      counts.away++;
      continue;
    }
    const startMin = Number(r.start.slice(0, 2)) * 60 + Number(r.start.slice(3, 5));
    const closed = !!closedAt(closedDays, { date: r.date, startMin, endMin: startMin + r.minutes }, r.location);
    if (closed && !r.standing_session_id) {
      counts.closed++;
      continue;
    }
    if (r.copied === 'given_back') counts.givenBack++;
    if (closed) counts.holiday++;
    else if (r.client_off) counts.clientAway++;
    toInsert.push(r);
  }
  if (toInsert.length) {
    await tx.query(
      `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by)
       SELECT $1::uuid, u.standing_session_id, u.client_id, u.service_id, u.staff_id, u.on_date::date, u.start_time::time, u.minutes, u.location, u.room, $2::uuid, $2::uuid
         FROM unnest($3::uuid[], $4::uuid[], $5::uuid[], $6::uuid[], $7::text[], $8::text[], $9::int[], $10::text[], $11::text[])
           AS u(standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room)`,
      [
        week.id,
        opts.userId,
        toInsert.map((r) => r.standing_session_id),
        toInsert.map((r) => r.client_id),
        toInsert.map((r) => r.service_id),
        toInsert.map((r) => r.staff_id),
        toInsert.map((r) => r.date),
        toInsert.map((r) => `${r.start}:00`),
        toInsert.map((r) => r.minutes),
        toInsert.map((r) => r.location),
        toInsert.map((r) => r.room),
      ],
    );
    counts.created = toInsert.length;
  }
  if (toLink.length) {
    // Already in Clockify: kept as published rows of the week, linked to that session.
    await tx.query(
      `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, clockify_entry_id, created_by, updated_by)
       SELECT $1::uuid, u.standing_session_id, u.client_id, u.service_id, u.staff_id, u.on_date::date, u.start_time::time, u.minutes, u.location, u.room, u.entry, $2::uuid, $2::uuid
         FROM unnest($3::uuid[], $4::uuid[], $5::uuid[], $6::uuid[], $7::text[], $8::text[], $9::int[], $10::text[], $11::text[], $12::text[])
           AS u(standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, entry)
       ON CONFLICT DO NOTHING`,
      [
        week.id,
        opts.userId,
        toLink.map((r) => r.standing_session_id),
        toLink.map((r) => r.client_id),
        toLink.map((r) => r.service_id),
        toLink.map((r) => r.staff_id),
        toLink.map((r) => r.date),
        toLink.map((r) => `${r.start}:00`),
        toLink.map((r) => r.minutes),
        toLink.map((r) => r.location),
        toLink.map((r) => r.room),
        toLink.map((r) => r.linked),
      ],
    );
  }
  return counts;
}

/**
 * Start a draft week (route `POST /api/schedule/weeks`, and the job): the week row, its sessions and
 * the `schedule.week_created` audit, in the caller's transaction. Throws 409 `week_exists` when the week
 * already has a draft and 404 `no_week` when the draft to copy is missing.
 */
export async function createDraftWeek(
  tx: DbClient,
  config: Config,
  input: { weekStart: string; source: DraftSource; copyFrom?: string | null; person?: DraftPerson },
  ctx: AuditCtx,
  opts: { madeByJob?: boolean } = {},
): Promise<{ weekId: string } & FillCounts> {
  // Two people starting the same week at once: the unique index refuses the second.
  if (await findWeek(tx, input.weekStart)) throw new HttpError(409, 'week_exists', 'This week already has a draft. Reload the page.');
  if (input.source === 'draft' && !(await findWeek(tx, input.copyFrom!))) {
    throw new HttpError(404, 'no_week', 'That draft no longer exists. Pick another.');
  }
  const userId = ctx.actorUserId ?? null;
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO schedule_weeks (week_start, source, made_by_job, created_by, updated_by) VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [input.weekStart, input.source, opts.madeByJob ?? false, userId],
  );
  const weekId = rows[0]!.id;
  const counts: FillCounts =
    input.source === 'empty'
      ? { ...NOTHING }
      : await fillWeek(tx, config, { id: weekId, weekStart: input.weekStart }, input.source, { copyFrom: input.copyFrom, userId, recordLinked: opts.madeByJob ?? false, person: input.person });
  await writeAudit(tx, {
    ...ctx,
    action: 'schedule.week_created',
    outcome: 'success',
    entityType: 'schedule_weeks',
    entityId: weekId,
    metadata: {
      weekStart: input.weekStart,
      source: input.source,
      ...(input.copyFrom ? { copyFrom: input.copyFrom } : {}),
      ...personMeta(input.person),
      sessions: counts.created,
      linked: counts.linked,
      away: counts.away,
      ...(counts.clientAway ? { clientAway: counts.clientAway } : {}),
      ...(counts.holiday ? { holiday: counts.holiday } : {}),
      closed: counts.closed,
      ...(counts.oneOff ? { oneOff: counts.oneOff } : {}),
      ...(counts.offWeek ? { offWeek: counts.offWeek } : {}),
      ...(counts.givenBack ? { givenBack: counts.givenBack } : {}),
      ...(opts.madeByJob ? { via: 'job' } : {}),
    },
  });
  return { weekId, ...counts };
}

/** Add the standing sessions a week is missing (see `fillWeek` with `topUp`). Audited when any were added. */
export async function topUpWeek(
  tx: DbClient,
  config: Config,
  week: { id: string; weekStart: string },
  ctx: AuditCtx,
  via: 'job' | null,
  opts: { restoreRemoved?: boolean; recordLinked?: boolean; person?: DraftPerson } = {},
): Promise<FillCounts> {
  const counts = await fillWeek(tx, config, week, 'standing', { userId: ctx.actorUserId ?? null, topUp: true, restoreRemoved: opts.restoreRemoved, recordLinked: opts.recordLinked, person: opts.person });
  if (counts.created > 0) {
    await writeAudit(tx, {
      ...ctx,
      action: 'schedule.week_topped_up',
      outcome: 'success',
      entityType: 'schedule_weeks',
      entityId: week.id,
      metadata: { weekStart: week.weekStart, added: counts.created, linked: counts.linked, away: counts.away, ...(counts.clientAway ? { clientAway: counts.clientAway } : {}), ...(counts.holiday ? { holiday: counts.holiday } : {}), closed: counts.closed, ...personMeta(opts.person), ...(via ? { via } : {}) },
    });
  }
  return counts;
}

interface PublishRow {
  id: string;
  date: string;
  start: string;
  minutes: number;
  start_at: Date;
  end_at: Date;
  location: string | null;
  room: string | null;
  workspace_id: string;
  clockify_user_id: string;
  staff_id: string;
  staff_name: string;
  client_id: string;
  project_id: string;
  service_name: string;
  excluded: boolean;
  gender_rule: boolean;
  /** After the client's last day, or they stopped service. */
  client_left: boolean;
  /** Their status is On hold. */
  client_on_hold: boolean;
  /** The service is paused that day. */
  service_paused: boolean;
  /** Its standing session's therapist (null: not from a standing session), and whether that's who has it. */
  standing_staff_id: string | null;
  own: boolean;
  /** Made from a recurring session (which may be gone since). */
  recurring: boolean;
}

export interface PublishOutcome {
  created: number;
  matched: number;
  failed: number;
  errors: Map<PublishError, number>;
}

/**
 * Publish: create the week's draft sessions in Clockify (a week in one of the `allowed` statuses).
 * Clockify's create isn't idempotent, so each draft keeps its entry id the moment Clockify answers, and
 * a session already in Clockify with the same therapist, client and times is matched instead of created
 * again. A retry creates only what's still missing. A recurring session on a closed day is created with the
 * holiday status, not billed. Warnings don't stop publishing, but any other session on a closed day,
 * or one of a pair that's never booked together, after the client's last day or of a client on hold or a paused service, stays a
 * draft. One publish at a time per week (`409 publish_running`). The week becomes published when anything was created or matched.
 * `person`: only that client's, or that therapist's, sessions. The week keeps its status, so the others
 * can still be planned, until nothing is left to publish.
 * `ids`: only these draft sessions.
 */
export async function publishWeek(
  db: Db,
  config: Config,
  api: ClockifyClient,
  weekStart: string,
  ctx: AuditCtx,
  opts: { allowed: readonly WeekStatus[]; via?: 'job'; person?: DraftPerson; ids?: readonly string[] },
): Promise<PublishOutcome & { weekId: string }> {
  const userId = ctx.actorUserId ?? null;
  const week = await withTransaction(db, async (tx) => {
    const w = await editableWeek(tx, weekStart, opts.allowed);
    const { rowCount } = await tx.query(
      `UPDATE schedule_weeks SET publishing_at = now() WHERE id = $1 AND (publishing_at IS NULL OR publishing_at < now() - interval '10 minutes')`,
      [w.id],
    );
    if (!rowCount) throw new HttpError(409, 'publish_running', 'This week is being published already. Wait a moment, then reload.');
    return w;
  });

  let created = 0;
  let matched = 0;
  let markedOff = 0;
  let clientAway = 0;
  let holiday = 0;
  const errors = new Map<PublishError, number>();
  try {
    const closedDays = await loadClosedDays(db, weekStart, addDaysIso(weekStart, 6));
    const { rows } = await db.query<PublishRow>(
      `SELECT d.id, to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes,
              (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
              ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
              d.location, d.room, st.workspace_id, st.clockify_user_id, st.id AS staff_id, st.name AS staff_name, c.id AS client_id,
              c.clockify_project_id AS project_id, sv.name AS service_name, ${excludedSql('d.staff_id', 'd.client_id')} AS excluded,
              ${genderBlockedSql('d.staff_id', 'd.client_id')} AS gender_rule,
              ${clientLeftSql('c', 'd.on_date')} AS client_left, ${clientOnHoldSql('c')} AS client_on_hold, ${pausedSql('d.client_id', 'd.service_id', 'd.on_date')} AS service_paused, ss.staff_id AS standing_staff_id, (ss.staff_id = d.staff_id) AS own, d.standing_session_id IS NOT NULL AS recurring
         FROM draft_sessions d
         LEFT JOIN standing_sessions ss ON ss.id = d.standing_session_id AND ss.deleted_at IS NULL
         JOIN staff st ON st.id = d.staff_id
         JOIN clients c ON c.id = d.client_id
         JOIN services sv ON sv.id = d.service_id
        WHERE d.week_id = $1 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL
          AND ($3::uuid IS NULL OR d.client_id = $3) AND ($4::uuid IS NULL OR d.staff_id = $4) AND ($5::uuid[] IS NULL OR d.id = ANY($5))
        ORDER BY d.on_date, d.start_time, d.id`,
      [week.id, config.timeZone, opts.person?.kind === 'client' ? opts.person.id : null, opts.person?.kind === 'staff' ? opts.person.id : null, opts.ids ?? null],
    );

    // Clockify's lists, once per workspace / project for this publish.
    const projectLists = new Map<string, Promise<{ id: string; name: string }[]>>();
    const taskLists = new Map<string, Promise<{ id: string; name: string }[]>>();
    const statusLists = new Map<string, Promise<{ usual: string | null; off: string | null; sick: string | null; clientOff: string | null; holiday: string | null; unread?: true }>>();
    const projectsOf = (w: string) => projectLists.get(w) ?? (projectLists.set(w, api.listProjects(w)), projectLists.get(w)!);
    const tasksOf = (w: string, p: string) => taskLists.get(`${w}|${p}`) ?? (taskLists.set(`${w}|${p}`, api.listTasks(w, p)), taskLists.get(`${w}|${p}`)!);
    const settings = await loadClinicSettings(db);
    const { nameRules: rules, markTimeOffSessions } = settings;
    /** The status new sessions get, and the ones for a therapist's or a client's time off and a clinic holiday (null: not set up in Clockify; `unread`: Clockify didn't answer). */
    const statusesOf = (w: string) => {
      let p = statusLists.get(w);
      if (!p) {
        p = fetchStatusOptions(api, w, config.clockify.statusFieldId)
          .then((o) => ({ usual: o.defaultValue, off: offOption(o.values, rules), sick: sickOption(o.values, rules), clientOff: pickStatus(o.values, settings.statusBilling.clientCancelStatus, false), holiday: holidayOption(o.values, rules) }))
          .catch(() => ({ usual: null, off: null, sick: null, clientOff: null, holiday: null, unread: true as const }));
        statusLists.set(w, p);
      }
      return p;
    };
    // Sessions made while their therapist is away are marked so (Settings: Mark sessions during time off).
    const approvedOff = markTimeOffSessions ? await loadApprovedOff(db, [...new Set(rows.map((r) => r.staff_id))], weekStart, addDaysIso(weekStart, 6)) : null;

    // The client said in time that they're away: their recurring sessions are made all the same, as cancelled by them.
    const clientsOff = byClient(await loadClientTimeOff(db, [...new Set(rows.map((r) => r.client_id))], weekStart, addDaysIso(weekStart, 6)));

    const typeLabels = new Map<string, Promise<TypeLabels>>();
    const typeLabelsOf = (w: string) => typeLabels.get(w) ?? (typeLabels.set(w, fetchTypeLabels(api, w, config.clockify.typeFieldId, rules).catch(() => NO_TYPE_LABELS)), typeLabels.get(w)!);

    const fail = async (id: string, code: PublishError) => {
      errors.set(code, (errors.get(code) ?? 0) + 1);
      await db.query(`UPDATE draft_sessions SET publish_error = $2, updated_by = $3 WHERE id = $1`, [id, code, userId]);
    };
    const link = (id: string, entryId: string) =>
      db.query(`UPDATE draft_sessions SET clockify_entry_id = $2, publish_error = NULL, updated_by = $3 WHERE id = $1 AND clockify_entry_id IS NULL`, [id, entryId, userId]);

    const one = async (r: PublishRow) => {
      // Clients to avoid: never created in Clockify.
      if (r.excluded) return fail(r.id, 'client_excluded');
      if (r.gender_rule) return fail(r.id, 'gender_rule');
      let project: { id: string; name: string } | undefined;
      let task: { id: string; name: string } | undefined;
      try {
        project = (await projectsOf(r.workspace_id)).find((p) => p.id === r.project_id);
        if (project) task = (await tasksOf(r.workspace_id, project.id)).find((t) => t.name === r.service_name);
      } catch (err) {
        if (!(err instanceof ClockifyError)) throw err;
        return fail(r.id, 'clockify_failed');
      }
      if (!project) return fail(r.id, 'client_not_in_clockify');
      if (!task) return fail(r.id, 'service_not_on_project');

      // Already in Clockify (an earlier publish Clockify didn't confirm, or booked by hand): link it.
      const same = await db.query<{ clockify_id: string }>(
        `SELECT clockify_id FROM clockify_time_entries
          WHERE workspace_id = $1 AND clockify_user_id = $2 AND clockify_project_id = $3 AND start_at = $4 AND end_at = $5
            AND deleted_in_source_at IS NULL
          ORDER BY clockify_id LIMIT 1`,
        [r.workspace_id, r.clockify_user_id, project.id, r.start_at, r.end_at],
      );
      if (same.rows[0]) {
        try {
          await link(r.id, same.rows[0].clockify_id);
          matched++;
        } catch (err) {
          if ((err as { code?: string }).code !== '23505') throw err;
          await fail(r.id, 'already_linked');
        }
        return;
      }

      // The last day may have been entered, or the client put on hold, after the draft was made.
      if (r.client_left) return fail(r.id, 'client_left');
      if (r.client_on_hold) return fail(r.id, 'client_on_hold');
      if (r.service_paused) return fail(r.id, 'service_paused');

      const startMin = Number(r.start.slice(0, 2)) * 60 + Number(r.start.slice(3, 5));
      const span = { date: r.date, startMin, endMin: startMin + r.minutes };
      const closed = !!closedAt(closedDays, span, r.location);
      if (closed && !r.recurring) return fail(r.id, 'clinic_closed');
      const statuses = await statusesOf(r.workspace_id);
      // Clockify's statuses couldn't be read: one that needs its own status would be booked as an ordinary, billed session, so it stays a draft for the next try.
      if (
        statuses.unread &&
        (closed ||
          approvedOff?.get(r.staff_id)?.some((t) => during(span, t)) ||
          (r.recurring && cancelledByAway(clientsOff.get(r.client_id) ?? [], awayRule(settings), { ...span, startAt: r.start_at })))
      )
        return fail(r.id, 'clockify_failed');
      // Never an ordinary session on a closed day: without the status in Clockify it stays a draft.
      if (closed && !statuses.holiday) return fail(r.id, 'no_holiday_status');

      // Closed: that says it all, whoever else is away.
      const clientOff = !closed && r.recurring && !!statuses.clientOff && !!cancelledByAway(clientsOff.get(r.client_id) ?? [], awayRule(settings), { ...span, startAt: r.start_at });
      // Both away: the client's cancellation says it all, as nobody has to cover it.
      const leaveStatus = offCancels(span, approvedOff?.get(r.staff_id)) ? statuses.sick : statuses.off;
      const staffOff = !closed && !clientOff && !!leaveStatus && !!approvedOff?.get(r.staff_id)?.some((t) => during(span, t));
      const unbilled = closed || clientOff || staffOff;
      const status = closed ? statuses.holiday : clientOff ? statuses.clientOff : staffOff ? leaveStatus : statuses.usual;
      // Not billed when closed or while either is away; what it goes back to if that changes.
      const undo: StatusUndo | null = unbilled ? { before: { taskId: task.id, billable: true }, after: { taskId: task.id, billable: false } } : null;
      const customFields: EntryUpdate['customFields'] = [];
      if (r.location && config.clockify.locationFieldId) customFields.push({ customFieldId: config.clockify.locationFieldId, value: r.location });
      if (r.room && config.clockify.roomFieldId) customFields.push({ customFieldId: config.clockify.roomFieldId, value: r.room });
      if (status && config.clockify.statusFieldId) customFields.push({ customFieldId: config.clockify.statusFieldId, value: status });
      // From a standing session: standing, or coverage when someone else has it that day. A copied or
      // added draft says nothing: it may well be a weekly one without a standing session.
      const type = r.standing_staff_id ? (await typeLabelsOf(r.workspace_id))[r.own ? 'standing' : 'coverage'] : null;
      if (type && config.clockify.typeFieldId) customFields.push({ customFieldId: config.clockify.typeFieldId, value: type });
      let entry;
      try {
        entry = await api.createEntry(r.workspace_id, r.clockify_user_id, {
          start: r.start_at.toISOString(),
          end: r.end_at.toISOString(),
          billable: !unbilled,
          description: '',
          projectId: project.id,
          taskId: task.id,
          customFields,
        });
      } catch (err) {
        if (!(err instanceof ClockifyError)) throw err;
        const code: PublishError =
          err.code === 'unknown_outcome' ? 'unconfirmed' : err.code === 'plan_date_range' ? 'plan_date_range' : err.status === 403 ? 'locked' : 'clockify_failed';
        return fail(r.id, code);
      }
      // Keep the entry id first, on its own: a retry must never create it twice.
      await link(r.id, entry.id);
      created++;
      if (staffOff) markedOff++;
      if (clientOff) clientAway++;
      if (closed) holiday++;
      await withTransaction(db, async (tx) => {
        const entityId = await mirrorCreatedEntry(tx, {
          workspaceId: r.workspace_id,
          timeZone: config.timeZone,
          created: entry,
          staff: { clockifyUserId: r.clockify_user_id, name: r.staff_name },
          project: project!,
          task: task!,
          billable: !unbilled,
          end: r.end_at.toISOString(),
          customFields,
          location: r.location,
          room: r.room,
          status,
          type,
        });
        if (undo) await tx.query(`UPDATE clockify_time_entries SET status_undo = $2::jsonb WHERE id = $1`, [entityId, JSON.stringify(undo)]);
        if (r.standing_staff_id && !r.own) await saveCoverage(tx, entityId, r.standing_staff_id, userId);
        await writeAudit(tx, {
          ...ctx,
          action: 'appointment.created',
          outcome: 'success',
          entityType: 'clockify_time_entries',
          entityId,
          metadata: { weekStart, draftSessionId: r.id, ...(opts.via ? { via: opts.via } : {}) },
        });
      });
    };

    // A few at a time: well inside Clockify's rate limit.
    const queue = [...rows];
    await Promise.all(
      Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let r = queue.shift(); r !== undefined; r = queue.shift()) await one(r);
      }),
    );
  } finally {
    await db.query(`UPDATE schedule_weeks SET publishing_at = NULL WHERE id = $1`, [week.id]);
  }

  const failed = [...errors.values()].reduce((a, b) => a + b, 0);
  await withTransaction(db, async (tx) => {
    const unfinished = opts.person && (await tx.query(`SELECT 1 FROM draft_sessions WHERE week_id = $1 AND deleted_at IS NULL AND clockify_entry_id IS NULL LIMIT 1`, [week.id])).rowCount;
    if (week.status !== 'published' && created + matched > 0 && !unfinished) {
      await tx.query(`UPDATE schedule_weeks SET status = 'published', published_by = $2, published_at = now(), updated_by = $2 WHERE id = $1`, [week.id, userId]);
    }
    await writeAudit(tx, {
      ...ctx,
      action: 'schedule.week_published',
      outcome: created + matched > 0 || failed === 0 ? 'success' : 'failure',
      entityType: 'schedule_weeks',
      entityId: week.id,
      metadata: { weekStart, created, matched, failed, ...personMeta(opts.person), ...(markedOff ? { timeOff: markedOff } : {}), ...(clientAway ? { clientAway } : {}), ...(holiday ? { holiday } : {}), ...(opts.via ? { via: opts.via } : {}) },
    });
  });
  return { weekId: week.id, created, matched, failed, errors };
}

// ─── The "Make sessions ahead" job ───

export interface AutoSessionsResult {
  /** Weeks looked at. */
  weeks: number;
  /** New draft weeks built. */
  createdWeeks: number;
  /** Draft sessions added (new weeks and top-ups). */
  added: number;
  /** Created in Clockify. */
  published: number;
  /** Linked to a session already in Clockify. */
  matched: number;
  /** Publish failures (left as drafts). */
  failed: number;
  /** Published sessions in those weeks that have warnings now. */
  withWarnings: number;
  /** Weeks a person is still planning (draft/ready, not made by the job): topped up, not published. */
  skippedWeeks: number;
  /** Clockify isn't configured: built and topped up only. */
  clockifyOff: boolean;
  /** Dates added to programs that repeat every week (left out when none). Their sessions count in published, matched and failed. */
  groupDates?: number;
}

const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

/** The first Monday after `today` (a Monday today gives the one a week on). */
export const nextMonday = (today: string) => addDaysIso(today, 8 - isoWeekday(today));

/**
 * Make sessions ahead: for each of the next N weeks (N = the clinic setting) build a draft from the
 * standing sessions, or top an existing draft up with the standing sessions it is missing, then publish
 * the weeks the job made (and published ones) to Clockify. Safe to run again: it adds and publishes only
 * what is still missing. `triggeredBy` is the user who pressed Run now, or null for the schedule.
 */
export async function runAutoSessions(
  deps: { db: Db; config: Config; clockify: ClockifyClient | null },
  opts: { triggeredBy: string | null },
): Promise<AutoSessionsResult> {
  const { db, config, clockify } = deps;
  const result: AutoSessionsResult = { weeks: 0, createdWeeks: 0, added: 0, published: 0, matched: 0, failed: 0, withWarnings: 0, skippedWeeks: 0, clockifyOff: clockify === null };
  const email = opts.triggeredBy
    ? ((await db.query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [opts.triggeredBy])).rows[0]?.email ?? null)
    : null;
  const ctx: AuditCtx = { actorUserId: opts.triggeredBy, actorEmail: email };
  const { autoSessionWeeks } = await loadClinicSettings(db);
  const first = nextMonday(clinicToday(config.timeZone));
  const weekIds: string[] = [];

  for (let i = 0; i < autoSessionWeeks; i++) {
    const weekStart = addDaysIso(first, i * 7);
    result.weeks++;
    const plan = await withTransaction(db, async (tx) => {
      const week = await findWeek(tx, weekStart, true);
      if (!week) {
        const made = await createDraftWeek(tx, config, { weekStart, source: 'standing' }, ctx, { madeByJob: true });
        return { weekId: made.weekId, added: made.created, createdWeek: true, publishable: true };
      }
      // A ready week somebody else prepared is left as it is.
      if (week.status === 'ready' && !week.made_by_job) return { weekId: week.id, added: 0, createdWeek: false, publishable: false };
      const publishable = week.made_by_job || week.status === 'published';
      const counts = await topUpWeek(tx, config, { id: week.id, weekStart }, ctx, 'job', { recordLinked: publishable });
      return { weekId: week.id, added: counts.created, createdWeek: false, publishable };
    }).catch(async (err) => {
      // Someone started the week at the same moment: the unique index refused ours. Leave it to the next run.
      if ((err as { code?: string }).code === '23505') return null;
      throw err;
    });
    if (!plan) {
      result.skippedWeeks++;
      continue;
    }
    weekIds.push(plan.weekId);
    result.added += plan.added;
    if (plan.createdWeek) result.createdWeeks++;
    if (!plan.publishable) {
      result.skippedWeeks++;
      continue;
    }
    if (!clockify) continue;
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM draft_sessions WHERE week_id = $1 AND deleted_at IS NULL AND clockify_entry_id IS NULL`, [plan.weekId]);
    if (!rows[0]!.n) continue;
    try {
      const out = await publishWeek(db, config, clockify, weekStart, ctx, { allowed: ['draft', 'ready', 'published'], via: 'job' });
      result.published += out.created;
      result.matched += out.matched;
      result.failed += out.failed;
    } catch (err) {
      // Another publish is running on this week: the next run picks up what is left.
      if (err instanceof HttpError && err.code === 'publish_running') {
        result.skippedWeeks++;
        continue;
      }
      throw err;
    }
  }

  // Programs that repeat every week: their coming dates, booked too once somebody has booked the group.
  const groups = await runWeeklyPrograms(deps, ctx);
  if (groups.dates) result.groupDates = groups.dates;
  result.published += groups.created;
  result.matched += groups.matched;
  result.failed += groups.failed;

  result.withWarnings = await countWarnings(db, config, weekIds);
  return result;
}

/** Published sessions of these weeks that have something to check now (notes don't count). */
async function countWarnings(db: Db, config: Config, weekIds: string[]): Promise<number> {
  if (!weekIds.length) return 0;
  const { rows } = await db.query<{ id: string }>(
    `SELECT e.id FROM draft_sessions d
       JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id AND e.workspace_id = ANY($2::text[]) AND e.deleted_in_source_at IS NULL
      WHERE d.week_id = ANY($1::uuid[]) AND d.deleted_at IS NULL AND d.clockify_entry_id IS NOT NULL`,
    [weekIds, config.clockify.workspaceIds],
  );
  if (!rows.length) return 0;
  const found = await sessionWarnings(db, config.clockify.workspaceIds, config.timeZone, { ids: rows.map((r) => r.id) });
  let n = 0;
  for (const list of found.values()) if (draftToCheck(list)) n++;
  return n;
}
