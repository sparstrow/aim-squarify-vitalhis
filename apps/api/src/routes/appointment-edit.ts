import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  APPOINTMENT_READ_PERMISSIONS,
  addStandingSchema,
  appointmentBulkDeleteSchema,
  appointmentScopeSchema,
  seriesPreviewQuerySchema,
  standingApplyMadeSchema,
  standingMadeQuerySchema,
  offWeeksQuerySchema,
  normName,
  appointmentBulkUpdateSchema,
  appointmentCreateSchema,
  appointmentUpdateSchema,
  closedAt,
  cancelledStatusNames,
  canAddTag,
  isHolidayStatus,
  isTherapistOff,
  startsWithAny,
  statusPreviewSchema,
  type AppointmentCreateResult,
  type AppointmentBulkDeleteResult,
  type AppointmentBulkResult,
  type AppointmentDetail,
  type AssistantOptions,
  type BookingStatus,
  type CancellationResult,
  type ClinicSettings,
  type ClosedDay,
  type WorkSetting,
  type CreateOptions,
  type EditOptions,
  type NameRules,
  type ServiceOptions,
  type SeriesKind,
  type StatusPreviewResponse,
  PICKABLE_SESSION_TYPES,
  type SessionType,
  type SessionPeople,
  type SessionTypeInfo,
  type TimeOffInfo,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { withTransaction } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsSql, ownSessionsUserId, seesBillable, seesMoney } from '../auth/scope.ts';
import { tagWithoutBilling } from '../lib/billing-tags.ts';
import { HttpError } from '../lib/errors.ts';
import type { Jobs } from '../jobs/index.ts';
import { norm, roomOccupancy } from './locations.ts';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../clockify/client.ts';
import { bookSession } from '../lib/book-session.ts';
import { isServicePaused, SERVICE_PAUSED_TEXT } from '../lib/service-hold.ts';
import { loadAssistantProviders, missingAssistantIds } from '../lib/assistant.ts';
import { loadClinicSettings, loadNameRules, normNameSql, workSettingsSql } from '../lib/clinic-settings.ts';
import { clinicToday, localSpan } from '../lib/clinic-time.ts';
import { offeredOnSql } from '../lib/staff-offers.ts';
import { closedMessage, holidayOption, loadClosedDays } from '../lib/holidays.ts';
import { fetchStatusOptions, pickStatus, rowStatus, statusFor, type StatusFieldOptions } from '../lib/session-status.ts';
import { cancellationResult, undoBefore, decideSessionStatusBilling, KeyedQueue, visiblePreviewOutcome, type SimulatedSession, type StatusUndo } from '../lib/status-billing.ts';
import { priceEntry } from '../lib/pricing.ts';
import { fetchTypeLabels, loadSessionTypes, NO_TYPE_LABELS, savedCoverage, saveCoverage, standingTherapist, typeNotConfigured, type TypeLabels } from '../lib/session-type.ts';
import { usualLocationsByService } from '../lib/service-locations.ts';
import { clientExcluded, isExcludedInClockify } from '../lib/exclusions.ts';
import { genderBlocked, genderBlockedStaff, isGenderBlockedInClockify } from '../lib/gender-rule.ts';
import { createStandingScope } from './standing-scope.ts';
import { markOff, timeOffSessionRoutes } from './time-off-sessions.ts';
import { isTherapistOut, loadTimeOffInfo, saveTimeOffDecision } from '../lib/time-off-sessions.ts';
import { deleteSession, rawTags, readFreshEntry, safeClockifyError, sameSet } from '../lib/clockify-entry.ts';
import { linkBooked, seriesKinds } from '../lib/booked-series.ts';
import { sessionPeople } from '../lib/session-people.ts';
import { addStanding, autoSessionsOn, previewAddStanding, startBookedStanding } from '../lib/add-standing.ts';

/**
 * Viewing one session, and editing it. Edits are written to Clockify first (it is the system of
 * record); our copy is updated right after, and a sync shortly after replaces it with Clockify's.
 */

const idParams = z.object({ id: z.string().uuid() });
const OPTIONS_TTL_MS = 5 * 60_000;
/** Give Clockify's reports a moment to show the edit before re-syncing. */
const RESYNC_DELAY_SECONDS = 20;
/** Sessions written to Clockify at once in a bulk edit (each is a read and a write). */
const BULK_CONCURRENCY = 4;
/** The client, service and tag lists serve both the edit form and the booking form. */
const EDIT_OR_CREATE = ['appointments.edit', 'appointments.create'] as const;

export interface EntryRow {
  id: string;
  workspace_id: string;
  clockify_id: string;
  start_at: Date;
  end_at: Date | null;
  duration_seconds: number | null;
  clockify_project_id: string | null;
  project_name: string | null;
  clockify_task_id: string | null;
  task_name: string | null;
  user_name: string | null;
  clockify_user_id: string | null;
  billable: boolean;
  rate_cents: string | null;
  amount_cents: string | null;
  currency: string | null;
  location: string | null;
  room: string | null;
  tags: string[];
  session_status: string | null;
  /** The Session Type saved in Clockify, as written there. */
  session_type: string | null;
  status_undo: unknown;
  raw: Record<string, unknown>;
}

const ROW_COLUMNS = `id, workspace_id, clockify_id, start_at, end_at, duration_seconds, clockify_project_id, project_name,
  clockify_task_id, task_name, user_name, clockify_user_id, billable, rate_cents, amount_cents, currency, location, room, tags, session_status, session_type, status_undo, raw`;

/** The full state a session should end up in. */
export interface Target {
  projectId: string | null;
  taskId: string | null;
  start: string;
  end: string;
  billable: boolean;
  tagIds: string[];
  location: string | null;
  room: string | null;
  status: string | null;
  /** The type to save (null clears it) and who it covers for (null = nobody, or not known). Left out: as it is. */
  type?: SessionType | null;
  coveringFor?: string | null;
  /** False: a late cancellation is charged, and the client's free one is kept. */
  useFree?: boolean;
}

