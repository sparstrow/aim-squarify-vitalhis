import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  cancelsSessions,
  closedAt,
  isTherapistOff,
  serviceKey,
  startsWithAny,
  timeOffDecisionInputSchema,
  timeOffSessionsApplySchema,
  timeOffSessionsQuerySchema,
  type AppointmentDetail,
  type ClinicSettings,
  type NameRules,
  type SessionType,
  type TimeOffPlanSession,
  type TimeOffSessionsPlan,
  type TimeOffSessionsResult,
  type TimeOffKind,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import type { ClockifyClient, EntryUpdate } from '../clockify/client.ts';
import { bookSession } from '../lib/book-session.ts';
import { cancelledSql, loadClinicSettings, normNameSql, startsWithAnySql } from '../lib/clinic-settings.ts';
import { clinicToday, localSpan } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { clientExcluded, isExcludedInClockify } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlockedInClockify } from '../lib/gender-rule.ts';
import { closedMessage, loadClosedDays } from '../lib/holidays.ts';
import { loadOtherWays } from '../lib/other-ways.ts';
import type { StatusFieldOptions } from '../lib/session-status.ts';
import type { TypeLabels } from '../lib/session-type.ts';
import { undoBefore, type StatusUndo } from '../lib/status-billing.ts';
import { byTherapistSql, during, isTherapistOut, loadApprovedOff, loadTimeOffInfo, offCancels, offOption, saveTimeOffDecision, sickOption, therapistOffSql } from '../lib/time-off-sessions.ts';
import { followProgramRow } from '../lib/program-booking.ts';
import type { EntryRow, Target } from './appointment-edit.ts';

/**
 * Sessions during a therapist's time off: marking them when time off is approved (and putting them
 * back when it isn't any more), and deciding what happens to each one. Part of the appointment
 * routes, which hand over how a session is written to Clockify. PHI: audits hold ids and counts only.
 */
