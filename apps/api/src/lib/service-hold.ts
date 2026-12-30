import type { FastifyRequest } from 'fastify';
import { BULK_EDIT_MAX, pauseOn, pausesAhead, type NameRules, type ServicePause, type ServicePlans, type StatusBilling } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { clinicToday } from './clinic-time.ts';
import { cancelledSql, loadClinicSettings } from './clinic-settings.ts';
import { HttpError } from './errors.ts';

/**
 * Pausing or ending one service of a client (PHI: callers check clients.edit). Each pause is a row with its
 * dates (client_service_pauses), so the ones before are the history. A paused service is left out of new
 * drafts from its first day until someone confirms with the family and resumes it; the reminder
 * (processResumeReminders, the setting `resumeReminderDays` before the return date) asks them to. Audit holds
 * ids and flags only.
 */

/** SQL: a client's service is paused on a day. The arguments are SQL expressions. */
export const pausedSql = (client: string, service: string, day: string) =>
  `EXISTS (SELECT 1 FROM client_service_pauses p_ WHERE p_.client_id = ${client} AND p_.service_id = ${service} AND p_.deleted_at IS NULL
             AND p_.starts_on <= ${day} AND (p_.resumed_on IS NULL OR p_.resumed_on > ${day}))`;

/** SQL: no sessions of this service are made for the client on a day, because it's paused then or has ended. */
export const serviceOffSql = (client: string, service: string, day: string) =>
  `EXISTS (SELECT 1 FROM client_services h_ WHERE h_.client_id = ${client} AND h_.service_id = ${service} AND h_.deleted_at IS NULL
             AND (${day} > h_.ended_on OR ${pausedSql('h_.client_id', 'h_.service_id', day)}))`;

/** SQL for a JSON array of a client service's pauses (ServicePause), oldest first. */
export const pausesJson = (client: string, service: string) => `coalesce((
  SELECT json_agg(json_build_object(
           'id', p_.id, 'from', to_char(p_.starts_on, 'YYYY-MM-DD'), 'until', to_char(p_.expected_back, 'YYYY-MM-DD'),
           'resumedOn', to_char(p_.resumed_on, 'YYYY-MM-DD'), 'serviceEnded', p_.service_ended
         ) ORDER BY p_.starts_on)
    FROM client_service_pauses p_ WHERE p_.client_id = ${client} AND p_.service_id = ${service} AND p_.deleted_at IS NULL
), '[]'::json)`;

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

/** The service ended or was taken off the client: a pause going on stops today, and those ahead are taken off. */
async function closePauses(tx: DbClient, timeZone: string, clientId: string, serviceIds: string[], userId: string | null) {
  const today = clinicToday(timeZone);
  const { rowCount } = await tx.query(
    `UPDATE client_service_pauses SET updated_by = $4,
            deleted_at = CASE WHEN starts_on >= $3::date THEN now() END,
            resumed_on = CASE WHEN starts_on >= $3::date THEN resumed_on ELSE $3::date END,
            service_ended = starts_on < $3::date
      WHERE client_id = $1 AND service_id = ANY($2::uuid[]) AND deleted_at IS NULL AND (resumed_on IS NULL OR resumed_on > $3::date)`,
    [clientId, serviceIds, today, userId],
  );
  return !!rowCount;
}

/** Services no longer on the client: their pauses and reminders close. */
export async function servicesRemoved(tx: DbClient, timeZone: string, clientId: string, serviceIds: string[], userId: string | null) {
  await closePauses(tx, timeZone, clientId, serviceIds, userId);
  await tx.query(
    `UPDATE notifications SET resolved_at = now(), resolution = 'gone'
      WHERE kind = 'service_resume' AND subject_type = 'client' AND subject_id = $1 AND service_id = ANY($2::uuid[]) AND resolved_at IS NULL`,
    [clientId, serviceIds],
  );
}

async function lock(tx: DbClient, clientId: string, serviceId: string) {
  const { rows } = await tx.query<{ ended_on: string | null; pauses: ServicePause[] }>(
    `SELECT to_char(cs.ended_on, 'YYYY-MM-DD') AS ended_on, ${pausesJson('cs.client_id', 'cs.service_id')} AS pauses
       FROM client_services cs WHERE cs.client_id = $1 AND cs.service_id = $2 AND cs.deleted_at IS NULL FOR UPDATE OF cs`,
    [clientId, serviceId],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'This service is no longer on the client. Reload the page.');
  return rows[0];
}

const findPause = (pauses: ServicePause[], id: string) => {
  const pause = pauses.find((p) => p.id === id);
  if (!pause) throw new HttpError(404, 'not_found', 'This pause is no longer there. Reload the page.');
  return pause;
};