export async function appointmentEditRoutes(
  app: FastifyInstance,
  { config, db, jobs, clockify }: { config: Config; db: Db; jobs: Pick<Jobs, 'requestClockifySync'> | null; clockify: ClockifyClient | null },
) {
  // Clockify lists change rarely; cache them briefly (per workspace) so the form opens fast.
  const cache = new Map<string, { at: number; value: unknown }>();
  const clientQueue = new KeyedQueue();
  async function cached<T>(key: string, load: () => Promise<T>, fresh = false): Promise<T> {
    const hit = cache.get(key);
    if (!fresh && hit && Date.now() - hit.at < OPTIONS_TTL_MS) return hit.value as T;
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    return value;
  }
  const needClockify = () => {
    if (!clockify) throw new HttpError(409, 'not_configured', 'Clockify isn’t connected, so sessions can’t be edited.');
    return clockify;
  };
  /** A client added since the list was read must be bookable straight away. */
  const clientAddedSince = async (ws: string, at: number) =>
    !!(await db.query(`SELECT 1 FROM clients WHERE workspace_id = $1 AND created_at >= $2 LIMIT 1`, [ws, new Date(at)])).rowCount;
  const projects = async (ws: string, fresh = false) => {
    const at = cache.get(`p:${ws}`)?.at;
    const stale = fresh || (at !== undefined && (await clientAddedSince(ws, at)));
    return cached(`p:${ws}`, () => needClockify().listProjects(ws), stale).catch(safeClockifyError);
  };
  const tags = (ws: string, fresh = false) => cached(`g:${ws}`, () => needClockify().listTags(ws), fresh).catch(safeClockifyError);
  const tasks = (ws: string, projectId: string, fresh = false) =>
    cached(`t:${ws}:${projectId}`, () => needClockify().listTasks(ws, projectId), fresh).catch(safeClockifyError);
  const statusOptions = (ws: string, fresh = false): Promise<StatusFieldOptions> => {
    if (!config.clockify.statusFieldId) return Promise.resolve({ values: [], defaultValue: null });
    return cached(`s:${ws}`, () => fetchStatusOptions(needClockify(), ws, config.clockify.statusFieldId), fresh).catch(safeClockifyError);
  };

  const typeLabels = async (ws: string): Promise<TypeLabels> => {
    if (!config.clockify.typeFieldId) return NO_TYPE_LABELS;
    const rules = await loadNameRules(db);
    return cached(`y:${ws}`, () => fetchTypeLabels(needClockify(), ws, config.clockify.typeFieldId, rules)).catch(safeClockifyError);
  };
  /** The Clockify option to save for a type; throws when the clinic's field isn't set up for it. */
  const typeLabel = async (ws: string, type: SessionType | null): Promise<string | null> => {
    if (!config.clockify.typeFieldId) throw typeNotConfigured();
    if (!type) return null;
    const label = (await typeLabels(ws))[type];
    if (!label) throw typeNotConfigured();
    return label;
  };

  /** ownUserId: only if it is one of this account's linked staff's sessions (see auth/scope.ts). */
  async function loadRow(id: string, ownUserId: string | null = null): Promise<EntryRow> {
    const { rows } = await db.query<EntryRow>(
      `SELECT ${ROW_COLUMNS} FROM clockify_time_entries
        WHERE id = $1 AND deleted_in_source_at IS NULL AND workspace_id = ANY($2::text[]) AND ${ownSessionsSql(3)}`,
      [id, config.clockify.workspaceIds, ownUserId],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This session no longer exists. Reload the list.');
    return rows[0];
  }

  /** Tags as this person sees them: without billing.status, names lose "billable" and tags that say only that are dropped. */
  const shownTags = <T extends { name: string }>(req: FastifyRequest, list: T[]): T[] =>
    seesBillable(req)
      ? list
      : list.flatMap((t) => {
          const name = tagWithoutBilling(t.name);
          return name === null ? [] : [{ ...t, name }];
        });
  /** Tags on the session this person can't see. They stay on it whatever they pick. */
  const hiddenTagIds = (req: FastifyRequest, row: EntryRow) => {
    const all = rawTags(row.raw);
    const shown = new Set(shownTags(req, all).map((t) => t.id));
    return all.filter((t) => !shown.has(t.id)).map((t) => t.id);
  };
  const needBillable = (req: FastifyRequest, value: boolean | undefined) => {
    if (value !== undefined && !seesBillable(req)) throw new HttpError(403, 'billing_only', 'Your access doesn’t include whether sessions are billable.');
  };
  const needStatusField = (value: string | undefined) => {
    if (value !== undefined && !config.clockify.statusFieldId) {
      throw new HttpError(409, 'not_configured', 'Session status isn’t set up for this clinic.');
    }
  };
  async function resolveStatus(ws: string, picked: string, billable: boolean): Promise<string> {
    const hit =
      pickStatus((await statusOptions(ws, false)).values, picked, billable) ??
      pickStatus((await statusOptions(ws, true)).values, picked, billable);
    if (!hit) throw new HttpError(400, 'bad_choice', 'Pick a status from the list.');
    return hit;
  }

  /**
   * A type picked by hand, checked: a session that belongs to a standing session has its type already,
   * and the therapist covered is someone else we know. Nothing to change = {}.
   */
  async function pickedType(row: EntryRow, u: { type?: SessionType | null; coveringFor?: string | null }): Promise<Pick<Target, 'type' | 'coveringFor'>> {
    if (u.type === undefined && u.coveringFor === undefined) return {};
    if (await standingTherapist(db, row.clockify_id)) {
      throw new HttpError(409, 'type_fixed', 'This session belongs to a recurring session, so its type can’t be changed. Change its therapist to record coverage.');
    }
    const type = u.type !== undefined ? u.type : ((await loadSessionTypes(db, [row.id], await loadNameRules(db), config.timeZone)).get(row.id)?.type ?? null);
    if (type !== 'coverage') {
      if (u.coveringFor) throw new HttpError(400, 'not_coverage', 'Only coverage has someone it covers for.');
      return { ...(u.type !== undefined ? { type: u.type } : {}), coveringFor: null };
    }
    if (u.coveringFor) await checkCovered(row.workspace_id, u.coveringFor);
    return { ...(u.type !== undefined ? { type: u.type } : {}), ...(u.coveringFor !== undefined ? { coveringFor: u.coveringFor } : {}) };
  }
  async function checkCovered(ws: string, staffId: string, by?: string | null) {
    const { rows } = await db.query<{ clockify_user_id: string }>(`SELECT clockify_user_id FROM staff WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`, [staffId, ws]);
    if (!rows[0]) throw new HttpError(400, 'staff_not_found', 'Pick one of the listed therapists.');
    if (by && rows[0].clockify_user_id === by) throw new HttpError(400, 'covers_self', 'A therapist can’t cover for themselves. Pick who was away.');
  }

  /** Whether a session is part of a recurring series (for the symbol after the client's name). */
  const kindOf = async (id: string) => (await seriesKinds(db, [id])).get(id);

  const toDetail = (req: FastifyRequest, r: EntryRow, rules: NameRules, assistantMissing = false, recurring?: SeriesKind, typeInfo?: SessionTypeInfo & TimeOffInfo & SessionPeople): AppointmentDetail => {
    const billable = seesBillable(req);
    const t = shownTags(req, rawTags(r.raw));
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      startAt: r.start_at.toISOString(),
      endAt: r.end_at?.toISOString() ?? null,
      durationSeconds: r.duration_seconds,
      clientName: r.project_name,
      serviceName: r.task_name,
      staffName: r.user_name,
      location: r.location,
      room: r.room,
      status: rowStatus(r, rules, billable),
      tags: t.map((x) => x.name),
      billable: billable ? r.billable : null,
      amountCents: !seesMoney(req) || r.amount_cents === null ? null : Number(r.amount_cents),
      currency: r.currency,
      projectId: r.clockify_project_id,
      taskId: r.clockify_task_id,
      tagIds: t.map((x) => x.id),
      savedStatus: r.session_status ? statusFor(r.session_status, billable) : null,
      locked: r.raw.isLocked === true,
      ...(assistantMissing ? { assistantMissing: true } : {}),
      ...(recurring ? { recurring } : {}),
      ...typeInfo,
    };
  };
  /** Its type, what it shows about its therapist's time off, and the profiles its names open. */
  const typeOf = async (req: FastifyRequest, id: string, rules: NameRules): Promise<SessionTypeInfo & TimeOffInfo & SessionPeople> => ({
    ...(await sessionPeople(db, req, [id])).get(id),
    ...(await loadSessionTypes(db, [id], rules, config.timeZone)).get(id),
    ...(await loadTimeOffInfo(db, [id], rules)).get(id),
  });

  app.get('/api/appointments/:id', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const ownUserId = ownSessionsUserId(req);
    // Someone else's session reads as not found, so ids can't be probed.
    const [row, rules] = await Promise.all([loadRow(id, ownUserId), loadNameRules(db)]);
    const missingAssistant = await missingAssistantIds(db, config.timeZone, [row.id]);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointment.viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      entityId: id,
      ...(ownUserId ? { metadata: { scope: 'own' } } : {}),
    });
    return toDetail(req, row, rules, missingAssistant.has(row.id), await kindOf(row.id), await typeOf(req, row.id, rules));
  });

  // Client (project) names are PHI: this list is permission-checked and audited.
  app.get('/api/appointments/edit-options', { preHandler: requirePermission(db, EDIT_OR_CREATE) }, async (req) => {
    const { workspaceId } = z.object({ workspaceId: z.string().max(64) }).parse(req.query);
    if (!config.clockify.workspaceIds.includes(workspaceId)) throw new HttpError(404, 'not_found', 'Unknown workspace.');
    const [clients, tagList, statusOpts, labels, rules] = await Promise.all([projects(workspaceId), tags(workspaceId), statusOptions(workspaceId), typeLabels(workspaceId), loadNameRules(db)]);
    const therapists = await db.query<{ id: string; name: string }>(`SELECT id, name FROM staff WHERE workspace_id = $1 AND deleted_at IS NULL AND active ORDER BY lower(name), id`, [workspaceId]);
    const billable = seesBillable(req);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.edit_options.viewed',
      outcome: 'success',
      entityType: 'clockify_workspace',
      entityId: workspaceId,
      metadata: { clients: clients.length, tags: tagList.length },
    });
    const body: EditOptions = {
      clients,
      tags: shownTags(req, tagList.map((t) => ({ ...t, canAdd: canAddTag(t.name, rules) }))),
      statuses: statusOpts.values.map((v) => statusFor(v, billable)),
      defaultStatus: statusOpts.defaultValue ? statusFor(statusOpts.defaultValue, billable) : null,
      typesOn: PICKABLE_SESSION_TYPES.every((t) => labels[t]),
      therapists: therapists.rows,
    };
    return body;
  });

  app.get('/api/appointments/edit-options/services', { preHandler: requirePermission(db, EDIT_OR_CREATE) }, async (req) => {
    const q = z
      .object({ workspaceId: z.string().max(64), clientId: z.string().regex(/^[\w-]{1,64}$/), staffId: z.string().uuid().optional(), date: z.iso.date().optional() })
      .parse(req.query);
    if (!config.clockify.workspaceIds.includes(q.workspaceId)) throw new HttpError(404, 'not_found', 'Unknown workspace.');
    const list = await tasks(q.workspaceId, q.clientId);
    const { clientId, byService } = await usualLocationsByService(db, q.workspaceId, q.clientId);
    const services = list.map((s) => {
      const usualLocation = byService.get(s.name.trim().toLowerCase());
      return usualLocation === undefined ? s : { ...s, usualLocation };
    });
    // The services on the client's profile and the therapist's, matched to Clockify's by name.
    const [taken, offered] = await Promise.all([
      db.query<{ clientId: string; name: string }>(
        `SELECT c.id AS "clientId", s.name
           FROM clients c
           JOIN client_services cs ON cs.client_id = c.id AND cs.deleted_at IS NULL
           JOIN services s ON s.id = cs.service_id
          WHERE c.workspace_id = $1 AND c.clockify_project_id = $2 AND c.deleted_at IS NULL`,
        [q.workspaceId, q.clientId],
      ),
      q.staffId
        ? db.query<{ name: string; then: boolean }>(
            // Every one on their list, and whether they offer it on the session's date.
            `SELECT s.name, ${offeredOnSql('ss', '$3::date')} AS then FROM staff_services ss JOIN services s ON s.id = ss.service_id
              WHERE ss.staff_id = $1 AND ss.deleted_at IS NULL AND s.workspace_id = $2`,
            [q.staffId, q.workspaceId, q.date ?? clinicToday(config.timeZone)],
          )
        : null,
    ]);
    const idsNamed = (names: { name: string }[]) => {
      const wanted = new Set(names.map((r) => r.name.trim().toLowerCase()));
      return services.filter((s) => wanted.has(s.name.trim().toLowerCase())).map((s) => s.id);
    };
    const clientTakes = taken.rows.length ? idsNamed(taken.rows) : null;
    const staffOffers = offered?.rows.length ? idsNamed(offered.rows.filter((r) => r.then)) : null;
    // Where the client has a service, and which services they take, is client data: record when it was read.
    if (clientId && services.some((s) => 'usualLocation' in s)) {
      await writeAudit(db, { ...auditContext(req), action: 'client.service_locations_viewed', outcome: 'success', entityType: 'clients', entityId: clientId });
    }
    const takenClientId = taken.rows[0]?.clientId;
    if (takenClientId) {
      await writeAudit(db, {
        ...auditContext(req),
        action: 'client.services_viewed',
        outcome: 'success',
        entityType: 'clients',
        entityId: takenClientId,
        metadata: { services: taken.rows.length },
      });
    }
    const body: ServiceOptions = { services, clientTakes, staffOffers };
    return body;
  });

  // ─── Applying an edit (one session; the bulk route calls it once per session) ───

  const findIn = async <T extends { id: string }>(load: (fresh: boolean) => Promise<T[]>, wanted: string) =>
    (await load(false)).find((x) => x.id === wanted) ?? (await load(true)).find((x) => x.id === wanted);

  /** Old tags stay on the sessions that have them, but nobody adds them any more. */
  const checkNewTag = async (name: string) => {
    if (!canAddTag(name, await loadNameRules(db))) throw new HttpError(400, 'old_tag', 'Tags like this aren’t added any more. Use the status, session type or location instead.');
  };

  /**
   * Names for the target's client, service and tags. What the session already has keeps the name we
   * synced (it may be archived in Clockify by now); anything new must be in Clockify's active lists.
   */
  async function resolveNames(row: EntryRow, t: Target) {
    const ws = row.workspace_id;
    const sameProject = t.projectId === row.clockify_project_id;
    let project: { id: string; name: string } | null = null;
    if (t.projectId) {
      project = sameProject ? { id: t.projectId, name: row.project_name ?? '' } : ((await findIn((f) => projects(ws, f), t.projectId)) ?? null);
      if (!project) throw new HttpError(400, 'bad_choice', 'Pick a client from the list.');
    }
    let task: { id: string; name: string } | null = null;
    if (t.taskId) {
      task =
        sameProject && t.taskId === row.clockify_task_id
          ? { id: t.taskId, name: row.task_name ?? '' }
          : t.projectId
            ? ((await findIn((f) => tasks(ws, t.projectId!, f), t.taskId)) ?? null)
            : null;
      if (!task) throw new HttpError(400, 'bad_choice', 'Pick a service for this client from the list.');
    }
    const had = new Map(rawTags(row.raw).map((x) => [x.id, x.name]));
    const newIds = t.tagIds.filter((id) => !had.has(id));
    if (newIds.length) {
      let all = await tags(ws);
      if (newIds.some((id) => !all.some((x) => x.id === id))) all = await tags(ws, true);
      for (const id of newIds) {
        const found = all.find((x) => x.id === id);
        if (!found) throw new HttpError(400, 'bad_choice', 'Pick tags from the list.');
        await checkNewTag(found.name);
        had.set(id, found.name);
      }
    }
    return { project, task, tagList: t.tagIds.map((id) => ({ id, name: had.get(id)! })) };
  }

  const readFresh = (row: EntryRow, fail: (reason: string) => Promise<void>, verb: 'edited' | 'deleted') => readFreshEntry(needClockify(), row, fail, verb);

  /** Runs `fn` over the ids a few at a time: fast enough for a full page, well inside Clockify's rate limit. */
  async function inBatches(ids: string[], fn: (id: string) => Promise<unknown>) {
    const queue = [...ids];
    await Promise.all(
      Array.from({ length: Math.min(BULK_CONCURRENCY, queue.length) }, async () => {
        for (let id = queue.shift(); id !== undefined; id = queue.shift()) await fn(id);
      }),
    );
  }

  async function loadRows(ids: string[]) {
    const { rows } = await db.query<EntryRow>(
      `SELECT ${ROW_COLUMNS} FROM clockify_time_entries
        WHERE id = ANY($1::uuid[]) AND deleted_in_source_at IS NULL AND workspace_id = ANY($2::text[])`,
      [ids, config.clockify.workspaceIds],
    );
    return new Map(rows.map((r) => [r.id, r]));
  }

  /**
   * Writes one session's new state to Clockify, then to our copy, auditing either way. Throws an
   * HttpError (safe message) when it can't. Does not queue a sync: callers do, once.
   */
  async function applyEdit(
    req: FastifyRequest,
    row: EntryRow,
    t: Target,
    rules: NameRules,
    extra: Record<string, unknown> = {},
    statusUndo?: StatusUndo | null,
    closedDays?: readonly ClosedDay[],
  ): Promise<{ status: 'updated' | 'unchanged'; row: EntryRow }> {
    const api = needClockify();
    const ws = row.workspace_id;
    const audit = (outcome: 'success' | 'failure', metadata: Record<string, unknown>) =>
      ({ ...auditContext(req), action: 'appointment.updated' as const, outcome, entityType: 'clockify_time_entries', entityId: row.id, metadata: { ...metadata, ...extra } });

    const { project, task, tagList } = await resolveNames(row, t);
    const label = t.type === undefined ? row.session_type : await typeLabel(ws, t.type);
    const covered = await savedCoverage(db, row.id);
    const covers = t.coveringFor === undefined ? covered : t.coveringFor;
    if (covers && covers !== covered) await checkCovered(ws, covers, row.clockify_user_id);

    // Which fields change - names only, for the audit log.
    const changed = [
      new Date(t.start).getTime() !== row.start_at.getTime() && 'start',
      new Date(t.end).getTime() !== (row.end_at?.getTime() ?? null) && 'end',
      t.projectId !== row.clockify_project_id && 'client',
      t.taskId !== row.clockify_task_id && 'service',
      t.billable !== row.billable && 'billable',
      !sameSet(t.tagIds, rawTags(row.raw).map((x) => x.id)) && 'tags',
      t.location !== row.location && 'location',
      t.room !== row.room && 'room',
      t.status !== row.session_status && 'status',
      label !== row.session_type && 'type',
    ].filter((x): x is string => !!x);
    // Who was covered is kept here only: nothing to write to Clockify for it.
    if (!changed.length) {
      if (covers === covered) return { status: 'unchanged', row };
      await withTransaction(db, async (tx) => {
        await saveCoverage(tx, row.id, covers, req.auth!.user.id);
        await writeAudit(tx, audit('success', { changed: ['coveringFor'] }));
      });
      return { status: 'updated', row };
    }

    // Moving the session to a client this therapist must not be booked with.
    if (changed.includes('client') && t.projectId && row.clockify_user_id && (await isExcludedInClockify(db, ws, row.clockify_user_id, t.projectId))) {
      await writeAudit(db, audit('failure', { reason: 'client_excluded', changed }));
      throw clientExcluded();
    }
    if (changed.includes('client') && t.projectId && row.clockify_user_id && (await isGenderBlockedInClockify(db, ws, row.clockify_user_id, t.projectId))) {
      await writeAudit(db, audit('failure', { reason: 'gender_rule', changed }));
      throw genderBlocked();
    }

    // Moving onto a closed day or location (status/tags/service/billing edits on a holiday stay allowed).
    if (['start', 'end', 'location'].some((c) => changed.includes(c)) && !startsWithAny(t.status, cancelledStatusNames(rules))) {
      const span = localSpan(new Date(t.start), new Date(t.end), config.timeZone);
      const closed = closedAt(closedDays ?? (await loadClosedDays(db, span.date, span.date)), span, t.location);
      if (closed) {
        await writeAudit(db, audit('failure', { reason: 'clinic_closed', changed }));
        throw new HttpError(409, 'clinic_closed', closedMessage(closed));
      }
    }

    // Moving onto a day the service is paused, or to a service that is. One already there can still be changed.
    if (project && !startsWithAny(t.status, cancelledStatusNames(rules))) {
      const date = localSpan(new Date(t.start), new Date(t.end), config.timeZone).date;
      const moved = changed.includes('client') || changed.includes('service') || date !== localSpan(row.start_at, row.end_at ?? row.start_at, config.timeZone).date;
      if (moved && (await isServicePaused(db, ws, project.id, task?.name, date))) {
        await writeAudit(db, audit('failure', { reason: 'service_paused', changed }));
        throw new HttpError(409, 'service_paused', SERVICE_PAUSED_TEXT);
      }
    }

    // A known room must have space for the session (an assistant, supervisor or dyad joins one already there).
    if (t.location && t.room && ['start', 'end', 'client', 'location', 'room'].some((c) => changed.includes(c))) {
      const occ = await roomOccupancy(db, config.clockify.workspaceIds, {
        excludeId: row.id,
        staff: row.clockify_user_id,
        client: t.projectId,
        start: new Date(t.start),
        end: new Date(t.end),
        location: t.location,
      });
      const room = occ?.rooms.find((r) => norm(r.room.clockifyValue) === norm(t.room!));
      if (room?.full) {
        await writeAudit(db, audit('failure', { reason: 'room_full', changed }));
        throw new HttpError(409, 'room_full', 'That room is full at this time. Pick another room or time.');
      }
    }

    const current = await readFresh(row, (reason) => writeAudit(db, audit('failure', { reason })), 'edited');

    // Keep every custom field as Clockify has it (e.g. balances); write location and room only when they change.
    const fields = new Map<string, unknown>((current.customFieldValues ?? []).map((f) => [f.customFieldId, f.value]));
    const setField = (fieldId: string | null, value: string | null) => {
      if (!fieldId) return;
      if (value === null && !fields.has(fieldId)) return;
      fields.set(fieldId, value ?? '');
    };
    if (changed.includes('location')) setField(config.clockify.locationFieldId, t.location);
    if (changed.includes('room')) setField(config.clockify.roomFieldId, t.room);
    if (changed.includes('status')) setField(config.clockify.statusFieldId, t.status);
    if (changed.includes('type')) setField(config.clockify.typeFieldId, label);

    const update: EntryUpdate = {
      start: new Date(t.start).toISOString(),
      end: new Date(t.end).toISOString(),
      billable: t.billable,
      description: current.description ?? '',
      projectId: t.projectId,
      taskId: t.taskId,
      tagIds: t.tagIds,
      customFields: [...fields].map(([customFieldId, value]) => ({ customFieldId, value })),
    };

    try {
      await api.updateEntry(ws, row.clockify_id, update);
    } catch (err) {
      await writeAudit(db, audit('failure', { reason: 'write_failed', changed }));
      safeClockifyError(err);
    }

    // Clockify has it now. Mirror it locally so the list is right straight away; source_hash is
    // blanked (matches no real hash) so the next sync rewrites the row from Clockify's own data.
    const durationSeconds = Math.round((new Date(t.end).getTime() - new Date(t.start).getTime()) / 1000);
    const rate = row.rate_cents === null ? null : Number(row.rate_cents);
    const writeUndo = statusUndo !== undefined;
    const updated = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<EntryRow>(
        `UPDATE clockify_time_entries
            SET start_at = $2, end_at = $3, duration_seconds = $4, clockify_project_id = $5, project_name = $6,
                clockify_task_id = $7, task_name = $8, billable = $9, tags = $10, location = $11, room = $12,
                session_status = $13, amount_cents = $14, source_hash = '', last_changed_at = now(),
                raw = $15::jsonb,
                status_undo = CASE WHEN $16::boolean THEN $17::jsonb ELSE status_undo END, session_type = $18
          WHERE id = $1
          RETURNING ${ROW_COLUMNS}`,
        [
          row.id,
          update.start,
          update.end,
          durationSeconds,
          project?.id ?? null,
          project?.name ?? null,
          task?.id ?? null,
          task?.name ?? null,
          t.billable,
          tagList.map((x) => x.name),
          t.location,
          t.room,
          t.status,
          t.billable ? (rate === null ? row.amount_cents : Math.round((rate * durationSeconds) / 3600)) : 0,
          // What we sent, in the report's shape, so a second edit before the next sync isn't
          // mistaken for a change made in Clockify.
          JSON.stringify({
            ...row.raw,
            projectId: project?.id ?? null,
            projectName: project?.name ?? null,
            taskId: task?.id ?? null,
            taskName: task?.name ?? null,
            billable: t.billable,
            tags: tagList.map((x) => ({ _id: x.id, name: x.name })),
            timeInterval: { ...(row.raw.timeInterval as object), start: update.start, end: update.end, duration: durationSeconds },
            customFields: update.customFields,
          }),
          writeUndo,
          statusUndo ? JSON.stringify(statusUndo) : null,
          label,
        ],
      );
      if (covers !== covered) await saveCoverage(tx, row.id, covers, req.auth!.user.id);
      // Their therapist has it again: nothing left to decide.
      if (isTherapistOut(row.session_status, rules) && !isTherapistOut(t.status, rules)) await saveTimeOffDecision(tx, row.id, null, req.auth!.user.id);
      await writeAudit(tx, audit('success', { changed: covers !== covered ? [...changed, 'coveringFor'] : changed }));
      // Another client or service has another price: ours until the sync brings Clockify's.
      const repriced = t.projectId !== row.clockify_project_id || t.taskId !== row.clockify_task_id || (t.billable && rate === null);
      return { ...rows[0]!, ...(repriced ? await priceEntry(tx, config.timeZone, row.id) : {}) };
    });
    return { status: 'updated', row: updated };
  }

  /**
   * Runs the cancellation policy (when enabled and only status changed on a client session) and
   * writes the result, serialised per workspace+client so two requests can't both take one free one.
   */
  async function applyEditWithPolicy(
    req: FastifyRequest,
    row: EntryRow,
    baseTarget: Target,
    settings: ClinicSettings,
    extra: Record<string, unknown> = {},
    closedDays?: readonly ClosedDay[],
  ): Promise<{ status: 'updated' | 'unchanged'; row: EntryRow; cancellation?: CancellationResult | null }> {
    const statusChanged = baseTarget.status !== null && baseTarget.status !== row.session_status;
    // A therapist's time off is never billed, with or without the cancellation policy; taking it back restores the billing.
    if (statusChanged && row.end_at && baseTarget.billable === row.billable && baseTarget.taskId === row.clockify_task_id && baseTarget.projectId === row.clockify_project_id) {
      if (isTherapistOff(baseTarget.status, settings.nameRules)) {
        const { target, undo } = markOff(row, baseTarget.status!, settings.nameRules);
        return applyEdit(req, row, { ...baseTarget, taskId: target.taskId, billable: false }, settings.nameRules, { ...extra, policy: 'not_billed' }, undo, closedDays);
      }
      // Marked by the app (time off of the therapist or the client, a holiday, or decided after the therapist cancelled), and going ahead after all.
      const byApp = startsWithAny(row.session_status, [settings.statusBilling.clientCancelStatus]) || isHolidayStatus(row.session_status, settings.nameRules);
      const back = isTherapistOut(row.session_status, settings.nameRules) && !isTherapistOut(baseTarget.status, settings.nameRules);
      const marked = back || (byApp && !startsWithAny(baseTarget.status, settings.nameRules.cancelledStatuses));
      const before = marked && !settings.statusBilling.enabled ? undoBefore(row) : null;
      if (before) return applyEdit(req, row, { ...baseTarget, ...before }, settings.nameRules, { ...extra, policy: 'restored' }, null, closedDays);
    }
    if (!settings.statusBilling.enabled || !statusChanged || !row.clockify_project_id) {
      return applyEdit(req, row, baseTarget, settings.nameRules, extra, undefined, closedDays);
    }
    const manualBilling =
      baseTarget.projectId !== row.clockify_project_id ||
      baseTarget.taskId !== row.clockify_task_id ||
      baseTarget.billable !== row.billable;
    if (manualBilling) {
      return applyEdit(req, row, baseTarget, settings.nameRules, extra, null, closedDays);
    }
    const clientKey = `${row.workspace_id}:${row.clockify_project_id}`;
    return clientQueue.run(clientKey, async () => {
      const decision = await decideSessionStatusBilling(
        { ...row, clockify_project_id: row.clockify_project_id! },
        baseTarget.status!,
        new Date(baseTarget.start),
        {
          db,
          timeZone: config.timeZone,
          rules: settings.statusBilling,
          nameRules: settings.nameRules,
          tasks,
          statusOptions,
          useFree: baseTarget.useFree,
        },
      );
      const saved = await applyEdit(
        req,
        row,
        { ...baseTarget, taskId: decision.taskId, billable: decision.billable, status: decision.status },
        settings.nameRules,
        { ...extra, policy: decision.outcome, ...(decision.freeChoice?.left && decision.outcome !== 'free' ? { freeDeclined: true } : {}) },
        decision.statusUndo,
        closedDays,
      );
      return { ...saved, cancellation: cancellationResult(row.id, decision) };
    });
  }

  const queueSync = (req: FastifyRequest, delaySeconds?: number) =>
    jobs?.requestClockifySync(req.auth!.user.id, delaySeconds ? { delaySeconds } : undefined).catch((err) => {
      req.log.warn({ err: { message: (err as Error).message } }, 'clockify: could not queue a sync after an edit');
    });

  // Sessions made from a standing session: changing or deleting "this and following" / "chosen" ones.
  const scoped = createStandingScope({
    config,
    db,
    loadRow: (id) => loadRow(id),
    loadRows,
    apply: (req, row, target, settings, extra) => applyEditWithPolicy(req, row, target, settings, extra),
    remove: (req, row, extra) => deleteOne(req, row, extra),
    tasks,
    queueSync,
    clockify: needClockify,
    tags: (ws) => tags(ws),
    checkNewTag,
    typeLabels,
    defaultStatus: async (ws) => (await statusOptions(ws)).defaultValue,
    preflight: async (req, row) => {
      await readFresh(row, (reason) => writeAudit(db, { ...auditContext(req), action: 'appointment.updated', outcome: 'failure', entityType: 'clockify_time_entries', entityId: row.id, metadata: { reason, changed: ['staff'] } }), 'edited');
    },
    detail: async (req, row, settings) => {
      const missingAssistant = await missingAssistantIds(db, config.timeZone, [row.id]);
      return toDetail(req, row, settings.nameRules, missingAssistant.has(row.id), await kindOf(row.id), await typeOf(req, row.id, settings.nameRules));
    },
  });

  timeOffSessionRoutes(app, {
    config,
    db,
    clockify: needClockify,
    loadRow: (id) => loadRow(id),
    loadRows,
    apply: (req, row, target, settings, extra, undo) => applyEdit(req, row, target, settings.nameRules, extra, undo),
    statusOptions,
    typeLabels,
    queueSync,
    detail: async (req, row, settings) =>
      toDetail(req, row, settings.nameRules, (await missingAssistantIds(db, config.timeZone, [row.id])).has(row.id), await kindOf(row.id), await typeOf(req, row.id, settings.nameRules)),
    alone: (key, fn) => clientQueue.run(key, fn),
  });

  // The sessions made from the same standing session as this one (to pick which a change reaches).
  app.get('/api/appointments/:id/series', { preHandler: requirePermission(db, ['appointments.edit', 'appointments.delete']) }, async (req) =>
    scoped.series(req, idParams.parse(req.params).id),
  );

  // Which sessions of the series a change or delete would reach, and which are risky (checked before saving).
  app.post('/api/appointments/:id/series-preview', { preHandler: requirePermission(db, ['appointments.edit', 'appointments.delete']) }, async (req) =>
    scoped.preview(req, idParams.parse(req.params).id, seriesPreviewQuerySchema.parse(req.body)),
  );

  // "Add to standing sessions": what it would do (checked, nothing saved), then doing it. Nothing is written to Clockify.
  app.post('/api/appointments/:id/standing-preview', { preHandler: requirePermission(db, 'schedule.plan') }, async (req) =>
    previewAddStanding(db, config, req, idParams.parse(req.params).id, addStandingSchema.parse(req.body)),
  );
  app.post('/api/appointments/:id/standing', { preHandler: requirePermission(db, 'schedule.plan') }, async (req) =>
    addStanding(db, config, req, idParams.parse(req.params).id, addStandingSchema.parse(req.body)),
  );

  app.post('/api/standing-sessions/made', { preHandler: requirePermission(db, 'schedule.plan') }, async (req) => scoped.madeList(req, standingMadeQuerySchema.parse(req.body)));
  app.post('/api/standing-sessions/off-weeks', { preHandler: requirePermission(db, 'schedule.plan') }, async (req) => scoped.offWeeks(req, offWeeksQuerySchema.parse(req.body)));
  app.post('/api/standing-sessions/apply-made', { preHandler: requirePermission(db, 'schedule.plan') }, async (req) => {
    needClockify();
    return scoped.applyMade(req, standingApplyMadeSchema.parse(req.body));
  });

  app.post('/api/appointments/status-preview', { preHandler: requirePermission(db, 'appointments.edit') }, async (req) => {
    const { ids: rawIds, status: rawStatus, useFree } = statusPreviewSchema.parse(req.body);
    needStatusField(rawStatus);
    needClockify();
    const ids = [...new Set(rawIds)];
    const [byId, settings] = await Promise.all([loadRows(ids), loadClinicSettings(db)]);
    const existingIds = ids.filter((id) => byId.has(id));
    const canSeeBillable = seesBillable(req);

    const statusByWs = new Map<string, string>();
    for (const ws of new Set(existingIds.map((id) => byId.get(id)!.workspace_id))) {
      statusByWs.set(ws, await resolveStatus(ws, rawStatus, canSeeBillable));
    }

    const byResult = new Map<string, StatusPreviewResponse['sessions'][number]>();
    if (!settings.statusBilling.enabled) {
      for (const id of existingIds) {
        const picked = statusByWs.get(byId.get(id)!.workspace_id)!;
        byResult.set(id, { id, outcome: isTherapistOff(picked, settings.nameRules) ? visiblePreviewOutcome('not_billed', canSeeBillable) : 'none', status: statusFor(picked, canSeeBillable), service: null, free: null });
      }
    } else {
      // Simulate in start order per client so a free cancellation is counted once.
      const order = new Map(existingIds.map((id, i) => [id, i]));
      const groups = new Map<string, EntryRow[]>();
      for (const id of existingIds) {
        const row = byId.get(id)!;
        const key = row.clockify_project_id ? `${row.workspace_id}:${row.clockify_project_id}` : `solo:${id}`;
        const list = groups.get(key) ?? [];
        list.push(row);
        groups.set(key, list);
      }

      for (const list of groups.values()) {
        list.sort((a, b) => a.start_at.getTime() - b.start_at.getTime() || order.get(a.id)! - order.get(b.id)!);
        const simulated = new Map<string, SimulatedSession>();
        for (const row of list) {
          const picked = statusByWs.get(row.workspace_id)!;
          if (!row.clockify_project_id || picked === row.session_status) {
            byResult.set(row.id, { id: row.id, outcome: 'none', status: statusFor(picked, canSeeBillable), service: null, free: null });
            continue;
          }
          const decision = await decideSessionStatusBilling(
            { ...row, clockify_project_id: row.clockify_project_id },
            picked,
            row.start_at,
            {
              db,
              timeZone: config.timeZone,
              rules: settings.statusBilling,
              nameRules: settings.nameRules,
              tasks,
              statusOptions,
              simulated,
              assumeBillable: !canSeeBillable,
              useFree,
            },
          );
          simulated.set(row.id, {
            workspaceId: row.workspace_id,
            projectId: row.clockify_project_id,
            monthKey: decision.monthKey,
            day: decision.day,
            isFree: decision.countsAsFree,
          });
          byResult.set(row.id, {
            id: row.id,
            outcome: visiblePreviewOutcome(decision.outcome, canSeeBillable),
            status: statusFor(decision.status, canSeeBillable),
            service: decision.serviceName,
            free: decision.freeChoice,
          });
        }
      }
    }

    const sessions = existingIds.map((id) => byResult.get(id)!);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.status_previewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      metadata: { requested: ids.length, found: sessions.length },
    });
    const body: StatusPreviewResponse = { enabled: settings.statusBilling.enabled, sessions };
    return body;
  });

  app.patch('/api/appointments/:id', { preHandler: requirePermission(db, 'appointments.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const u = appointmentUpdateSchema.parse(req.body);
    const sc = appointmentScopeSchema.parse(req.body);
    needBillable(req, u.billable);
    needStatusField(u.status);
    needClockify();
    const [row, settings] = await Promise.all([loadRow(id), loadClinicSettings(db)]);
    const nextStatus = u.status !== undefined ? await resolveStatus(row.workspace_id, u.status, seesBillable(req)) : row.session_status;
    const target: Target = {
      ...u,
      billable: u.billable ?? row.billable,
      tagIds: [...new Set([...u.tagIds, ...hiddenTagIds(req, row)])],
      location: u.location ?? null,
      room: u.room ?? null,
      status: nextStatus,
    };
    if (sc.scope && sc.scope !== 'one' && (u.type !== undefined || u.coveringFor !== undefined)) {
      throw new HttpError(400, 'scope_type', 'A session’s type changes only on that session.');
    }
    // A new therapist: the session is created for them and the old one deleted.
    const staff = u.staffId ? await scoped.staffChange(row, u.staffId) : null;
    if (sc.scope && sc.scope !== 'one') {
      return scoped.update(req, { row, u, target, scope: sc.scope, ids: sc.ids, settings, nextStatus, staff });
    }
    if (staff) {
      // It keeps their place on the calendar: whoever takes it gets a session of their own.
      if (isTherapistOff(nextStatus, settings.nameRules)) {
        throw new HttpError(409, 'time_off_session', 'This session is marked as the therapist’s time off. Use Decide to give it to someone else, or change its status first.');
      }
      const out = await scoped.recreate(req, row, { ...target, ...(await scoped.typeForNewTherapist(row, staff.id, u)) }, staff.id, {});
      await queueSync(req, RESYNC_DELAY_SECONDS);
      const detail = toDetail(req, out.row, settings.nameRules, (await missingAssistantIds(db, config.timeZone, [out.row.id])).has(out.row.id), await kindOf(out.row.id), await typeOf(req, out.row.id, settings.nameRules));
      return out.oldKept ? { ...detail, series: { changed: 1, unchanged: 0, failed: 1, errors: [{ code: 'old_not_deleted', count: 1 }] } } : detail;
    }
    try {
      const { status, row: saved, cancellation } = await applyEditWithPolicy(req, row, { ...target, ...(await pickedType(row, u)) }, settings);
      if (status === 'updated') await queueSync(req, RESYNC_DELAY_SECONDS);
      const missingAssistant = await missingAssistantIds(db, config.timeZone, [saved.id]);
      const detail = toDetail(req, saved, settings.nameRules, missingAssistant.has(saved.id), await kindOf(saved.id), await typeOf(req, saved.id, settings.nameRules));
      return cancellation ? { ...detail, cancellations: [cancellation] } : detail;
    } catch (err) {
      if (err instanceof HttpError && err.code === 'changed_in_clockify') await queueSync(req);
      throw err;
    }
  });

  // ─── Bulk edit: the same change to many sessions, each written and audited on its own ───

  app.post('/api/appointments/bulk-update', { preHandler: requirePermission(db, 'appointments.edit') }, async (req) => {
    const { ids: rawIds, changes: c } = appointmentBulkUpdateSchema.parse(req.body);
    needBillable(req, c.billable);
    needStatusField(c.status);
    if ((c.type !== undefined || c.coveringFor !== undefined) && !config.clockify.typeFieldId) throw typeNotConfigured();
    needClockify();
    const ids = [...new Set(rawIds)];
    const [byId, settings] = await Promise.all([loadRows(ids), loadClinicSettings(db)]);
    const rows = [...byId.values()];

    // Check new choices once per workspace up front, so a bad pick fails the request, not every row.
    const statusByWs = new Map<string, string>();
    for (const ws of new Set(rows.map((r) => r.workspace_id))) {
      if (c.client) {
        if (!(await findIn((f) => projects(ws, f), c.client.projectId))) throw new HttpError(400, 'bad_choice', 'Pick a client from the list.');
        if (c.client.taskId && !(await findIn((f) => tasks(ws, c.client!.projectId, f), c.client.taskId)))
          throw new HttpError(400, 'bad_choice', 'Pick a service for this client from the list.');
      }
      if (c.tags && c.tags.mode !== 'remove') {
        for (const tagId of c.tags.tagIds) {
          const found = await findIn((f) => tags(ws, f), tagId);
          if (!found) throw new HttpError(400, 'bad_choice', 'Pick tags from the list.');
          await checkNewTag(found.name);
        }
      }
      if (c.status !== undefined) {
        statusByWs.set(ws, await resolveStatus(ws, c.status, seesBillable(req)));
      }
    }

    const targetFor = (row: EntryRow): Target => {
      const now = rawTags(row.raw).map((x) => x.id);
      let tagIds = now;
      if (c.tags?.mode === 'replace') tagIds = [...new Set([...c.tags.tagIds, ...hiddenTagIds(req, row)])];
      else if (c.tags?.mode === 'add') tagIds = [...new Set([...now, ...c.tags.tagIds])];
      else if (c.tags?.mode === 'remove') tagIds = now.filter((x) => !c.tags!.tagIds.includes(x));
      return {
        projectId: c.client ? c.client.projectId : row.clockify_project_id,
        taskId: c.client ? c.client.taskId : row.clockify_task_id,
        start: row.start_at.toISOString(),
        end: row.end_at!.toISOString(),
        billable: c.billable ?? row.billable,
        tagIds,
        location: c.location !== undefined ? c.location : row.location,
        room: c.room !== undefined ? c.room : row.room,
        status: c.status !== undefined ? statusByWs.get(row.workspace_id)! : row.session_status,
        useFree: c.useFree,
      };
    };

    let bulkClosedDays: ClosedDay[] | undefined;
    if (c.location !== undefined) {
      const dates = rows.filter((r) => r.end_at).map((r) => localSpan(r.start_at, r.end_at!, config.timeZone).date).sort();
      bulkClosedDays = dates.length ? await loadClosedDays(db, dates[0]!, dates[dates.length - 1]!) : [];
    }

    const results: AppointmentBulkResult['results'] = [];
    const cancellations: CancellationResult[] = [];
    const one = async (id: string) => {
      const row = byId.get(id);
      if (!row) return results.push({ id, status: 'failed', code: 'not_found', message: 'This session no longer exists. Reload the list.' });
      if (!row.end_at) return results.push({ id, status: 'failed', code: 'running', message: 'This session is still running in Clockify.' });
      try {
        const { status, cancellation } = await applyEditWithPolicy(req, row, { ...targetFor(row), ...(await pickedType(row, c)) }, settings, { bulk: true }, bulkClosedDays);
        results.push({ id, status });
        if (cancellation && status === 'updated') cancellations.push(cancellation);
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        results.push({ id, status: 'failed', code: err.code, message: err.message });
      }
    };
    if (c.status !== undefined && settings.statusBilling.enabled) {
      const order = new Map(ids.map((id, i) => [id, i]));
      const groups = new Map<string, string[]>();
      for (const id of ids) {
        const row = byId.get(id);
        const key = row?.clockify_project_id ? `${row.workspace_id}:${row.clockify_project_id}` : `solo:${id}`;
        const list = groups.get(key) ?? [];
        list.push(id);
        groups.set(key, list);
      }
      const groupList = [...groups.values()].map((list) =>
        list.length > 1
          ? list.sort((a, b) => byId.get(a)!.start_at.getTime() - byId.get(b)!.start_at.getTime() || order.get(a)! - order.get(b)!)
          : list,
      );
      await inBatches(
        groupList.map((_, i) => String(i)),
        async (idx) => {
          for (const id of groupList[Number(idx)]!) await one(id);
        },
      );
    } else {
      await inBatches(ids, one);
    }

    const order = new Map(ids.map((id, i) => [id, i]));
    results.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const count = (s: (typeof results)[number]['status']) => results.filter((r) => r.status === s).length;
    const body: AppointmentBulkResult = { results, updated: count('updated'), unchanged: count('unchanged'), failed: count('failed'), ...(cancellations.length ? { cancellations } : {}) };

    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.bulk_updated',
      outcome: body.failed && !body.updated && !body.unchanged ? 'failure' : 'success',
      entityType: 'clockify_time_entries',
      metadata: { requested: ids.length, updated: body.updated, unchanged: body.unchanged, failed: body.failed, fields: Object.keys(c).filter((k) => c[k as keyof typeof c] !== undefined) },
    });
    if (body.updated) await queueSync(req, RESYNC_DELAY_SECONDS);
    else if (results.some((r) => r.code === 'changed_in_clockify')) await queueSync(req);
    return body;
  });

  // ─── Booking: new sessions, one or a repeating series, written to Clockify one by one ───

  // Who sessions can be booked for. Staff names aren't PHI; no audit.
  app.get('/api/appointments/create-options', { preHandler: requirePermission(db, 'appointments.create') }, async () => {
    const { rows } = await db.query<{ id: string; name: string; workspace_id: string; booking_status: BookingStatus; work_settings: WorkSetting[] }>(
      `SELECT id, name, workspace_id, booking_status, ${workSettingsSql('work_settings')} AS work_settings FROM staff
        WHERE deleted_at IS NULL AND active AND workspace_id = ANY($1::text[])
        ORDER BY lower(name), id`,
      [config.clockify.workspaceIds],
    );
    const body: CreateOptions = {
      autoSessionsOn: await autoSessionsOn(db),
      staff: rows.map((r) => ({ id: r.id, name: r.name, workspaceId: r.workspace_id, bookingStatus: r.booking_status, workSettings: r.work_settings })),
      workspaceIds: config.clockify.workspaceIds,
    };
    return body;
  });

  /** Booking form: which services need a therapist assistant for this client, who can assist, and rates (with billing.read). */
  app.get('/api/appointments/assistant-options', { preHandler: requirePermission(db, 'appointments.create') }, async (req) => {
    const rules = await loadNameRules(db);
    const q = z.object({ workspaceId: z.string().max(64), clientId: z.string().regex(/^[\w-]{1,64}$/) }).parse(req.query);
    if (!config.clockify.workspaceIds.includes(q.workspaceId)) throw new HttpError(404, 'not_found', 'Unknown workspace.');

    const [settings, providers, clientRes] = await Promise.all([
      loadClinicSettings(db),
      loadAssistantProviders(db, q.workspaceId),
      db.query<{ id: string }>(
        `SELECT id FROM clients WHERE workspace_id = $1 AND clockify_project_id = $2 AND deleted_at IS NULL`,
        [q.workspaceId, q.clientId],
      ),
    ]);
    const client = clientRes.rows[0] ?? null;

    let serviceNames: string[] = [];
    let assistants: AssistantOptions['assistants'] = providers.map((p) => ({ staffId: p.id, name: p.name, preferred: false }));
    const rates: Record<string, number> = {};

    if (client) {
      const [flaggedRes, preferredRes, excludedRes] = await Promise.all([
        db.query<{ id: string; name: string }>(
          `SELECT sv.id, sv.name
             FROM client_assistant_services cas
             JOIN client_services cs ON cs.client_id = cas.client_id AND cs.service_id = cas.service_id AND cs.deleted_at IS NULL
             JOIN services sv ON sv.id = cas.service_id
            WHERE cas.client_id = $1 AND cas.deleted_at IS NULL AND sv.kind = 'client'
              AND ${normNameSql('sv.name')} <> $2
            ORDER BY lower(sv.name)`,
          [client.id, normName(rules.assistantService)],
        ),
        db.query<{ id: string; name: string }>(
          `SELECT st.id, st.name
             FROM client_preferred_assistants p
             JOIN staff st ON st.id = p.staff_id
            WHERE p.client_id = $1 AND p.deleted_at IS NULL AND st.workspace_id = $2 AND st.active AND st.deleted_at IS NULL`,
          [client.id, q.workspaceId],
        ),
        db.query<{ staff_id: string }>(
          `SELECT staff_id FROM staff_client_exclusions WHERE client_id = $1 AND deleted_at IS NULL`,
          [client.id],
        ),
      ]);

      serviceNames = flaggedRes.rows.map((r) => r.name);
      const flaggedIds = flaggedRes.rows.map((r) => r.id);
      const excludedIds = new Set([...excludedRes.rows.map((r) => r.staff_id), ...(await genderBlockedStaff(db, client.id))]);
      const preferredIds = new Set(preferredRes.rows.map((r) => r.id));

      const byId = new Map<string, { id: string; name: string }>();
      for (const p of providers) byId.set(p.id, p);
      for (const p of preferredRes.rows) byId.set(p.id, p);

      assistants = [...byId.values()]
        .filter((s) => !excludedIds.has(s.id))
        .map((s) => ({ staffId: s.id, name: s.name, preferred: preferredIds.has(s.id) }))
        .sort(
          (a, b) =>
            Number(b.preferred) - Number(a.preferred) ||
            a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
            a.name.localeCompare(b.name) ||
            a.staffId.localeCompare(b.staffId),
        );

      if (seesMoney(req)) {
        const { rows: rateRows } = await db.query<{ name: string; rate_cents: number }>(
          `SELECT sv.name, cr.rate_cents
             FROM client_rates cr
             JOIN services sv ON sv.id = cr.service_id
            WHERE cr.client_id = $1 AND cr.deleted_at IS NULL AND sv.kind = 'client'
              AND (cr.service_id = ANY($2::uuid[]) OR ${normNameSql('sv.name')} = $3)`,
          [client.id, flaggedIds, normName(rules.assistantService)],
        );
        for (const r of rateRows) rates[r.name] = r.rate_cents;
      }
    }

    await writeAudit(db, {
      ...auditContext(req),
      action: 'client.assistant_viewed',
      outcome: 'success',
      entityType: 'clients',
      entityId: client?.id ?? null,
      metadata: { flagged: serviceNames.length, assistants: assistants.length, rates: Object.keys(rates).length },
    });

    const body: AssistantOptions = { serviceNames, assistants, rates, coverage: settings.assistantCoverage };
    return body;
  });

  app.post('/api/appointments', { preHandler: requirePermission(db, 'appointments.create') }, async (req) => {
    const c = appointmentCreateSchema.parse(req.body);
    if (c.standing) await requirePermission(db, 'schedule.plan')(req);
    needBillable(req, c.billable);
    needStatusField(c.status);
    const billable = c.billable ?? true;
    const api = needClockify();

    const {
      rows: [staff],
    } = await db.query<{ id: string; name: string; workspace_id: string; clockify_user_id: string }>(
      `SELECT id, name, workspace_id, clockify_user_id FROM staff
        WHERE id = $1 AND deleted_at IS NULL AND active AND workspace_id = ANY($2::text[])`,
      [c.staffId, config.clockify.workspaceIds],
    );
    if (!staff) throw new HttpError(404, 'not_found', 'This therapist can’t be booked. Reload the list.');
    const ws = staff.workspace_id;

    // Every choice must be in Clockify's active lists (checked once, so a bad pick fails the whole request).
    const project = await findIn((f) => projects(ws, f), c.projectId);
    if (!project) throw new HttpError(400, 'bad_choice', 'Pick a client from the list.');
    // Clients to avoid: never booked together (the reason isn't sent).
    if (await isExcludedInClockify(db, ws, staff.clockify_user_id, c.projectId)) {
      await writeAudit(db, { ...auditContext(req), action: 'appointment.created', outcome: 'failure', entityType: 'staff', entityId: staff.id, metadata: { reason: 'client_excluded' } });
      throw clientExcluded();
    }
    // The gender rule: a male therapist isn't booked with a female client.
    if (await isGenderBlockedInClockify(db, ws, staff.clockify_user_id, c.projectId)) {
      await writeAudit(db, { ...auditContext(req), action: 'appointment.created', outcome: 'failure', entityType: 'staff', entityId: staff.id, metadata: { reason: 'gender_rule' } });
      throw genderBlocked();
    }
    const task = await findIn((f) => tasks(ws, c.projectId, f), c.taskId);
    if (!task) throw new HttpError(400, 'bad_choice', 'Pick a service for this client from the list.');
    const tagIds = [...new Set(c.tagIds)];
    const tagList: { id: string; name: string }[] = [];
    for (const id of tagIds) {
      const found = await findIn((f) => tags(ws, f), id);
      if (!found) throw new HttpError(400, 'bad_choice', 'Pick tags from the list.');
      await checkNewTag(found.name);
      tagList.push(found);
    }

    const location = c.location ?? null;
    const room = c.room ?? null;
    let status: string | null = null;
    if (c.status !== undefined) {
      status = await resolveStatus(ws, c.status, seesBillable(req));
    } else if (config.clockify.statusFieldId) {
      try {
        status = (await statusOptions(ws)).defaultValue;
      } catch {
        // If options can't be read when none was chosen, leave the field out rather than fail.
      }
    }
    // One-time unless it repeats, or someone said what it is. Several loose sessions aren't "one time".
    const type: SessionType | null = c.standing ? 'standing' : c.type !== undefined ? c.type : c.sessions.length === 1 ? 'one_time' : null;
    if (c.type && !c.standing) await typeLabel(ws, c.type);
    const coveredStaffId = type === 'coverage' ? (c.coveringFor ?? null) : null;
    if (coveredStaffId) await checkCovered(ws, coveredStaffId, staff.clockify_user_id);
    const typeName = type ? (await typeLabels(ws).catch(() => NO_TYPE_LABELS))[type] : null;
    const customFields: EntryUpdate['customFields'] = [];
    if (typeName && config.clockify.typeFieldId) customFields.push({ customFieldId: config.clockify.typeFieldId, value: typeName });
    if (location && config.clockify.locationFieldId) customFields.push({ customFieldId: config.clockify.locationFieldId, value: location });
    if (room && config.clockify.roomFieldId) customFields.push({ customFieldId: config.clockify.roomFieldId, value: room });
    if (status && config.clockify.statusFieldId) customFields.push({ customFieldId: config.clockify.statusFieldId, value: status });

    const bulk = c.sessions.length > 1;
    // "Repeats weekly": a standing session per weekday, which these first sessions join.
    const standing = c.standing ? await startBookedStanding(db, config, req, { ...c, standing: c.standing, workspaceId: ws, serviceName: task.name, location, room }) : null;
    // Several sessions without a standing session share one series id, so a later edit can reach the others.
    const seriesId = bulk && !standing ? randomUUID() : null;
    const results: AppointmentCreateResult['results'] = c.sessions.map((s) => ({ start: s.start, status: 'failed' as const }));
    const fail = async (i: number, status: 'skipped' | 'failed', code: string, message: string) => {
      results[i] = { start: c.sessions[i]!.start, status, code, message };
      await writeAudit(db, {
        ...auditContext(req),
        action: 'appointment.created',
        outcome: 'failure',
        entityType: 'staff',
        entityId: staff.id,
        metadata: { reason: code, ...(bulk ? { bulk: true } : {}) },
      });
    };

    const spans = c.sessions.map((s) => localSpan(new Date(s.start), new Date(s.end), config.timeZone));
    const sessionDates = spans.map((s) => s.date).sort();
    const closedDays = await loadClosedDays(db, sessionDates[0]!, sessionDates[sessionDates.length - 1]!);
    const rules = await loadNameRules(db);
    /** The holiday status in Clockify (null: not there, so nothing can be booked on a closed day). */
    const holidayStatusOf = async () => holidayOption((await statusOptions(ws).catch(() => ({ values: [] as string[] }))).values, rules);

    await inBatches(
      c.sessions.map((_, i) => String(i)),
      async (key) => {
        const i = Number(key);
        const start = new Date(c.sessions[i]!.start);
        const end = new Date(c.sessions[i]!.end);

        // On a closed day only a holiday: chosen by hand, or a date of a session that repeats weekly.
        const closed = closedAt(closedDays, spans[i]!, location);
        const holiday = closed ? (isHolidayStatus(status, rules) || standing ? await holidayStatusOf() : null) : null;
        if (closed && !holiday) return fail(i, bulk ? 'skipped' : 'failed', 'clinic_closed', closedMessage(closed));

        const res = await bookSession({
          db,
          api,
          ctx: auditContext(req),
          workspaceId: ws,
          workspaceIds: config.clockify.workspaceIds,
          timeZone: config.timeZone,
          staff: { clockifyUserId: staff.clockify_user_id, name: staff.name },
          project,
          task,
          tags: tagList,
          // Never billed: the clinic is closed.
          billable: billable && !holiday,
          start,
          end,
          location,
          room,
          customFields: holiday ? [...customFields.filter((f) => f.customFieldId !== config.clockify.statusFieldId), { customFieldId: config.clockify.statusFieldId!, value: holiday }] : customFields,
          status: holiday ?? status,
          ...(holiday ? { checkRoom: false, statusUndo: billable ? { before: { taskId: task.id, billable: true }, after: { taskId: task.id, billable: false } } : null } : {}),
          type: typeName,
          coveredStaffId,
          ...(standing
            ? { onCreated: (created: ApiEntry) => standing.join(created.id, spans[i]!.date) }
            : seriesId
              ? { onCreated: (created: ApiEntry) => linkBooked(db, ws, created.id, seriesId, req.auth!.user.id) }
              : {}),
          auditMetadata: bulk ? { bulk: true, ...(standing ? { standing: true } : { seriesId }) } : undefined,
        });
        // Already booked at that time: it becomes one of the standing session's appointments.
        if (res.status === 'duplicate' && standing) await standing.join(res.entry.clockifyId, spans[i]!.date);
        if (res.status === 'duplicate') return fail(i, 'skipped', 'duplicate', res.message);
        if (res.status === 'failed') return fail(i, 'failed', res.code, res.message);
        results[i] = { start: c.sessions[i]!.start, status: 'created', id: res.id };
      },
    );

    const count = (s: (typeof results)[number]['status']) => results.filter((r) => r.status === s).length;
    const body: AppointmentCreateResult = { results, created: count('created'), skipped: count('skipped'), failed: count('failed') };
    // Nothing booked, joined or possibly booked: take the standing sessions back.
    if (standing && !body.created && !results.some((r) => r.code === 'duplicate' || r.code === 'unconfirmed')) await standing.undo();
    if (bulk) {
      await writeAudit(db, {
        ...auditContext(req),
        action: 'appointments.created',
        outcome: body.created ? 'success' : 'failure',
        entityType: 'staff',
        entityId: staff.id,
        metadata: { requested: c.sessions.length, created: body.created, skipped: body.skipped, failed: body.failed, ...(standing ? { standingSessions: standing.ids.length } : { seriesId }) },
      });
    }
    // Unconfirmed ones may exist in Clockify: the sync brings them in either way.
    if (body.created || results.some((r) => r.code === 'unconfirmed')) await queueSync(req, RESYNC_DELAY_SECONDS);
    return body;
  });

  // ─── Delete: removes sessions in Clockify (permanent there); our copy is marked removed ───

  /**
   * Deletes one session in Clockify, then marks our copy removed, auditing either way. Refuses a
   * locked session or one changed in Clockify since the last sync. Throws an HttpError (safe message).
   */
  const deleteOne = (req: FastifyRequest, row: EntryRow, extra: Record<string, unknown> = {}) => deleteSession({ db, api: needClockify(), ctx: auditContext(req) }, row, extra);

  app.delete('/api/appointments/:id', { preHandler: requirePermission(db, 'appointments.delete') }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const sc = appointmentScopeSchema.parse(req.body ?? {});
    needClockify();
    const row = await loadRow(id);
    if (sc.scope && sc.scope !== 'one') return scoped.remove(req, row, sc.scope, sc.ids);
    try {
      await deleteOne(req, row);
    } catch (err) {
      if (err instanceof HttpError && (err.code === 'changed_in_clockify' || err.code === 'not_found')) await queueSync(req);
      throw err;
    }
    return reply.status(204).send();
  });

  app.post('/api/appointments/bulk-delete', { preHandler: requirePermission(db, 'appointments.delete') }, async (req) => {
    const ids = [...new Set(appointmentBulkDeleteSchema.parse(req.body).ids)];
    needClockify();
    const byId = await loadRows(ids);

    const results: AppointmentBulkDeleteResult['results'] = [];
    await inBatches(ids, async (id) => {
      const row = byId.get(id);
      if (!row) return results.push({ id, status: 'failed', code: 'not_found', message: 'This session no longer exists. Reload the list.' });
      try {
        await deleteOne(req, row, { bulk: true });
        results.push({ id, status: 'deleted' });
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        results.push({ id, status: 'failed', code: err.code, message: err.message });
      }
    });

    const order = new Map(ids.map((id, i) => [id, i]));
    results.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const deleted = results.filter((r) => r.status === 'deleted').length;
    const body: AppointmentBulkDeleteResult = { results, deleted, failed: results.length - deleted };
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.bulk_deleted',
      outcome: deleted ? 'success' : 'failure',
      entityType: 'clockify_time_entries',
      metadata: { requested: ids.length, deleted, failed: body.failed },
    });
    if (results.some((r) => r.code === 'changed_in_clockify' || r.code === 'not_found')) await queueSync(req);
    return body;
  });
}
