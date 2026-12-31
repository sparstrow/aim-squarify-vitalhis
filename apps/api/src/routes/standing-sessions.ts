import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { STANDING_WARNING_LABELS, isWarningNote, standingSessionInputSchema, type AgreedSchedule, type RepeatWeeks } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { clientTakes, findClient, loadSchedule, repeatsOf, type AgreedClient } from '../lib/agreed-schedule.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { repeatColumns } from '../lib/repeat.ts';
import { dropOffWeekDrafts } from '../lib/standing-scope.ts';
import { clientExcluded, isExcluded } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlocked } from '../lib/gender-rule.ts';

/**
 * Scheduling assistant step 3: each client's standing weekly sessions (how the agreed schedule is
 * normally booked). Ours only, never sent to Clockify. PHI: `schedule.plan` on every route; every
 * write audited with ids only. Reads come with the agreed schedule (GET /api/clients/:id/agreed-schedule).
 * Checks are warnings returned with the schedule; they never block a save.
 */

const idParams = z.object({ id: z.string().uuid() });
const rowParams = z.object({
  id: z.string().uuid(),
  standingId: z.string().uuid(),
});

/**
 * For the assistant's connector. `onlyIfClear`: refuse the save, in the same transaction, when the
 * session would have a warning. `preview`: do the save, undo it and answer `{ warnings }`.
 */
const saveQuery = z.object({ onlyIfClear: z.stringbool().default(false), preview: z.stringbool().default(false) });

function warningsOf(schedule: AgreedSchedule, standingId: string): string[] {
  const found = schedule.standing.find((s) => s.id === standingId)?.warnings.filter((w) => !isWarningNote(w)) ?? [];
  return [...new Set(found.map((w) => STANDING_WARNING_LABELS[w.kind]))];
}

type Input = z.output<typeof standingSessionInputSchema>;

interface Row {
  service_id: string;
  staff_id: string;
  weekday: number;
  start: string;
  minutes: number;
  location: string | null;
  room: string | null;
  starts_on: string;
  ends_on: string | null;
  every_weeks: RepeatWeeks;
  anchor_week: string | null;
}

const gone = () => new HttpError(404, 'not_found', 'This recurring session no longer exists. Reload the page.');
const values = (i: Input) => [i.serviceId, i.staffId, i.weekday, i.start, i.minutes, i.location, i.room, i.startsOn, i.endsOn, i.everyWeeks, i.anchorWeek];

/** A therapist in the client's workspace. An inactive one may stay on the row it was already on. */
async function checkStaff(tx: DbClient, client: AgreedClient, staffId: string, keep: string | null) {
  const { rows } = await tx.query<{ active: boolean }>(`SELECT active FROM staff WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`, [
    staffId,
    client.workspace_id,
  ]);
  if (!rows[0] || (!rows[0].active && staffId !== keep)) throw new HttpError(400, 'staff_not_found', 'Pick one of the listed therapists.');
  // Clients to avoid: a new pair is refused; one already saved may stay (it shows a warning).
  if (staffId !== keep && (await isExcluded(tx, staffId, client.id))) throw clientExcluded();
  if (staffId !== keep && (await isGenderBlocked(tx, staffId, client.id))) throw genderBlocked();
}

const audit = (
  req: FastifyRequest,
  tx: DbClient,
  action: 'client.standing_session_created' | 'client.standing_session_updated' | 'client.standing_session_deleted',
  clientId: string,
  metadata: Record<string, unknown>,
) =>
  writeAudit(tx, {
    ...auditContext(req),
    action,
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata,
  });

const FIELD_NAMES = {
  serviceId: 'service',
  staffId: 'staff',
  weekday: 'weekday',
  start: 'start',
  minutes: 'minutes',
  location: 'location',
  room: 'room',
  startsOn: 'startsOn',
  endsOn: 'endsOn',
  everyWeeks: 'everyWeeks',
  anchorWeek: 'weeksOn',
} as const;

/**
 * Change one standing session of a client (inside a transaction that locked the client). `next` gets
 * the saved values and returns the new ones. A service no longer taken, or an inactive therapist, may
 * stay as it was. Returns false when nothing differs.
 */
