import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  DRAFT_SCOPES,
  draftToCheck,
  draftSessionCreateSchema,
  draftSessionUpdateSchema,
  draftWeekCreateSchema,
  weekDates,
  weekStartSchema,
  type DraftSession,
  type DraftSource,
  type DraftWeek,
  type DraftWarning,
  type DraftWeekList,
  type BookingStatus,
  type WeekStatus,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes, findClient, nextWeekday, type AgreedClient } from '../lib/agreed-schedule.ts';
import { checkDrafts } from '../lib/draft-checks.ts';

/**
 * Scheduling assistant step 5: draft weeks. A week (Monday–Sunday) is planned here before it goes to
 * Clockify (step 7): built from standing sessions, from last week's Clockify sessions, from another
 * draft, or empty, then changed session by session. A change is "just this week" (the draft only) or
 * "from now on" (also the standing session it came from, from that date).
 *
 * PHI: `schedule.plan` on every route (therapists never see drafts), every read and write audited with
 * ids and counts only. Client ids travel in bodies, never in URLs.
 */

const weekParams = z.object({ weekStart: weekStartSchema });
const sessionParams = z.object({ weekStart: weekStartSchema, sessionId: z.string().uuid() });
const scopeQuery = z.object({ scope: z.enum(DRAFT_SCOPES).default('week') });

interface WeekRow {
  id: string;
  status: WeekStatus;
  source: DraftSource;
  created_at: Date;
}

interface SessionRow {
  id: string;
  standing_session_id: string | null;
  client_id: string;
  client_name: string;
  service_id: string;
  service_name: string;
  discipline_id: string | null;
  staff_id: string;
  staff_name: string;
  date: string;
  start: string;
  minutes: number;
  start_at: Date;
  end_at: Date;
  location: string | null;
  room: string | null;
  /** For the checks only; not returned. */
  project_id: string;
  workspace_id: string;
  clockify_user_id: string | null;
  staff_starts_on: string | null;
  last_day: string | null;
  booking_status: BookingStatus;
}

const toSession = (r: SessionRow, warnings: DraftWarning[]): DraftSession => ({
  id: r.id,
  standingSessionId: r.standing_session_id,
  clientId: r.client_id,
  clientName: r.client_name,
  serviceId: r.service_id,
  serviceName: r.service_name,
  disciplineId: r.discipline_id,
  staffId: r.staff_id,
  staffName: r.staff_name,
  date: r.date,
  start: r.start,
  minutes: r.minutes,
  startAt: r.start_at.toISOString(),
  endAt: r.end_at.toISOString(),
  location: r.location,
  room: r.room,
  warnings,
});

/** ISO weekday (1 = Monday) of a YYYY-MM-DD date. */
const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

