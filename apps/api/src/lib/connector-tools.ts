import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CARE_STATUSES,
  CLIENT_EXCLUDED_TEXT,
  GENDER_RULE_TEXT,
  NOTICE_TEXT,
  WORK_SETTING_LABELS,
  clientContactInputSchema,
  keepTherapistText,
  sessionSetting,
  startsWithAny,
  travelGapText,
  type Appointment,
  type AppointmentCreateResult,
  type AppointmentDetail,
  type AppointmentsResponse,
  type AvailabilityCheck,
  type AvailabilityCheckMany,
  type ClientContactsResponse,
  type ClientDetail,
  type ClientsResponse,
  type EditOptions,
  type LocationsResponse,
  type Permission,
  type ServiceOptions,
  type StaffListResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { CSRF_HEADER } from '../auth/plugin.ts';
import { loadNameRules } from './clinic-settings.ts';
import { clinicToday, localSpan } from './clinic-time.ts';
import { localInstant } from './standing-scope.ts';

/**
 * What Claude can do through the connector (docs/assistant-connector). Every tool calls the app's own
 * routes with the caller's key, so permissions, rules and the audit log are the same as for a person.
 * Two things are stricter: a save with warnings is held back, and nothing here deletes.
 */

/** An answer Claude should read as "that didn't work", with a safe message. */
export class ToolError extends Error {}

export interface ToolContext {
  app: FastifyInstance;
  req: FastifyRequest;
  db: Db;
  config: Config;
}

export interface ConnectorTool {
  name: string;
  title: string;
  description: string;
  /** Listed only when the caller has all of these; the routes check again. */
  needs: readonly Permission[];
  readOnly: boolean;
  input: z.ZodObject;
  run: (ctx: ToolContext, args: unknown) => Promise<unknown>;
}

const MAX_SESSIONS_PER_BOOKING = 20;
const MAX_CLIENTS_SHOWN = 25;
const MAX_DAYS_SEARCHED = 92;

function tool<S extends z.ZodObject>(t: Omit<ConnectorTool, 'run' | 'input'> & { input: S; run: (ctx: ToolContext, args: z.infer<S>) => Promise<unknown> }): ConnectorTool {
  return { ...t, run: (ctx, args) => t.run(ctx, t.input.parse(args ?? {})) };
}

/** Calls one of the app's own routes as the same caller. */
async function call<T>({ app, req }: ToolContext, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object): Promise<T> {
  const res = await app.inject({
    method,
    url,
    remoteAddress: req.ip,
    headers: { authorization: req.headers.authorization!, [CSRF_HEADER]: '1', 'user-agent': req.headers['user-agent'] ?? 'connector' },
    ...(payload ? { payload } : {}),
  });
  if (res.statusCode >= 400) {
    let message = 'Something went wrong. Please try again.';
    try {
      message = (res.json() as { error: { message: string } }).error.message;
    } catch {
      // Not our error shape: keep the general message.
    }
    throw new ToolError(message);
  }
  return res.json() as T;
}

// ─── Inputs ───

const id = z.uuid();
const day = z.iso.date().describe('YYYY-MM-DD, clinic time');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe('HH:MM, 24-hour clinic time');
const optionId = z.string().regex(/^[a-zA-Z0-9]{1,64}$/);
const place = z.string().trim().min(1).max(100);

// ─── Shaping what Claude reads (only what scheduling needs) ───

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function when(config: Config, startAt: string, endAt: string | null) {
  const span = localSpan(new Date(startAt), new Date(endAt ?? startAt), config.timeZone);
  return { date: span.date, start: hhmm(span.startMin), end: endAt ? hhmm(span.endMin) : null };
}

const shownSession = (config: Config, a: Appointment) => ({
  sessionId: a.id,
  ...when(config, a.startAt, a.endAt),
  client: a.clientName,
  service: a.serviceName,
  therapist: a.staffName,
  location: a.location,
  room: a.room,
  status: a.status?.label ?? null,
  tags: a.tags,
  ...(a.billable === null ? {} : { billable: a.billable }),
  ...(a.recurring ? { recurring: true } : {}),
});

// ─── Warnings that hold a save back ───

type Conflict = AvailabilityCheck['conflict'];

