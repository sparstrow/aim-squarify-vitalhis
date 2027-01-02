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
  type WeekStatus,
  nextRepeat,
  type RepeatWeeks,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso, clientTakes, findClient, nextWeekday, repeatsOf, type AgreedClient } from '../lib/agreed-schedule.ts';
import { checkDrafts } from '../lib/draft-checks.ts';
import { draftToCheckRow, loadDraftRows, type DraftSessionRow } from '../lib/draft-rows.ts';
import type { ClockifyClient } from '../clockify/client.ts';
import type { Jobs } from '../jobs/index.ts';
import { clientExcluded, isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlocked } from '../lib/gender-rule.ts';
import { undoable } from '../lib/auto-schedule.ts';
import { createDraftWeek, editableWeek, findWeek, publishWeek, topUpWeek, type WeekRow } from '../lib/auto-sessions.ts';
import { repeatColumns } from '../lib/repeat.ts';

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

const toSession = (r: DraftSessionRow, warnings: DraftWarning[]): DraftSession => ({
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
export async function loadWeek(q: DbClient, config: Config, weekStart: string): Promise<{ week: WeekRow | null; payload: DraftWeek }> {
  const week = await findWeek(q, weekStart);
  if (!week) return { week, payload: { weekStart, week: null, sessions: [] } };
  const rows = await loadDraftRows(q, config.timeZone, week.id);
  // Published ones are real sessions now (in Clockify, and in the checks of the others).
  const warnings = await checkDrafts(
    q,
    config.clockify.workspaceIds,
    config.timeZone,
    rows.filter((r) => r.clockify_entry_id === null).map(draftToCheckRow),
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
      undo: await undoable(q, week.id),
      sessions: rows.map((r) => toSession(r, warnings.get(r.id) ?? [])),
    },
  };
}

/** The one person asked for must be in this clinic. */
export async function checkDraftPerson(tx: DbClient, workspaceIds: readonly string[], person: DraftPerson | undefined) {
  if (!person) return;
  const { rowCount } = await tx.query(`SELECT 1 FROM ${person.kind === 'client' ? 'clients' : 'staff'} WHERE id = $1 AND workspace_id = ANY($2::text[]) AND deleted_at IS NULL`, [person.id, workspaceIds]);
  if (!rowCount) throw new HttpError(404, 'person_not_found', 'This person is no longer in VitalHIS. Reload the page.');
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

  const checkPerson = (tx: DbClient, person: DraftPerson | undefined) => checkDraftPerson(tx, ws, person);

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
   * start, for example from a weekly series) is left out and counted as linked. One in the client's
   * time off is added and shows as cancelled (or left out, with that setting off).
   */
  app.post('/api/schedule/weeks', { preHandler: plan }, async (req, reply) => {
    const input = draftWeekCreateSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      await checkPerson(tx, input.person);
      const made = await createDraftWeek(tx, config, input, auditContext(req));
      const { payload } = await loadWeek(tx, config, input.weekStart);
      return { ...payload, linked: made.linked, away: made.away, clientAway: made.clientAway, holiday: made.holiday, closed: made.closed, oneOff: made.oneOff, offWeek: made.offWeek, givenBack: made.givenBack };
    });
    return reply.code(201).send(result);
  });

  /**
   * Add the recurring sessions a week doesn't have yet, for one person or everyone: how a draft started
   * for one person grows. For one person, the ones removed from the week are added again too. For everyone
   * they stay removed and are counted, so one click doesn't undo what was taken off for the whole clinic.
   */
  app.post('/api/schedule/weeks/:weekStart/fill', { preHandler: plan }, async (req) => {
    const { weekStart } = weekParams.parse(req.params);
    const { person } = draftScopeOfPeopleSchema.parse(req.body ?? {});
    return withTransaction(db, async (tx) => {
      const week = await editableWeek(tx, weekStart);
      await checkPerson(tx, person);
      const { created, linked, away, clientAway, holiday, closed, removed } = await topUpWeek(tx, config, { id: week.id, weekStart }, auditContext(req), null, { person, restoreRemoved: !!person });
      return { ...(await loadWeek(tx, config, weekStart)).payload, added: created, linked, away, clientAway, holiday, closed, removed };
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
  async function findStanding(tx: DbClient, draft: DraftRow): Promise<{ id: string; starts_on: string; ends_on: string | null; first: string; every_weeks: RepeatWeeks; anchor_week: string | null }> {
    if (!draft.standing_session_id) throw new HttpError(400, 'not_standing', 'This session wasn’t made from a recurring session, so it can only change for this week.');
    const { rows } = await tx.query<{ id: string; starts_on: string; ends_on: string | null; weekday: number; every_weeks: RepeatWeeks; anchor_week: string | null }>(
      `SELECT id, ${repeatColumns('standing_sessions')}, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, weekday
         FROM standing_sessions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [draft.standing_session_id],
    );
    const r = rows[0];
    if (!r) throw new HttpError(400, 'not_standing', 'Its recurring session has been removed, so it can only change for this week.');
    return { ...r, first: nextRepeat(repeatsOf(r), r.weekday, r.starts_on) };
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
            `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, room, starts_on, ends_on, created_by, updated_by, every_weeks, anchor_week)
             VALUES ($1, $2, $3, $4, $5::time, $6, $7, $8, $9, $10, $11, $11, $12, $13) RETURNING id`,
            [before.client_id, ...values, from, standing.ends_on && standing.ends_on >= from ? standing.ends_on : null, req.auth!.user.id, standing.every_weeks, standing.anchor_week],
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
