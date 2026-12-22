import type { FastifyRequest } from 'fastify';
import { BULK_EDIT_MAX, type NameRules, type ServicePlans, type StatusBilling } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { clinicToday } from './clinic-time.ts';
import { cancelledSql, loadClinicSettings } from './clinic-settings.ts';
import { HttpError } from './errors.ts';

/**
 * Pausing or ending one service of a client (PHI: callers check clients.edit). A held service is left
 * out of new drafts until someone confirms with the family and resumes it; the reminder
 * (processResumeReminders, the setting `resumeReminderDays` before the return date) asks them to. Audit holds ids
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
export async function holdService(tx: DbClient, req: FastifyRequest, timeZone: string, clientId: string, serviceId: string, until: string | null, opts: { cleanup?: boolean } = {}): Promise<void> {
  const today = clinicToday(timeZone);
  if (until && (Number.isNaN(Date.parse(until)) || until < today)) throw new HttpError(400, 'bad_date', 'Pick a return date from today on.');
  const cur = await lock(tx, clientId, serviceId);
  const draftsRemoved = opts.cleanup ? await removeDrafts(tx, req, timeZone, clientId, serviceId, null, until) : null;
  if (cur.on_hold && cur.hold_until === until) {
    if (draftsRemoved) await writeAudit(tx, { ...auditContext(req), action: 'client.service_held', outcome: 'success', entityType: 'clients', entityId: clientId, metadata: { serviceId, hasReturnDate: !!until, changedDate: false, notificationId: null, draftsRemoved } });
    return;
  }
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
    metadata: { serviceId, hasReturnDate: !!until, changedDate: cur.on_hold, notificationId: closed, ...(draftsRemoved !== null ? { draftsRemoved } : {}) },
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

/**
 * The window a pause or an end covers. Ending: sessions after the last day. Pausing: from today up to
 * (not including) the return day, or everything ahead when there is no return day.
 */
export type PlanWindow = { kind: 'end'; endedOn: string } | { kind: 'hold'; until: string | null };

export interface PlansAccess {
  canPlan: boolean;
  canDeleteBooked: boolean;
  /** May change statuses, and the Session Status field is set up in Clockify. */
  canCancelBooked: boolean;
}

/**
 * What is still planned for this client's service in the window: standing sessions that carry on
 * (ending only), sessions in unpublished drafts, and sessions already booked in Clockify that haven't
 * happened yet, split by the notice hours (a client cancelling inside them is late). Counts only; ids
 * of booked sessions go to someone who may cancel or delete them.
 */
export async function previewServicePlans(
  q: DbClient,
  timeZone: string,
  rules: StatusBilling,
  nameRules: NameRules,
  clientId: string,
  serviceId: string,
  win: PlanWindow,
  access: PlansAccess,
): Promise<ServicePlans> {
  const today = clinicToday(timeZone);
  const after = win.kind === 'end' ? win.endedOn : null; // sessions on days after this
  const before = win.kind === 'hold' ? win.until : null; // sessions on days before this
  const standing =
    access.canPlan && win.kind === 'end'
      ? (await q.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM standing_sessions WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL AND (ends_on IS NULL OR ends_on > $3::date)`,
          [clientId, serviceId, win.endedOn],
        )).rows[0]!.n
      : 0;
  const drafts = access.canPlan
    ? (await q.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id
          WHERE d.client_id = $1 AND d.service_id = $2 AND d.deleted_at IS NULL AND w.deleted_at IS NULL AND w.status <> 'published'
            AND d.clockify_entry_id IS NULL AND d.on_date >= $5::date AND ($3::date IS NULL OR d.on_date > $3::date) AND ($4::date IS NULL OR d.on_date < $4::date)`,
        [clientId, serviceId, after, before, today],
      )).rows[0]!.n
    : 0;
  // Booked sessions: in the window, and not in the past.
  const booked = await q.query<{ id: string; late: boolean }>(
    `SELECT e.id, e.start_at < now() + make_interval(hours => $5::int) AS late
       FROM clockify_time_entries e
       JOIN clients c ON c.id = $1 JOIN services sv ON sv.id = $2
      WHERE e.deleted_in_source_at IS NULL AND e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id
        AND e.task_name = sv.name AND NOT ${cancelledSql('e', nameRules)}
        AND e.start_at >= greatest(now(), CASE WHEN $3::date IS NULL THEN now() ELSE (($3::date + 1)::timestamp AT TIME ZONE $6) END)
        AND ($4::date IS NULL OR e.start_at < ($4::date::timestamp AT TIME ZONE $6))
      ORDER BY e.start_at, e.id`,
    [clientId, serviceId, after, before, rules.noticeHours, timeZone],
  );
  const mayAct = access.canDeleteBooked || access.canCancelBooked;
  const ids = booked.rows.slice(0, BULK_EDIT_MAX);
  return {
    standing,
    drafts,
    booked: booked.rows.length,
    bookedLate: booked.rows.filter((r) => r.late).length,
    bookedIds: mayAct ? ids.map((r) => r.id) : [],
    lateIds: mayAct ? ids.filter((r) => r.late).map((r) => r.id) : [],
    canPlan: access.canPlan,
    canDeleteBooked: access.canDeleteBooked,
    canCancelBooked: access.canCancelBooked,
    noticeHours: rules.noticeHours,
    statuses: { onTime: rules.clientCancelStatus, late: rules.clientLateStatus },
  };
}