function conflictReason(c: NonNullable<Conflict>): string {
  switch (c.kind) {
    case 'not_employed':
      return c.when === 'after_last_day' ? 'It’s after the therapist’s last day' : 'It’s before the therapist starts';
    case 'time_off':
      return c.status === 'approved' ? 'The therapist is on time off' : 'The therapist asked for this time off (not approved yet)';
    case 'wrong_location':
      return `The therapist works at ${c.locations.join(' or ')} then`;
    case 'outside_hours':
      return 'It’s outside the therapist’s hours';
  }
}

/** The warnings about one time; both checks (a new session and a changed one) share these. */
function timeReasons(r: Pick<AvailabilityCheck, 'conflict' | 'booked' | 'dyad' | 'clientAway' | 'serviceHold' | 'closed' | 'outsideAvailability' | 'travel'> & { onHold?: boolean }): string[] {
  return [
    r.closed && `The clinic is closed (${r.closed})`,
    r.conflict && conflictReason(r.conflict),
    r.booked > 0 && r.dyad !== 'ok' && 'The therapist already has a session then',
    r.clientAway && 'The client is away then',
    r.outsideAvailability && 'The client can’t come at that time',
    r.serviceHold?.kind === 'service_held' && 'This service is on hold for the client',
    r.serviceHold?.kind === 'service_ended' && 'This service has ended for the client',
    r.onHold && 'The therapist’s time is held for another client’s proposed schedule',
    r.travel && travelGapText(r.travel),
  ].filter((x): x is string => !!x);
}

function pairReasons(r: Pick<AvailabilityCheck, 'excluded' | 'genderRule' | 'keep' | 'wrongSetting'>): string[] {
  return [
    r.excluded && CLIENT_EXCLUDED_TEXT,
    r.genderRule && GENDER_RULE_TEXT,
    r.keep && keepTherapistText(r.keep),
    r.wrongSetting && `The therapist doesn’t work in this setting (${WORK_SETTING_LABELS[r.wrongSetting]})`,
  ].filter((x): x is string => !!x);
}

const heldBack = (warnings: string[]) => ({
  saved: false,
  heldBack: true,
  warnings,
  next: 'Nothing was changed. Tell the person about these warnings. Someone on the team has to make this change in VitalHIS.',
});

// ─── Lookups ───

