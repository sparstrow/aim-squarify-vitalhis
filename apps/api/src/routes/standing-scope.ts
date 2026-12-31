import type { FastifyRequest } from 'fastify';
import {
  canAll,
  isTherapistOff,
  type AppointmentDetail,
  type AppointmentSeries,
  type CancellationResult,
  type ClinicSettings,
  type EditScope,
  type MadeMode,
  type MadeSession,
  type ScopeResult,
  type SeriesPreview,
  type SeriesPreviewQuery,
  type SeriesRisk,
  type StandingApplyMade,
  closedAt,
  type StandingMadeQuery,
  type StandingMadeResponse,
  can,
  isOnWeek,
  mondayOfWeek,
  type OffWeeks,
  type OffWeeksQuery,
} from '@vitalhis/shared';
import type { SessionType } from '@vitalhis/shared';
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
import { cancelledSql } from '../lib/clinic-settings.ts';
import { loadClosedDays } from '../lib/holidays.ts';
import { rawTags } from '../lib/clockify-entry.ts';
import { followProgramRow } from '../lib/program-booking.ts';
import { moveSessionRecords } from '../lib/session-records.ts';
import { bookedOfEntry, loadBooked, relinkBooked } from '../lib/booked-series.ts';
import { loadClinicSettings, loadNameRules } from '../lib/clinic-settings.ts';
import { loadSessionTypes, standingTherapist, type TypeLabels } from '../lib/session-type.ts';
import { rowStatus } from '../lib/session-status.ts';
import { followReplacement } from '../lib/time-off-sessions.ts';
import { unmarkOff } from './time-off-sessions.ts';
import {
  changeStandingFrom,
  clockOf,
  dropDraftsFrom,
  endStandingFrom,
  followStanding,
  isoWeekday,
  letGoOffWeek,
  loadMade,
  madeColumns,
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

/**
 * Changing a session that is one of a recurring series: made from a standing session, or booked with
 * "Repeats weekly" (`lib/booked-series.ts`). Only this one, this one and the following ones (a standing
 * session changes from this date, and every session already made from it later changes the same way),
 * all that haven't started yet, or the ticked ones. And, from the standing sessions side, applying a standing
 * session's values to the sessions already made from it. Each session is written to Clockify and audited
 * on its own (the same events a single edit writes, with `scope`), so one failure never undoes the others.
 *
 * PHI: a standing session's series needs `schedule.plan` on top of the appointment permission (it changes
 * the standing session); a booked series needs only the appointment permission. Audit metadata holds ids,
 * field names and counts only. Sessions that have already started are never reached through the series.
 */

/** What to set on a session that was made from a standing session. A field left out stays as it is. */
interface MadeChanges {
  /** ISO weekday: the session moves to that day of its own week. */
  weekday?: number;
  /** Days to move within its own week (an edit moved one session of the series from Tuesday to Thursday: +2). */
  dayShift?: number;
  /** "HH:MM". */
  start?: string;
  minutes?: number;
  /** A service of the client (`name` null: none). */
  service?: { id: string | null; name: string | null };
  location?: string | null;
  room?: string | null;
  /** The Clockify wording of the status. */
  status?: string;
  /** With `status`: false charges a late cancellation and keeps the client's free one. */
  useFree?: boolean;
  /** A new therapist: the session is created for them and the old one deleted (Clockify can't move an entry to another user). */
  staff?: { id: string; clockifyUserId: string };
}

/** What `appointment-edit.ts` lends this file: the single-session machinery, so the rules stay one set. */
export interface EditKit {
  config: Config;
  db: Db;
  loadRow(id: string): Promise<EntryRow>;
  loadRows(ids: string[]): Promise<Map<string, EntryRow>>;
  apply(req: FastifyRequest, row: EntryRow, target: Target, settings: ClinicSettings, extra: Record<string, unknown>): Promise<{ status: 'updated' | 'unchanged'; row: EntryRow; cancellation?: CancellationResult | null }>;
  remove(req: FastifyRequest, row: EntryRow, extra: Record<string, unknown>): Promise<void>;
  tasks(workspaceId: string, projectId: string): Promise<{ id: string; name: string }[]>;
  queueSync(req: FastifyRequest, delaySeconds?: number): Promise<unknown> | undefined;
  clockify(): ClockifyClient;
  tags(workspaceId: string): Promise<{ id: string; name: string }[]>;
  /** Refuses a tag the app doesn't add any more. */
  checkNewTag(name: string): Promise<void>;
  /** The clinic's Session Type options in Clockify. */
  typeLabels(workspaceId: string): Promise<TypeLabels>;
  /** The status new sessions get. */
  defaultStatus(workspaceId: string): Promise<string | null>;
  /** Refuses (audited) a session that is locked or changed in Clockify since the last sync. */
  preflight(req: FastifyRequest, row: EntryRow): Promise<void>;
  detail(req: FastifyRequest, row: EntryRow, settings: ClinicSettings): Promise<AppointmentDetail>;
}

const RESYNC_DELAY_SECONDS = 20;
type Outcome = 'updated' | 'unchanged' | 'deleted' | 'updated_old_kept';
const CONCURRENCY = 4;

/** A date moved by `days`, kept in its own week (Monday to Sunday). */
const shiftInWeek = (date: string, days: number) => {
  const wd = isoWeekday(date) + days;
  return addDaysIso(date, Math.min(7, Math.max(1, wd)) - isoWeekday(date));
};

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

/** The series a session belongs to, with all its sessions still in Clockify. */
type SeriesOf = { kind: 'standing'; standing: StandingRow; made: MadeRow[] } | { kind: 'booked'; seriesId: string; made: MadeRow[] };

/** A session as a series row (for one that isn't, or isn't listed, in a series). */
const madeOfEntry = (r: EntryRow): MadeRow => ({
  id: r.id,
  clockify_id: r.clockify_id,
  workspace_id: r.workspace_id,
  standing_session_id: null,
  client_name: null,
  task_name: r.task_name,
  user_name: r.user_name,
  clockify_user_id: r.clockify_user_id,
  session_status: r.session_status,
  tags: r.tags,
  location: r.location,
  room: r.room,
  start_at: r.start_at,
  end_at: r.end_at ?? r.start_at,
  locked: r.raw.isLocked === true,
});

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
   * What a session is once someone else has it. One day of a standing session given to another
   * therapist is coverage for that session's own; back with them, it's standing again. `whole`: the
   * standing session itself changes hands, so it stays standing. Otherwise what the form said, or as it was.
   */
  async function typeForNewTherapist(row: EntryRow, staffId: string, picked: { type?: SessionType | null; coveringFor?: string | null } = {}, whole = false): Promise<Pick<Target, 'type' | 'coveringFor'>> {
    const own = await standingTherapist(db, row.clockify_id);
    if (own) return whole || own.id === staffId ? { type: 'standing', coveringFor: null } : { type: 'coverage', coveringFor: own.id };
    if (picked.type !== undefined) return { type: picked.type, coveringFor: picked.type === 'coverage' ? (picked.coveringFor ?? null) : null };
    const now = (await loadSessionTypes(db, [row.id], await loadNameRules(db), tz)).get(row.id);
    const covered = picked.coveringFor !== undefined ? picked.coveringFor : (now?.coveringFor?.id ?? null);
    // Back with the one who was covered: not coverage any more.
    if (covered === staffId) return { type: null, coveringFor: null };
    return { type: now?.type ?? null, coveringFor: now?.type === 'coverage' ? covered : null };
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
    // The old therapist's time off doesn't go with it: for someone else it's a normal session.
    if (isTherapistOff(target.status, await loadNameRules(db))) target = unmarkOff(row, await kit.defaultStatus(row.workspace_id), target);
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
    if (target.tagIds.some((id) => !had.has(id)))
      for (const t of await kit.tags(row.workspace_id)) {
        if (had.has(t.id) || !target.tagIds.includes(t.id)) continue;
        await kit.checkNewTag(t.name);
        had.set(t.id, t.name);
      }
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
    const typeName = target.type === undefined ? row.session_type : target.type ? (await kit.typeLabels(row.workspace_id))[target.type] : null;
    setField(config.clockify.typeFieldId, typeName);
    const coveredStaffId = target.coveringFor ?? null;
    if (coveredStaffId === st.id) throw new HttpError(400, 'covers_self', 'A therapist can’t cover for themselves. Pick who was away.');
    const customFields: EntryUpdate['customFields'] = [...fields].map(([customFieldId, value]) => ({ customFieldId, value }));

    const userId = req.auth!.user.id;
    const res = await bookSession({
      db,
      api: kit.clockify(),
      ctx: auditContext(req),
      workspaceId: row.workspace_id,
      workspaceIds: config.clockify.workspaceIds,
      timeZone: config.timeZone,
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
      type: typeName,
      coveredStaffId,
      onCreated: async (created) => {
        // Keep the link first: from here the job must never make this session again.
        await db.query(`UPDATE draft_sessions SET clockify_entry_id = $2, staff_id = $3, updated_by = $4 WHERE clockify_entry_id = $1 AND deleted_at IS NULL`, [row.clockify_id, created.id, st.id, userId]);
        await relinkBooked(db, row.workspace_id, row.clockify_id, created.id);
        await followProgramRow(db, userId, row.clockify_id, { clockifyId: created.id, staffId: st.id });
      },
      auditMetadata: { ...extra, replaces: row.id },
    });
    if (res.status === 'duplicate') throw new HttpError(409, 'duplicate', res.message);
    if (res.status === 'failed') throw new HttpError(res.code === 'clockify_failed' ? 502 : 409, res.code, res.message);
    // The new session takes the old one's place, so its notes go with it.
    await withTransaction(db, async (tx) => {
      await followReplacement(tx, row.id, res.id);
      await moveSessionRecords(tx, auditContext(req), row.id, res.id);
    });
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
  async function changeMade(req: FastifyRequest, row: EntryRow, ch: MadeChanges, settings: ClinicSettings, extra: Record<string, unknown>, whole: boolean, cancellations: CancellationResult[] = []) {
    if (!row.end_at) throw new HttpError(409, 'running', 'This session is still running in Clockify.');
    const span = localSpan(row.start_at, row.end_at, tz);
    const date = ch.weekday !== undefined ? addDaysIso(span.date, ch.weekday - span.weekday) : ch.dayShift ? shiftInWeek(span.date, ch.dayShift) : span.date;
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
      useFree: ch.useFree,
    };
    let live = row;
    let status: 'updated' | 'unchanged' | 'updated_old_kept';
    if (ch.staff && ch.staff.clockifyUserId !== row.clockify_user_id) {
      const out = await recreate(req, row, { ...target, ...(await typeForNewTherapist(row, ch.staff.id, {}, whole)) }, ch.staff.id, extra);
      live = out.row;
      status = out.oldKept ? 'updated_old_kept' : 'updated';
    } else {
      const out = await kit.apply(req, row, target, settings, extra);
      live = out.row;
      status = out.status;
      if (out.cancellation) cancellations.push(out.cancellation);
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

  /** The series of a session (a standing session that still exists, or a booked series), or null. */
  async function seriesOfRow(row: EntryRow): Promise<SeriesOf | null> {
    const link = await standingOfEntry(db, row.clockify_id);
    if (link) {
      const standing = await loadStandingRow(db, link.standingId);
      if (standing && !standing.deleted) return { kind: 'standing', standing, made: await loadMade(db, [standing.id], config.clockify.workspaceIds) };
    }
    const seriesId = await bookedOfEntry(db, row.workspace_id, row.clockify_id);
    return seriesId ? { kind: 'booked', seriesId, made: await loadBooked(db, seriesId, config.clockify.workspaceIds) } : null;
  }

  /** A standing session's series (or none) needs schedule.plan; a booked series only the appointment permission. */
  async function needFor(req: FastifyRequest, s: SeriesOf | null) {
    if (s?.kind !== 'booked') await needPlan(req);
  }

  /** Not started yet: only such sessions are reached through the series. */
  const upcoming = (r: MadeRow, now: number) => r.start_at.getTime() > now;
  /** Starts inside the notice hours from now (changing or cancelling it now is late). */
  const lateAt = (start: Date, now: number, noticeHours: number) => start.getTime() > now && start.getTime() < now + noticeHours * 3_600_000;

  /** This session and the series' sessions that haven't started yet (not cancelled): the ones a scope can reach. */
  function listable(s: SeriesOf, row: EntryRow, rules: ClinicSettings['nameRules'], now: number): MadeRow[] {
    const own = s.made.some((r) => r.id === row.id) ? [] : [madeOfEntry(row)];
    return [...own, ...s.made.filter((r) => r.id === row.id || (upcoming(r, now) && !madeCancelled(r, rules)))].sort(
      (x, y) => x.start_at.getTime() - y.start_at.getTime() || x.id.localeCompare(y.id),
    );
  }

  /** The sessions of the series a scope reaches, besides this one, and whether this one is in it. */
  function reach(s: SeriesOf, row: EntryRow, scope: Exclude<EditScope, 'one'>, ids: string[] | undefined, rules: ClinicSettings['nameRules'], now: number) {
    const list = listable(s, row, rules, now);
    if (scope === 'chosen') {
      const chosen = chosenOf(list, ids);
      return { originIn: chosen.includes(row.id), others: list.filter((r) => r.id !== row.id && chosen.includes(r.id)) };
    }
    const others = list.filter((r) => r.id !== row.id);
    return { originIn: true, others: scope === 'following' ? others.filter((r) => r.start_at > row.start_at) : others };
  }

  /** This session and the series' sessions from now on (this one marked), or nothing when it isn't part of a series. */
  async function series(req: FastifyRequest, id: string): Promise<AppointmentSeries> {
    const row = await kit.loadRow(id);
    const s = await seriesOfRow(row);
    await needFor(req, s);
    const settings = await loadClinicSettings(db);
    const notice = settings.statusBilling.noticeHours;
    const now = Date.now();
    let sessions: MadeSession[] = [];
    let fromDate: string | null = null;
    if (s) {
      sessions = listable(s, row, settings.nameRules, now).map((r) => toMadeSession(r, tz, statusLabel(req, r, settings.nameRules), r.id === id, lateAt(r.start_at, now, notice)));
      fromDate = localSpan(row.start_at, row.end_at ?? row.start_at, tz).date;
    }
    await writeAudit(db, { ...auditContext(req), action: 'appointment.series_viewed', outcome: 'success', entityType: 'clockify_time_entries', entityId: id, metadata: { count: sessions.length, kind: s?.kind ?? null } });
    return { kind: s?.kind ?? null, standingSessionId: s?.kind === 'standing' ? s.standing.id : null, noticeHours: notice, fromDate, sessions };
  }

  /** The series of `row`, or a 400 when it isn't part of one. */
  async function seriesOrThrow(row: EntryRow): Promise<SeriesOf> {
    if (!row.end_at) throw new HttpError(409, 'running', 'This session is still running in Clockify.');
    const s = await seriesOfRow(row);
    if (!s) throw new HttpError(400, 'not_standing', 'This session isn’t part of a recurring series, so it can only change by itself.');
    return s;
  }

  /** The ticked sessions must be sessions of this series that a scope can reach; nothing else can be reached this way. */
  function chosenOf(made: MadeRow[], ids: string[] | undefined): string[] {
    const known = new Set(made.map((r) => r.id));
    const list = [...new Set(ids ?? [])];
    if (!list.length || list.some((id) => !known.has(id))) throw new HttpError(400, 'not_in_series', 'Pick sessions from the list.');
    return list;
  }

  // ─── POST /api/appointments/:id/series-preview ───

  /**
   * Which sessions a scoped change or delete would reach, where each ends up, and what is risky about it
   * (locked in Clockify, inside the notice hours, the clinic closed on its new day). Nothing is changed.
   */
  async function preview(req: FastifyRequest, id: string, q: SeriesPreviewQuery): Promise<SeriesPreview> {
    await requirePermission(db, q.mode === 'update' ? 'appointments.edit' : 'appointments.delete')(req);
    const row = await kit.loadRow(id);
    if (!row.end_at) throw new HttpError(409, 'running', 'This session is still running in Clockify.');
    const s = q.scope === 'one' ? null : await seriesOrThrow(row);
    if (s) await needFor(req, s);
    const settings = await loadClinicSettings(db);
    const notice = settings.statusBilling.noticeHours;
    const now = Date.now();
    const reached = s ? reach(s, row, q.scope as Exclude<EditScope, 'one'>, q.ids, settings.nameRules, now) : { originIn: true, others: [] as MadeRow[] };
    const self = s?.made.find((r) => r.id === row.id) ?? madeOfEntry(row);
    const list = [...(reached.originIn ? [self] : []), ...reached.others].sort((x, y) => x.start_at.getTime() - y.start_at.getTime());

    // Where each one ends up: this one exactly as edited, the others by the same day shift, start and length.
    const oldSpan = localSpan(row.start_at, row.end_at, tz);
    const moved = q.mode === 'update' && q.start && q.end ? { span: localSpan(new Date(q.start), new Date(q.end), tz), minutes: Math.round((new Date(q.end).getTime() - new Date(q.start).getTime()) / 60_000) } : null;
    const oldMinutes = Math.round((row.end_at.getTime() - row.start_at.getTime()) / 60_000);
    const placed = await Promise.all(
      list.map(async (r) => {
        if (!moved) return { r, date: null as string | null, startMin: 0, minutes: 0, at: r.start_at };
        const span = localSpan(r.start_at, r.end_at, tz);
        const own = Math.round((r.end_at.getTime() - r.start_at.getTime()) / 60_000);
        const date = r.id === row.id ? moved.span.date : moved.span.weekday !== oldSpan.weekday ? shiftInWeek(span.date, moved.span.weekday - oldSpan.weekday) : span.date;
        const startMin = r.id === row.id || moved.span.startMin !== oldSpan.startMin ? moved.span.startMin : span.startMin;
        const minutes = r.id === row.id || moved.minutes !== oldMinutes ? moved.minutes : own;
        return { r, date, startMin, minutes, at: await localInstant(db, tz, date, clockOf(startMin)) };
      }),
    );
    const dates = placed.flatMap((p) => (p.date ? [p.date] : [])).sort();
    const closedDays = dates.length ? await loadClosedDays(db, dates[0]!, dates[dates.length - 1]!) : [];
    const sessions: SeriesPreview['sessions'] = placed.map((p) => {
      const risks: SeriesRisk[] = [];
      if (p.r.locked) risks.push('locked');
      if (lateAt(p.r.start_at, now, notice) || (p.date && lateAt(p.at, now, notice))) risks.push('late');
      const location = q.location !== undefined ? q.location : p.r.location;
      if (p.date && closedAt(closedDays, { date: p.date, startMin: p.startMin, endMin: Math.min(p.startMin + p.minutes, 24 * 60) }, location)) risks.push('clinic_closed');
      return {
        ...toMadeSession(p.r, tz, statusLabel(req, p.r, settings.nameRules), p.r.id === row.id, risks.includes('late')),
        ...(p.date ? { newDate: p.date, newStart: clockOf(p.startMin) } : {}),
        risks,
      };
    });
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointment.series_previewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      entityId: row.id,
      metadata: { scope: q.scope, mode: q.mode, kind: s?.kind ?? null, count: sessions.length, risky: sessions.filter((x) => x.risks.length).length },
    });
    return { sessions, noticeHours: notice };
  }

  // ─── PATCH with a scope ───

  async function update(
    req: FastifyRequest,
    a: {
      row: EntryRow;
      /** What the form sent: the new start and end, and the fields the change is read from. */
      u: { projectId: string; taskId: string | null; start: string; end: string; location: string | null; room: string | null; status?: string; useFree?: boolean };
      target: Target;
      scope: Exclude<EditScope, 'one'>;
      ids?: string[];
      settings: ClinicSettings;
      nextStatus: string | null;
      staff?: { id: string; clockifyUserId: string; name: string } | null;
    },
  ): Promise<AppointmentDetail & { series: ScopeResult; cancellations?: CancellationResult[] }> {
    const { row, u, target, settings } = a;
    const s = await seriesOrThrow(row);
    await needFor(req, s);
    if (u.projectId !== row.clockify_project_id) {
      throw new HttpError(400, 'scope_client', 'Moving a session to another client changes only that session.');
    }
    const oldDate = localSpan(row.start_at, row.end_at!, tz).date;
    const { originIn, others } = reach(s, row, a.scope, a.ids, settings.nameRules, Date.now());

    // What changed on this session: the same change goes to the others.
    const newSpan = localSpan(new Date(u.start), new Date(u.end), tz);
    const oldSpan = localSpan(row.start_at, row.end_at!, tz);
    const oldMinutes = Math.round((row.end_at!.getTime() - row.start_at.getTime()) / 60_000);
    const newMinutes = Math.round((new Date(u.end).getTime() - new Date(u.start).getTime()) / 60_000);
    const ch: MadeChanges = {};
    if (a.staff) ch.staff = a.staff;
    // A standing session has one weekday; a booked series may have several, so each moves by the same days.
    if (newSpan.weekday !== oldSpan.weekday) {
      if (s.kind === 'standing') ch.weekday = newSpan.weekday;
      else ch.dayShift = newSpan.weekday - oldSpan.weekday;
    }
    if (newSpan.startMin !== oldSpan.startMin) ch.start = clockOf(newSpan.startMin);
    if (newMinutes !== oldMinutes) ch.minutes = newMinutes;
    if (u.taskId !== row.clockify_task_id) {
      const name = u.taskId ? ((await kit.tasks(row.workspace_id, row.clockify_project_id!)).find((t) => t.id === u.taskId)?.name ?? null) : null;
      ch.service = { id: name ? await serviceByName(db, row.workspace_id, name) : null, name };
    }
    if ((u.location ?? null) !== (row.location || null)) ch.location = u.location ?? null;
    if ((u.room ?? null) !== (row.room || null)) ch.room = u.room ?? null;
    if (u.status !== undefined && a.nextStatus !== row.session_status && a.nextStatus !== null) {
      ch.status = a.nextStatus;
      if (u.useFree !== undefined) ch.useFree = u.useFree;
    }

    const tally = new Tally();
    const cancellations: CancellationResult[] = [];
    const extra = { scope: a.scope };
    const userId = req.auth!.user.id;
    // "This and following" / "All events" stop at this session's failure, as a single edit does; ticked ones don't.
    const wholeSeries = a.scope === 'following' || a.scope === 'all';

    // This session, the way a single edit does it. For "following" it is the main change: a failure stops everything.
    let saved: EntryRow = row;
    // The session itself: a new therapist means a new entry, anything else an update.
    const applyOrigin = async (): Promise<{ status: 'updated' | 'unchanged' | 'updated_old_kept'; row: EntryRow }> => {
      if (!a.staff) {
        const out = await kit.apply(req, row, target, settings, extra);
        if (out.cancellation) cancellations.push(out.cancellation);
        return out;
      }
      const out = await recreate(req, row, { ...target, ...(await typeForNewTherapist(row, a.staff.id, {}, wholeSeries)) }, a.staff.id, extra);
      return { status: out.oldKept ? 'updated_old_kept' : 'updated', row: out.row };
    };
    if (originIn) {
      if (wholeSeries) {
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
    if (s.kind === 'standing' && wholeSeries) {
      const standing = s.standing;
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
        throw new HttpError(400, 'service_unknown', 'The recurring session needs a service the clinic knows. Change this session only.');
      }
      if (patchedFields(patch).length) {
        // "All events" changes it from today; "following" from this session's date (or its new one, if earlier).
        const from = a.scope === 'all' ? clinicToday(tz) : newSpan.date < oldDate ? newSpan.date : oldDate;
        standingChange = await withTransaction(db, async (tx) => {
          const st = await loadStandingRow(tx, standing.id, true);
          if (!st || st.deleted) throw new HttpError(409, 'not_standing', 'The recurring session was removed. Reload the page.');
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
        await count(req, tally, () => changeMade(req, entry, ch, settings, extra, wholeSeries, cancellations));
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
        kind: s.kind,
        ...(s.kind === 'standing' ? { standingSessionId: s.standing.id } : { seriesId: s.seriesId }),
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
    return { ...(await kit.detail(req, fresh, settings)), series: result, ...(cancellations.length ? { cancellations } : {}) };
  }

  // ─── DELETE with a scope ───

  async function remove(req: FastifyRequest, row: EntryRow, scope: Exclude<EditScope, 'one'>, ids: string[] | undefined): Promise<ScopeResult> {
    const s = await seriesOrThrow(row);
    await needFor(req, s);
    const settings = await loadClinicSettings(db);
    const { originIn, others } = reach(s, row, scope, ids, settings.nameRules, Date.now());
    const date = localSpan(row.start_at, row.end_at!, tz).date;
    const extra = { scope };
    const tally = new Tally();
    const userId = req.auth!.user.id;

    let standingChange: 'removed' | 'ended' | null = null;
    let dropped = 0;
    if (scope === 'following' || scope === 'all') {
      // This session first: a failure stops everything, as a single delete does.
      await kit.remove(req, row, extra);
      tally.changed++;
      if (s.kind === 'standing') {
        // The standing session ends (or is removed) from this date, or from today for "All events".
        const from = scope === 'all' ? clinicToday(tz) : date;
        const txOut = await withTransaction(db, async (tx) => {
          const st = await loadStandingRow(tx, s.standing.id, true);
          if (!st || st.deleted) throw new HttpError(409, 'not_standing', 'The recurring session was removed. Reload the page.');
          const kind = await endStandingFrom(tx, req, st, from, extra);
          return { kind, dropped: await dropDraftsFrom(tx, userId, st.id, from) };
        });
        standingChange = txOut.kind;
        dropped = txOut.dropped;
      }
      const rows = await kit.loadRows(others.map((r) => r.id));
      await runAll(others, false, async (r) => {
        const entry = rows.get(r.id);
        if (!entry) return tally.fail('not_found');
        await count(req, tally, () => delOne(req, entry, extra));
      });
    } else {
      const chosen = [...(originIn ? [row.id] : []), ...others.map((r) => r.id)];
      const rows = await kit.loadRows(chosen);
      await runAll(chosen, false, async (id) => {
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
        kind: s.kind,
        ...(s.kind === 'standing' ? { standingSessionId: s.standing.id } : { seriesId: s.seriesId }),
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
  const needMode = (req: FastifyRequest, mode: MadeMode) => requirePermission(db, mode === 'update' ? 'appointments.edit' : 'appointments.delete')(req);

  /** Sessions made from these standing sessions, on or after a date, that a change or removal of them would reach. */
  async function madeList(req: FastifyRequest, q: StandingMadeQuery): Promise<StandingMadeResponse> {
    await needPlan(req);
    await needMode(req, q.mode);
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
        const st = standings.get(r.standing_session_id!);
        // In a week it's off now it isn't one of its dates: the off-weeks pop-up asked about those.
        if (!st || st.deleted || !isOnWeek({ everyWeeks: st.every_weeks, anchorWeek: st.anchor_week }, span.date)) return false;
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

  /** What a recurring session has, from now, in the weeks it would be off if it came every 2 weeks with `anchorWeek` on. Reads only. */
  async function offWeeks(req: FastifyRequest, q: OffWeeksQuery): Promise<OffWeeks> {
    const st = await loadStandingRow(db, q.standingSessionId);
    const { rows: seen } = await db.query(`SELECT 1 FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [st?.client_id ?? null, config.clockify.workspaceIds]);
    if (!st || st.deleted || !seen[0]) throw new HttpError(404, 'not_found', 'This recurring session no longer exists. Reload the page.');
    const settings = await loadClinicSettings(db);
    const { noticeHours } = settings.statusBilling;
    const monday = mondayOfWeek(q.anchorWeek);
    // The week it was made for: one moved by hand to another week still belongs to its own.
    const off = `((date_trunc('week', d.on_date::timestamp)::date - $2::date) / 7) % 2 <> 0`;
    const { rows } = await db.query<MadeRow>(
      `SELECT ${madeColumns('d.standing_session_id')}
         FROM draft_sessions d JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id AND e.workspace_id = ANY($3::text[])
        WHERE d.standing_session_id = $1 AND d.deleted_at IS NULL AND e.deleted_in_source_at IS NULL AND e.end_at IS NOT NULL AND e.start_at > now()
          AND NOT ${cancelledSql('e', settings.nameRules)} AND ${off}
        ORDER BY e.start_at, e.id`,
      [st.id, monday, config.clockify.workspaceIds],
    );
    const { rows: drafts } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM draft_sessions d WHERE d.standing_session_id = $1 AND d.deleted_at IS NULL AND d.clockify_entry_id IS NULL AND d.on_date >= $3::date AND ${off}`,
      [st.id, monday, clinicToday(tz)],
    );
    const now = Date.now();
    const sessions = rows.map((r) => toMadeSession(r, tz, statusLabel(req, r, settings.nameRules), false, lateAt(r.start_at, now, noticeHours)));
    await writeAudit(db, {
      ...auditContext(req),
      action: 'standing_sessions.made_viewed',
      outcome: 'success',
      entityType: 'standing_sessions',
      metadata: { standingSessions: 1, count: sessions.length, drafts: drafts[0]!.n, mode: 'off_weeks' },
    });
    return { sessions, drafts: drafts[0]!.n, noticeHours, canDelete: can(req.auth!.user.permissions, 'appointments.delete') };
  }

  /** Change (to the standing session's values now) or delete the ticked made sessions in Clockify. */
  async function applyMade(req: FastifyRequest, body: StandingApplyMade): Promise<ScopeResult> {
    await needPlan(req);
    await needMode(req, body.mode);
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
        if (!link) throw new HttpError(400, 'not_standing', 'This session isn’t made from a recurring session.');
        if (body.mode === 'delete') {
          const done = await delOne(req, entry, extra);
          await letGoOffWeek(db, req.auth!.user.id, entry.clockify_id);
          return done;
        }
        const st = await loadStandingRow(db, link.standingId);
        if (!st || st.deleted) throw new HttpError(409, 'not_standing', 'Its recurring session was removed.');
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
          true,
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

  return { series, preview, update, remove, madeList, offWeeks, applyMade, staffChange, recreate, typeForNewTherapist, staffOf };
}