export async function updateStandingSession(
  tx: DbClient,
  req: FastifyRequest,
  client: AgreedClient,
  standingId: string,
  next: (before: Input) => Input,
  auditExtra: Record<string, unknown> = {},
): Promise<boolean> {
  const { rows } = await tx.query<Row>(
    `SELECT service_id, staff_id, weekday, left(start_time::text, 5) AS start, minutes, location, room,
            to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, ${repeatColumns('standing_sessions')}
       FROM standing_sessions WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [standingId, client.id],
  );
  const r = rows[0];
  if (!r) throw gone();
  const before: Input = {
    serviceId: r.service_id,
    staffId: r.staff_id,
    weekday: r.weekday,
    start: r.start,
    minutes: r.minutes,
    location: r.location,
    room: r.room,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    ...repeatsOf(r),
  };
  const input = next(before);
  if (input.serviceId !== before.serviceId && !(await clientTakes(tx, client.id, input.serviceId))) {
    throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');
  }
  await checkStaff(tx, client, input.staffId, before.staffId);
  const changed = (Object.keys(FIELD_NAMES) as (keyof typeof FIELD_NAMES)[]).filter((k) => before[k] !== input[k]).map((k) => FIELD_NAMES[k]);
  if (!changed.length) return false;
  await tx.query(
    `UPDATE standing_sessions SET service_id = $2, staff_id = $3, weekday = $4, start_time = $5::time, minutes = $6, location = $7, room = $8,
            starts_on = $9, ends_on = $10, every_weeks = $11, anchor_week = $12, updated_by = $13
      WHERE id = $1`,
    [standingId, ...values(input), req.auth!.user.id],
  );
  await audit(req, tx, 'client.standing_session_updated', client.id, { standingSessionId: standingId, changed, ...auditExtra });
  return true;
}

/** Add a standing session to a client (inside a transaction that locked the client). Refuses a service the client doesn't take and a therapist who can't be booked. */
export async function createStandingSession(tx: DbClient, req: FastifyRequest, client: AgreedClient, input: Input, auditExtra: Record<string, unknown> = {}): Promise<string> {
  if (!(await clientTakes(tx, client.id, input.serviceId))) throw new HttpError(400, 'service_not_taken', 'Pick one of the services this client takes.');
  await checkStaff(tx, client, input.staffId, null);
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, room, starts_on, ends_on, every_weeks, anchor_week, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5::time, $6, $7, $8, $9, $10, $11, $12, $13, $13) RETURNING id`,
    [client.id, ...values(input), req.auth!.user.id],
  );
  const id = rows[0]!.id;
  await audit(req, tx, 'client.standing_session_created', client.id, { standingSessionId: id, serviceId: input.serviceId, staffId: input.staffId, ...auditExtra });
  return id;
}

/** Soft-delete one standing session of a client (inside a transaction). */
export async function deleteStandingSession(tx: DbClient, req: FastifyRequest, clientId: string, standingId: string, auditExtra: Record<string, unknown> = {}) {
  const { rowCount } = await tx.query(
    `UPDATE standing_sessions SET deleted_at = now(), updated_by = $3 WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL`,
    [standingId, clientId, req.auth!.user.id],
  );
  if (!rowCount) throw gone();
  await audit(req, tx, 'client.standing_session_deleted', clientId, { standingSessionId: standingId, ...auditExtra });
}

export async function standingSessionRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');

  /** Saves with `save` (it returns the row's id) and answers the schedule, or for a preview only its warnings. */
  const saveOne = (req: FastifyRequest, clientId: string, save: (tx: DbClient, client: AgreedClient) => Promise<string>) => {
    const { onlyIfClear, preview } = saveQuery.parse(req.query);
    return withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, clientId, true);
      if (preview) await tx.query('SAVEPOINT before_save');
      const standingId = await save(tx, client);
      const schedule = await loadSchedule(tx, config, client);
      const warnings = warningsOf(schedule, standingId);
      if (preview) {
        await tx.query('ROLLBACK TO SAVEPOINT before_save');
        await writeAudit(tx, { ...auditContext(req), action: 'client.goals_viewed', outcome: 'success', entityType: 'clients', entityId: clientId, metadata: { preview: true, warnings: warnings.length } });
        return { warnings };
      }
      if (onlyIfClear && warnings.length) throw new HttpError(409, 'has_warnings', `Not saved. ${warnings.join('; ')}.`);
      return schedule;
    });
  };

  app.post('/api/clients/:id/standing-sessions', { preHandler: plan }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const input = standingSessionInputSchema.parse(req.body);
    return reply.code(201).send(await saveOne(req, id, (tx, client) => createStandingSession(tx, req, client, input)));
  });

  /** Change a standing session. A service no longer taken, or an inactive therapist, may stay as it was. */
  app.put('/api/clients/:id/standing-sessions/:standingId', { preHandler: plan }, async (req) => {
    const { id, standingId } = rowParams.parse(req.params);
    const input = standingSessionInputSchema.parse(req.body);
    const { dropOffWeeks } = z.object({ dropOffWeeks: z.stringbool().default(false) }).parse(req.query);
    return saveOne(req, id, async (tx, client) => {
      await updateStandingSession(tx, req, client, standingId, () => input);
      // Asked in the pop-up: its drafts in the weeks it's off now go.
      const draftsDropped = dropOffWeeks ? await dropOffWeekDrafts(tx, req.auth!.user.id, standingId, clinicToday(config.timeZone)) : 0;
      if (draftsDropped) await audit(req, tx, 'client.standing_session_updated', id, { standingSessionId: standingId, changed: [], draftsDropped });
      return standingId;
    });
  });

  /** Remove one entered by mistake (soft delete). To stop one from a date, set its end date instead. */
  app.delete('/api/clients/:id/standing-sessions/:standingId', { preHandler: plan }, async (req) => {
    const { id, standingId } = rowParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const client = await findClient(tx, config, id, true);
      await deleteStandingSession(tx, req, id, standingId);
      return loadSchedule(tx, config, client);
    });
  });
}
