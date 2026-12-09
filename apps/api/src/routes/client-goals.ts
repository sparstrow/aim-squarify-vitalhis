import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  clientGoalInputSchema,
  weekGoalsQuerySchema,
  type AgreedSchedule,
  type ClientGoal,
  type ClientGoalInput,
  type WeekGoalsResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * Scheduling assistant step 2: clients' agreed schedules (weekly goals per service). Ours only,
 * never sent to Clockify. PHI: `schedule.plan` on every route, every read and write audited with
 * ids and counts only (never the note).
 */

const idParams = z.object({ id: z.string().uuid() });
const goalParams = z.object({ id: z.string().uuid(), goalId: z.string().uuid() });

interface GoalRow {
  id: string;
  client_id: string;
  service_id: string;
  service_name: string;
  unit: 'hours' | 'sessions';
  amount: string;
  session_minutes: number | null;
  starts_on: string;
  ends_on: string | null;
  note: string | null;
}

const GOAL_SELECT = `
  SELECT g.id, g.client_id, g.service_id, s.name AS service_name, g.unit, g.amount::text AS amount, g.session_minutes,
         to_char(g.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(g.ends_on, 'YYYY-MM-DD') AS ends_on, g.note
    FROM client_goals g
    JOIN services s ON s.id = g.service_id`;

const toGoal = (r: GoalRow): ClientGoal => ({
  id: r.id,
  clientId: r.client_id,
  serviceId: r.service_id,
  serviceName: r.service_name,
  unit: r.unit,
  amount: Number(r.amount),
  sessionMinutes: r.session_minutes,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  note: r.note,
});

/** The day before a YYYY-MM-DD date. */
function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export async function clientGoalRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');

  /** The client, if it exists in a configured workspace; locked when inside a transaction that asks. */
  async function findClient(q: DbClient, id: string, lock = false): Promise<{ id: string }> {
    const { rows } = await q.query<{ id: string }>(
      `SELECT id FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])${lock ? ' FOR UPDATE' : ''}`,
      [id, config.clockify.workspaceIds],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This client no longer exists. Reload the page.');
    return rows[0];
  }

  async function loadSchedule(q: DbClient, clientId: string): Promise<AgreedSchedule> {
    const [services, goals] = await Promise.all([
      q.query<{ id: string; name: string }>(
        `SELECT s.id, s.name FROM client_services cs JOIN services s ON s.id = cs.service_id
          WHERE cs.client_id = $1 AND cs.deleted_at IS NULL AND s.kind = 'client'
          ORDER BY lower(s.name)`,
        [clientId],
      ),
      q.query<GoalRow>(`${GOAL_SELECT} WHERE g.client_id = $1 AND g.deleted_at IS NULL ORDER BY lower(s.name), g.starts_on DESC`, [clientId]),
    ]);
    return { clientId, services: services.rows, goals: goals.rows.map(toGoal) };
  }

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

  const audit = (req: FastifyRequest, tx: DbClient, action: 'client.goal_created' | 'client.goal_updated' | 'client.goal_deleted', clientId: string, metadata: Record<string, unknown>) =>
    writeAudit(tx, { ...auditContext(req), action, outcome: 'success', entityType: 'clients', entityId: clientId, metadata });

  app.get('/api/clients/:id/agreed-schedule', { preHandler: plan }, async (req) => {
    const { id } = idParams.parse(req.params);
    await findClient(db, id);
    const schedule = await loadSchedule(db, id);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'client.goals_viewed',
      outcome: 'success',
      entityType: 'clients',
      entityId: id,
      metadata: { goals: schedule.goals.length },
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
      const taken = await tx.query(
        `SELECT 1 FROM client_services cs JOIN services s ON s.id = cs.service_id
          WHERE cs.client_id = $1 AND cs.service_id = $2 AND cs.deleted_at IS NULL AND s.kind = 'client'`,
        [id, input.serviceId],
      );
      if (!taken.rowCount) throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');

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
        const taken = await tx.query(
          `SELECT 1 FROM client_services cs JOIN services s ON s.id = cs.service_id
            WHERE cs.client_id = $1 AND cs.service_id = $2 AND cs.deleted_at IS NULL AND s.kind = 'client'`,
          [id, input.serviceId],
        );
        if (!taken.rowCount) throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');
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