export interface TimeOffKit {
  config: Config;
  db: Db;
  clockify(): ClockifyClient;
  loadRow(id: string): Promise<EntryRow>;
  loadRows(ids: string[]): Promise<Map<string, EntryRow>>;
  apply(req: FastifyRequest, row: EntryRow, target: Target, settings: ClinicSettings, extra: Record<string, unknown>, statusUndo: StatusUndo | null): Promise<unknown>;
  statusOptions(workspaceId: string, fresh?: boolean): Promise<StatusFieldOptions>;
  typeLabels(workspaceId: string): Promise<TypeLabels>;
  queueSync(req: FastifyRequest, delaySeconds?: number): Promise<unknown> | undefined;
  detail(req: FastifyRequest, row: EntryRow, settings: ClinicSettings): Promise<AppointmentDetail>;
  /** One at a time per key: a double click must not book twice. */
  alone<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

const RESYNC_DELAY_SECONDS = 20;
const CONCURRENCY = 4;
const idParams = z.object({ id: z.string().uuid() });

/** A session as it is, to change one thing about it. */
export const asItIs = (row: EntryRow): Target => ({
  projectId: row.clockify_project_id,
  taskId: row.clockify_task_id,
  start: row.start_at.toISOString(),
  end: row.end_at!.toISOString(),
  billable: row.billable,
  location: row.location,
  room: row.room,
  status: row.session_status,
});

/** Marking: never billed, and how it was is kept so it can be put back. A cancelled one isn't billed because of that, not by choice. */
export function markOff(row: EntryRow, status: string, rules: NameRules): { target: Target; undo: StatusUndo } {
  const before = undoBefore(row) ?? { taskId: row.clockify_task_id, billable: row.billable || startsWithAny(row.session_status, rules.therapistCancelStatuses) };
  return { target: { ...asItIs(row), taskId: before.taskId, status, billable: false }, undo: { before, after: { taskId: before.taskId, billable: false } } };
}
/** Back to a normal session: the usual status, and the billing it had (sessions are billed unless we know otherwise). */
export function unmarkOff(row: EntryRow, status: string | null, target = asItIs(row)): Target {
  const before = undoBefore(row) ?? { taskId: row.clockify_task_id, billable: true };
  return { ...target, taskId: target.taskId === row.clockify_task_id ? before.taskId : target.taskId, status, billable: before.billable };
}

export function timeOffSessionRoutes(app: FastifyInstance, kit: TimeOffKit) {
  const { config, db } = kit;
  const tz = config.timeZone;
  const ws = config.clockify.workspaceIds;
  const edit = requirePermission(db, 'appointments.edit');

  const findStaff = async (id: string) => {
    const { rows } = await db.query<{ id: string; name: string; workspace_id: string; clockify_user_id: string }>(
      `SELECT id, name, workspace_id, clockify_user_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [id, ws],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This therapist no longer exists. Reload the page.');
    return rows[0];
  };
  /** The status to mark with, read again when it isn't there: the clinic may just have added it. */
  const offStatus = async (workspaceId: string, settings: ClinicSettings, sick: boolean) => {
    if (!config.clockify.statusFieldId) return null;
    const option = sick ? sickOption : offOption;
    return option((await kit.statusOptions(workspaceId)).values, settings.nameRules) ?? option((await kit.statusOptions(workspaceId, true)).values, settings.nameRules);
  };
  const notSetUp = (settings: ClinicSettings, sick: boolean) =>
    new HttpError(409, 'not_configured', `Add the option “${sick ? settings.nameRules.therapistCancelStatuses[0] : settings.nameRules.therapistOffStatus}” to the Session Status field in Clockify first.`);
  const spanOf = (r: { start_at: Date; end_at: Date | null }) => localSpan(r.start_at, r.end_at!, tz);

  // ─── What time off does to a therapist's sessions, before it is saved ───

  app.post('/api/time-off-sessions/preview', { preHandler: edit }, async (req): Promise<TimeOffSessionsPlan> => {
    const q = timeOffSessionsQuerySchema.parse(req.body);
    const [staff, settings] = await Promise.all([findStaff(q.staffId), loadClinicSettings(db)]);
    const rules = settings.nameRules;
    const old = q.timeOffId
      ? (
          await db.query<{ kind: TimeOffKind; from: string; to: string }>(`SELECT kind, to_char(starts_on, 'YYYY-MM-DD') AS "from", to_char(ends_on, 'YYYY-MM-DD') AS "to" FROM staff_time_off WHERE id = $1 AND staff_id = $2 AND deleted_at IS NULL`, [
            q.timeOffId,
            staff.id,
          ])
        ).rows[0]
      : undefined;
    const days = [...(old ? [old.from, old.to] : []), ...(q.to ? [q.to.startsOn, q.to.endsOn] : [])].sort();
    if (!days.length) return { status: null, mark: [], restore: [], drafts: 0 };
    const from = days[0]!;
    const to = days[days.length - 1]!;
    // Sick leave marks with their cancellation, so that counts as marked for it (also one picked by hand).
    const wasSick = cancelsSessions(old?.kind);
    const isSick = cancelsSessions(q.to?.kind);
    const byThem = startsWithAnySql('e.session_status', rules.therapistCancelStatuses);
    const ownCancel = wasSick || isSick ? byThem : 'false';

    // Their client sessions on those days: marked ones, and ones still going ahead.
    const { rows } = await db.query<{ id: string; start_at: Date; end_at: Date; client: string | null; service: string | null; marked: boolean; by_them: boolean }>(
      `SELECT e.id, e.start_at, e.end_at, c.name AS client, NULLIF(e.task_name, '') AS service, ${therapistOffSql('e', rules)} AS marked, coalesce(${ownCancel}, false) AS by_them
         FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
        WHERE e.workspace_id = $1 AND e.clockify_user_id = $2 AND e.deleted_in_source_at IS NULL AND e.end_at > e.start_at
          AND e.start_at >= $3::date::timestamp AT TIME ZONE $5 AND e.start_at < ($4::date + 1)::timestamp AT TIME ZONE $5
          AND (${therapistOffSql('e', rules)} OR ${ownCancel} OR NOT ${cancelledSql('e', rules)}) AND NOT ${startsWithAnySql('e.task_name', rules.feeServices)}
        ORDER BY e.start_at, e.id`,
      [staff.workspace_id, staff.clockify_user_id, from, to, tz],
    );
    const others = ((await loadApprovedOff(db, [staff.id], from, to)).get(staff.id) ?? []).filter((t) => t.id !== q.timeOffId);
    const next = q.to;
    const inNext = (r: { start_at: Date; end_at: Date }) => !!next && during(spanOf(r), next);
    const mark = rows.filter((r) => !r.marked && !r.by_them && inNext(r));
    // Clockify is only asked when there is something to mark: with nothing booked, its being slow or down never stops the time off.
    const status = mark.length ? await offStatus(staff.workspace_id, settings, isSick) : null;
    const oldSpan = old ? { startsOn: old.from, endsOn: old.to, hours: [] } : null;
    const restore = rows.filter((r) => (r.marked || (wasSick && r.by_them)) && !!oldSpan && during(spanOf(r), oldSpan) && !inNext(r) && !others.some((t) => during(spanOf(r), t)));
    const info = await loadTimeOffInfo(db, restore.map((r) => r.id), rules);
    const show = (r: (typeof rows)[number]): TimeOffPlanSession => ({
      id: r.id,
      startAt: r.start_at.toISOString(),
      endAt: r.end_at.toISOString(),
      clientName: r.client,
      serviceName: r.service,
      ...(info.get(r.id)?.timeOff ? { timeOff: info.get(r.id)!.timeOff } : {}),
    });
    const drafts = next
      ? (
          await db.query<{ date: string; from: number; minutes: number }>(
            `SELECT to_char(d.on_date, 'YYYY-MM-DD') AS date, (extract(epoch FROM d.start_time) / 60)::int AS "from", d.minutes
               FROM draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL AND w.status <> 'published'
              WHERE d.staff_id = $1 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date BETWEEN $2::date AND $3::date`,
            [staff.id, next.startsOn, next.endsOn],
          )
        ).rows.filter((d) => during({ date: d.date, startMin: d.from, endMin: d.from + d.minutes }, next)).length
      : 0;
    await writeAudit(db, {
      ...auditContext(req),
      action: 'time_off_sessions.viewed',
      outcome: 'success',
      entityType: 'staff',
      entityId: staff.id,
      metadata: { mark: mark.length, restore: restore.length, drafts },
    });
    return { status, mark: mark.map(show), restore: restore.map(show), drafts };
  });

  /** After saving the time off: mark the ticked sessions, or put them back. Each is checked again, as time passed. */
  app.post('/api/time-off-sessions/apply', { preHandler: edit }, async (req): Promise<TimeOffSessionsResult> => {
    const b = timeOffSessionsApplySchema.parse(req.body);
    kit.clockify();
    const [staff, settings] = await Promise.all([findStaff(b.staffId), loadClinicSettings(db)]);
    const normal = b.restore.length && config.clockify.statusFieldId ? (await kit.statusOptions(staff.workspace_id)).defaultValue : null;
    const marking = new Set(b.mark);
    const ids = [...new Set([...b.mark, ...b.restore])];
    const byId = await kit.loadRows(ids);
    const days = [...byId.values()].filter((r) => r.end_at).map((r) => spanOf(r).date).sort();
    const off = days.length ? ((await loadApprovedOff(db, [staff.id], days[0]!, days[days.length - 1]!)).get(staff.id) ?? []) : [];
    // What each ticked session is marked with: sick leave is their cancellation, other leave is time off.
    const sickOf = (id: string) => {
      const row = byId.get(id);
      return !!row?.end_at && offCancels(spanOf(row), off);
    };
    const statuses = new Map<boolean, string | null>();
    for (const sick of new Set(b.mark.map(sickOf))) {
      const status = await offStatus(staff.workspace_id, settings, sick);
      if (!status) throw notSetUp(settings, sick);
      statuses.set(sick, status);
    }
    const cancelled = new Set(
      (await db.query<{ id: string }>(`SELECT e.id FROM clockify_time_entries e WHERE e.id = ANY($1::uuid[]) AND ${cancelledSql('e', settings.nameRules)}`, [ids])).rows.map((r) => r.id),
    );

    const out: TimeOffSessionsResult = { marked: 0, restored: 0, failed: 0, errors: [] };
    const fail = (code: string, message: string) => {
      out.failed++;
      const seen = out.errors.find((e) => e.code === code);
      if (seen) seen.count++;
      else out.errors.push({ code, message, count: 1 });
    };
    const one = async (id: string) => {
      const row = byId.get(id);
      if (!row || row.clockify_user_id !== staff.clockify_user_id) return fail('not_found', 'Some sessions no longer exist. Reload the page.');
      if (!row.end_at) return fail('running', 'A session is still running in Clockify.');
      const isOff = isTherapistOff(row.session_status, settings.nameRules);
      const inside = off.some((t) => during(spanOf(row), t));
      try {
        if (marking.has(id)) {
          const sick = sickOf(id);
          if (isOff || (sick && isTherapistOut(row.session_status, settings.nameRules))) return void out.marked++;
          if (!inside) return fail('not_time_off', 'Some sessions aren’t during approved time off.');
          if (cancelled.has(id)) return fail('cancelled', 'Some sessions were cancelled in the meantime.');
          const { target, undo } = markOff(row, statuses.get(sick)!, settings.nameRules);
          await kit.apply(req, row, target, settings, { via: 'time_off' }, undo);
          out.marked++;
        } else {
          if (!isTherapistOut(row.session_status, settings.nameRules)) return void out.restored++;
          if (inside) return fail('still_time_off', 'Some sessions are still during approved time off.');
          await kit.apply(req, row, unmarkOff(row, normal), settings, { via: 'time_off' }, null);
          out.restored++;
        }
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        fail(err.code, err.message);
      }
    };
    const queue = [...ids];
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) await one(id);
      }),
    );
    await writeAudit(db, {
      ...auditContext(req),
      action: 'time_off_sessions.applied',
      outcome: out.failed && !out.marked && !out.restored ? 'failure' : 'success',
      entityType: 'staff',
      entityId: staff.id,
      metadata: { marked: out.marked, restored: out.restored, failed: out.failed },
    });
    if (out.marked || out.restored) await kit.queueSync(req, RESYNC_DELAY_SECONDS);
    else if (out.errors.some((e) => e.code === 'changed_in_clockify')) await kit.queueSync(req);
    return out;
  });

  // ─── Deciding about one session ───

  app.post('/api/appointments/:id/time-off', { preHandler: edit }, async (req): Promise<AppointmentDetail> => {
    const { id } = idParams.parse(req.params);
    const d = timeOffDecisionInputSchema.parse(req.body);
    if (d.action === 'cover' || d.action === 'move') await requireAllPermissions(db, ['appointments.create'])(req);
    return kit.alone(`time-off:${id}`, async () => {
      const [found, settings] = await Promise.all([kit.loadRow(id), loadClinicSettings(db)]);
      let row = found;
      const rules = settings.nameRules;
      const now = (await loadTimeOffInfo(db, [id], rules)).get(id)?.timeOff;
      if (!now) throw new HttpError(409, 'not_time_off', 'This session isn’t marked as the therapist’s time off or cancelled by them. Reload the page.');
      if (now.state === 'covered' || now.state === 'moved') {
        throw new HttpError(409, 'already_decided', `${now.by?.staffName ?? 'Someone'} already has this session. Change or cancel that session first.`);
      }
      const save = (decision: Parameters<typeof saveTimeOffDecision>[2], metadata: Record<string, unknown>) =>
        withTransaction(db, async (tx) => {
          await saveTimeOffDecision(tx, id, decision, req.auth!.user.id);
          await writeAudit(tx, { ...auditContext(req), action: 'appointment.time_off_decided', outcome: 'success', entityType: 'clockify_time_entries', entityId: id, metadata: { action: d.action, ...metadata } });
        });

      // One the therapist cancelled can still be billed (the cancellation policy is off): never both it and its cover.
      // First, so a cover is never booked when this fails.
      if (d.action !== 'undecided' && row.billable && row.end_at) {
        const { target, undo } = markOff(row, row.session_status!, rules);
        await kit.apply(req, row, target, settings, { via: 'time_off' }, undo);
        row = await kit.loadRow(id);
        await kit.queueSync(req, RESYNC_DELAY_SECONDS);
      }

      if (d.action === 'declined' || d.action === 'clinic_cancelled') await save({ action: d.action }, {});
      else if (d.action === 'undecided') await save(null, {});
      else {
        const replacementId = await bookInPlace(req, row, d, settings);
        const sameTime = Date.parse(d.start) === row.start_at.getTime();
        await save({ action: d.action, replacementId }, { replacementId, sameTime, ...(d.action === 'cover' && d.serviceId ? { serviceId: d.serviceId } : {}) });
        // A date of a program: it shows who really has it.
        if (d.action === 'cover' && sameTime) await followProgramRow(db, req.auth!.user.id, row.clockify_id, { clockifyId: (await kit.loadRow(replacementId)).clockify_id, staffId: d.staffId });
        await kit.queueSync(req, RESYNC_DELAY_SECONDS);
      }
      return kit.detail(req, await kit.loadRow(id), settings);
    });
  });

  /** The Clockify task of a service the family can have instead that day: the same therapy, given somewhere else. */
  async function otherTask(row: EntryRow, serviceId: string, rules: NameRules, start: Date): Promise<{ id: string; name: string }> {
    const { rows } = await db.query<{ clientId: string; serviceId: string }>(
      `SELECT c.id AS "clientId", s.id AS "serviceId" FROM clients c JOIN services s ON s.workspace_id = c.workspace_id AND s.kind = 'client' AND ${normNameSql('s.name')} = ${normNameSql('$3::text')}
        WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND c.deleted_at IS NULL`,
      [row.workspace_id, row.clockify_project_id, row.task_name],
    );
    const way = [...(await loadOtherWays(db, rules, rows, clinicToday(tz, start))).values()].flat().find((w) => w.serviceId === serviceId);
    if (!way) throw new HttpError(400, 'service_not_offered', 'That service can’t stand in for this one. Pick one of the listed services.');
    const task = (await kit.clockify().listTasks(row.workspace_id, row.clockify_project_id!)).find((x) => serviceKey(x.name) === serviceKey(way.serviceName));
    if (!task) throw new HttpError(409, 'no_task', 'This client doesn’t have that service in Clockify yet. Add it to their project there, then try again.');
    return task;
  }

  /** Books the session in place of a marked or cancelled one: same client, service (or the same therapy somewhere else), length and billing. */
  async function bookInPlace(
    req: FastifyRequest,
    row: EntryRow,
    d: { action: 'cover' | 'move'; staffId?: string; serviceId?: string; start: string; location: string | null; room: string | null },
    settings: ClinicSettings,
  ): Promise<string> {
    const api = kit.clockify();
    const { rows: own } = await db.query<{ id: string }>(`SELECT id FROM staff WHERE workspace_id = $1 AND clockify_user_id = $2 AND deleted_at IS NULL`, [row.workspace_id, row.clockify_user_id]);
    const awayId = own[0]?.id;
    if (!awayId || !row.end_at || !row.clockify_project_id || !row.clockify_task_id || !row.project_name || !row.task_name) {
      throw new HttpError(400, 'incomplete', 'This session needs a therapist, client and service first.');
    }
    const { rows: found } = await db.query<{ id: string; name: string; clockify_user_id: string }>(
      `SELECT id, name, clockify_user_id FROM staff WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND active`,
      [d.action === 'cover' ? d.staffId : awayId, row.workspace_id],
    );
    const staff = found[0];
    if (!staff) throw new HttpError(400, 'staff_not_found', 'Pick one of the listed therapists.');
    if (d.action === 'cover' && staff.id === awayId) throw new HttpError(400, 'covers_self', 'A therapist can’t cover for themselves. To keep them, move the session to another day.');
    if (await isExcludedInClockify(db, row.workspace_id, staff.clockify_user_id, row.clockify_project_id)) throw clientExcluded();
    if (await isGenderBlockedInClockify(db, row.workspace_id, staff.clockify_user_id, row.clockify_project_id)) throw genderBlocked();

    const start = new Date(d.start);
    const end = new Date(start.getTime() + (row.end_at.getTime() - row.start_at.getTime()));
    const span = localSpan(start, end, tz);
    if (d.action === 'move') {
      if (start.getTime() === row.start_at.getTime()) throw new HttpError(400, 'same_time', 'Pick another day or time: they can’t do this one.');
      if (((await loadApprovedOff(db, [staff.id], span.date, span.date)).get(staff.id) ?? []).some((t) => during(span, t))) {
        throw new HttpError(400, 'still_away', 'They’re on time off then too. Pick another day or time.');
      }
    }
    const closed = closedAt(await loadClosedDays(db, span.date, span.date), span, d.location);
    if (closed) throw new HttpError(409, 'clinic_closed', closedMessage(closed));

    const type: SessionType = d.action === 'cover' ? 'coverage' : 'one_time';
    const typeName = (await kit.typeLabels(row.workspace_id))[type];
    const status = config.clockify.statusFieldId ? (await kit.statusOptions(row.workspace_id)).defaultValue : null;
    const customFields: EntryUpdate['customFields'] = [];
    const setField = (fieldId: string | null, value: string | null) => {
      if (fieldId && value) customFields.push({ customFieldId: fieldId, value });
    };
    setField(config.clockify.typeFieldId, typeName);
    setField(config.clockify.locationFieldId, d.location);
    setField(config.clockify.roomFieldId, d.room);
    setField(config.clockify.statusFieldId, status);
    const before = undoBefore(row) ?? { taskId: row.clockify_task_id, billable: true };
    const task = d.serviceId ? await otherTask(row, d.serviceId, settings.nameRules, start) : { id: row.clockify_task_id, name: row.task_name };

    const res = await bookSession({
      db,
      api,
      ctx: auditContext(req),
      workspaceId: row.workspace_id,
      workspaceIds: ws,
      timeZone: config.timeZone,
      staff: { clockifyUserId: staff.clockify_user_id, name: staff.name },
      project: { id: row.clockify_project_id, name: row.project_name },
      task,
      billable: before.billable,
      start,
      end,
      location: d.location,
      room: d.room,
      customFields,
      status,
      type: typeName,
      coveredStaffId: d.action === 'cover' ? awayId : null,
      auditMetadata: { insteadOf: row.id },
    });
    if (res.status === 'failed') throw new HttpError(res.code === 'clockify_failed' ? 502 : 409, res.code, res.message);
    if (res.status === 'created') return res.id;
    // Booked already (by hand, or an answer Clockify gave late): that one is the cover, unless it isn't happening.
    const { rows: taken } = await db.query<{ off: boolean; by_therapist: boolean; used: boolean }>(
      `SELECT ${cancelledSql('e', settings.nameRules)} AS off, ${byTherapistSql('e', settings.nameRules)} AS by_therapist, EXISTS (SELECT 1 FROM session_time_off_decisions x WHERE x.replacement_id = e.id AND x.deleted_at IS NULL AND x.entry_id <> $2) AS used
         FROM clockify_time_entries e WHERE e.id = $1`,
      [res.entry.id, row.id],
    );
    if (taken[0]?.used) throw new HttpError(409, 'duplicate', 'That session already stands in for another one. Pick another time.');
    if (taken[0]?.off && taken[0].by_therapist) {
      // They had it, cancelled, and can take it after all: that session goes ahead again.
      const back = await kit.loadRow(res.entry.id);
      const billing = { ...(undoBefore(back) ?? { taskId: back.clockify_task_id, billable: before.billable }), ...(d.serviceId ? { taskId: task.id } : {}) };
      await kit.apply(req, back, { ...asItIs(back), ...billing, location: d.location, room: d.room, status }, settings, { via: 'time_off' }, null);
      return back.id;
    }
    if (taken[0]?.off) throw new HttpError(409, 'duplicate_cancelled', 'There’s a cancelled session with this therapist at that time. Change its status instead, or pick another time.');
    return res.entry.id;
  }

}
