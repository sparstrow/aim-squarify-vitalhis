import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  DRAFT_SCOPES,
  draftToCheck,
  draftScopeOfPeopleSchema,
  draftSessionCreateSchema,
  draftSessionUpdateSchema,
  draftWeekCreateSchema,
  weekDates,
  weekStartSchema,
  type DraftPerson,
  type DraftSession,
  type DraftWeek,
  type DraftWarning,
  type DraftWeekList,
  type DraftPublishResult,
  type BookingStatus,
  type WorkSetting,
  type WeekStatus,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes, findClient, nextWeekday, type AgreedClient } from '../lib/agreed-schedule.ts';
import { checkDrafts } from '../lib/draft-checks.ts';
import type { ClockifyClient } from '../clockify/client.ts';
import type { Jobs } from '../jobs/index.ts';
import { workSettingsSql } from '../lib/clinic-settings.ts';
import { clientExcluded, excludedSql, isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlocked } from '../lib/gender-rule.ts';
import { createDraftWeek, editableWeek, findWeek, publishWeek, topUpWeek, type WeekRow } from '../lib/auto-sessions.ts';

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

interface SessionRow {
  id: string;
  standing_session_id: string | null;
  client_id: string;
  client_name: string;
  service_id: string;
  service_name: string;
  discipline: string | null;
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
  clockify_entry_id: string | null;
  publish_error: string | null;
  /** For the checks only; not returned. */
  project_id: string;
  workspace_id: string;
  clockify_user_id: string | null;
  staff_starts_on: string | null;
  last_day: string | null;
  booking_status: BookingStatus;
  work_settings: WorkSetting[];
  excluded: boolean;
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
  published: r.clockify_entry_id !== null,
  publishError: r.clockify_entry_id === null ? r.publish_error : null,
});

/** ISO weekday (1 = Monday) of a YYYY-MM-DD date. */
const isoWeekday = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

/** The week and its draft sessions, with names for the calendars. */
async function loadWeek(q: DbClient, config: Config, weekStart: string): Promise<{ week: WeekRow | null; payload: DraftWeek }> {
  const week = await findWeek(q, weekStart);
  if (!week) return { week, payload: { weekStart, week: null, sessions: [] } };
  const { rows } = await q.query<SessionRow>(
    `SELECT d.id, d.standing_session_id, d.client_id, c.name AS client_name, d.service_id, sv.name AS service_name, sv.discipline_id, dp.name AS discipline,
            d.staff_id, st.name AS staff_name, to_char(d.on_date, 'YYYY-MM-DD') AS date, left(d.start_time::text, 5) AS start, d.minutes,
            (d.on_date + d.start_time) AT TIME ZONE $2 AS start_at,
            ((d.on_date + d.start_time) AT TIME ZONE $2) + make_interval(mins => d.minutes) AS end_at,
            d.location, d.room, d.clockify_entry_id, d.publish_error, c.clockify_project_id AS project_id, st.workspace_id, st.clockify_user_id,
            to_char(st.clinic_start_on, 'YYYY-MM-DD') AS staff_starts_on, to_char(st.last_day, 'YYYY-MM-DD') AS last_day, st.booking_status, ${workSettingsSql('st.work_settings')} AS work_settings,
            ${excludedSql('d.staff_id', 'd.client_id')} AS excluded
       FROM draft_sessions d
       JOIN clients c ON c.id = d.client_id
       JOIN services sv ON sv.id = d.service_id
       LEFT JOIN disciplines dp ON dp.id = sv.discipline_id AND dp.deleted_at IS NULL
       JOIN staff st ON st.id = d.staff_id
      WHERE d.week_id = $1 AND d.deleted_at IS NULL
      ORDER BY d.on_date, d.start_time, lower(c.name), d.id`,
    [week.id, config.timeZone],
  );
  // Published ones are real sessions now (in Clockify, and in the checks of the others).
  const warnings = await checkDrafts(
    q,
    config.clockify.workspaceIds,
    config.timeZone,
    rows.filter((r) => r.clockify_entry_id === null).map((r) => ({
      id: r.id,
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
    })),
  );
  return {
    week,
    payload: {
      weekStart,
      week: {
        status: week.status,
        source: week.source,
        createdAt: week.created_at.toISOString(),
        readyAt: week.ready_at?.toISOString() ?? null,
        publishedAt: week.published_at?.toISOString() ?? null,
      },
      sessions: rows.map((r) => toSession(r, warnings.get(r.id) ?? [])),
    },
  };
}

