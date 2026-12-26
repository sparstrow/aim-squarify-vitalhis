import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  clientGoalInputSchema,
  clientOffPreviewSchema,
  clientTimeOffInputSchema,
  weekGoalsQuerySchema,
  type ClientGoalInput,
  type ClientOffPlan,
  type WeekGoalsResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { clientOffPlan } from '../lib/client-off-sessions.ts';
import { HttpError } from '../lib/errors.ts';
import { GOAL_SELECT, clientTakes, findClient as findClientIn, loadSchedule as loadScheduleOf, toGoal, type GoalRow } from '../lib/agreed-schedule.ts';

/**
 * Scheduling assistant step 2: clients' agreed schedules (weekly goals per service). Ours only,
 * never sent to Clockify. PHI: `schedule.plan` on every route, every read and write audited with
 * ids and counts only (never the note).
 */

const idParams = z.object({ id: z.string().uuid() });
const goalParams = z.object({ id: z.string().uuid(), goalId: z.string().uuid() });
const timeOffParams = z.object({ id: z.string().uuid(), timeOffId: z.string().uuid() });

/** Days from a to b, both counted. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;

/** The day before a YYYY-MM-DD date. */
function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function clientGoalRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const findClient = (q: DbClient, id: string, lock = false) => findClientIn(q, config, id, lock);
  const loadSchedule = async (q: DbClient, clientId: string) => loadScheduleOf(q, config, await findClient(q, clientId));

  /** Live goals of the client for the service whose dates overlap [startsOn, endsOn], other than `except`. */
  async function overlapping(tx: DbClient, clientId: string, g: ClientGoalInput & { endsOn: string | null }, except: string | null) {
    const { rows } = await tx.query<{ id: string; starts_on: string; ends_on: string | null }>(
      `SELECT id, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on
         FROM client_goals
        WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL AND ($5::uuid IS NULL OR id <> $5)
          AND starts_on <= coalesce($4::date, 'infinity'::date) AND coalesce(ends_on, 'infinity'::date) >= $3::date`,
      [clientId, g.serviceId, g.startsOn, g.endsOn, except],
    );
    return rows;
  }

  const audit = (
    req: FastifyRequest,
    tx: DbClient,
    action: 'client.goal_created' | 'client.goal_updated' | 'client.goal_deleted' | 'client.time_off_created' | 'client.time_off_updated' | 'client.time_off_deleted' | 'client.time_off_checked',
    clientId: string, metadata: Record<string, unknown>) =>
    writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'clients', entityId: clientId, metadata });

  app.get('/api/clients/:id/agreed-schedule', { preHandler: plan }, async (req) => {
    const { id } = idParams.parse(req.params);
    const schedule = await loadSchedule(db, id);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'client.goals_viewed',
      outcome: 'success',
      entityType: 'clients',
      entityId: id,
      metadata: { goals: schedule.goals.length, standingSessions: schedule.standing.length, timeOff: schedule.timeOff.length },
    });
    return schedule;
  });

  /**
   * Add a goal. The service must be one the client takes. If the client's current goal for the
   * service started earlier and runs into the new one (ongoing, or ending inside it), it is ended the
   * day before: that is how a renewal changes the agreement from a date. Any other overlap is refused.
   */
  app.post('/api/clients/:id/goals', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const input = clientGoalInputSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      await findClient(tx, id, true);
      if (!(await clientTakes(tx, id, input.serviceId))) throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');

      const clash = await overlapping(tx, id, input, null);
      const replaceable = (c: (typeof clash)[number]) =>
        c.starts_on < input.startsOn && (input.endsOn === null || (c.ends_on !== null && c.ends_on <= input.endsOn));
      if (clash.some((c) => !replaceable(c))) {
        throw new HttpError(409, 'goal_overlap', 'This service already has a goal on those dates. Change or end that one first.');
      }
      for (const c of clash) {
        await tx.query(`UPDATE client_goals SET ends_on = $2, updated_by = $3 WHERE id = $1`, [c.id, dayBefore(input.startsOn), req.auth!.user.id]);
        await audit(req, tx, 'client.goal_updated', id, { goalId: c.id, changed: ['endsOn'], replacedBy: 'new_goal' });
      }
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on, ends_on, note, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
        [id, input.serviceId, input.unit, input.amount, input.sessionMinutes, input.startsOn, input.endsOn, input.note, req.auth!.user.id],
      );
      await audit(req, tx, 'client.goal_created', id, { goalId: rows[0]!.id, serviceId: input.serviceId, ended: clash.length });
      return loadSchedule(tx, id);
    });
    return reply.code(201).send(result);
  });

  /** Change a goal. A service no longer taken may stay on the goal it was on; overlaps are refused. */
  app.put('/api/clients/:id/goals/:goalId', { preHandler: plan }, async (req) => {
    const { id, goalId } = goalParams.parse(req.params);
    const input = clientGoalInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await findClient(tx, id, true);
      const { rows } = await tx.query<GoalRow>(`${GOAL_SELECT} WHERE g.id = $1 AND g.client_id = $2 AND g.deleted_at IS NULL`, [goalId, id]);
      const before = rows[0];
      if (!before) throw new HttpError(404, 'not_found', 'This goal no longer exists. Reload the page.');
      if (input.serviceId !== before.service_id) {
        if (!(await clientTakes(tx, id, input.serviceId))) throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');
      }
      if ((await overlapping(tx, id, input, goalId)).length) {
        throw new HttpError(409, 'goal_overlap', 'This service already has a goal on those dates. Change or end that one first.');
      }
      const old = toGoal(before);
      const changed = (
        [
          ['service', old.serviceId !== input.serviceId],
          ['unit', old.unit !== input.unit],
          ['amount', old.amount !== input.amount],
          ['sessionMinutes', old.sessionMinutes !== input.sessionMinutes],
          ['startsOn', old.startsOn !== input.startsOn],
          ['endsOn', old.endsOn !== input.endsOn],
          ['note', old.note !== input.note],
        ] as const
      )
        .filter(([, c]) => c)
        .map(([k]) => k);
      if (changed.length) {
        await tx.query(
          `UPDATE client_goals SET service_id = $2, unit = $3, amount = $4, session_minutes = $5, starts_on = $6, ends_on = $7, note = $8, updated_by = $9
            WHERE id = $1`,
          [goalId, input.serviceId, input.unit, input.amount, input.sessionMinutes, input.startsOn, input.endsOn, input.note, req.auth!.user.id],
        );
        await audit(req, tx, 'client.goal_updated', id, { goalId, changed });
      }
      return loadSchedule(tx, id);
    });
  });

  /** Remove a goal entered by mistake (soft delete). To stop one from a date, set its end date instead. */
  app.delete('/api/clients/:id/goals/:goalId', { preHandler: plan }, async (req) => {
    const { id, goalId } = goalParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      await findClient(tx, id, true);
      const { rowCount } = await tx.query(
        `UPDATE client_goals SET deleted_at = now(), updated_by = $3 WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [goalId, id, req.auth!.user.id],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This goal no longer exists. Reload the page.');
      await audit(req, tx, 'client.goal_deleted', id, { goalId });
      return loadSchedule(tx, id);
    });
  });

  // ─── Client time off: days (or part of one day) the client is away ───

  /** Before saving: the sessions booked then, to cancel them for the client (or put them back). Saves nothing. */
  app.post('/api/clients/:id/time-off/preview', { preHandler: plan }, async (req): Promise<ClientOffPlan> => {
    const { id } = idParams.parse(req.params);
    const change = clientOffPreviewSchema.parse(req.body);
    const found = await clientOffPlan(db, config.timeZone, await findClient(db, id), change);
    await audit(req, db, 'client.time_off_checked', id, { onTime: found.onTime.length, late: found.late.length, restore: found.restore.length, drafts: found.drafts });
    return found;
  });

  /** Add time off. Returns the refreshed agreed schedule. */
  app.post('/api/clients/:id/time-off', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const t = clientTimeOffInputSchema.parse(req.body);
    const result = await withTransaction(db, async (tx) => {
      await findClient(tx, id, true);
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO client_time_off (client_id, starts_on, ends_on, start_time, end_time, reason, note, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id`,
        [id, t.startsOn, t.endsOn, t.start, t.end, t.reason, t.note, req.auth!.user.id],
      );
      await audit(req, tx, 'client.time_off_created', id, { timeOffId: rows[0]!.id, days: daysBetween(t.startsOn, t.endsOn), partDay: t.start !== null });
      return loadSchedule(tx, id);
    });
    return reply.code(201).send(result);
  });

  app.put('/api/clients/:id/time-off/:timeOffId', { preHandler: plan }, async (req) => {
    const { id, timeOffId } = timeOffParams.parse(req.params);
    const t = clientTimeOffInputSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      await findClient(tx, id, true);
      const { rows } = await tx.query<{ starts_on: string; ends_on: string; start: string | null; end: string | null; reason: string; note: string | null }>(
        `SELECT to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
                left(start_time::text, 5) AS start, CASE WHEN end_time = '24:00' THEN '24:00' ELSE left(end_time::text, 5) END AS end, reason, note
           FROM client_time_off WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [timeOffId, id],
      );
      const b = rows[0];
      if (!b) throw new HttpError(404, 'not_found', 'This time off no longer exists. Reload the page.');
      const changed = (
        [
          ['startsOn', b.starts_on !== t.startsOn],
          ['endsOn', b.ends_on !== t.endsOn],
          ['times', b.start !== t.start || b.end !== t.end],
          ['reason', b.reason !== t.reason],
          ['note', b.note !== t.note],
        ] as const
      )
        .filter(([, c]) => c)
        .map(([k]) => k);
      if (changed.length) {
        await tx.query(
          `UPDATE client_time_off SET starts_on = $2, ends_on = $3, start_time = $4, end_time = $5, reason = $6, note = $7, updated_by = $8 WHERE id = $1`,
          [timeOffId, t.startsOn, t.endsOn, t.start, t.end, t.reason, t.note, req.auth!.user.id],
        );
        await audit(req, tx, 'client.time_off_updated', id, { timeOffId, changed });
      }
      return loadSchedule(tx, id);
    });
  });

  /** Remove time off (soft delete). */
  app.delete('/api/clients/:id/time-off/:timeOffId', { preHandler: plan }, async (req) => {
    const { id, timeOffId } = timeOffParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      await findClient(tx, id, true);
      const { rowCount } = await tx.query(
        `UPDATE client_time_off SET deleted_at = now(), updated_by = $3 WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
        [timeOffId, id, req.auth!.user.id],
      );
      if (!rowCount) throw new HttpError(404, 'not_found', 'This time off no longer exists. Reload the page.');
      await audit(req, tx, 'client.time_off_deleted', id, { timeOffId });
      return loadSchedule(tx, id);
    });
  });

  /** Every client's goals in effect during one week (weekStart + 6 days), for the Client week view. */
  app.post('/api/schedule/goals/week', { preHandler: plan }, async (req): Promise<WeekGoalsResponse> => {
    const { weekStart } = weekGoalsQuerySchema.parse(req.body);
    const { rows } = await db.query<GoalRow>(
      `${GOAL_SELECT}
         JOIN clients c ON c.id = g.client_id AND c.deleted_at IS NULL AND c.workspace_id = ANY($2::text[])
        WHERE g.deleted_at IS NULL AND g.starts_on <= $1::date + 6 AND coalesce(g.ends_on, 'infinity'::date) >= $1::date
        ORDER BY g.client_id, lower(s.name), g.starts_on`,
      [weekStart, config.clockify.workspaceIds],
    );
    await writeAudit(db, {
      ...auditContext(req),
      action: 'schedule.week_goals_viewed',
      outcome: 'success',
      metadata: { weekStart, goals: rows.length, clients: new Set(rows.map((r) => r.client_id)).size },
    });
    return { goals: rows.map(toGoal) };
  });
}