/** Remove the unpublished draft sessions of a service that fall in a window (days after `after`, before `before`). */
async function removeDrafts(tx: DbClient, req: FastifyRequest, timeZone: string, clientId: string, serviceId: string, after: string | null, before: string | null): Promise<number> {
  const { rowCount } = await tx.query(
    `UPDATE draft_sessions d SET deleted_at = now(), updated_by = $6
       FROM schedule_weeks w
      WHERE w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published' AND d.clockify_entry_id IS NULL
        AND d.client_id = $1 AND d.service_id = $2 AND d.deleted_at IS NULL
        AND d.on_date >= $5::date AND ($3::date IS NULL OR d.on_date > $3::date) AND ($4::date IS NULL OR d.on_date < $4::date)`,
    [clientId, serviceId, after, before, clinicToday(timeZone), req.auth!.user.id],
  );
  return rowCount ?? 0;
}

/** Stop the standing sessions of a service after `endedOn` and remove its unpublished draft sessions after it. */
async function cleanUp(tx: DbClient, req: FastifyRequest, timeZone: string, clientId: string, serviceId: string, endedOn: string) {
  const userId = req.auth!.user.id;
  const removed = await tx.query<{ id: string }>(
    `UPDATE standing_sessions SET deleted_at = now(), updated_by = $4
      WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL AND starts_on > $3::date RETURNING id`,
    [clientId, serviceId, endedOn, userId],
  );
  const ended = await tx.query<{ id: string }>(
    `UPDATE standing_sessions SET ends_on = $3::date, updated_by = $4
      WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL AND starts_on <= $3::date AND (ends_on IS NULL OR ends_on > $3::date) RETURNING id`,
    [clientId, serviceId, endedOn, userId],
  );
  const draftsRemoved = await removeDrafts(tx, req, timeZone, clientId, serviceId, endedOn, null);
  return { standingRemoved: removed.rowCount ?? 0, standingEnded: ended.rowCount ?? 0, draftsRemoved };
}

/** End a service on a day (null brings it back). Ending clears a hold. `cleanup` also ends its standing sessions and removes its draft sessions after that day. */
export async function endService(
  tx: DbClient,
  req: FastifyRequest,
  timeZone: string,
  clientId: string,
  serviceId: string,
  endedOn: string | null,
  opts: { cleanup?: boolean } = {},
): Promise<void> {
  if (endedOn && Number.isNaN(Date.parse(endedOn))) throw new HttpError(400, 'bad_date', 'Pick a valid last day.');
  const cur = await lock(tx, clientId, serviceId);
  const cleaned = endedOn && opts.cleanup ? await cleanUp(tx, req, timeZone, clientId, serviceId, endedOn) : null;
  if (cur.ended_on === endedOn) {
    if (cleaned) await auditCleanup(tx, req, clientId, serviceId, cleaned);
    return;
  }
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
    metadata: { serviceId, ended: !!endedOn, wasHeld: cur.on_hold, notificationId: closed, ...(cleaned ?? {}) },
  });
}