async function findWeek(q: DbClient, weekStart: string, lock = false): Promise<WeekRow | null> {
  const { rows } = await q.query<WeekRow>(
    `SELECT id, status, source, created_at FROM schedule_weeks WHERE week_start = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [weekStart],
  );
  return rows[0] ?? null;
}

/** The draft week to change: it must exist and still be a draft. */
async function editableWeek(q: DbClient, weekStart: string): Promise<WeekRow> {
  const week = await findWeek(q, weekStart, true);
  if (!week) throw new HttpError(404, 'no_week', 'There’s no draft for this week. Reload the page.');
  if (week.status !== 'draft') throw new HttpError(409, 'week_not_draft', 'This week is no longer a draft.');
  return week;
}

/** The week and its draft sessions, with names for the calendars. */
async function loadWeek(q: DbClient, config: Config, weekStart: string): Promise<{ week: WeekRow | null; payload: DraftWeek }> {
  const week = await findWeek(q, weekStart);
  if (!week) return { week, payload: { weekStart, week: null, sessions: [] } };
  const { rows } = await q.query<SessionRow>(
    `SELECT d.id, d.standing_session_id, d.client_id, c.name AS client_name, d.service_id, sv.name AS service_name, sv.discipline_id,
            d.staff_id, st.name AS staff_name, to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes,
            (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
            ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
            d.location, d.room, c.clockify_project_id AS project_id, st.workspace_id, st.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.booking_status
       FROM draft_sessions d
       JOIN clients c ON c.id = d.client_id
       JOIN services sv ON sv.id = d.service_id
       JOIN staff st ON st.id = d.staff_id
      WHERE d.week_id = $1 AND d.deleted_at IS NULL
      ORDER BY d.on_date, d.start_time, lower(c.name), d.id`,
    [week.id, config.timeZone],
  );
  const warnings = await checkDrafts(
    q,
    config.clockify.workspaceIds,
    rows.map((r) => ({
      id: r.id,
      clientId: r.client_id,
      projectId: r.project_id,
      staffId: r.staff_id,
      workspaceId: r.workspace_id,
      clockifyUserId: r.clockify_user_id,
      staffStartsOn: r.staff_starts_on,
      lastDay: r.last_day,
      bookingStatus: r.booking_status,
      date: r.date,
      start: r.start,
      minutes: r.minutes,
      startAt: r.start_at,
      endAt: r.end_at,
      location: r.location,
      room: r.room,
    })),
  );
  return {
    week,
    payload: {
      weekStart,
      week: { status: week.status, source: week.source, createdAt: week.created_at.toISOString() },
      sessions: rows.map((r) => toSession(r, warnings.get(r.id) ?? [])),
    },
  };
}

/**
 * The sessions a new draft starts with, as rows of (standing_session_id, client_id, service_id,
 * staff_id, on_date, start_time, minutes, location, room). Parameters: $1 week start, $2 time zone,
 * $3 workspaces, then $4 the week to copy (source 'draft').
 */
function sourceSql(source: Exclude<DraftSource, 'empty'>): string {
  if (source === 'standing') {
    // Each standing session in effect on its day this week.
    return `
      SELECT ss.id, ss.client_id, ss.service_id, ss.staff_id, x.d, ss.start_time, ss.minutes, ss.location, ss.room
        FROM standing_sessions ss
        CROSS JOIN LATERAL (SELECT $1::date + (ss.weekday - 1) AS d) x
        JOIN clients c ON c.id = ss.client_id AND c.deleted_at IS NULL
       WHERE ss.deleted_at IS NULL AND ss.starts_on <= x.d AND (ss.ends_on IS NULL OR ss.ends_on >= x.d)
         AND c.workspace_id = ANY($3::text[]) AND $2::text IS NOT NULL`;
  }
  if (source === 'last_week') {
    // Last week's finished client sessions in Clockify, a week later. Times are rounded to 5 minutes
    // (as the forms use); one that would run past midnight is left out.
    return `
      SELECT NULL::uuid, c.id, sv.id, st.id, (t.local::date + 7), t.local::time, t.minutes, NULLIF(e.location, ''), NULLIF(e.room, '')
        FROM clockify_time_entries e
        JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
        JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
        JOIN services sv ON sv.workspace_id = e.workspace_id AND sv.name = e.task_name AND sv.kind = 'client'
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
    SELECT d.standing_session_id, d.client_id, d.service_id, d.staff_id, d.on_date + ($1::date - $4::date), d.start_time, d.minutes, d.location, d.room
      FROM draft_sessions d
      JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.week_start = $4::date
      JOIN clients c ON c.id = d.client_id AND c.deleted_at IS NULL
     WHERE d.deleted_at IS NULL AND c.workspace_id = ANY($3::text[]) AND $2::text IS NOT NULL`;
}

export async function draftWeekRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const ws = config.clockify.workspaceIds;

  const audit = (req: FastifyRequest, tx: DbClient, action: Parameters<typeof writeAudit>[1]['action'], entityId: string | null, metadata: Record<string, unknown>) =>
    writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'schedule_weeks', entityId, metadata });

  /** A therapist in the client's workspace. An inactive one may stay on the session it was already on. */
  async function checkStaff(tx: DbClient, client: AgreedClient, staffId: string, keep: string | null) {
    const { rows } = await tx.query<{ active: boolean }>(`SELECT active FROM staff WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`, [
      staffId,
      client.workspace_id,
    ]);
    if (!rows[0] || (!rows[0].active && staffId !== keep)) throw new HttpError(400, 'staff_not_found', 'Pick one of the listed therapists.');
  }

  const inWeek = (weekStart: string, date: string) => {
    if (!weekDates(weekStart).includes(date)) throw new HttpError(400, 'date_outside_week', 'Pick a day in this week.');
  };

  /** The draft weeks there are, newest first, with session counts (no client data). */
  app.get('/api/schedule/weeks', { preHandler: plan }, async (): Promise<DraftWeekList> => {
    const { rows } = await db.query<{ week_start: string; status: WeekStatus; sessions: number }>(
      `SELECT to_char(w.week_start, 'YYYY-MM-DD') AS week_start, w.status,
              (SELECT count(*)::int FROM draft_sessions d WHERE d.week_id = w.id AND d.deleted_at IS NULL) AS sessions
         FROM schedule_weeks w WHERE w.deleted_at IS NULL ORDER BY w.week_start DESC LIMIT 52`,
    );
    return { weeks: rows.map((r) => ({ weekStart: r.week_start, status: r.status, sessions: r.sessions })) };
  });

  /** One week's draft (week null when there is none yet). */
  app.get('/api/schedule/weeks/:weekStart', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const { week, payload } = await loadWeek(tx, config, weekStart);
      await audit(req, tx, 'schedule.week_viewed', week?.id ?? null, {
        weekStart,
        sessions: payload.sessions.length,
        toCheck: payload.sessions.filter((d) => draftToCheck(d.warnings)).length,
      });
      return payload;
    });
  });

  /**
   * Start a draft. A session that's already in Clockify that week (same client, therapist, service and
   * start, for example from a weekly series) is left out and counted as linked.
   */
  app.post('/api/schedule/weeks', { preHandler: plan }, async (req, reply) => {
    const input = draftWeekCreateSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      // Two people starting the same week at once: the unique index refuses the second.
      if (await findWeek(tx, input.weekStart)) throw new HttpError(409, 'week_exists', 'This week already has a draft. Reload the page.');
      if (input.source === 'draft' && !(await findWeek(tx, input.copyFrom!))) {
        throw new HttpError(404, 'no_week', 'That draft no longer exists. Pick another.');
      }
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO schedule_weeks (week_start, source, created_by, updated_by) VALUES ($1, $2, $3, $3) RETURNING id`,
        [input.weekStart, input.source, req.auth!.user.id],
      );
      const weekId = rows[0]!.id;
      let created = 0;
      let linked = 0;
      if (input.source !== 'empty') {
        const params: unknown[] = [input.weekStart, config.timeZone, ws, ...(input.source === 'draft' ? [input.copyFrom] : [])];
        const n = params.length;
        const { rows: counts } = await tx.query<{ created: number; linked: number }>(
          `WITH cand (standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room) AS (${sourceSql(input.source)}),
           chk AS (
             SELECT cand.*, EXISTS (
                      SELECT 1 FROM clockify_time_entries e
                        JOIN clients c ON c.id = cand.client_id
                        JOIN staff st ON st.id = cand.staff_id
                        JOIN services sv ON sv.id = cand.service_id
                       WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = c.workspace_id
                         AND e.clockify_project_id = c.clockify_project_id AND e.clockify_user_id = st.clockify_user_id
                         AND e.task_name = sv.name AND e.start_at = ((cand.on_date + cand.start_time) AT TIME ZONE $2)
                    ) AS linked
               FROM cand),
           ins AS (
             INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by)
             SELECT $${n + 1}::uuid, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, $${n + 2}::uuid, $${n + 2}::uuid
               FROM chk WHERE NOT linked
             RETURNING 1)
           SELECT (SELECT count(*) FROM ins)::int AS created, (SELECT count(*) FROM chk WHERE linked)::int AS linked`,
          [...params, weekId, req.auth!.user.id],
        );
        created = counts[0]!.created;
        linked = counts[0]!.linked;
      }
      await audit(req, tx, 'schedule.week_created', weekId, {
        weekStart: input.weekStart,
        source: input.source,
        ...(input.copyFrom ? { copyFrom: input.copyFrom } : {}),
        sessions: created,
        linked,
      });
      const { payload } = await loadWeek(tx, config, input.weekStart);
      return { ...payload, linked };
    });
    return reply.code(201).send(result);
  });

  /** Throw a draft away (soft delete). Standing sessions are untouched. */
  app.delete('/api/schedule/weeks/:weekStart', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart);
      const { rowCount } = await tx.query(`UPDATE draft_sessions SET deleted_at = now(), updated_by = $2 WHERE week_id = $1 AND deleted_at IS NULL`, [
        week.id,
        req.auth!.user.id,
      ]);
      await tx.query(`UPDATE schedule_weeks SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [week.id, req.auth!.user.id]);
      await audit(req, tx, 'schedule.week_discarded', week.id, { weekStart, sessions: rowCount ?? 0 });
      return (await loadWeek(tx, config, weekStart)).payload;
    });
  });

  /** Add a session to this week's draft only. */
  app.post('/api/schedule/weeks/:weekStart/sessions', { preHandler: plan }, async (req, reply) => {
    const { weekStart } = weekParams.parse(req.params);
    const input = draftSessionCreateSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart);
      inWeek(weekStart, input.date);
      const client = await findClient(tx, config, input.clientId);
      if (!(await clientTakes(tx, input.clientId, input.serviceId))) throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');
      await checkStaff(tx, client, input.staffId, null);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6::time, $7, $8, $9, $10, $10) RETURNING id`,
        [week.id, input.clientId, input.serviceId, input.staffId, input.date, input.start, input.minutes, input.location, input.room, req.auth!.user.id],
      );
      await audit(req, tx, 'schedule.draft_session_created', week.id, {
        weekStart,
        draftSessionId: rows[0]!.id,
        clientId: input.clientId,
        serviceId: input.serviceId,
        staffId: input.staffId,
      });
      return (await loadWeek(tx, config, weekStart)).payload;
    });
    return reply.code(201).send(result);
  });

  interface DraftRow {
    standing_session_id: string | null;
    client_id: string;
    service_id: string;
    staff_id: string;
    date: string;
    start: string;
    minutes: number;
    location: string | null;
    room: string | null;
  }

  async function findDraft(tx: DbClient, weekId: string, sessionId: string): Promise<DraftRow> {
    const { rows } = await tx.query<DraftRow>(
      `SELECT standing_session_id, client_id, service_id, staff_id, to_char(on_date, 'YYYY-MM-DD') AS date, left(start_time::text, 5) AS start,
              minutes, location, room
         FROM draft_sessions WHERE id = $1 AND week_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [sessionId, weekId],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This draft session no longer exists. Reload the page.');
    return rows[0];
  }

  /** The standing session a "from now on" change goes back to. */
  /**
   * The standing session a "from now on" change goes back to, with `first`: the first date it falls on.
   * One whose first date is on or after the change has no earlier weeks to keep.
   */
  async function findStanding(tx: DbClient, draft: DraftRow): Promise<{ id: string; starts_on: string; ends_on: string | null; first: string }> {
    if (!draft.standing_session_id) throw new HttpError(400, 'not_standing', 'This session wasn’t made from a standing session, so it can only change for this week.');
    const { rows } = await tx.query<{ id: string; starts_on: string; ends_on: string | null; weekday: number }>(
      `SELECT id, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, weekday
         FROM standing_sessions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [draft.standing_session_id],
    );
    const r = rows[0];
    if (!r) throw new HttpError(400, 'not_standing', 'Its standing session has been removed, so it can only change for this week.');
    return { id: r.id, starts_on: r.starts_on, ends_on: r.ends_on, first: nextWeekday(r.starts_on, r.weekday) };
  }

  /**
   * Change a draft session. Scope 'from_now' also changes its standing session from this date: a
   * standing session that started earlier ends the day before, and a new one takes over from then.
   * Other draft weeks already made are not changed.
   */
  app.put('/api/schedule/weeks/:weekStart/sessions/:sessionId', { preHandler: plan }, async (req) => {
    const { weekStart, sessionId } = sessionParams.parse(req.params);
    const input = draftSessionUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart);
      const before = await findDraft(tx, week.id, sessionId);
      inWeek(weekStart, input.date);
      const client = await findClient(tx, config, before.client_id);
      if (input.serviceId !== before.service_id && !(await clientTakes(tx, before.client_id, input.serviceId))) {
        throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');
      }
      await checkStaff(tx, client, input.staffId, before.staff_id);
      const changed = (
        [
          ['service', before.service_id !== input.serviceId],
          ['staff', before.staff_id !== input.staffId],
          ['date', before.date !== input.date],
          ['start', before.start !== input.start],
          ['minutes', before.minutes !== input.minutes],
          ['location', before.location !== input.location],
          ['room', before.room !== input.room],
        ] as const
      )
        .filter(([, c]) => c)
        .map(([k]) => k);
      if (!changed.length) return (await loadWeek(tx, config, weekStart)).payload;

      let standingId = before.standing_session_id;
      let standingChange: 'updated' | 'split' | null = null;
      if (input.scope === 'from_now') {
        const standing = await findStanding(tx, before);
        const from = input.date < before.date ? input.date : before.date;
        const values = [input.serviceId, input.staffId, isoWeekday(input.date), input.start, input.minutes, input.location, input.room];
        if (standing.first >= from) {
          await tx.query(
            `UPDATE standing_sessions SET service_id = $2, staff_id = $3, weekday = $4, start_time = $5::time, minutes = $6, location = $7, room = $8, updated_by = $9
              WHERE id = $1`,
            [standing.id, ...values, req.auth!.user.id],
          );
          standingChange = 'updated';
        } else {
          await tx.query(`UPDATE standing_sessions SET ends_on = $2, updated_by = $3 WHERE id = $1`, [standing.id, addDaysIso(from, -1), req.auth!.user.id]);
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, room, starts_on, ends_on, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5::time, $6, $7, $8, $9, $10, $11, $11) RETURNING id`,
            [before.client_id, ...values, from, standing.ends_on && standing.ends_on >= from ? standing.ends_on : null, req.auth!.user.id],
          );
          standingId = rows[0]!.id;
          standingChange = 'split';
        }
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'client.standing_session_updated',
          outcome: 'success',
          entityType: 'clients',
          entityId: before.client_id,
          metadata: { standingSessionId: standing.id, ...(standingId !== standing.id ? { newStandingSessionId: standingId } : {}), changed, from },
        });
      }
      await tx.query(
        `UPDATE draft_sessions SET service_id = $2, staff_id = $3, on_date = $4, start_time = $5::time, minutes = $6, location = $7, room = $8,
                standing_session_id = $9, updated_by = $10
          WHERE id = $1`,
        [sessionId, input.serviceId, input.staffId, input.date, input.start, input.minutes, input.location, input.room, standingId, req.auth!.user.id],
      );
      await audit(req, tx, 'schedule.draft_session_updated', week.id, {
        weekStart,
        draftSessionId: sessionId,
        changed,
        scope: input.scope,
        ...(standingChange ? { standing: standingChange } : {}),
      });
      return (await loadWeek(tx, config, weekStart)).payload;
    });
  });

  /**
   * Remove a draft session. Scope 'from_now' also stops its standing session from this date (ends it
   * the day before, or removes it when it starts on or after this date).
   */
  app.delete('/api/schedule/weeks/:weekStart/sessions/:sessionId', { preHandler: plan }, async (req) => {
    const { weekStart, sessionId } = sessionParams.parse(req.params);
    const { scope } = scopeQuery.parse(req.query);
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart);
      const before = await findDraft(tx, week.id, sessionId);
      let standingChange: 'ended' | 'removed' | null = null;
      if (scope === 'from_now') {
        const standing = await findStanding(tx, before);
        if (standing.first >= before.date) {
          await tx.query(`UPDATE standing_sessions SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [standing.id, req.auth!.user.id]);
          standingChange = 'removed';
          await writeAudit(tx, {
            ...auditContext(req),
            action: 'client.standing_session_deleted',
            outcome: 'success',
            entityType: 'clients',
            entityId: before.client_id,
            metadata: { standingSessionId: standing.id },
          });
        } else {
          await tx.query(`UPDATE standing_sessions SET ends_on = $2, updated_by = $3 WHERE id = $1`, [standing.id, addDaysIso(before.date, -1), req.auth!.user.id]);
          standingChange = 'ended';
          await writeAudit(tx, {
            ...auditContext(req),
            action: 'client.standing_session_updated',
            outcome: 'success',
            entityType: 'clients',
            entityId: before.client_id,
            metadata: { standingSessionId: standing.id, changed: ['endsOn'] },
          });
        }
      }
      await tx.query(`UPDATE draft_sessions SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [sessionId, req.auth!.user.id]);
      await audit(req, tx, 'schedule.draft_session_deleted', week.id, {
        weekStart,
        draftSessionId: sessionId,
        scope,
        ...(standingChange ? { standing: standingChange } : {}),
      });
      return (await loadWeek(tx, config, weekStart)).payload;
    });
  });
}
