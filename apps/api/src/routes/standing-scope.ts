import type { FastifyRequest } from 'fastify';
import {
  canAll,
  type AppointmentDetail,
  type AppointmentSeries,
  type ClinicSettings,
  type EditScope,
  type MadeMode,
  type MadeSession,
  type ScopeResult,
  type StandingApplyMade,
  type StandingMadeQuery,
  type StandingMadeResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { ClockifyClient, EntryUpdate } from '../clockify/client.ts';
import { bookSession } from '../lib/book-session.ts';
import { clientExcluded, isExcludedInClockify } from '../lib/exclusions.ts';
import { genderBlocked, isGenderBlockedInClockify } from '../lib/gender-rule.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { seesBillable } from '../auth/scope.ts';
import { HttpError } from '../lib/errors.ts';
import { addDaysIso } from '../lib/agreed-schedule.ts';
import { clinicToday, localSpan } from '../lib/clinic-time.ts';
import { loadClinicSettings } from '../lib/clinic-settings.ts';
import { rowStatus } from '../lib/session-status.ts';
import {
  changeStandingFrom,
  clockOf,
  dropDraftsFrom,
  endStandingFrom,
  followStanding,
  isoWeekday,
  loadMade,
  loadStandingRow,
  localInstant,
  madeCancelled,
  patchedFields,
  serviceByName,
  standingOfEntry,
  syncMadeRow,
  toMadeSession,
  type MadeRow,
  type StandingPatch,
  type StandingRow,
} from '../lib/standing-scope.ts';
import type { EntryRow, Target } from './appointment-edit.ts';
import { rawTags } from './appointment-edit.ts';

/**
 * Changing a session that was made from a standing session: only this one, this one and the following
 * ones (the standing session changes from this date, and every session already made from it later
 * changes the same way), or the ticked ones. And, from the standing sessions side, applying a standing
 * session's values to the sessions already made from it. Each session is written to Clockify and audited
 * on its own (the same events a single edit writes, with `scope`), so one failure never undoes the others.
 *
 * PHI: `schedule.plan` on top of the appointment permission; audit metadata holds ids, field names and counts only.
 */

/** What to set on a session that was made from a standing session. A field left out stays as it is. */
interface MadeChanges {
  /** ISO weekday: the session moves to that day of its own week. */
  weekday?: number;
  /** "HH:MM". */
  start?: string;
  minutes?: number;
  /** A service of the client (`name` null: none). */
  service?: { id: string | null; name: string | null };
  location?: string | null;
  room?: string | null;
  /** The Clockify wording of the status. */
  status?: string;
  /** A new therapist: the session is created for them and the old one deleted (Clockify can't move an entry to another user). */
  staff?: { id: string; clockifyUserId: string };
}

/** What `appointment-edit.ts` lends this file: the single-session machinery, so the rules stay one set. */
export interface EditKit {
  config: Config;
  db: Db;
  loadRow(id: string): Promise<EntryRow>;
  loadRows(ids: string[]): Promise<Map<string, EntryRow>>;
  apply(req: FastifyRequest, row: EntryRow, target: Target, settings: ClinicSettings, extra: Record<string, unknown>): Promise<{ status: 'updated' | 'unchanged'; row: EntryRow }>;
  remove(req: FastifyRequest, row: EntryRow, extra: Record<string, unknown>): Promise<void>;
  tasks(workspaceId: string, projectId: string): Promise<{ id: string; name: string }[]>;
  queueSync(req: FastifyRequest, delaySeconds?: number): Promise<unknown> | undefined;
  clockify(): ClockifyClient;
  tags(workspaceId: string): Promise<{ id: string; name: string }[]>;
  /** Refuses (audited) a session that is locked or changed in Clockify since the last sync. */
  preflight(req: FastifyRequest, row: EntryRow): Promise<void>;
  detail(req: FastifyRequest, row: EntryRow, settings: ClinicSettings): Promise<AppointmentDetail>;
}

const RESYNC_DELAY_SECONDS = 20;
type Outcome = 'updated' | 'unchanged' | 'deleted' | 'updated_old_kept';
const CONCURRENCY = 4;

class Tally {
  changed = 0;
  unchanged = 0;
  failed = 0;
  errors = new Map<string, number>();
  fail(code: string) {
    this.failed++;
    this.errors.set(code, (this.errors.get(code) ?? 0) + 1);
  }
  result(): ScopeResult {
    return { changed: this.changed, unchanged: this.unchanged, failed: this.failed, errors: [...this.errors].map(([code, count]) => ({ code, count })) };
  }
}

/** The Monday of a date's week. */
const mondayOf = (date: string) => addDaysIso(date, 1 - isoWeekday(date));

export function createStandingScope(kit: EditKit) {
  const { config, db } = kit;
  const tz = config.timeZone;

  /** Standing sessions are scheduling: `schedule.plan` as well (audited as a denial like any route). */
  const needPlan = (req: FastifyRequest) => requirePermission(db, 'schedule.plan')(req);

  /** Runs `fn` over the items, a few at a time (in order, one at a time, when `ordered`: statuses count free cancellations). */
  async function runAll<T>(items: T[], ordered: boolean, fn: (item: T) => Promise<void>) {
    const queue = [...items];
    await Promise.all(
      Array.from({ length: Math.min(ordered ? 1 : CONCURRENCY, queue.length) }, async () => {
        for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
      }),
    );
  }

  /** Counts one session's outcome; an HttpError becomes its code, anything else a generic one. */
  async function count(req: FastifyRequest, tally: Tally, work: () => Promise<Outcome>) {
    try {
      const out = await work();
      if (out === 'unchanged') tally.unchanged++;
      else tally.changed++;
      // The new session exists and is linked, but the old one is still in Clockify.
      if (out === 'updated_old_kept') tally.fail('old_not_deleted');
    } catch (err) {
      if (err instanceof HttpError) tally.fail(err.code);
      else {
        req.log.warn({ err: { message: (err as Error).message } }, 'standing scope: a session could not be changed');
        tally.fail('failed');
      }
    }
  }

  const canRecreate = (req: FastifyRequest) => canAll(req.auth!.user.permissions, ['appointments.edit', 'appointments.create', 'appointments.delete']);

  /** Our staff id of a session's therapist, or null. */
  async function staffOf(row: EntryRow): Promise<string | null> {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM staff WHERE workspace_id = $1 AND clockify_user_id = $2 AND deleted_at IS NULL`, [row.workspace_id, row.clockify_user_id]);
    return rows[0]?.id ?? null;
  }

  /** The therapist asked for, when it isn't the session's own; null when it is. 400 for one that can't be booked. */
  async function staffChange(row: EntryRow, staffId: string): Promise<{ id: string; clockifyUserId: string; name: string } | null> {
    const { rows } = await db.query<{ id: string; name: string; clockify_user_id: string }>(
      `SELECT id, name, clockify_user_id FROM staff WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND active`,
      [staffId, row.workspace_id],
    );
    if (!rows[0]) throw new HttpError(400, 'staff_not_found', 'Pick one of the listed therapists.');
    return rows[0].clockify_user_id === row.clockify_user_id ? null : { id: rows[0].id, clockifyUserId: rows[0].clockify_user_id, name: rows[0].name };
  }

  /**
   * Changes a session's therapist: Clockify can't move an entry to another user, so the session is created
   * for the new therapist (same client, service, times, tags, billing and custom fields, with `target`'s
   * changes) and then the old one is deleted. A failed create deletes nothing. The draft row follows the new
   * entry the moment it exists, so the job never remakes the session; a failed delete is reported
   * (`oldKept`) and the new session stays.
   */
  async function recreate(req: FastifyRequest, row: EntryRow, target: Target, staffId: string, extra: Record<string, unknown>): Promise<{ status: 'updated'; row: EntryRow; oldKept: boolean }> {
    await requirePermission(db, 'appointments.create')(req);
    await requirePermission(db, 'appointments.delete')(req);
    const { rows } = await db.query<{ id: string; name: string; clockify_user_id: string }>(
      `SELECT id, name, clockify_user_id FROM staff WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL AND active`,
      [staffId, row.workspace_id],
    );
    const st = rows[0];
    if (!st) throw new HttpError(400, 'staff_not_found', 'Pick one of the listed therapists.');
    if (!target.projectId || !target.taskId || !row.project_name) throw new HttpError(400, 'service_required', 'A session needs a client and a service to change its therapist.');
    if (await isExcludedInClockify(db, row.workspace_id, st.clockify_user_id, target.projectId)) throw clientExcluded();
    if (await isGenderBlockedInClockify(db, row.workspace_id, st.clockify_user_id, target.projectId)) throw genderBlocked();
    await kit.preflight(req, row);

    const taskName =
      target.taskId === row.clockify_task_id ? row.task_name : ((await kit.tasks(row.workspace_id, target.projectId)).find((t) => t.id === target.taskId)?.name ?? null);
    if (!taskName) throw new HttpError(400, 'bad_choice', 'Pick a service for this client from the list.');
    const had = new Map(rawTags(row.raw).map((t) => [t.id, t.name]));
    if (target.tagIds.some((id) => !had.has(id))) for (const t of await kit.tags(row.workspace_id)) had.set(t.id, t.name);
    const tagList = target.tagIds.flatMap((id) => (had.has(id) ? [{ id, name: had.get(id)! }] : []));

    // Every custom field as it is, except the ones the session changes.
    const fields = new Map<string, unknown>();
    for (const f of Array.isArray(row.raw.customFields) ? (row.raw.customFields as { customFieldId?: unknown; value?: unknown }[]) : []) {
      if (typeof f.customFieldId === 'string' && f.value !== null && f.value !== undefined && f.value !== '') fields.set(f.customFieldId, f.value);
    }
    const setField = (fieldId: string | null, value: string | null) => {
      if (!fieldId) return;
      if (value) fields.set(fieldId, value);
      else fields.delete(fieldId);
    };
    setField(config.clockify.locationFieldId, target.location);
    setField(config.clockify.roomFieldId, target.room);
    setField(config.clockify.statusFieldId, target.status);
    const customFields: EntryUpdate['customFields'] = [...fields].map(([customFieldId, value]) => ({ customFieldId, value }));

    const userId = req.auth!.user.id;
    const res = await bookSession({
      db,
      api: kit.clockify(),
      req,
      workspaceId: row.workspace_id,
      workspaceIds: config.clockify.workspaceIds,
      staff: { clockifyUserId: st.clockify_user_id, name: st.name },
      project: { id: target.projectId, name: row.project_name },
      task: { id: target.taskId, name: taskName },
      tags: tagList,
      billable: target.billable,
      start: new Date(target.start),
      end: new Date(target.end),
      location: target.location,
      room: target.room,
      customFields,
      status: target.status,
      onCreated: async (created) => {
        // Keep the link first: from here the job must never make this session again.
        await db.query(`UPDATE draft_sessions SET clockify_entry_id = $2, staff_id = $3, updated_by = $4 WHERE clockify_entry_id = $1 AND deleted_at IS NULL`, [row.clockify_id, created.id, st.id, userId]);
      },
      auditMetadata: { ...extra, replaces: row.id },
    });
    if (res.status === 'duplicate') throw new HttpError(409, 'duplicate', res.message);
    if (res.status === 'failed') throw new HttpError(res.code === 'clockify_failed' ? 502 : 409, res.code, res.message);
    const fresh = await kit.loadRow(res.id);
    let oldKept = false;
    try {
      await kit.remove(req, row, { ...extra, replacedBy: res.id });
    } catch (err) {
      if (!(err instanceof HttpError)) throw err;
      oldKept = true;
    }
    return { status: 'updated', row: fresh, oldKept };
  }

  /** Write one made session's new state to Clockify (the rules of a single edit), then its draft row. */
  async function changeMade(req: FastifyRequest, row: EntryRow, ch: MadeChanges, settings: ClinicSettings, extra: Record<string, unknown>) {
    if (!row.end_at) throw new HttpError(409, 'running', 'This session is still running in Clockify.');
    const span = localSpan(row.start_at, row.end_at, tz);
    const date = ch.weekday !== undefined ? addDaysIso(span.date, ch.weekday - span.weekday) : span.date;
    const start = ch.start ?? clockOf(span.startMin);
    const minutes = ch.minutes ?? Math.round((row.end_at.getTime() - row.start_at.getTime()) / 60_000);
    const from = await localInstant(db, tz, date, start);
    let taskId = row.clockify_task_id;
    if (ch.service) {
      if (ch.service.name === null) taskId = null;
      else {
        const found = row.clockify_project_id ? (await kit.tasks(row.workspace_id, row.clockify_project_id)).find((t) => t.name === ch.service!.name) : undefined;
        if (!found) throw new HttpError(400, 'service_not_on_project', 'This service isn’t on the client in Clockify.');
        taskId = found.id;
      }
    }
    const target: Target = {
      projectId: row.clockify_project_id,
      taskId,
      start: from.toISOString(),
      end: new Date(from.getTime() + minutes * 60_000).toISOString(),
      billable: row.billable,
      tagIds: rawTags(row.raw).map((t) => t.id),
      location: ch.location !== undefined ? ch.location : row.location,
      room: ch.room !== undefined ? ch.room : row.room,
      status: ch.status !== undefined ? ch.status : row.session_status,
    };
    let live = row;
    let status: 'updated' | 'unchanged' | 'updated_old_kept';
    if (ch.staff && ch.staff.clockifyUserId !== row.clockify_user_id) {
      const out = await recreate(req, row, target, ch.staff.id, extra);
      live = out.row;
      status = out.oldKept ? 'updated_old_kept' : 'updated';
    } else {
      const out = await kit.apply(req, row, target, settings, extra);
      live = out.row;
      status = out.status;
    }
    await syncMadeRow(db, live.clockify_id, { date, start, minutes, location: target.location, room: target.room, ...(ch.service?.id ? { serviceId: ch.service.id } : {}) }, req.auth!.user.id);
    return status;
  }

  const delOne = async (req: FastifyRequest, row: EntryRow, extra: Record<string, unknown>) => {
    await kit.remove(req, row, extra);
    return 'deleted' as const;
  };

  const statusLabel = (req: FastifyRequest, r: MadeRow, rules: ClinicSettings['nameRules']) => rowStatus(r, rules, seesBillable(req))?.label ?? null;

  // ─── GET /api/appointments/:id/series ───

  /** The sessions already made from the same standing session, from today on (and this one). */
  async function series(req: FastifyRequest, id: string): Promise<AppointmentSeries> {
    await needPlan(req);
    const row = await kit.loadRow(id);
    const link = await standingOfEntry(db, row.clockify_id);
    const standing = link ? await loadStandingRow(db, link.standingId) : null;
    let sessions: MadeSession[] = [];
    let fromDate: string | null = null;
    if (standing && !standing.deleted) {
      const rules = (await loadClinicSettings(db)).nameRules;
      const today = clinicToday(tz);
      sessions = (await loadMade(db, [standing.id], config.clockify.workspaceIds))
        .filter((r) => r.id === id || (!madeCancelled(r, rules) && localSpan(r.start_at, r.end_at, tz).date >= today))
        .map((r) => toMadeSession(r, tz, statusLabel(req, r, rules), r.id === id));
      fromDate = localSpan(row.start_at, row.end_at ?? row.start_at, tz).date;
    }
    await writeAudit(db, { ...auditContext(req), action: 'appointment.series_viewed', outcome: 'success', entityType: 'clockify_time_entries', entityId: id, metadata: { count: sessions.length } });
    return { standingSessionId: standing && !standing.deleted ? standing.id : null, fromDate, sessions };
  }

  /** The standing session of `row` and the sessions made from it (not cancelled), or a 400 when it isn't from one. */
  async function seriesOrThrow(row: EntryRow, settings: ClinicSettings) {
    if (!row.end_at) throw new HttpError(409, 'running', 'This session is still running in Clockify.');
    const link = await standingOfEntry(db, row.clockify_id);
    const standing = link ? await loadStandingRow(db, link.standingId) : null;
    if (!standing || standing.deleted) throw new HttpError(400, 'not_standing', 'This session isn’t made from a standing session, so it can only change by itself.');
    const made = await loadMade(db, [standing.id], config.clockify.workspaceIds);
    return { standing, made, rules: settings.nameRules, date: localSpan(row.start_at, row.end_at, tz).date };
  }

  /** The ticked sessions must be sessions of this standing session; nothing else can be reached this way. */
  function chosenOf(made: MadeRow[], ids: string[] | undefined): string[] {
    const known = new Set(made.map((r) => r.id));
    const list = [...new Set(ids ?? [])];
    if (!list.length || list.some((id) => !known.has(id))) throw new HttpError(400, 'not_in_series', 'Pick sessions from the list.');
    return list;
  }

  // ─── PATCH with a scope ───

  async function update(
    req: FastifyRequest,
    a: {
      row: EntryRow;
      /** What the form sent: the new start and end, and the fields the change is read from. */
      u: { projectId: string; taskId: string | null; start: string; end: string; location: string | null; room: string | null; status?: string };
      target: Target;
      scope: Exclude<EditScope, 'one'>;
      ids?: string[];
      settings: ClinicSettings;
      nextStatus: string | null;
      staff?: { id: string; clockifyUserId: string; name: string } | null;
    },
  ): Promise<AppointmentDetail & { series: ScopeResult }> {
    await needPlan(req);
    const { row, u, target, settings } = a;
    if (u.projectId !== row.clockify_project_id) {
      throw new HttpError(400, 'scope_client', 'Moving a session to another client changes only that session.');
    }
    const { standing, made, rules, date: oldDate } = await seriesOrThrow(row, settings);
    const chosen = a.scope === 'chosen' ? chosenOf(made, a.ids) : null;

    // What changed on this session: the same change goes to the others.
    const newSpan = localSpan(new Date(u.start), new Date(u.end), tz);
    const oldSpan = localSpan(row.start_at, row.end_at!, tz);
    const oldMinutes = Math.round((row.end_at!.getTime() - row.start_at.getTime()) / 60_000);
    const newMinutes = Math.round((new Date(u.end).getTime() - new Date(u.start).getTime()) / 60_000);
    const ch: MadeChanges = {};
    if (a.staff) ch.staff = a.staff;
    if (newSpan.weekday !== oldSpan.weekday) ch.weekday = newSpan.weekday;
    if (newSpan.startMin !== oldSpan.startMin) ch.start = clockOf(newSpan.startMin);
    if (newMinutes !== oldMinutes) ch.minutes = newMinutes;
    if (u.taskId !== row.clockify_task_id) {
      const name = u.taskId ? ((await kit.tasks(row.workspace_id, row.clockify_project_id!)).find((t) => t.id === u.taskId)?.name ?? null) : null;
      ch.service = { id: name ? await serviceByName(db, row.workspace_id, name) : null, name };
    }
    if ((u.location ?? null) !== (row.location || null)) ch.location = u.location ?? null;
    if ((u.room ?? null) !== (row.room || null)) ch.room = u.room ?? null;
    if (u.status !== undefined && a.nextStatus !== row.session_status && a.nextStatus !== null) ch.status = a.nextStatus;

    const tally = new Tally();
    const extra = { scope: a.scope };
    const userId = req.auth!.user.id;
    const closeBy = (r: MadeRow) => localSpan(r.start_at, r.end_at, tz).date;
    const others =
      a.scope === 'following'
        ? made.filter((r) => r.id !== row.id && closeBy(r) > oldDate && !madeCancelled(r, rules))
        : made.filter((r) => r.id !== row.id && chosen!.includes(r.id));

    // This session, the way a single edit does it. For "following" it is the main change: a failure stops everything.
    let saved: EntryRow = row;
    // The session itself: a new therapist means a new entry, anything else an update.
    const applyOrigin = async (): Promise<{ status: 'updated' | 'unchanged' | 'updated_old_kept'; row: EntryRow }> => {
      if (!a.staff) return kit.apply(req, row, target, settings, extra);
      const out = await recreate(req, row, target, a.staff.id, extra);
      return { status: out.oldKept ? 'updated_old_kept' : 'updated', row: out.row };
    };
    const originIn = a.scope === 'following' || chosen!.includes(row.id);
    if (originIn) {
      if (a.scope === 'following') {
        const out = await applyOrigin();
        saved = out.row;
        if (out.status === 'unchanged') tally.unchanged++;
        else tally.changed++;
        if (out.status === 'updated_old_kept') tally.fail('old_not_deleted');
      } else {
        await count(req, tally, async () => {
          const out = await applyOrigin();
          saved = out.row;
          return out.status;
        });
      }
    }

    // The standing session changes from this date, and the made rows follow it (the job must see a row each week).
    let standingChange: 'updated' | 'split' | null = null;
    if (a.scope === 'following') {
      const patch: StandingPatch = {
        ...(ch.service ? { serviceId: ch.service.id ?? undefined } : {}),
        ...(ch.staff ? { staffId: ch.staff.id } : {}),
        ...(ch.weekday !== undefined ? { weekday: ch.weekday } : {}),
        ...(ch.start !== undefined ? { start: ch.start } : {}),
        ...(ch.minutes !== undefined ? { minutes: ch.minutes } : {}),
        ...(ch.location !== undefined ? { location: ch.location } : {}),
        ...(ch.room !== undefined ? { room: ch.room } : {}),
      };
      if (ch.service && !patch.serviceId) {
        throw new HttpError(400, 'service_unknown', 'The standing session needs a service the clinic knows. Change this session only.');
      }
      if (patchedFields(patch).length) {
        const from = newSpan.date < oldDate ? newSpan.date : oldDate;
        standingChange = await withTransaction(db, async (tx) => {
          const st = await loadStandingRow(tx, standing.id, true);
          if (!st || st.deleted) throw new HttpError(409, 'not_standing', 'The standing session was removed. Reload the page.');
          const out = await changeStandingFrom(tx, req, st, from, patch, extra);
          await followStanding(tx, userId, st.id, out.standingId, from, patch);
          return out.kind;
        });
      }
      // This session's own draft row takes what it has now (kept in its week).
      if (originIn && row.end_at) {
        const date = mondayOf(newSpan.date) === mondayOf(oldDate) ? newSpan.date : oldDate;
        await syncMadeRow(
          db,
          saved.clockify_id,
          { date, start: clockOf(newSpan.startMin), minutes: newMinutes, location: target.location, room: target.room, ...(ch.service?.id ? { serviceId: ch.service.id } : {}) },
          userId,
        );
      }
    } else if (originIn) {
      const date = mondayOf(newSpan.date) === mondayOf(oldDate) ? newSpan.date : oldDate;
      await syncMadeRow(db, saved.clockify_id, { date, start: clockOf(newSpan.startMin), minutes: newMinutes, location: target.location, room: target.room, ...(ch.service?.id ? { serviceId: ch.service.id } : {}) }, userId);
    }

    // The other sessions, each on its own.
    const ordered = ch.status !== undefined;
    if (Object.keys(ch).length) {
      const sorted = others.map((r) => r).sort((x, y) => x.start_at.getTime() - y.start_at.getTime());
      const rows = await kit.loadRows(sorted.map((r) => r.id));
      await runAll(sorted, ordered, async (r) => {
        const entry = rows.get(r.id);
        if (!entry) return tally.fail('not_found');
        await count(req, tally, () => changeMade(req, entry, ch, settings, extra));
      });
    } else {
      tally.unchanged += others.length;
    }

    const result = tally.result();
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.series_updated',
      outcome: result.failed && !result.changed && !result.unchanged ? 'failure' : 'success',
      entityType: 'clockify_time_entries',
      entityId: row.id,
      metadata: {
        scope: a.scope,
        standingSessionId: standing.id,
        requested: others.length + (originIn ? 1 : 0),
        changed: result.changed,
        unchanged: result.unchanged,
        failed: result.failed,
        fields: Object.keys(ch),
        ...(standingChange ? { standing: standingChange } : {}),
      },
    });
    if (result.changed) await kit.queueSync(req, RESYNC_DELAY_SECONDS);
    else if (result.errors.some((e) => e.code === 'changed_in_clockify')) await kit.queueSync(req);

    // Re-read this session: an edit that wasn't applied to it leaves it as it was.
    const fresh = originIn ? saved : await kit.loadRow(row.id);
    return { ...(await kit.detail(req, fresh, settings)), series: result };
  }

  // ─── DELETE with a scope ───

  async function remove(req: FastifyRequest, row: EntryRow, scope: Exclude<EditScope, 'one'>, ids: string[] | undefined): Promise<ScopeResult> {
    await needPlan(req);
    const settings = await loadClinicSettings(db);
    const { standing, made, rules, date } = await seriesOrThrow(row, settings);
    const chosen = scope === 'chosen' ? chosenOf(made, ids) : null;
    const extra = { scope };
    const tally = new Tally();
    const userId = req.auth!.user.id;
    const dateOf = (r: MadeRow) => localSpan(r.start_at, r.end_at, tz).date;

    let standingChange: 'removed' | 'ended' | null = null;
    let dropped = 0;
    if (scope === 'following') {
      // This session first: a failure stops everything, as a single delete does.
      await kit.remove(req, row, extra);
      tally.changed++;
      const later = made.filter((r) => r.id !== row.id && dateOf(r) > date && !madeCancelled(r, rules));
      const txOut = await withTransaction(db, async (tx) => {
        const st = await loadStandingRow(tx, standing.id, true);
        if (!st || st.deleted) throw new HttpError(409, 'not_standing', 'The standing session was removed. Reload the page.');
        const kind = await endStandingFrom(tx, req, st, date, extra);
        return { kind, dropped: await dropDraftsFrom(tx, userId, st.id, date) };
      });
      standingChange = txOut.kind;
      dropped = txOut.dropped;
      const rows = await kit.loadRows(later.map((r) => r.id));
      await runAll(later, false, async (r) => {
        const entry = rows.get(r.id);
        if (!entry) return tally.fail('not_found');
        await count(req, tally, () => delOne(req, entry, extra));
      });
    } else {
      const rows = await kit.loadRows(chosen!);
      await runAll(chosen!, false, async (id) => {
        const entry = rows.get(id);
        if (!entry) return tally.fail('not_found');
        await count(req, tally, () => delOne(req, entry, extra));
      });
    }

    const result = tally.result();
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.series_deleted',
      outcome: result.changed ? 'success' : 'failure',
      entityType: 'clockify_time_entries',
      entityId: row.id,
      metadata: {
        scope,
        standingSessionId: standing.id,
        deleted: result.changed,
        failed: result.failed,
        ...(standingChange ? { standing: standingChange, draftsDropped: dropped } : {}),
      },
    });
    if (result.changed || result.errors.some((e) => e.code === 'changed_in_clockify' || e.code === 'not_found')) await kit.queueSync(req);
    return result;
  }

  // ─── The standing sessions side ───

  /** `appointments.edit` to change them, `appointments.delete` to delete them. */
  const needFor = (req: FastifyRequest, mode: MadeMode) => requirePermission(db, mode === 'update' ? 'appointments.edit' : 'appointments.delete')(req);

  /** Sessions made from these standing sessions, on or after a date, that a change or removal of them would reach. */
  async function madeList(req: FastifyRequest, q: StandingMadeQuery): Promise<StandingMadeResponse> {
    await needPlan(req);
    await needFor(req, q.mode);
    const ids = [...new Set(q.standingSessionIds)];
    const recreateOk = canRecreate(req);
    const settings = await loadClinicSettings(db);
    const standings = new Map<string, StandingRow>();
    for (const id of ids) {
      const st = await loadStandingRow(db, id);
      if (st) standings.set(id, st);
    }
    const sessions = (await loadMade(db, ids, config.clockify.workspaceIds, { clientNames: true }))
      .filter((r) => {
        const span = localSpan(r.start_at, r.end_at, tz);
        if (span.date < q.from || madeCancelled(r, settings.nameRules)) return false;
        if (q.mode === 'delete') return true;
        const st = standings.get(r.standing_session_id);
        if (!st || st.deleted) return false;
        // Only sessions that differ from the standing session's values now (the therapist only for people who may recreate sessions).
        if (recreateOk && r.clockify_user_id !== st.staff_user_id) return true;
        return !(
          span.weekday === st.weekday &&
          clockOf(span.startMin) === st.start &&
          Math.round((r.end_at.getTime() - r.start_at.getTime()) / 60_000) === st.minutes &&
          r.task_name === st.service_name &&
          (r.location || null) === (st.location || null) &&
          (r.room || null) === (st.room || null)
        );
      })
      .map((r) => toMadeSession(r, tz, statusLabel(req, r, settings.nameRules)));
    await writeAudit(db, {
      ...auditContext(req),
      action: 'standing_sessions.made_viewed',
      outcome: 'success',
      entityType: 'standing_sessions',
      metadata: { standingSessions: ids.length, count: sessions.length, mode: q.mode },
    });
    return { from: q.from, sessions };
  }

  /** Change (to the standing session's values now) or delete the ticked made sessions in Clockify. */
  async function applyMade(req: FastifyRequest, body: StandingApplyMade): Promise<ScopeResult> {
    await needPlan(req);
    await needFor(req, body.mode);
    const ids = [...new Set(body.entryIds)];
    const settings = await loadClinicSettings(db);
    const recreateOk = canRecreate(req);
    const rows = await kit.loadRows(ids);
    const tally = new Tally();
    const extra = { scope: 'standing' };
    const sorted = ids.map((id) => rows.get(id)).filter((r): r is EntryRow => !!r).sort((x, y) => x.start_at.getTime() - y.start_at.getTime());
    for (const id of ids) if (!rows.has(id)) tally.fail('not_found');
    await runAll(sorted, false, async (entry) => {
      await count(req, tally, async () => {
        const link = await standingOfEntry(db, entry.clockify_id);
        if (!link) throw new HttpError(400, 'not_standing', 'This session isn’t made from a standing session.');
        if (body.mode === 'delete') return delOne(req, entry, extra);
        const st = await loadStandingRow(db, link.standingId);
        if (!st || st.deleted) throw new HttpError(409, 'not_standing', 'Its standing session was removed.');
        return changeMade(
          req,
          entry,
          {
            weekday: st.weekday,
            start: st.start,
            minutes: st.minutes,
            service: { id: st.service_id, name: st.service_name },
            location: st.location,
            room: st.room,
            ...(recreateOk ? { staff: { id: st.staff_id, clockifyUserId: st.staff_user_id } } : {}),
          },
          settings,
          extra,
        );
      });
    });
    const result = tally.result();
    await writeAudit(db, {
      ...auditContext(req),
      action: 'standing_sessions.made_applied',
      outcome: result.failed && !result.changed && !result.unchanged ? 'failure' : 'success',
      entityType: 'standing_sessions',
      metadata: { mode: body.mode, requested: ids.length, changed: result.changed, unchanged: result.unchanged, failed: result.failed },
    });
    if (result.changed) await kit.queueSync(req, RESYNC_DELAY_SECONDS);
    else if (result.errors.some((e) => e.code === 'changed_in_clockify' || e.code === 'not_found')) await kit.queueSync(req);
    return result;
  }

  return { series, update, remove, madeList, applyMade, staffChange, recreate, staffOf };
}