const auditCleanup = (tx: DbClient, req: FastifyRequest, clientId: string, serviceId: string, cleaned: object) =>
  writeAudit(tx, { ...auditContext(req), action: 'client.service_ended', outcome: 'success', entityType: 'clients', entityId: clientId, metadata: { serviceId, ended: true, wasHeld: false, notificationId: null, ...cleaned } });

/**
 * Held services due back within the setting `resumeReminderDays` get one notification ("confirm they're ready to
 * resume"), once per hold (hold_reminded). Run by the daily job and when a hold is saved.
 */
export async function processResumeReminders(
  q: DbClient,
  opts: { timeZone: string; workspaceIds: string[] | null; clientId?: string; actorUserId?: string | null },
): Promise<number> {
  const until = addDays(clinicToday(opts.timeZone), (await loadClinicSettings(q)).resumeReminderDays);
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

export interface ServiceHoldInfo {
  onHold: boolean;
  until: string | null;
  endedOn: string | null;
}

/**
 * Which of these client services are on hold or ended, keyed "clientId|serviceId". For the session
 * checks: a session for a held service, or after an ended one, gets a warning.
 */
export async function loadServiceHolds(q: DbClient, rows: readonly { clientId: string; serviceId?: string | null }[]): Promise<Map<string, ServiceHoldInfo>> {
  const clients = [...new Set(rows.filter((r) => r.serviceId).map((r) => r.clientId))];
  const out = new Map<string, ServiceHoldInfo>();
  if (!clients.length) return out;
  const { rows: found } = await q.query<{ client_id: string; service_id: string; on_hold: boolean; hold_until: string | null; ended_on: string | null }>(
    `SELECT client_id, service_id, on_hold, to_char(hold_until, 'YYYY-MM-DD') AS hold_until, to_char(ended_on, 'YYYY-MM-DD') AS ended_on
       FROM client_services WHERE client_id = ANY($1::uuid[]) AND deleted_at IS NULL AND (on_hold OR ended_on IS NOT NULL)`,
    [clients],
  );
  for (const r of found) out.set(`${r.client_id}|${r.service_id}`, { onHold: r.on_hold, until: r.hold_until, endedOn: r.ended_on });
  return out;
}

/**
 * For the booking forms: is the client's service (the Clockify project and the service's name) on
 * hold, or is each of these days after it ended? Answers per day; null = fine, or not one of ours.
 */
export async function serviceHoldAtDates(
  q: DbClient,
  workspaceId: string,
  projectId: string | null | undefined,
  serviceName: string | null | undefined,
  dates: readonly string[],
): Promise<(ServiceHoldCheck | null)[]> {
  if (!projectId || !serviceName || !dates.length) return dates.map(() => null);
  const { rows } = await q.query<{ on_hold: boolean; hold_until: string | null; ended_on: string | null }>(
    `SELECT cs.on_hold, to_char(cs.hold_until, 'YYYY-MM-DD') AS hold_until, to_char(cs.ended_on, 'YYYY-MM-DD') AS ended_on
       FROM client_services cs
       JOIN clients c ON c.id = cs.client_id AND c.deleted_at IS NULL
       JOIN services sv ON sv.id = cs.service_id
      WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND sv.workspace_id = $1 AND sv.name = $3 AND cs.deleted_at IS NULL`,
    [workspaceId, projectId, serviceName],
  );
  const r = rows[0];
  return dates.map((d) => {
    if (r?.on_hold) return { kind: 'service_held', until: r.hold_until };
    if (r?.ended_on && d > r.ended_on) return { kind: 'service_ended', endedOn: r.ended_on };
    return null;
  });
}

export type ServiceHoldCheck = { kind: 'service_held'; until: string | null } | { kind: 'service_ended'; endedOn: string };