/**
 * Pause a service, or change the dates of a pause (`pauseId`), which opens it again until somebody confirms the
 * first day back. Raises the reminder right away when the return date is within the window.
 */
export async function pauseService(
  tx: DbClient,
  req: FastifyRequest,
  timeZone: string,
  clientId: string,
  serviceId: string,
  pauseId: string | null,
  { from, until }: { from: string; until: string | null },
  opts: { cleanup?: boolean; stoppedIds?: readonly string[] } = {},
): Promise<void> {
  const today = clinicToday(timeZone);
  const userId = req.auth!.user.id;
  if (until && until < today) throw new HttpError(400, 'bad_date', 'Pick a return date from today on.');
  if (until && until <= from) throw new HttpError(400, 'bad_date', 'Pick a return date after the pause starts.');
  const { pauses } = await lock(tx, clientId, serviceId);
  const cur = pauseId ? findPause(pauses, pauseId) : null;
  // It stays open until they're back, so nothing may come after it.
  if (pauses.some((p) => p.id !== pauseId && (p.resumedOn === null || p.resumedOn > from))) {
    throw new HttpError(409, 'pause_overlaps', 'This service has another pause at that time or later. Enter the first day back on the earlier pause first, or change the dates.');
  }
  const removedIds = opts.cleanup ? await removeDrafts(tx, req, timeZone, clientId, serviceId, addDays(from, -1), until) : null;
  const draftsRemoved = removedIds && removedIds.length;
  const stopped = opts.stoppedIds ?? [];
  const same = !!cur && cur.resumedOn === null && cur.from === from && cur.until === until;
  if (same && !draftsRemoved && !stopped.length) return;
  let closed: string | null = null;
  let id = pauseId;
  if (!same) {
    if (cur) {
      await tx.query(
        `UPDATE client_service_pauses SET starts_on = $2::date, expected_back = $3::date, resumed_on = NULL, service_ended = false, reminded = false, updated_by = $4 WHERE id = $1`,
        [cur.id, from, until, userId],
      );
    } else {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO client_service_pauses (client_id, service_id, starts_on, expected_back, created_by, updated_by) VALUES ($1, $2, $3::date, $4::date, $5, $5) RETURNING id`,
        [clientId, serviceId, from, until, userId],
      );
      id = rows[0]!.id;
    }
    await tx.query(`UPDATE client_services SET ended_on = NULL WHERE client_id = $1 AND service_id = $2 AND ended_on IS NOT NULL`, [clientId, serviceId]);
    // A new date makes the earlier reminder out of date.
    closed = await closeReminder(tx, clientId, serviceId, 'rescheduled', userId);
  }
  if (stopped.length || removedIds?.length) {
    await tx.query(
      `UPDATE client_service_pauses p SET stopped_draft_ids = p.stopped_draft_ids || $2::uuid[],
              stopped_entry_ids = p.stopped_entry_ids || ARRAY(
                SELECT e.id FROM clockify_time_entries e JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
                 WHERE e.id = ANY($3::uuid[]) AND c.id = p.client_id AND e.id <> ALL(p.stopped_entry_ids))
        WHERE p.id = $1`,
      [id, removedIds ?? [], stopped],
    );
  }
  await writeAudit(tx, {
    ...auditContext(req),
    action: 'client.service_held',
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata: { serviceId, pauseId: id, startsLater: from > today, hasReturnDate: !!until, changedDate: !!cur && !same, notificationId: closed, ...(draftsRemoved !== null ? { draftsRemoved } : {}) },
  });
  await processResumeReminders(tx, { timeZone, workspaceIds: null, clientId, actorUserId: userId });
}

/**
 * Confirmed with the family: the first day back (can be ahead, or a day that has passed). The day the pause
 * starts means it never happened, so it's taken off.
 */
export async function resumeService(tx: DbClient, req: FastifyRequest, clientId: string, serviceId: string, pauseId: string, on: string): Promise<void> {
  const userId = req.auth!.user.id;
  const { pauses } = await lock(tx, clientId, serviceId);
  const cur = findPause(pauses, pauseId);
  if (on < cur.from) throw new HttpError(400, 'bad_date', 'The first day back can’t be before the pause starts.');
  if (pauses.some((p) => p.id !== cur.id && p.from > cur.from && p.from < on)) {
    throw new HttpError(409, 'pause_overlaps', 'This service is paused again before that day. Change the later pause first.');
  }
  if (cur.resumedOn === on && !cur.serviceEnded) return;
  const removed = on === cur.from;
  await tx.query(
    removed
      ? `UPDATE client_service_pauses SET deleted_at = now(), updated_by = $2 WHERE id = $1`
      : `UPDATE client_service_pauses SET resumed_on = $3::date, service_ended = false, updated_by = $2 WHERE id = $1`,
    removed ? [cur.id, userId] : [cur.id, userId, on],
  );
  // Only an open pause has a reminder; one that was closed already can't close another pause's.
  const closed = cur.resumedOn === null ? await closeReminder(tx, clientId, serviceId, 'resumed', userId) : null;
  await writeAudit(tx, {
    ...auditContext(req),
    action: 'client.service_resumed',
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata: { serviceId, pauseId: cur.id, removed, notificationId: closed },
  });
}

/**
 * The window a pause or an end covers. Ending: sessions after the last day. Pausing: from its first day up to
 * (not including) the return day, or everything from then on when there is no return day.
 */
export type PlanWindow = { kind: 'end'; endedOn: string } | { kind: 'hold'; from: string; until: string | null };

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
  const after = win.kind === 'end' ? win.endedOn : addDays(win.from, -1); // sessions on days after this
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
async function removeDrafts(tx: DbClient, req: FastifyRequest, timeZone: string, clientId: string, serviceId: string, after: string | null, before: string | null): Promise<string[]> {
  const { rows } = await tx.query<{ id: string }>(
    `UPDATE draft_sessions d SET deleted_at = now(), updated_by = $6
       FROM schedule_weeks w
      WHERE w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published' AND d.clockify_entry_id IS NULL
        AND d.client_id = $1 AND d.service_id = $2 AND d.deleted_at IS NULL
        AND d.on_date >= $5::date AND ($3::date IS NULL OR d.on_date > $3::date) AND ($4::date IS NULL OR d.on_date < $4::date)
      RETURNING d.id`,
    [clientId, serviceId, after, before, clinicToday(timeZone), req.auth!.user.id],
  );
  return rows.map((r) => r.id);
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
  const draftsRemoved = (await removeDrafts(tx, req, timeZone, clientId, serviceId, endedOn, null)).length;
  return { standingRemoved: removed.rowCount ?? 0, standingEnded: ended.rowCount ?? 0, draftsRemoved };
}

/** End a service on a day (null brings it back). Ending closes its pauses. `cleanup` also ends its standing sessions and removes its draft sessions after that day. */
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
    `UPDATE client_services SET ended_on = $3::date WHERE client_id = $1 AND service_id = $2`,
    [clientId, serviceId, endedOn],
  );
  const wasHeld = !!endedOn && (await closePauses(tx, timeZone, clientId, [serviceId], req.auth!.user.id));
  const closed = await closeReminder(tx, clientId, serviceId, 'gone', req.auth!.user.id);
  await writeAudit(tx, {
    ...auditContext(req),
    action: 'client.service_ended',
    outcome: 'success',
    entityType: 'clients',
    entityId: clientId,
    metadata: { serviceId, ended: !!endedOn, wasHeld, notificationId: closed, ...(cleaned ?? {}) },
  });
}

const auditCleanup = (tx: DbClient, req: FastifyRequest, clientId: string, serviceId: string, cleaned: object) =>
  writeAudit(tx, { ...auditContext(req), action: 'client.service_ended', outcome: 'success', entityType: 'clients', entityId: clientId, metadata: { serviceId, ended: true, wasHeld: false, notificationId: null, ...cleaned } });

/**
 * Services paused now and due back within the setting `resumeReminderDays` get one notification ("confirm they're
 * ready to resume"), once per return date (reminded). Run by the daily job and when a pause is saved.
 */
export async function processResumeReminders(
  q: DbClient,
  opts: { timeZone: string; workspaceIds: string[] | null; clientId?: string; actorUserId?: string | null },
): Promise<number> {
  const today = clinicToday(opts.timeZone);
  const until = addDays(today, (await loadClinicSettings(q)).resumeReminderDays);
  const { rows } = await q.query<{ id: string; client_id: string; service_id: string; workspace_id: string; expected_back: string }>(
    `SELECT p.id, p.client_id, p.service_id, c.workspace_id, to_char(p.expected_back, 'YYYY-MM-DD') AS expected_back
       FROM client_service_pauses p
       JOIN client_services cs ON cs.client_id = p.client_id AND cs.service_id = p.service_id AND cs.deleted_at IS NULL
       JOIN clients c ON c.id = p.client_id AND c.deleted_at IS NULL
      WHERE p.deleted_at IS NULL AND p.resumed_on IS NULL AND NOT p.reminded AND p.starts_on <= $4::date AND p.expected_back <= $1::date
        AND ($2::text[] IS NULL OR c.workspace_id = ANY($2::text[])) AND ($3::uuid IS NULL OR p.client_id = $3)
      ORDER BY p.expected_back, p.client_id, p.service_id
      FOR UPDATE OF p`,
    [until, opts.workspaceIds, opts.clientId ?? null, today],
  );
  for (const r of rows) {
    await q.query(`UPDATE client_service_pauses SET reminded = true WHERE id = $1`, [r.id]);
    await q.query(
      `INSERT INTO notifications (workspace_id, kind, subject_type, subject_id, service_id, details) VALUES ($1, 'service_resume', 'client', $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [r.workspace_id, r.client_id, r.service_id, JSON.stringify({ resumeOn: r.expected_back })],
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

export type ServiceHoldCheck = { kind: 'service_held'; until: string | null; from?: string } | { kind: 'service_ended'; endedOn: string };

export interface ServiceHoldInfo {
  pauses: ServicePause[];
  endedOn: string | null;
}

const held = (p: ServicePause): ServiceHoldCheck => ({ kind: 'service_held', until: p.resumedOn ?? p.until });

/** The warning for a session of this service on a day: it's paused then, or has ended. */
export function serviceOffAt(info: ServiceHoldInfo | undefined, day: string): ServiceHoldCheck | null {
  const pause = info && pauseOn(info.pauses, day);
  if (pause) return held(pause);
  return info?.endedOn && day > info.endedOn ? { kind: 'service_ended', endedOn: info.endedOn } : null;
}

/** The warning for a recurring session that runs until `endsOn` (null = no end), seen from `today`: a pause now or ahead, or the service ends first. */
export function serviceOffAhead(info: ServiceHoldInfo | undefined, today: string, endsOn: string | null): ServiceHoldCheck | null {
  const pause = info && pausesAhead(info.pauses, today).find((p) => endsOn === null || p.from <= endsOn);
  if (pause) return { ...held(pause), ...(pause.from > today ? { from: pause.from } : {}) };
  return info?.endedOn && (endsOn === null || endsOn > info.endedOn) ? { kind: 'service_ended', endedOn: info.endedOn } : null;
}

/** The pauses and end of these client services, keyed "clientId|serviceId", for the session checks above. */
export async function loadServiceHolds(q: DbClient, rows: readonly { clientId: string; serviceId?: string | null }[]): Promise<Map<string, ServiceHoldInfo>> {
  const clients = [...new Set(rows.filter((r) => r.serviceId).map((r) => r.clientId))];
  const out = new Map<string, ServiceHoldInfo>();
  if (!clients.length) return out;
  const { rows: found } = await q.query<{ client_id: string; service_id: string; pauses: ServicePause[]; ended_on: string | null }>(
    `SELECT cs.client_id, cs.service_id, to_char(cs.ended_on, 'YYYY-MM-DD') AS ended_on, ${pausesJson('cs.client_id', 'cs.service_id')} AS pauses
       FROM client_services cs WHERE cs.client_id = ANY($1::uuid[]) AND cs.deleted_at IS NULL`,
    [clients],
  );
  for (const r of found) if (r.pauses.length || r.ended_on) out.set(`${r.client_id}|${r.service_id}`, { pauses: r.pauses, endedOn: r.ended_on });
  return out;
}

/**
 * For the booking forms: is the client's service (the Clockify project and the service's name) paused on, or
 * ended before, each of these days? Answers per day; null = fine, or not one of ours.
 */
export async function serviceHoldAtDates(
  q: DbClient,
  workspaceId: string,
  projectId: string | null | undefined,
  serviceName: string | null | undefined,
  dates: readonly string[],
): Promise<(ServiceHoldCheck | null)[]> {
  if (!projectId || !serviceName || !dates.length) return dates.map(() => null);
  const { rows } = await q.query<{ pauses: ServicePause[]; ended_on: string | null }>(
    `SELECT to_char(cs.ended_on, 'YYYY-MM-DD') AS ended_on, ${pausesJson('cs.client_id', 'cs.service_id')} AS pauses
       FROM client_services cs
       JOIN clients c ON c.id = cs.client_id AND c.deleted_at IS NULL
       JOIN services sv ON sv.id = cs.service_id
      WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND sv.workspace_id = $1 AND sv.name = $3 AND cs.deleted_at IS NULL`,
    [workspaceId, projectId, serviceName],
  );
  const info = rows[0] && { pauses: rows[0].pauses, endedOn: rows[0].ended_on };
  return dates.map((d) => serviceOffAt(info, d));
}

export const SERVICE_PAUSED_TEXT = 'This service is paused for the client then. Press Resume on the client’s profile first, or pick a day outside the pause.';

/** Nothing is booked for a service on a day it's paused, or moved there: is it paused on this day? */
export const isServicePaused = async (q: DbClient, workspaceId: string, projectId: string | null | undefined, serviceName: string | null | undefined, date: string) =>
  (await serviceHoldAtDates(q, workspaceId, projectId, serviceName, [date]))[0]?.kind === 'service_held';