export async function draftWeekRoutes(
  app: FastifyInstance,
  { config, db, jobs = null, clockify = null }: { config: Config; db: Db; jobs?: Pick<Jobs, 'requestClockifySync'> | null; clockify?: ClockifyClient | null },
) {
  const plan = requirePermission(db, 'schedule.plan');
  const publishPerm = requirePermission(db, 'schedule.publish');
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
    // Clients to avoid: a new pair is refused; one already in the draft may stay (publishing refuses it).
    if (staffId !== keep && (await isExcluded(tx, staffId, client.id))) throw clientExcluded();
    if (staffId !== keep && (await isGenderBlocked(tx, staffId, client.id))) throw genderBlocked();
  }

  const inWeek = (weekStart: string, date: string) => {
    if (!weekDates(weekStart).includes(date)) throw new HttpError(400, 'date_outside_week', 'Pick a day in this week.');
  };

  /** The one person asked for must be in this clinic. */
  async function checkPerson(tx: DbClient, person: DraftPerson | undefined) {
    if (!person) return;
    const { rowCount } = await tx.query(`SELECT 1 FROM ${person.kind === 'client' ? 'clients' : 'staff'} WHERE id = $1 AND workspace_id = ANY($2::text[]) AND deleted_at IS NULL`, [person.id, ws]);
    if (!rowCount) throw new HttpError(404, 'person_not_found', 'This person is no longer in VitalHIS. Reload the page.');
  }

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
   * start, for example from a weekly series) is left out and counted as linked. One that falls in the
   * client's time off is left out and counted as away.
   */
  app.post('/api/schedule/weeks', { preHandler: plan }, async (req, reply) => {
    const input = draftWeekCreateSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      await checkPerson(tx, input.person);
      const made = await createDraftWeek(tx, config, input, auditContext(req));
      const { payload } = await loadWeek(tx, config, input.weekStart);
      return { ...payload, linked: made.linked, away: made.away, closed: made.closed, oneOff: made.oneOff, givenBack: made.givenBack };
    });
    return reply.code(201).send(result);
  });

  /**
   * Add the recurring sessions a week doesn't have yet, for one person or everyone: how a draft started
   * for one person grows. One that was removed from the week stays removed.
   */
  app.post('/api/schedule/weeks/:weekStart/fill', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    const { person } = draftScopeOfPeopleSchema.parse(req.body ?? {});
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart);
      await checkPerson(tx, person);
      const { created, linked, away, closed } = await topUpWeek(tx, config, { id: week.id, weekStart }, auditContext(req), null, { person });
      return { ...(await loadWeek(tx, config, weekStart)).payload, added: created, linked, away, closed };
    });
  });

  /**
   * Throw a draft away (soft delete). Standing sessions are untouched. When some people's sessions were
   * published already, those stay: they carry on as a published week, so they keep their link to
   * Clockify, and what was thrown away can be drafted again.
   */
  app.delete('/api/schedule/weeks/:weekStart', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      // A published week stays: its sessions are in Clockify.
      const week = await editableWeek(tx, weekStart, ['draft', 'ready']);
      const userId = req.auth!.user.id;
      // A publish in progress would go on creating sessions of a draft that's gone.
      const { rowCount: running } = await tx.query(`SELECT 1 FROM schedule_weeks WHERE id = $1 AND publishing_at > now() - interval '10 minutes'`, [week.id]);
      if (running) throw new HttpError(409, 'publish_running', 'This week is being published. Wait a moment, then reload.');
      const { rowCount } = await tx.query(`UPDATE draft_sessions SET deleted_at = now(), updated_by = $2 WHERE week_id = $1 AND deleted_at IS NULL AND clockify_entry_id IS NULL`, [week.id, userId]);
      await tx.query(`UPDATE schedule_weeks SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [week.id, userId]);
      const { rows: kept } = await tx.query<{ id: string }>(`SELECT id FROM draft_sessions WHERE week_id = $1 AND deleted_at IS NULL`, [week.id]);
      if (kept.length) {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO schedule_weeks (week_start, status, source, made_by_job, created_by, updated_by, published_by, published_at)
           SELECT week_start, 'published', source, made_by_job, created_by, $2, $2, now() FROM schedule_weeks WHERE id = $1 RETURNING id`,
          [week.id, userId],
        );
        await tx.query(`UPDATE draft_sessions SET week_id = $2 WHERE id = ANY($1::uuid[])`, [kept.map((k) => k.id), rows[0]!.id]);
      }
      await audit(req, tx, 'schedule.week_discarded', week.id, { weekStart, sessions: rowCount ?? 0, ...(kept.length ? { kept: kept.length } : {}) });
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
    clockify_entry_id: string | null;
  }

  async function findDraft(tx: DbClient, weekId: string, sessionId: string): Promise<DraftRow> {
    const { rows } = await tx.query<DraftRow>(
      `SELECT standing_session_id, client_id, service_id, staff_id, to_char(on_date, 'YYYY-MM-DD') AS date, left(start_time::text, 5) AS start,
              minutes, location, room, clockify_entry_id
         FROM draft_sessions WHERE id = $1 AND week_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [sessionId, weekId],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This draft session no longer exists. Reload the page.');
    if (rows[0].clockify_entry_id) {
      throw new HttpError(409, 'session_published', 'This session is in Clockify now. Change it from the calendar’s session details.');
    }
    return rows[0];
  }

  /** The standing session a "from now on" change goes back to. */
  /**
   * The standing session a "from now on" change goes back to, with `first`: the first date it falls on.
   * One whose first date is on or after the change has no earlier weeks to keep.
   */
  async function findStanding(tx: DbClient, draft: DraftRow): Promise<{ id: string; starts_on: string; ends_on: string | null; first: string }> {
    if (!draft.standing_session_id) throw new HttpError(400, 'not_standing', 'This session wasn’t made from a recurring session, so it can only change for this week.');
    const { rows } = await tx.query<{ id: string; starts_on: string; ends_on: string | null; weekday: number }>(
      `SELECT id, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, weekday
         FROM standing_sessions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [draft.standing_session_id],
    );
    const r = rows[0];
    if (!r) throw new HttpError(400, 'not_standing', 'Its recurring session has been removed, so it can only change for this week.');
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

  // ─── Step 7: mark ready, back to draft, publish ───

  /** Mark the draft ready for review. Warnings don't stop it. */
  app.post('/api/schedule/weeks/:weekStart/ready', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart, ['draft']);
      await tx.query(`UPDATE schedule_weeks SET status = 'ready', ready_by = $2, ready_at = now(), updated_by = $2 WHERE id = $1`, [week.id, req.auth!.user.id]);
      const { payload } = await loadWeek(tx, config, weekStart);
      await audit(req, tx, 'schedule.week_ready', week.id, {
        weekStart,
        sessions: payload.sessions.length,
        toCheck: payload.sessions.filter((d) => draftToCheck(d.warnings)).length,
      });
      return payload;
    });
  });

  /** A ready week back to draft, to change it. */
  app.post('/api/schedule/weeks/:weekStart/reopen', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart, ['ready']);
      await tx.query(`UPDATE schedule_weeks SET status = 'draft', ready_by = NULL, ready_at = NULL, updated_by = $2 WHERE id = $1`, [week.id, req.auth!.user.id]);
      await audit(req, tx, 'schedule.week_reopened', week.id, { weekStart });
      return (await loadWeek(tx, config, weekStart)).payload;
    });
  });

  /**
   * Publish: create the week's draft sessions in Clockify (a ready week, or a published one with
   * sessions still missing). See `publishWeek`. One publish at a time per week. With `person`, only their
   * sessions, also while the week is still a draft: the others go on being planned.
   */
  app.post('/api/schedule/weeks/:weekStart/publish', { preHandler: publishPerm }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    if (!clockify) throw new HttpError(409, 'not_configured', 'Clockify isn’t connected, so the week can’t be published.');
    const { person } = draftScopeOfPeopleSchema.parse(req.body ?? {});
    await checkPerson(db, person);
    const userId = req.auth!.user.id;
    const { created, matched, failed, errors } = await publishWeek(db, config, clockify, weekStart, auditContext(req), { allowed: person ? ['draft', 'ready', 'published'] : ['ready', 'published'], person });
    const result = await withTransaction(db, async (tx) => (await loadWeek(tx, config, weekStart)).payload);
    if (created && jobs) {
      await jobs.requestClockifySync(userId, { delaySeconds: 20 }).catch((err: Error) => req.log.warn({ err: { message: err.message } }, 'clockify: could not queue a sync after publishing'));
    }
    const body: DraftPublishResult = { ...result, created, matched, failed, errors: [...errors].map(([code, count]) => ({ code, count })) };
    return body;
  });
}
