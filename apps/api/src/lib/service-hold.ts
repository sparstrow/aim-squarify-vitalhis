import type { FastifyRequest } from 'fastify';
import { RESUME_REMINDER_DAYS } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { clinicToday } from './clinic-time.ts';
import { HttpError } from './errors.ts';

/**
 * Pausing or ending one service of a client (PHI: callers check clients.edit). A held service is left
 * out of new drafts until someone confirms with the family and resumes it; the reminder
 * (processResumeReminders, RESUME_REMINDER_DAYS before the return date) asks them to. Audit holds ids
 * and flags only.
 */

const DAY = 86_400_000;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Close the open reminder for a service with how it ended. */
async function closeReminder(tx: DbClient, clientId: string, serviceId: string, resolution: 'resumed' | 'rescheduled' | 'gone', userId: string | null) {
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE notifications SET resolved_at = now(), resolution = $3, resolved_by = $4
      WHERE kind = 'service_resume' AND subject_type = 'client' AND subject_id = $1 AND service_id = $2 AND resolved_at IS NULL
      RETURNING id`,
    [clientId, serviceId, resolution, userId],
  );
  return rows[0]?.id ?? null;
}

/** A held service no longer on the client closes its reminder. */
export const closeReminders = async (tx: DbClient, clientId: string, serviceIds: string[]) => {
  await tx.query(
    `UPDATE notifications SET resolved_at = now(), resolution = 'gone'
      WHERE kind = 'service_resume' AND subject_type = 'client' AND subject_id = $1 AND service_id = ANY($2::uuid[]) AND resolved_at IS NULL`,
    [clientId, serviceIds],
  );
};

async function lock(tx: DbClient, clientId: string, serviceId: string) {
  const { rows } = await tx.query<{ on_hold: boolean; hold_until: string | null; ended_on: string | null }>(
    `SELECT on_hold, to_char(hold_until, 'YYYY-MM-DD') AS hold_until, to_char(ended_on, 'YYYY-MM-DD') AS ended_on
       FROM client_services WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [clientId, serviceId],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'This service is no longer on the client. Reload the page.');
  return rows[0];
}

/** Pause a service, or change the return date of one already paused. Raises the reminder right away when the date is within the window. */
export async function holdService(tx: DbClient, req: FastifyRequest, timeZone: string, clientId: string, serviceId: string, until: string | null): Promise<void> {
  const today = clinicToday(timeZone);
  if (until && (Number.isNaN(Date.parse(until)) || until < today)) throw new HttpError(400, 'bad_date', 'Pick a return date from today on.');
  const cur = await lock(tx, clientId, serviceId);
  if (cur.on_hold && cur.hold_until === until) return;
  await tx.query(
    `UPDATE client_services SET on_hold = true, hold_until = $3::date, hold_reminded = false, ended_on = NULL WHERE client_id = $1 AND service_id = $2`,
    [clientId, serviceId, until],
  );
  // A new date makes the earlier reminder out of date.
  const closed = await closeReminder(tx, clientId, serviceId, 'rescheduled', req.auth!.user.id);
  await writeAudit(tx, {
    ...auditContext(req),
    action: 'client.service_held',
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata: { serviceId, hasReturnDate: !!until, changedDate: cur.on_hold, notificationId: closed },
  });
  await processResumeReminders(tx, { timeZone, workspaceIds: null, clientId, actorUserId: req.auth!.user.id });
}

/** Confirmed with the family: the service is back. */
export async function resumeService(tx: DbClient, req: FastifyRequest, clientId: string, serviceId: string): Promise<void> {
  const cur = await lock(tx, clientId, serviceId);
  if (!cur.on_hold) return;
  await tx.query(`UPDATE client_services SET on_hold = false, hold_until = NULL, hold_reminded = false WHERE client_id = $1 AND service_id = $2`, [clientId, serviceId]);
  const closed = await closeReminder(tx, clientId, serviceId, 'resumed', req.auth!.user.id);
  await writeAudit(tx, {
    ...auditContext(req),
    action: 'client.service_resumed',
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata: { serviceId, notificationId: closed },
  });
}

/** End a service on a day (null brings it back). Ending clears a hold. */
export async function endService(tx: DbClient, req: FastifyRequest, clientId: string, serviceId: string, endedOn: string | null): Promise<void> {
  if (endedOn && Number.isNaN(Date.parse(endedOn))) throw new HttpError(400, 'bad_date', 'Pick a valid last day.');
  const cur = await lock(tx, clientId, serviceId);
  if (cur.ended_on === endedOn) return;
  await tx.query(
    `UPDATE client_services SET ended_on = $3::date, on_hold = false, hold_until = NULL, hold_reminded = false WHERE client_id = $1 AND service_id = $2`,
    [clientId, serviceId, endedOn],
  );
  const closed = await closeReminder(tx, clientId, serviceId, 'gone', req.auth!.user.id);
  await writeAudit(tx, {
    ...auditContext(req),
    action: 'client.service_ended',
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata: { serviceId, ended: !!endedOn, wasHeld: cur.on_hold, notificationId: closed },
  });
}

/**
 * Held services due back within RESUME_REMINDER_DAYS get one notification ("confirm they're ready to
 * resume"), once per hold (hold_reminded). Run by the daily job and when a hold is saved.
 */
export async function processResumeReminders(
  q: DbClient,
  opts: { timeZone: string; workspaceIds: string[] | null; clientId?: string; actorUserId?: string | null },
): Promise<number> {
  const until = addDays(clinicToday(opts.timeZone), RESUME_REMINDER_DAYS);
  const { rows } = await q.query<{ client_id: string; service_id: string; workspace_id: string; hold_until: string }>(
    `SELECT cs.client_id, cs.service_id, c.workspace_id, to_char(cs.hold_until, 'YYYY-MM-DD') AS hold_until
       FROM client_services cs JOIN clients c ON c.id = cs.client_id
      WHERE cs.on_hold AND cs.hold_until IS NOT NULL AND cs.hold_until <= $1::date AND NOT cs.hold_reminded
        AND cs.deleted_at IS NULL AND c.deleted_at IS NULL
        AND ($2::text[] IS NULL OR c.workspace_id = ANY($2::text[])) AND ($3::uuid IS NULL OR cs.client_id = $3)
      ORDER BY cs.hold_until, cs.client_id, cs.service_id
      FOR UPDATE OF cs`,
    [until, opts.workspaceIds, opts.clientId ?? null],
  );
  for (const r of rows) {
    await q.query(`UPDATE client_services SET hold_reminded = true WHERE client_id = $1 AND service_id = $2`, [r.client_id, r.service_id]);
    await q.query(
      `INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, service_id, details) VALUES ($1, 'service_resume', 'client', $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [r.workspace_id, r.client_id, r.service_id, JSON.stringify({ resumeOn: r.hold_until })],
    );
    await writeAudit(q, {
      actorUserId: opts.actorUserId ?? null,
      action: 'client.resume_reminder',
      outcome: 'success',
      entityType: 'clients',
      entityId: r.client_id,
      metadata: { serviceId: r.service_id },
    });
  }
  return rows.length;
}