/** The client's Clockify project, which the booking routes use. Called after the caller's access was checked. */
async function projectOf({ db, config }: ToolContext, clientId: string) {
  const { rows } = await db.query<{ workspace_id: string; project_id: string }>(
    `SELECT workspace_id, clockify_project_id AS project_id FROM clients
      WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
    [clientId, config.clockify.workspaceIds],
  );
  if (!rows[0]) throw new ToolError('This client no longer exists. Search for them again.');
  return { workspaceId: rows[0].workspace_id, projectId: rows[0].project_id };
}

const optionsOf = (ctx: ToolContext, workspaceId: string) => call<EditOptions>(ctx, 'GET', `/api/appointments/edit-options?workspaceId=${encodeURIComponent(workspaceId)}`);
const servicesOf = (ctx: ToolContext, workspaceId: string, projectId: string, staffId?: string) =>
  call<ServiceOptions>(
    ctx,
    'GET',
    `/api/appointments/edit-options/services?workspaceId=${encodeURIComponent(workspaceId)}&clientId=${encodeURIComponent(projectId)}${staffId ? `&staffId=${staffId}` : ''}`,
  );

async function settingOf(ctx: ToolContext, workspaceId: string, service: string | null, tagIds: string[]) {
  const [rules, options] = await Promise.all([loadNameRules(ctx.db), tagIds.length ? optionsOf(ctx, workspaceId) : null]);
  return sessionSetting(service, options?.tags.filter((t) => tagIds.includes(t.id)).map((t) => t.name) ?? [], rules);
}

async function times({ db, config }: ToolContext, date: string, start: string, end: string) {
  if (start >= end) throw new ToolError('The end time must be after the start time.');
  const [from, to] = await Promise.all([localInstant(db, config.timeZone, date, start), localInstant(db, config.timeZone, date, end)]);
  return { start: from.toISOString(), end: to.toISOString() };
}

/** What is still planned for a client from (or before) a day: booked, draft and standing sessions. */
async function plannedReasons({ db, config }: ToolContext, clientId: string, side: 'after' | 'before' | 'any', on: string): Promise<string[]> {
  const today = clinicToday(config.timeZone);
  const cmp = side === 'after' ? '> $2::date' : side === 'before' ? '< $2::date' : '>= $2::date';
  const [rules, booked, drafts, standing] = await Promise.all([
    loadNameRules(db),
    db.query<{ session_status: string | null }>(
      `SELECT e.session_status FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
        WHERE c.id = $1 AND e.deleted_in_source_at IS NULL AND e.start_at > now() AND (e.start_at AT TIME ZONE $3)::date ${cmp}`,
      [clientId, on, config.timeZone],
    ),
    db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM draft_sessions
        WHERE client_id = $1 AND deleted_at IS NULL AND clockify_entry_id IS NULL AND on_date >= $3::date AND on_date ${cmp}`,
      [clientId, on, today],
    ),
    db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM standing_sessions
        WHERE client_id = $1 AND deleted_at IS NULL AND (ends_on IS NULL OR ends_on >= $3::date)
          AND ${side === 'before' ? 'starts_on < $2::date' : `(ends_on IS NULL OR ends_on ${cmp})`}`,
      [clientId, on, today],
    ),
  ]);
  const live = booked.rows.filter((r) => !startsWithAny(r.session_status, rules.cancelledStatuses)).length;
  const where = side === 'after' ? `after ${on}` : side === 'before' ? `before ${on}` : 'ahead';
  return [
    live > 0 && `Booked sessions ${where}: ${live}`,
    drafts.rows[0]!.n > 0 && `Draft sessions ${where}: ${drafts.rows[0]!.n}`,
    standing.rows[0]!.n > 0 && `Standing sessions still running ${where}: ${standing.rows[0]!.n}`,
  ].filter((x): x is string => !!x);
}

// ─── The tools ───

const EDIT = ['appointments.read', 'appointments.edit'] as const;

export const CONNECTOR_TOOLS: readonly ConnectorTool[] = [
  tool({
    name: 'find_clients',
    title: 'Find clients',
    description: 'Search clients by their name, or by a parent’s name or email. Use the clientId it returns in the other tools. If several match, ask which one.',
    needs: ['clients.read'],
    readOnly: true,
    input: z.object({ search: z.string().trim().min(2).max(100) }),
    run: async (ctx, { search }) => {
      const r = await call<ClientsResponse>(ctx, 'POST', '/api/clients/query', { search, tab: 'all' });
      return {
        total: r.total,
        clients: r.clients.slice(0, MAX_CLIENTS_SHOWN).map((c) => ({ clientId: c.id, name: c.name, careStatus: c.careStatus, archived: c.archived, parent: c.contact?.name ?? null })),
      };
    },
  }),
  tool({
    name: 'get_client',
    title: 'Look at a client',
    description: 'One client’s care status, dates, services and parents or contacts.',
    needs: ['clients.read'],
    readOnly: true,
    input: z.object({ clientId: id }),
    run: async (ctx, { clientId }) => {
      const [c, { contacts }] = await Promise.all([
        call<ClientDetail>(ctx, 'GET', `/api/clients/${clientId}`),
        call<ClientContactsResponse>(ctx, 'GET', `/api/clients/${clientId}/contacts`),
      ]);
      return {
        clientId: c.id,
        name: c.name,
        careStatus: c.careStatus,
        startDate: c.startDate,
        lastDay: c.lastDay,
        noticeBeforeChange: c.flags.noticeBeforeChange,
        services: c.services.map((s) => ({ name: s.name, onHold: !!s.hold, endedOn: s.endedOn })),
        contacts: contacts.map(({ id: contactId, ...rest }) => ({ contactId, ...rest })),
      };
    },
  }),
  tool({
    name: 'list_therapists',
    title: 'List therapists',
    description: 'The active therapists and the services they offer. Use the staffId it returns to book.',
    needs: ['staff.read'],
    readOnly: true,
    input: z.object({}),
    run: async (ctx) => {
      const { staff } = await call<StaffListResponse>(ctx, 'GET', '/api/staff');
      return {
        therapists: staff.filter((s) => s.active).map((s) => ({ staffId: s.id, name: s.fullName ?? s.name, bookingStatus: s.bookingStatus, services: s.services.map((x) => x.name) })),
      };
    },
  }),
  tool({
    name: 'list_locations',
    title: 'List locations and rooms',
    description: 'The clinic’s locations and rooms. Use these exact values for location and room.',
    needs: ['locations.read'],
    readOnly: true,
    input: z.object({}),
    run: async (ctx) => {
      const { locations } = await call<LocationsResponse>(ctx, 'GET', '/api/locations');
      return { locations: locations.map((l) => ({ location: l.clockifyValue, name: l.name, rooms: l.rooms.map((r) => ({ room: r.clockifyValue, name: r.name })) })) };
    },
  }),
  tool({
    name: 'get_booking_options',
    title: 'Services, tags and statuses',
    description: 'The services (serviceId), tags (tagId) and session statuses that can be picked for a client. Call it before booking a session or changing a service, tag or status.',
    needs: ['clients.read', 'appointments.read'],
    readOnly: true,
    input: z.object({ clientId: id }),
    run: async (ctx, { clientId }) => {
      const { workspaceId, projectId } = await projectOf(ctx, clientId);
      const [o, s] = await Promise.all([optionsOf(ctx, workspaceId), servicesOf(ctx, workspaceId, projectId)]);
      return {
        services: s.services.map((x) => ({ serviceId: x.id, name: x.name, clientTakesIt: s.clientTakes ? s.clientTakes.includes(x.id) : null })),
        tags: o.tags.map((t) => ({ tagId: t.id, name: t.name })),
        statuses: o.statuses,
        defaultStatus: o.defaultStatus,
      };
    },
  }),
  tool({
    name: 'find_sessions',
    title: 'Find sessions',
    description: `Sessions between two dates (both included, at most ${MAX_DAYS_SEARCHED} days). Search narrows by client, therapist or service name.`,
    needs: ['appointments.read'],
    readOnly: true,
    input: z.object({ from: day, to: day, search: z.string().trim().min(1).max(100).optional() }),
    run: async (ctx, { from, to, search }) => {
      if (to < from) throw new ToolError('The last date must not be before the first.');
      if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_DAYS_SEARCHED) throw new ToolError(`Search at most ${MAX_DAYS_SEARCHED} days at a time.`);
      const next = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10);
      const [start, end] = await Promise.all([localInstant(ctx.db, ctx.config.timeZone, from, '00:00'), localInstant(ctx.db, ctx.config.timeZone, next, '00:00')]);
      const r = await call<AppointmentsResponse>(ctx, 'POST', '/api/appointments/query', {
        from: start.toISOString(),
        to: end.toISOString(),
        ...(search ? { search } : {}),
        sort: { key: 'start', dir: 'asc' },
      });
      return { total: r.summary.count, shown: r.appointments.length, sessions: r.appointments.map((a) => shownSession(ctx.config, a)) };
    },
  }),
  tool({
    name: 'add_sessions',
    title: 'Add sessions',
    description:
      'Books one or more sessions for a client with a therapist, saved to Clockify. Show the person exactly what will be booked and get their yes first. If there is any warning, nothing is saved and the warnings are returned.',
    needs: ['appointments.read', 'appointments.create', 'clients.read'],
    readOnly: false,
    input: z.object({
      clientId: id,
      staffId: id,
      serviceId: optionId.describe('From get_booking_options'),
      sessions: z.array(z.object({ date: day, start: clock, end: clock })).min(1).max(MAX_SESSIONS_PER_BOOKING),
      location: place.optional(),
      room: place.optional(),
      tagIds: z.array(optionId).max(20).optional(),
      billable: z.boolean().optional().describe('Leave out for billable. Needs access to billable.'),
    }),
    run: async (ctx, a) => {
      const { workspaceId, projectId } = await projectOf(ctx, a.clientId);
      const tagIds = a.tagIds ?? [];
      const { services } = await servicesOf(ctx, workspaceId, projectId, a.staffId);
      const service = services.find((s) => s.id === a.serviceId)?.name;
      if (!service) throw new ToolError('Pick a service for this client from get_booking_options.');
      const setting = await settingOf(ctx, workspaceId, service, tagIds);
      const sessions = await Promise.all(a.sessions.map((s) => times(ctx, s.date, s.start, s.end)));
      const check = await call<AvailabilityCheckMany>(ctx, 'POST', '/api/staff-availability/check-many', {
        staffId: a.staffId,
        location: a.location ?? null,
        projectId,
        setting,
        service,
        sessions,
      });
      const warnings = [
        ...pairReasons(check),
        ...(check.bookingNote === 'not_bookable' ? ['The therapist doesn’t take sessions'] : []),
        ...(check.bookingNote === 'new_client' ? ['The therapist takes no new clients'] : []),
        ...check.results.flatMap((r, i) => timeReasons(r).map((w) => `${a.sessions[i]!.date} ${a.sessions[i]!.start}: ${w}`)),
      ];
      if (warnings.length) return heldBack(warnings);
      const r = await call<AppointmentCreateResult>(ctx, 'POST', '/api/appointments', {
        staffId: a.staffId,
        projectId,
        taskId: a.serviceId,
        tagIds,
        location: a.location ?? null,
        room: a.room ?? null,
        ...(a.billable === undefined ? {} : { billable: a.billable }),
        sessions,
      });
      return {
        saved: r.created > 0,
        created: r.created,
        skipped: r.skipped,
        failed: r.failed,
        sessions: r.results.map((x, i) => ({ ...a.sessions[i]!, result: x.status, ...(x.id ? { sessionId: x.id } : {}), ...(x.message ? { why: x.message } : {}) })),
      };
    },
  }),
  tool({
    name: 'change_session',
    title: 'Change or cancel a session',
    description:
      'Changes one session: its date, time, service, place, tags, status or billable. To cancel, set status to the right cancellation status from get_booking_options; the clinic’s cancellation rules may then change the billing, so tell the person if the billable you get back doesn’t match the status. Send only what changes. Show the person the change and get their yes first. A new time, service or place with any warning isn’t saved. It can’t change the therapist or client, or a whole series.',
    needs: EDIT,
    readOnly: false,
    input: z.object({
      sessionId: id,
      date: day.optional(),
      start: clock.optional(),
      end: clock.optional(),
      serviceId: optionId.optional(),
      location: place.nullable().optional(),
      room: place.nullable().optional(),
      tagIds: z.array(optionId).max(50).optional().describe('The full list of tags it should have'),
      status: z.string().trim().min(1).max(100).optional(),
      billable: z.boolean().optional(),
    }),
    run: async (ctx, a) => {
      const { sessionId, ...changes } = a;
      if (!Object.values(changes).some((v) => v !== undefined)) throw new ToolError('Say what to change.');
      const now = await call<AppointmentDetail>(ctx, 'GET', `/api/appointments/${sessionId}`);
      if (!now.endAt) throw new ToolError('This session is still running in Clockify.');
      if (!now.projectId) throw new ToolError('This session has no client, so it can’t be changed here.');
      const old = when(ctx.config, now.startAt, now.endAt);
      // Only a new time is worked out again: the saved one can have seconds a timer recorded.
      const span =
        a.date !== undefined || a.start !== undefined || a.end !== undefined
          ? await times(ctx, a.date ?? old.date, a.start ?? old.start, a.end ?? old.end!)
          : { start: now.startAt, end: now.endAt };
      const taskId = a.serviceId ?? now.taskId;
      const location = a.location === undefined ? now.location : a.location;
      const tagIds = a.tagIds ?? now.tagIds;

      const moves = ['date', 'start', 'end', 'serviceId', 'location'].some((k) => changes[k as keyof typeof changes] !== undefined);
      if (moves) {
        let service = now.serviceName;
        if (a.serviceId) {
          const { services } = await servicesOf(ctx, now.workspaceId, now.projectId);
          service = services.find((s) => s.id === a.serviceId)?.name ?? null;
          if (!service) throw new ToolError('Pick a service for this client from get_booking_options.');
        }
        const check = await call<AvailabilityCheck>(ctx, 'POST', '/api/staff-availability/check', {
          appointmentId: sessionId,
          ...span,
          location,
          setting: await settingOf(ctx, now.workspaceId, service, tagIds),
          projectId: now.projectId,
          service,
        });
        const warnings = [...pairReasons(check), ...timeReasons(check), ...(check.notice ? [NOTICE_TEXT] : [])];
        if (warnings.length) return heldBack(warnings);
      }
      const saved = await call<AppointmentDetail>(ctx, 'PATCH', `/api/appointments/${sessionId}`, {
        projectId: now.projectId,
        taskId,
        ...span,
        tagIds,
        location,
        room: a.room === undefined ? now.room : a.room,
        ...(a.status === undefined ? {} : { status: a.status }),
        ...(a.billable === undefined ? {} : { billable: a.billable }),
      });
      return { saved: true, session: shownSession(ctx.config, saved) };
    },
  }),
  tool({
    name: 'update_client',
    title: 'Edit a client',
    description:
      'Changes a client’s care status, start date, last day, or whether the family wants notice before a change. Send only what changes; null clears a date. Show the person the change and get their yes first. If sessions are still planned that the change affects, nothing is saved and they are counted.',
    needs: ['clients.read', 'clients.edit'],
    readOnly: false,
    input: z.object({
      clientId: id,
      careStatus: z.enum(CARE_STATUSES).optional(),
      startDate: day.nullable().optional(),
      lastDay: day.nullable().optional(),
      noticeBeforeChange: z.boolean().optional(),
    }),
    run: async (ctx, { clientId, careStatus, startDate, lastDay, noticeBeforeChange }) => {
      const now = await call<ClientDetail>(ctx, 'GET', `/api/clients/${clientId}`);
      const first = startDate === undefined ? now.startDate : startDate;
      const last = lastDay === undefined ? now.lastDay : lastDay;
      if (first && last && last < first) throw new ToolError('The last day can’t be before the start date.');
      const warnings = [
        ...(lastDay && lastDay !== now.lastDay ? await plannedReasons(ctx, clientId, 'after', lastDay) : []),
        ...(startDate && startDate !== now.startDate ? await plannedReasons(ctx, clientId, 'before', startDate) : []),
        ...((careStatus === 'on_hold' || careStatus === 'discharged') && careStatus !== now.careStatus
          ? await plannedReasons(ctx, clientId, 'any', clinicToday(ctx.config.timeZone))
          : []),
      ];
      if (warnings.length) return heldBack(warnings);

      const steps: [string, string, object][] = [];
      if (careStatus !== undefined) steps.push(['careStatus', 'care-status', { careStatus }]);
      // Each date is checked against the other saved one, so clear the way before moving both.
      const start: (typeof steps)[number] | null = startDate !== undefined ? ['startDate', 'start-date', { startDate }] : null;
      const end: (typeof steps)[number] | null = lastDay !== undefined ? ['lastDay', 'last-day', { lastDay }] : null;
      const endFirst = !!(startDate && now.lastDay && startDate > now.lastDay);
      for (const s of endFirst ? [end, start] : [start, end]) if (s) steps.push(s);
      if (noticeBeforeChange !== undefined) steps.push(['noticeBeforeChange', 'flags', { noticeBeforeChange }]);
      if (!steps.length) throw new ToolError('Say what to change.');

      const done: string[] = [];
      for (const [field, path, body] of steps) {
        try {
          await call(ctx, 'PUT', `/api/clients/${clientId}/${path}`, body);
        } catch (err) {
          if (!(err instanceof ToolError) || !done.length) throw err;
          throw new ToolError(`Saved: ${done.join(', ')}. Not saved: ${field}. ${err.message}`);
        }
        done.push(field);
      }
      return { saved: true, changed: done };
    },
  }),
  tool({
    name: 'save_client_contact',
    title: 'Add or edit a parent or contact',
    description:
      'Adds a parent or contact to a client, or changes one (send its contactId and only what changes; null clears a field). Show the person the change and get their yes first.',
    needs: ['clients.read', 'clients.edit'],
    readOnly: false,
    input: z.object({
      clientId: id,
      contactId: id.optional(),
      name: z.string().trim().min(1).max(120).optional(),
      relationship: z.string().trim().max(40).nullable().optional(),
      email: z.string().trim().max(254).nullable().optional(),
      phone: z.string().trim().max(40).nullable().optional(),
    }),
    run: async (ctx, { clientId, contactId, ...c }) => {
      const url = `/api/clients/${clientId}/contacts`;
      let was: { name?: string; relationship: string | null; email: string | null; phone: string | null } = { relationship: null, email: null, phone: null };
      if (contactId) {
        const found = (await call<ClientContactsResponse>(ctx, 'GET', url)).contacts.find((x) => x.id === contactId);
        if (!found) throw new ToolError('This contact no longer exists. Look at the client again.');
        was = found;
      }
      const pick = <K extends keyof typeof c>(k: K) => (c[k] === undefined ? was[k] : c[k]);
      const body = clientContactInputSchema.parse({ name: pick('name'), relationship: pick('relationship'), email: pick('email'), phone: pick('phone') });
      await call(ctx, contactId ? 'PUT' : 'POST', contactId ? `${url}/${contactId}` : url, body);
      return { saved: true };
    },
  }),
];
