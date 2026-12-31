import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_KINDS,
  BOOKING_STATUSES,
  BOOKING_STATUS_LABELS,
  CARE_STATUSES,
  CLIENT_AWAY_REASONS,
  CLIENT_EXCLUDED_TEXT,
  GENDER_RULE_TEXT,
  GOAL_UNITS,
  NOTE_ENTITY_TYPES,
  NOTICE_TEXT,
  TIME_OFF_KINDS,
  TIME_OFF_MAX_BLOCKS,
  TIME_OFF_STATUS_LABELS,
  WORK_SETTINGS,
  PICKABLE_SESSION_TYPES,
  SESSION_TYPES,
  SESSION_TYPE_LABELS,
  SESSION_WARNING_LABELS,
  isWarningNote,
  WORK_SETTING_LABELS,
  draftNotPublished,
  draftStatus,
  draftToCheck,
  publishErrorText,
  weekDates,
  ageText,
  can,
  cancelledStatusNames,
  clientAvailabilityInputSchema,
  clientAvailableAt,
  clientContactInputSchema,
  clientGoalInputSchema,
  clientTimeOffInputSchema,
  goalText,
  keepTherapistText,
  notEnded,
  notOfferedText,
  procedureText,
  PROCEDURES,
  sessionSetting,
  staffWeekHoursUpdateSchema,
  standingProgress,
  isOnWeek,
  nextRepeat,
  repeatWeeksSchema,
  type OffWeeks,
  isHolidayStatus,
  isOtherLocation,
  startsWithAny,
  timeOffInputSchema,
  travelGapText,
  type AgreedSchedule,
  type Appointment,
  type AppointmentCreateResult,
  type AppointmentDetail,
  type AppointmentSaved,
  type CancellationResult,
  type AppointmentFilterTree,
  type AppointmentsResponse,
  type AuditFilterTree,
  type AuditQueryResponse,
  type Availability,
  type AvailabilityCheck,
  type AvailabilityCheckMany,
  type ClientAvailability,
  type ClientContactsResponse,
  type ClientDetail,
  type ClientsResponse,
  type CoverResult,
  type SlotCandidate,
  type DraftSession,
  type DraftWarning,
  type DraftWeek,
  type EditOptions,
  type LocationsResponse,
  type Permission,
  type ServiceOptions,
  type LinkedService,
  type ServicePlans,
  pauseOn,
  pausesAhead,
  pausesForReader,
  type ResumePreview,
  type ServicesResponse,
  type ServicesPreview,
  type StaffListResponse,
  type StaffMember,
  type StandingListResponse,
  type TimeOff,
  type TimeOffList,
  type TimeOffSessionsPlan,
  type UpcomingWarnings,
  SLOT_FINDER_MAX_WEEKS,
  type TherapistPickResult,
  usualLocationText,
  type ServiceLocationPlans,
  type UsualLocation,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { CSRF_HEADER } from '../auth/plugin.ts';
import { addDaysIso, nextWeekday } from './agreed-schedule.ts';
import type { ReplacedHours } from './hours-requests.ts';
import { loadClinicSettings, loadNameRules } from './clinic-settings.ts';
import { clinicToday, localSpan } from './clinic-time.ts';
import { localInstant } from './standing-scope.ts';

/**
 * What Claude can do through the connector (docs/assistant-connector). Every tool calls the app's own
 * routes with the caller's key, so permissions, rules and the audit log are the same as for a person.
 * Two things are stricter: a save with warnings is held back first (session tools can then save it
 * anyway, others leave it to the team), and nothing here deletes.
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
/** A longer answer would crowd out the conversation. */
const MAX_VIEW_CHARS = 100_000;
/** A draft week longer than this is looked at a few days at a time. */
const MAX_WEEK_CHARS = 40_000;

function tool<S extends z.ZodObject>(t: Omit<ConnectorTool, 'run' | 'input'> & { input: S; run: (ctx: ToolContext, args: z.infer<S>) => Promise<unknown> }): ConnectorTool {
  return { ...t, run: (ctx, args) => t.run(ctx, t.input.parse(args ?? {})) };
}

/** Calls one of the app's own routes as the same caller. */
async function call<T>({ app, req }: ToolContext, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object): Promise<T> {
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

/** Its problems in a few words each, without the notes. */
const toLook = (warnings: readonly DraftWarning[]) => warnings.filter((w) => !isWarningNote(w)).map((w) => SESSION_WARNING_LABELS[w.kind]);

const FREE_CANCELLATION: Record<CancellationResult['outcome'], string> = {
  free: 'used',
  free_over_limit: 'saved as free, though the client had none left this month',
  fee: 'charged',
  no_fee_service: 'not used, and the client has no matching cancellation fee service: the billing has to be set by hand',
};
/** What the cancellation policy did with the client's free one, for the person to hear. */
const freeCancellation = (c: CancellationResult | undefined) =>
  c ? { freeCancellation: { result: c.sameDay && c.outcome === 'free' ? 'free: covered by the one already used that day' : FREE_CANCELLATION[c.outcome], leftThatMonth: c.freeLeft } } : {};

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
  ...(a.amountCents === null ? {} : { amount: a.amountCents / 100 }),
  ...(a.recurring ? { recurring: true } : {}),
  // Problems to look at, without the notes.
  ...(a.warnings && toLook(a.warnings).length ? { warnings: toLook(a.warnings) } : {}),
  ...(a.type ? { sessionType: SESSION_TYPE_LABELS[a.type] } : {}),
  ...(a.coveringFor ? { coveringFor: a.coveringFor.name } : {}),
  // Its therapist is away or cancelled: what was decided, and who has it instead.
  ...(a.timeOff
    ? {
        therapistTimeOff: {
          decision: a.timeOff.state,
          ...(a.timeOff.therapistCancelled ? { therapistCancelled: true } : {}),
          ...(a.timeOff.fellThrough ? { coverFellThrough: true } : {}),
          ...(a.timeOff.by ? { newSession: { sessionId: a.timeOff.by.id, therapist: a.timeOff.by.staffName, ...when(config, a.timeOff.by.startAt, a.timeOff.by.endAt) } } : {}),
        },
      }
    : {}),
  // Booked in place of a session whose therapist is away.
  ...(a.insteadOf ? { insteadOf: { sessionId: a.insteadOf.id, therapist: a.insteadOf.staffName, ...when(config, a.insteadOf.startAt, null), ...(a.insteadOf.now ? { fellThrough: true, originalIsNow: a.insteadOf.now.state } : {}) } } : {}),
});

/**
 * One draft week, for everyone or only some days or one person. A clinic's whole week can be more than
 * fits in a conversation: then the sessions are left out, and the counts per day say how to split it.
 */
async function draftWeek(ctx: ToolContext, a: { id: string; week: string; from: string; to: string }) {
  if (a.from && a.to && a.to < a.from) throw new ToolError('The last date must not be before the first.');
  const [w, settings] = await Promise.all([call<DraftWeek>(ctx, 'GET', `/api/schedule/weeks/${a.week}`), loadClinicSettings(ctx.db)]);
  if (!w.week) return { weekStart: w.weekStart, status: null, note: 'No draft has been started for this week.' };
  const found = w.sessions.filter((d) => (!a.id || d.clientId === a.id || d.staffId === a.id) && (!a.from || d.date >= a.from) && (!a.to || d.date <= a.to));
  const count = (list: readonly DraftSession[]) => {
    const drafts = list.filter((d) => !d.published);
    return { drafts: drafts.length, published: list.length - drafts.length, draftsToCheck: drafts.filter((d) => draftToCheck(d.warnings)).length };
  };
  const answer = {
    weekStart: w.weekStart,
    status: w.week.status,
    ...count(found),
    days: weekDates(w.weekStart)
      .map((date) => ({ date, list: found.filter((d) => d.date === date) }))
      .filter((d) => d.list.length > 0)
      .map((d) => ({ date: d.date, ...count(d.list) })),
  };
  const sessions = found.map((d) => {
    const gets = d.published ? null : draftStatus(d.warnings, settings);
    const warnings = toLook(d.warnings);
    return {
      ...when(ctx.config, d.startAt, d.endAt),
      client: d.clientName,
      service: d.serviceName,
      therapist: d.staffName,
      location: d.location,
      room: d.room,
      state: d.published ? 'published' : 'draft',
      ...(d.standingSessionId ? { recurring: true } : {}),
      ...(gets ? { statusWhenPublished: gets.status, billableWhenPublished: false } : {}),
      ...(!d.published && draftNotPublished(d.warnings) ? { publishingLeavesItOut: true } : {}),
      ...(d.publishError ? { notPublished: publishErrorText(d.publishError) } : {}),
      ...(warnings.length ? { warnings } : {}),
    };
  });
  if (JSON.stringify(sessions).length > MAX_WEEK_CHARS && !(a.from && a.from === a.to)) {
    return { ...answer, sessionsLeftOut: true, next: 'Too many sessions to list at once. Look again with from and to (the same date twice for one day), or with the id of one client or therapist.' };
  }
  return { ...answer, sessions };
}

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

/** A client's service, with every time it was or will be paused. */
const serviceForReader = (s: LinkedService, today: string) => ({ serviceId: s.id, name: s.name, onHold: !!pauseOn(s.pauses, today), pauses: pausesForReader(s.pauses), endedOn: s.endedOn });

/** The warnings about one time; both checks (a new session and a changed one) share these. */
function timeReasons(r: Pick<AvailabilityCheck, 'conflict' | 'booked' | 'dyad' | 'clientAway' | 'serviceHold' | 'notOffered' | 'closed' | 'outsideAvailability' | 'travel'> & { onHold?: boolean }): string[] {
  return [
    r.closed && `The clinic is closed (${r.closed})`,
    r.conflict && conflictReason(r.conflict),
    r.booked > 0 && r.dyad !== 'ok' && 'The therapist already has a session then',
    r.clientAway && 'The client is away then',
    r.outsideAvailability && 'The client can’t come at that time',
    r.serviceHold?.kind === 'service_held' && 'This service is on hold for the client: nothing can be booked until it’s resumed',
    r.serviceHold?.kind === 'service_ended' && 'This service has ended for the client',
    r.notOffered && notOfferedText(r.notOffered),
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

/**
 * Saving a session past its warnings, as a person can in the app. The first try is held back with
 * the warnings and a code; the same call with that code saves. The code stands for exactly these
 * details and warnings, so anything new since then is shown first. What the app refuses outright
 * (a closed day, a client to avoid, a full room) the routes still refuse.
 */
const saveAnyway = z.string().trim().max(40).optional().describe('Only after a save was held back and the person, told every warning, said to save it anyway: the saveAnyway code from that answer. Send everything else exactly as before.');

function askFirst(name: string, { saveAnyway: code, ...details }: { saveAnyway?: string | undefined }, warnings: string[]) {
  if (!warnings.length) return null;
  const now = createHash('sha256').update(JSON.stringify([name, details, [...warnings].sort()])).digest('hex').slice(0, 12);
  if (code === now) return null;
  return {
    saved: false,
    heldBack: true,
    warnings,
    saveAnyway: now,
    next: `${code ? 'Nothing was changed: the details or the warnings are not the same as before. ' : 'Nothing was changed yet. '}Tell the person every warning and ask if they want to save it anyway. Only if they say yes, call ${name} again with the same details and this saveAnyway code. Never decide that yourself.`,
  };
}

/** Said back after a save, so what was accepted is in the answer too. */
const despite = (warnings: string[]) => (warnings.length ? { savedDespite: warnings } : {});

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

/** A session that isn't where the client usually has the service. */
const placeReasons = (location: string | null | undefined, usual: UsualLocation | null | undefined) => (usual && isOtherLocation(location, usual.value) ? [usualLocationText(usual.name)] : []);

async function settingOf(ctx: ToolContext, workspaceId: string, service: string | null, tagIds: string[]) {
  const [rules, options] = await Promise.all([loadNameRules(ctx.db), tagIds.length ? optionsOf(ctx, workspaceId) : null]);
  return sessionSetting(service, options?.tags.filter((t) => tagIds.includes(t.id)).map((t) => t.name) ?? [], rules);
}

async function otherServiceName({ db, config }: ToolContext, serviceId: string): Promise<string> {
  const { rows } = await db.query<{ name: string }>(`SELECT name FROM services WHERE id = $1 AND workspace_id = ANY($2::text[])`, [serviceId, config.clockify.workspaceIds]);
  if (!rows[0]) throw new ToolError('Pick a serviceId from otherWays in find_cover.');
  return rows[0].name;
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
  const live = booked.rows.filter((r) => !startsWithAny(r.session_status, cancelledStatusNames(rules))).length;
  const where = side === 'after' ? `after ${on}` : side === 'before' ? `before ${on}` : 'ahead';
  return [
    live > 0 && `Booked sessions ${where}: ${live}`,
    drafts.rows[0]!.n > 0 && `Draft sessions ${where}: ${drafts.rows[0]!.n}`,
    standing.rows[0]!.n > 0 && `Recurring sessions still running ${where}: ${standing.rows[0]!.n}`,
  ].filter((x): x is string => !!x);
}

/** Booked (not cancelled) and draft sessions made from a standing session, after a day. */
async function madeReasons({ db, config }: ToolContext, standingId: string, after: string): Promise<string[]> {
  const [rules, { rows }] = await Promise.all([
    loadNameRules(db),
    db.query<{ booked: boolean; session_status: string | null }>(
      `SELECT d.clockify_entry_id IS NOT NULL AS booked, e.session_status
         FROM draft_sessions d
         LEFT JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id AND e.workspace_id = ANY($3::text[])
        WHERE d.standing_session_id = $1 AND d.deleted_at IS NULL
          AND CASE WHEN d.clockify_entry_id IS NULL THEN d.on_date > $2::date
                   ELSE e.deleted_in_source_at IS NULL AND e.start_at > now() AND (e.start_at AT TIME ZONE $4)::date > $2::date END`,
      [standingId, after, config.clockify.workspaceIds, config.timeZone],
    ),
  ]);
  const booked = rows.filter((r) => r.booked && !startsWithAny(r.session_status, cancelledStatusNames(rules))).length;
  const drafts = rows.filter((r) => !r.booked).length;
  return [booked > 0 && `Booked sessions already made from it: ${booked}`, drafts > 0 && `Draft sessions already made from it: ${drafts}`].filter((x): x is string => !!x);
}

/** Booked (not cancelled) and draft sessions while a client is away. */
async function awayReasons({ db, config }: ToolContext, clientId: string, t: { startsOn: string; endsOn: string; start: string | null; end: string | null }): Promise<string[]> {
  const from = `${t.startsOn} ${t.start ?? '00:00'}`;
  const to = t.end ? `${t.endsOn} ${t.end}` : `${t.endsOn} 24:00`;
  const [rules, booked, drafts] = await Promise.all([
    loadNameRules(db),
    db.query<{ session_status: string | null }>(
      `SELECT e.session_status FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
        WHERE c.id = $1 AND e.deleted_in_source_at IS NULL AND e.end_at > now()
          AND e.start_at < $3::timestamp AT TIME ZONE $4 AND e.end_at > $2::timestamp AT TIME ZONE $4`,
      [clientId, from, to, config.timeZone],
    ),
    db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM draft_sessions
        WHERE client_id = $1 AND deleted_at IS NULL AND clockify_entry_id IS NULL AND on_date >= $4::date
          AND on_date + start_time < $3::timestamp AND on_date + start_time + make_interval(mins => minutes) > $2::timestamp`,
      [clientId, from, to, clinicToday(config.timeZone)],
    ),
  ]);
  const live = booked.rows.filter((r) => !startsWithAny(r.session_status, cancelledStatusNames(rules))).length;
  return [live > 0 && `Booked sessions while they’re away: ${live}`, drafts.rows[0]!.n > 0 && `Draft sessions while they’re away: ${drafts.rows[0]!.n}`].filter((x): x is string => !!x);
}

/** The same days can't be entered twice, such as when an email is read again. */
function refuseSameTimeOff(t: TimeOffSpan, others: readonly TimeOffSpan[]) {
  const same = others.find((o) => o.startsOn <= t.endsOn && t.startsOn <= o.endsOn && (!o.hours.length || !t.hours.length || o.hours.some((x) => t.hours.some((y) => x.start < y.end && y.start < x.end))));
  if (same) throw new ToolError(`They already have time off then (${same.startsOn} to ${same.endsOn}). Change that one instead.`);
}
interface TimeOffSpan {
  startsOn: string;
  endsOn: string;
  hours: readonly { start: string; end: string }[];
}

type Windows = readonly Pick<ClientAvailability, 'weekday' | 'start' | 'end' | 'startsOn' | 'endsOn'>[];
const minuteOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Sessions ahead that fit when the client can come now, and wouldn't after a change to it. */
async function outsideReasons({ db, config }: ToolContext, schedule: AgreedSchedule, after: Windows): Promise<string[]> {
  const settings = await loadClinicSettings(db);
  if (!settings.checkClientAvailability) return [];
  const today = clinicToday(config.timeZone);
  const breaks = (date: string, startMin: number, endMin: number) => {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    const fits = (w: Windows) => clientAvailableAt(w, date, weekday, startMin, endMin) !== false;
    return fits(schedule.availability) && !fits(after);
  };
  const [booked, drafts] = await Promise.all([
    db.query<{ session_status: string | null; start_at: Date; end_at: Date }>(
      `SELECT e.session_status, e.start_at, e.end_at FROM clockify_time_entries e
         JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
        WHERE c.id = $1 AND e.deleted_in_source_at IS NULL AND e.start_at > now() AND e.end_at IS NOT NULL`,
      [schedule.clientId],
    ),
    db.query<{ on_date: string; start: string; minutes: number }>(
      `SELECT to_char(on_date, 'YYYY-MM-DD') AS on_date, left(start_time::text, 5) AS start, minutes FROM draft_sessions
        WHERE client_id = $1 AND deleted_at IS NULL AND clockify_entry_id IS NULL AND on_date >= $2::date`,
      [schedule.clientId, today],
    ),
  ]);
  const live = booked.rows.filter((r) => {
    if (startsWithAny(r.session_status, cancelledStatusNames(settings.nameRules))) return false;
    const s = localSpan(r.start_at, r.end_at, config.timeZone);
    return breaks(s.date, s.startMin, s.endMin);
  }).length;
  const draft = drafts.rows.filter((r) => breaks(r.on_date, minuteOf(r.start), minuteOf(r.start) + r.minutes)).length;
  // A standing session has no last date to walk to: look at its first one after each day the times change.
  const turns = [today, ...[...schedule.availability, ...after].flatMap((w) => [w.startsOn, w.endsOn && addDaysIso(w.endsOn, 1)])].filter((d): d is string => !!d && d >= today);
  const standing = schedule.standing.filter((s) =>
    turns.some((d) => {
      const date = nextRepeat(s, s.weekday, d > s.startsOn ? d : s.startsOn);
      return (!s.endsOn || date <= s.endsOn) && breaks(date, minuteOf(s.start), minuteOf(s.start) + s.minutes);
    }),
  ).length;
  return [
    live > 0 && `Booked sessions that would be outside when the client can come: ${live}`,
    draft > 0 && `Draft sessions that would be outside when the client can come: ${draft}`,
    standing > 0 && `Recurring sessions that would be outside when the client can come: ${standing}`,
  ].filter((x): x is string => !!x);
}

// ─── Everything that can only be looked at ───

interface View {
  about: string;
  /** What `id` is, when the view needs one. */
  of?: 'client' | 'therapist' | 'program' | 'session';
  week?: true;
  range?: true;
  get: (ctx: ToolContext, a: { id: string; week: string; from: string; to: string }) => Promise<unknown>;
}
const page = (url: string) => (ctx: ToolContext) => call(ctx, 'GET', url);
const pageOf = (make: (id: string) => string) => (ctx: ToolContext, a: { id: string }) => call(ctx, 'GET', make(a.id));

const VIEWS = {
  client_profile: { about: 'everything on a client’s profile, with their rates', of: 'client', get: pageOf((x) => `/api/clients/${x}`) },
  client_schedule: { about: 'a client’s weekly goals, supervision hours this month, recurring sessions, availability and time off', of: 'client', get: pageOf((x) => `/api/clients/${x}/agreed-schedule`) },
  client_proposal: { about: 'a client’s proposed schedule, with the single days to sort out for its therapists (sortDays, inTheWay)', of: 'client', get: pageOf((x) => `/api/clients/${x}/proposal`) },
  client_warnings: { about: 'a client’s upcoming sessions with something to check', of: 'client', get: (ctx, a) => call(ctx, 'POST', '/api/appointments/warnings/upcoming', { clientId: a.id }) },
  therapist_profile: { about: 'a therapist’s profile', of: 'therapist', get: pageOf((x) => `/api/staff/${x}`) },
  therapist_hours: { about: 'a therapist’s working hours', of: 'therapist', get: pageOf((x) => `/api/staff/${x}/availability`) },
  therapist_time_off: { about: 'a therapist’s time off', of: 'therapist', get: pageOf((x) => `/api/staff/${x}/time-off`) },
  therapist_caseload: { about: 'a therapist’s clients', of: 'therapist', get: pageOf((x) => `/api/staff/${x}/caseload`) },
  therapist_warnings: { about: 'a therapist’s upcoming sessions with something to check', of: 'therapist', get: (ctx, a) => call(ctx, 'POST', '/api/appointments/warnings/upcoming', { staffId: a.id }) },
  time_off_requests: { about: 'time off requests, waiting and decided', get: page('/api/time-off/requests') },
  hours_requests: { about: 'requests for new working hours', get: page('/api/hours/requests') },
  services: { about: 'every service, with rates', get: page('/api/services/catalog') },
  price_groups: { about: 'price groups', get: page('/api/price-groups') },
  amounts_check: { about: 'the last weeks’ session amounts, VitalHIS’s next to Clockify’s (cents), and how many differ', get: page('/api/amounts-check') },
  amounts_check_week: { about: 'the sessions of one week (its Monday) whose amount differs from Clockify’s, and why', week: true, get: (ctx, a) => call(ctx, 'GET', `/api/amounts-check/weeks/${a.week}`) },
  locations: { about: 'locations, units, rooms and opening hours', get: page('/api/locations') },
  holidays: { about: 'clinic holidays', get: page('/api/holidays') },
  service_list: { about: 'every service’s id and name, for change_client_service', get: page('/api/services') },
  programs: { about: 'programs and events, weekly groups included', get: page('/api/programs') },
  program: { about: 'one program: its days, therapists and clients, and a weekly group’s pattern and coming dates', of: 'program', get: pageOf((x) => `/api/programs/${x}`) },
  proposals: { about: 'every client with a proposed schedule, or waiting for one', get: page('/api/schedule-proposals') },
  draft_weeks: { about: 'the draft weeks there are', get: page('/api/schedule/weeks') },
  draft_week: {
    about:
      'one week’s draft schedule, with counts per day; a busy week is listed in parts: narrow it with from and to (the same date twice for one day), or with id for one client or therapist. state says draft (not booked yet) or published (booked: listed as it was when published, so use find_sessions for its status and tags now). statusWhenPublished shows only when it won’t be the usual status',
    week: true,
    get: draftWeek,
  },
  session_warnings: { about: 'one session’s warnings', of: 'session', get: pageOf((x) => `/api/appointments/${x}/warnings`) },
  location_usage: { about: 'how full the rooms get between two dates', range: true, get: (ctx, a) => call(ctx, 'GET', `/api/locations/usage?from=${a.from}&to=${a.to}`) },
  settings: { about: 'the clinic’s settings', get: page('/api/settings') },
  users: { about: 'the accounts and their roles', get: page('/api/users') },
  roles: { about: 'what each role can do', get: page('/api/roles') },
  notification_settings: { about: 'notification settings', get: page('/api/notification-settings') },
  scheduled_jobs: { about: 'the automatic jobs and their last runs', get: page('/api/jobs') },
} satisfies Record<string, View>;
const VIEW_NAMES = Object.keys(VIEWS) as [keyof typeof VIEWS, ...(keyof typeof VIEWS)[]];

// ─── The tools ───

const EDIT = ['appointments.read', 'appointments.edit'] as const;
const PLAN = ['schedule.plan', 'appointments.read', 'clients.read', 'staff.read'] as const;

const standingInput = {
  serviceId: id.describe('The service’s id in client_schedule (not the one from get_booking_options)'),
  staffId: id,
  weekday: z.number().int().min(1).max(7).describe('1 = Monday, 7 = Sunday'),
  everyWeeks: repeatWeeksSchema.optional().describe('1 = every week, 2 = every 2 weeks'),
  anchorWeek: day.nullable().optional().describe('Every 2 weeks only: a date in a week it’s on. Left out: the week of its first date'),
  start: clock,
  minutes: z.number().int().min(5).max(720).multipleOf(5),
  location: place.nullable(),
  room: place.nullable(),
  startsOn: day,
  endsOn: day.nullable().describe('The last date it can happen; null keeps it going'),
};

const typeInput = {
  sessionType: z.enum(PICKABLE_SESSION_TYPES).nullable().optional().describe('one_time, coverage (for another therapist) or null = not set. Recurring comes from a weekly recurring session, so it can’t be picked.'),
  coveringForStaffId: id.nullable().optional().describe('Coverage only: the therapist who is covered; null = not known'),
};
const typeChange = (a: { sessionType?: (typeof PICKABLE_SESSION_TYPES)[number] | null; coveringForStaffId?: string | null }) => ({
  ...(a.sessionType === undefined ? {} : { type: a.sessionType }),
  ...(a.coveringForStaffId === undefined ? {} : { coveringFor: a.coveringForStaffId }),
});

const quarterHour = z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/).describe('HH:MM on a 15-minute step, clinic time');
const windowInput = {
  weekday: z.number().int().min(1).max(7).describe('1 = Monday, 7 = Sunday'),
  start: quarterHour,
  end: quarterHour,
  setting: z.enum(WORK_SETTINGS).nullable().optional().describe('Where the family wants sessions then; null = anywhere'),
  location: place.nullable().optional().describe('For the clinic: which location, from list_locations'),
  startsOn: day.nullable().optional(),
  endsOn: day.nullable().optional().describe('The last date it counts; null = no limit'),
};
const MAX_WINDOWS_PER_CHANGE = 20;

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
    description: 'One client’s care status, date of birth, age, dates, services and parents or contacts.',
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
        dateOfBirth: c.dateOfBirth,
        age: ageText(c.dateOfBirth, clinicToday(ctx.config.timeZone)),
        startDate: c.startDate,
        lastDay: c.lastDay,
        noticeBeforeChange: c.flags.noticeBeforeChange,
        services: c.services.map((s) => serviceForReader(s, clinicToday(ctx.config.timeZone))),
        contacts: contacts.map(({ id: contactId, ...rest }) => ({ contactId, ...rest })),
      };
    },
  }),
  tool({
    name: 'list_therapists',
    title: 'List therapists',
    description: 'The active therapists and the services they offer, with the first and last day when one is set. Use the staffId it returns to book.',
    needs: ['staff.read'],
    readOnly: true,
    input: z.object({}),
    run: async (ctx) => {
      const { staff } = await call<StaffListResponse>(ctx, 'GET', '/api/staff');
      return {
        therapists: staff.filter((s) => s.active).map((s) => ({ staffId: s.id, name: s.fullName ?? s.name, bookingStatus: s.bookingStatus, services: notEnded(s.services, clinicToday(ctx.config.timeZone)).map((x) => `${x.name}${x.startsOn ? `, from ${x.startsOn}` : ''}${x.endedOn ? `, until ${x.endedOn}` : ''}`) })),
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
    name: 'get_procedure',
    title: 'Look up a scheduling procedure',
    description: `The clinic’s procedure for a situation: what to update on the therapist profile, the client profile and the schedule, for each way it can go. Look it up before a change that touches more than one of them. Its buttons and tabs are the app’s, for the steps no tool covers. Situations: ${PROCEDURES.map((p) => `${p.id} (${p.title})`).join('; ')}.`,
    // Instructions only, the same for everyone: no clinic data.
    needs: [],
    readOnly: true,
    input: z.object({ situation: z.enum(PROCEDURES.map((p) => p.id) as [string, ...string[]]) }),
    run: async (_ctx, { situation }) => procedureText(PROCEDURES.find((p) => p.id === situation)!),
  }),
  tool({
    name: 'get_booking_options',
    title: 'Services, tags and statuses',
    description: 'The services (serviceId), tags (tagId), session statuses and session types that can be picked for a client. usualLocation is where the client has the service (null = no fixed location, left out = not filled in yet). Call it before booking a session or changing a service, tag, status or type.',
    needs: ['clients.read', 'appointments.read'],
    readOnly: true,
    input: z.object({ clientId: id }),
    run: async (ctx, { clientId }) => {
      const { workspaceId, projectId } = await projectOf(ctx, clientId);
      const [o, s] = await Promise.all([optionsOf(ctx, workspaceId), servicesOf(ctx, workspaceId, projectId)]);
      return {
        services: s.services.map((x) => ({ serviceId: x.id, name: x.name, clientTakesIt: s.clientTakes ? s.clientTakes.includes(x.id) : null, ...(x.usualLocation === undefined ? {} : { usualLocation: x.usualLocation?.value ?? null }) })),
        tags: o.tags.filter((t) => t.canAdd).map((t) => ({ tagId: t.id, name: t.name })),
        statuses: o.statuses,
        defaultStatus: o.defaultStatus,
        sessionTypes: o.typesOn ? PICKABLE_SESSION_TYPES : [],
      };
    },
  }),
  tool({
    name: 'find_sessions',
    title: 'Find sessions',
    description: `Sessions between two dates (both included, at most ${MAX_DAYS_SEARCHED} days). Search narrows by client, therapist or service name. needsDecision lists only the sessions whose therapist is on time off or cancelled them and nobody has decided what happens yet. Each session shows its warnings (time off, double booking…), withWarnings counts them, and onlyWarnings lists only those. totals gives the hours of every session that matches, cancelled ones included, split into billable and non-billable, and the billable amount.`,
    needs: ['appointments.read'],
    readOnly: true,
    input: z.object({
      from: day,
      to: day,
      search: z.string().trim().min(1).max(100).optional(),
      sessionType: z.enum(SESSION_TYPES).optional(),
      needsDecision: z.boolean().optional(),
      onlyWarnings: z.boolean().optional(),
    }),
    run: async (ctx, { from, to, search, sessionType, needsDecision, onlyWarnings }) => {
      if (to < from) throw new ToolError('The last date must not be before the first.');
      if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_DAYS_SEARCHED) throw new ToolError(`Search at most ${MAX_DAYS_SEARCHED} days at a time.`);
      const next = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10);
      const [start, end] = await Promise.all([localInstant(ctx.db, ctx.config.timeZone, from, '00:00'), localInstant(ctx.db, ctx.config.timeZone, next, '00:00')]);
      const items: AppointmentFilterTree['items'] = [];
      if (sessionType) items.push({ field: 'type', op: 'is', values: [sessionType] });
      if (needsDecision) {
        const rules = await loadNameRules(ctx.db);
        items.push({ field: 'status', op: 'contains', values: [rules.therapistOffStatus, ...rules.therapistCancelStatuses] });
      }
      const r = await call<AppointmentsResponse>(ctx, 'POST', '/api/appointments/query', {
        from: start.toISOString(),
        to: end.toISOString(),
        ...(search ? { search } : {}),
        ...(items.length ? { filter: { match: 'all', items } } : {}),
        ...(needsDecision ? { pageSize: 500 } : {}),
        // Without schedule.plan there are no warnings to show; asking for only those is refused by the route.
        ...(onlyWarnings ? { warnings: 'only' } : can(ctx.req.auth!.user.permissions, 'schedule.plan') ? { warnings: 'show' } : {}),
        sort: { key: 'start', dir: 'asc' },
      });
      if (needsDecision) {
        const open = r.appointments.filter((a) => a.timeOff?.state === 'undecided');
        return { total: open.length, shown: open.length, sessions: open.map((a) => shownSession(ctx.config, a)) };
      }
      const hours = (seconds: number) => Math.round(seconds / 36) / 100;
      const { totalSeconds, billableSeconds, billableAmountCents, currency } = r.summary;
      return {
        total: r.summary.count,
        // For every session that matches, not just those shown. Billable and money only with their permissions.
        totals: {
          hours: hours(totalSeconds),
          ...(billableSeconds === null ? {} : { billableHours: hours(billableSeconds), nonBillableHours: hours(totalSeconds - billableSeconds) }),
          ...(can(ctx.req.auth!.user.permissions, 'billing.read') ? { billableAmount: billableAmountCents / 100, currency } : {}),
        },
        ...(r.summary.withWarnings === undefined ? {} : { withWarnings: r.summary.withWarnings }),
        shown: r.appointments.length,
        sessions: r.appointments.map((a) => shownSession(ctx.config, a)),
      };
    },
  }),
  tool({
    name: 'add_sessions',
    title: 'Add sessions',
    description:
      'Books one or more sessions for a client with a therapist, saved to Clockify. Show the person exactly what will be booked and get their yes first. If there is any warning, nothing is saved yet: tell the person the warnings, and if they want it anyway, call again with the saveAnyway code. On a day the clinic is closed, only a session with the clinic’s holiday status can be booked: send that status. It gets the holiday tag and is never billed.',
    needs: ['appointments.read', 'appointments.create', 'clients.read'],
    readOnly: false,
    input: z.object({
      clientId: id,
      staffId: id,
      serviceId: optionId.describe('From get_booking_options'),
      sessions: z.array(z.object({ date: day, start: clock, end: clock })).min(1).max(MAX_SESSIONS_PER_BOOKING),
      location: place.optional().describe('Leave out for the service’s usualLocation in get_booking_options'),
      room: place.optional(),
      tagIds: z.array(optionId).max(20).optional().describe('Only tags from get_booking_options'),
      billable: z.boolean().optional().describe('Leave out for billable. Needs access to billable.'),
      status: z.string().trim().min(1).max(100).optional().describe('From get_booking_options. Leave out for the usual one.'),
      ...typeInput,
      saveAnyway,
    }),
    run: async (ctx, a) => {
      const asHoliday = isHolidayStatus(a.status, await loadNameRules(ctx.db));
      const { workspaceId, projectId } = await projectOf(ctx, a.clientId);
      const tagIds = a.tagIds ?? [];
      const { services } = await servicesOf(ctx, workspaceId, projectId, a.staffId);
      const picked = services.find((s) => s.id === a.serviceId);
      const service = picked?.name;
      if (!service) throw new ToolError('Pick a service for this client from get_booking_options.');
      const setting = await settingOf(ctx, workspaceId, service, tagIds);
      const sessions = await Promise.all(a.sessions.map((s) => times(ctx, s.date, s.start, s.end)));
      const location = a.location ?? picked!.usualLocation?.value ?? null;
      const check = await call<AvailabilityCheckMany>(ctx, 'POST', '/api/staff-availability/check-many', {
        staffId: a.staffId,
        location,
        projectId,
        setting,
        service,
        sessions,
      });
      const warnings = [
        ...pairReasons(check),
        ...(check.bookingNote === 'not_bookable' ? ['The therapist doesn’t take sessions'] : []),
        ...(check.bookingNote === 'new_client' ? ['The therapist takes no new clients'] : []),
        ...(asHoliday ? [] : placeReasons(location, picked!.usualLocation)),
        // A holiday on a closed day: nobody comes, so nothing else about the time matters.
        ...check.results.flatMap((r, i) => (asHoliday && r.closed ? [] : timeReasons(r)).map((w) => `${a.sessions[i]!.date} ${a.sessions[i]!.start}: ${w}`)),
      ];
      // The one thing that can be booked then: a holiday, if that's what the person wants.
      if (!asHoliday && check.results.some((r) => r.closed)) {
        const { holidayStatus } = await loadNameRules(ctx.db);
        return { ...heldBack(warnings), next: 'Nothing was booked. Tell the person about these warnings.', whenClosed: `A session at a time the clinic is closed can only be booked as a holiday, not billed. If the person wants that, call add_sessions again with status "${holidayStatus}".` };
      }
      // Refused by the server: the pause has to be resumed first.
      if (check.results.some((r) => r.serviceHold?.kind === 'service_held')) {
        return { ...heldBack(warnings), next: 'Nothing was booked. Tell the person about these warnings. A paused service can’t be booked: once the family confirms their first day back, resume it with change_client_service.' };
      }
      const ask = askFirst('add_sessions', a, warnings);
      if (ask) return ask;
      const r = await call<AppointmentCreateResult>(ctx, 'POST', '/api/appointments', {
        staffId: a.staffId,
        projectId,
        taskId: a.serviceId,
        tagIds,
        location,
        room: a.room ?? null,
        ...(a.billable === undefined ? {} : { billable: a.billable }),
        ...(a.status === undefined ? {} : { status: a.status }),
        ...typeChange(a),
        sessions,
      });
      return {
        saved: r.created > 0,
        ...(r.created ? despite(warnings) : {}),
        created: r.created,
        ...(!a.location && location ? { location } : {}),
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
      'Changes one session: its date, time, service, place, tags, status, billable or session type. To cancel, set status to the right cancellation status from get_booking_options; the clinic’s cancellation rules may then change the billing, so tell the person if the billable you get back doesn’t match the status. When the answer has freeCancellation, tell them: used = the client’s free emergency cancellation for that month was used, charged = the cancellation fee applies, and how many free ones are left. Send only what changes. Show the person the change and get their yes first. A new time, service or place with any warning isn’t saved yet: tell the person the warnings, and if they want it anyway, call again with the saveAnyway code. It can’t change the therapist or client, or a whole series. When the therapist is on time off, use decide_time_off_session instead.',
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
      tagIds: z.array(optionId).max(50).optional().describe('The full list of tags it should have. Old tags can be taken off, never added: only tags from get_booking_options can be'),
      status: z.string().trim().min(1).max(100).optional(),
      useFreeCancellation: z.boolean().optional().describe('Only with a late cancellation or no-show status. false = charge the fee and keep the client’s free emergency cancellation for later that month: only when the person asks for it. Left out, the free one is used when there is one.'),
      billable: z.boolean().optional(),
      ...typeInput,
      saveAnyway,
    }),
    run: async (ctx, a) => {
      if (a.useFreeCancellation !== undefined && a.status === undefined) throw new ToolError('Send the status as well.');
      const { sessionId, saveAnyway: _code, ...changes } = a;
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

      let warnings: string[] = [];
      const moves = ['date', 'start', 'end', 'serviceId', 'location'].some((k) => changes[k as keyof typeof changes] !== undefined);
      if (moves) {
        let service = now.serviceName;
        let usual: UsualLocation | null | undefined;
        if (a.serviceId || a.location !== undefined) {
          const { services } = await servicesOf(ctx, now.workspaceId, now.projectId);
          const picked = services.find((s) => s.id === taskId);
          usual = picked?.usualLocation;
          if (a.serviceId) service = picked?.name ?? null;
          if (a.serviceId && !service) throw new ToolError('Pick a service for this client from get_booking_options.');
        }
        const check = await call<AvailabilityCheck>(ctx, 'POST', '/api/staff-availability/check', {
          appointmentId: sessionId,
          ...span,
          location,
          setting: await settingOf(ctx, now.workspaceId, service, tagIds),
          projectId: now.projectId,
          service,
        });
        warnings = [...pairReasons(check), ...timeReasons(check), ...placeReasons(location, usual), ...(check.notice ? [NOTICE_TEXT] : [])];
        const ask = askFirst('change_session', a, warnings);
        if (ask) return ask;
      }
      const saved = await call<AppointmentSaved>(ctx, 'PATCH', `/api/appointments/${sessionId}`, {
        projectId: now.projectId,
        taskId,
        ...span,
        tagIds,
        location,
        room: a.room === undefined ? now.room : a.room,
        ...(a.status === undefined ? {} : { status: a.status }),
        ...(a.useFreeCancellation === undefined ? {} : { useFree: a.useFreeCancellation }),
        ...(a.billable === undefined ? {} : { billable: a.billable }),
        ...typeChange(a),
      });
      return { saved: true, ...despite(warnings), ...freeCancellation(saved.cancellations?.[0]), session: shownSession(ctx.config, saved) };
    },
  }),
  tool({
    name: 'find_therapists',
    title: 'Find who can take a session',
    description:
      'Every active therapist for one time, on one or more days, best first: fits = free, almost = one thing in the way, cant = more than one, or ruled out (in problems). Shows the sessions they have then and when two clients could share them (dyadWith). Draft sessions count. For a session that will repeat (a new client’s schedule or a recurring session), set weekly: everyWeek then says free, sort (free every week once the listed single days are sorted out) or busy (has another session every week, marked recurring). Give the client and service when known, or who suits them isn’t checked. Read-only. To see who could take a busy therapist’s own session, use find_cover with that therapist and day.',
    needs: PLAN,
    readOnly: true,
    input: z.object({
      dates: z.array(day).min(1).max(SLOT_FINDER_MAX_WEEKS).describe('One day, or each day of a weekly session'),
      start: clock,
      end: clock,
      clientId: id.optional(),
      serviceId: id.optional().describe('The service’s id from get_client (not the one from get_booking_options)'),
      location: place.optional().describe('From list_locations'),
      sessionId: id.optional().describe('The booked session being changed, so it isn’t in its own way'),
      weekly: z.boolean().optional().describe('It will repeat: give its first few days in dates'),
      everyWeeks: repeatWeeksSchema.optional().describe('With weekly: 2 when it repeats every 2 weeks (dates are then 2 weeks apart)'),
      until: day.optional().describe('With weekly: its last day, when it has one'),
    }),
    run: async (ctx, { sessionId, ...a }) => {
      const r = await call<TherapistPickResult>(ctx, 'POST', '/api/therapist-picker', { ...a, ...(sessionId ? { entryId: sessionId } : {}) });
      return {
        dates: r.dates,
        ...(r.closed.length ? { clinicClosed: r.closed } : {}),
        ...(r.bookedUntil ? { bookedSessionsCheckedUntil: r.bookedUntil } : {}),
        ...(r.clientChecked ? {} : { clientNotChecked: true }),
        ...(r.serviceChecked ? {} : { serviceNotChecked: true }),
        therapists: r.candidates.map((c) => ({
          staffId: c.staffId,
          name: c.name,
          group: c.group,
          ...(c.weekly ? { everyWeek: c.weekly } : {}),
          ...(r.dates.length > 1 ? { freeDays: c.fitsDays } : {}),
          weekHours: c.weekHours,
          ...(c.minWeekHours !== null ? { minWeekHours: c.minWeekHours } : {}),
          ...(c.maxWeekHours !== null ? { maxWeekHours: c.maxWeekHours } : {}),
          ...(c.problems.length ? { problems: c.problems.map(({ dates, ...p }) => ({ ...p, ...(r.dates.length > 1 && dates.length ? { dates } : {}) })) } : {}),
          ...(c.sessions.length
            ? { sessionsThen: c.sessions.map((s) => ({ ...(s.kind === 'booked' ? { sessionId: s.id } : { [s.kind]: true }), date: s.date, start: s.start, end: s.end, client: s.clientName, service: s.serviceName, ...(s.until ? { until: s.until } : {}) })) }
            : {}),
          ...(c.dyadWith ? { dyadWith: c.dyadWith.clientName } : {}),
          ...(c.dyadRefused.length ? { dyadRefusedBy: c.dyadRefused } : {}),
          ...(c.preferred ? { preferred: true } : {}),
          ...(c.seesClient ? { seesClient: true } : {}),
        })),
      };
    },
  }),
  tool({
    name: 'find_cover',
    title: 'Find who can cover a therapist’s day',
    description:
      'A therapist’s sessions on one day, each with who else could take it: fits = free, almost = one thing in the way (in problems). onlyIfFamilyAgrees = nothing else in the way, but the client keeps their therapist: ask the family before booking them. otherWays = the same therapy somewhere else that day (at the clinic instead of at home, or the other way round) and who is free for it: offer it to the family first, and say when the price is different. Also what is covered or decided already. Read-only: it books nothing. To act on a session marked as therapist time off or cancelled by its therapist, use decide_time_off_session.',
    needs: PLAN,
    readOnly: true,
    input: z.object({ staffId: id.describe('The therapist who is away'), date: day }),
    run: async (ctx, a) => {
      const r = await call<CoverResult>(ctx, 'POST', '/api/cover', a);
      const who = (c: SlotCandidate) => ({
        staffId: c.staffId,
        name: c.name,
        group: c.group,
        ...(c.problems.length ? { problems: c.problems.map(({ dates: _d, ...p }) => p) } : {}),
        ...(c.preferred ? { preferred: true } : {}),
        ...(c.seesClient ? { seesClient: true } : {}),
        ...(c.coveredBefore ? { coveredBefore: c.coveredBefore } : {}),
        ...(c.cancelledThis ? { cancelledThisSession: true } : {}),
      });
      return {
        date: r.date,
        therapist: r.staffName,
        timeOff: r.timeOff,
        sessions: r.sessions.map((s) => ({
          ...(s.source === 'booked' ? { sessionId: s.id } : { draft: true }),
          start: s.start,
          end: s.end,
          client: s.clientName,
          service: s.serviceName,
          location: s.location,
          needsDecision: s.undecided,
          ...(s.clientAway ? { clientAway: true } : {}),
          ...(s.roomFull ? { roomFull: true } : {}),
          ...(s.closed ? { clinicClosed: s.closed } : {}),
          ...(s.outsideTimeOff ? { outsideTheirTimeOff: true } : {}),
          ...(s.notice ? { familyWantsNotice: true } : {}),
          ...(s.keptOnly ? { onlyTheseMayCover: s.keptOnly } : {}),
          canCover: s.candidates.map(who),
          ...(s.others.some((c) => c.group === 'almost') ? { onlyIfFamilyAgrees: s.others.filter((c) => c.group === 'almost').map(who) } : {}),
          ...(s.dyads.length ? { dyads: s.dyads } : {}),
          ...(s.otherWays.length
            ? { otherWays: s.otherWays.map((w) => ({ serviceId: w.serviceId, service: w.serviceName, location: w.location, ...(w.taken ? {} : { newToThem: true }), ...(w.price ? { hourlyPrice: { now: w.price.now === null ? null : w.price.now / 100, then: w.price.then === null ? null : w.price.then / 100 } } : {}), canCover: w.candidates.map(who) })) }
            : {}),
        })),
        covered: r.covered.map(({ id: sessionId, ...s }) => ({ sessionId, ...s })),
        decided: r.decided.map((s) => ({ sessionId: s.id, start: s.start, end: s.end, client: s.clientName, service: s.serviceName, decision: s.timeOff.state, ...(s.timeOff.by ? { therapist: s.timeOff.by.staffName } : {}) })),
      };
    },
  }),
  tool({
    name: 'decide_time_off_session',
    title: 'Decide about a session its therapist is away for or cancelled',
    description:
      'For one session marked as therapist time off, or cancelled by its therapist (status Therapist Cancellation) (find_sessions with needsDecision, or find_cover). cover: another therapist takes it, at the same time or, with date and start, another one. With serviceId (from otherWays in find_cover) the family has the same therapy somewhere else that day; they agree to that first. move: their own therapist has it on another day. declined: the family doesn’t want cover, no fee. clinic_cancelled: the clinic cancelled it, not the family, no fee. undecided: takes back declined or clinic_cancelled. cover and move book a new session, as long as this one and with the same service (unless serviceId says otherwise), tags and billing; this one stays on the calendar. If the new session has any warning, nothing is saved yet: tell the person the warnings, and if they want it anyway, call again with the saveAnyway code. Show the person exactly what will be saved and get their yes first. To undo a cover or move, cancel the new session with change_session.',
    needs: EDIT,
    readOnly: false,
    input: z.object({
      sessionId: id,
      decision: z.enum(['cover', 'move', 'declined', 'clinic_cancelled', 'undecided']),
      staffId: id.optional().describe('cover: who takes it'),
      serviceId: id.optional().describe('cover: only when the family has it somewhere else that day, a serviceId from otherWays in find_cover. Send the location too.'),
      date: day.optional().describe('The new session’s day. Left out = the same day.'),
      start: clock.optional().describe('When the new session starts. Left out = the same time.'),
      location: place.nullable().optional().describe('Left out = the same place'),
      room: place.nullable().optional(),
      saveAnyway,
    }),
    run: async (ctx, a) => {
      const now = await call<AppointmentDetail>(ctx, 'GET', `/api/appointments/${a.sessionId}`);
      if (!now.timeOff) throw new ToolError('This session isn’t marked as the therapist’s time off or cancelled by them.');
      if (a.serviceId && a.decision !== 'cover') throw new ToolError('Another service only goes with cover.');
      const url = `/api/appointments/${a.sessionId}/time-off`;
      const done = (d: AppointmentDetail) => ({ saved: true, session: shownSession(ctx.config, d) });
      if (a.decision === 'declined' || a.decision === 'clinic_cancelled' || a.decision === 'undecided') return done(await call<AppointmentDetail>(ctx, 'POST', url, { action: a.decision }));

      if (a.decision === 'cover' && !a.staffId) throw new ToolError('Send who covers it (staffId).');
      if (a.serviceId && a.location === undefined) throw new ToolError('Send where it will be (location), or null for nowhere fixed.');
      if (a.decision === 'move' && a.staffId) throw new ToolError('A move keeps their own therapist. For another therapist, use cover.');
      if (now.timeOff.by && now.timeOff.state !== 'cancelled') throw new ToolError(`${now.timeOff.by.staffName} already has this session. Change or cancel that session first.`);
      if (!now.endAt || !now.projectId) throw new ToolError('This session needs a client and an end time first. Someone on the team can fix it in VitalHIS.');
      const old = when(ctx.config, now.startAt, now.endAt);
      const date = a.date ?? old.date;
      const from = a.start ?? old.start;
      // The saved time can have seconds a timer recorded: the same time is exactly the same.
      const same = date === old.date && from === old.start;
      const start = same ? now.startAt : (await localInstant(ctx.db, ctx.config.timeZone, date, from)).toISOString();
      const end = new Date(Date.parse(start) + Date.parse(now.endAt) - Date.parse(now.startAt)).toISOString();
      if (a.decision === 'move' && same) throw new ToolError('Send another day or time: they can’t do this one.');
      const location = a.location === undefined ? now.location : a.location;
      const room = a.room !== undefined ? a.room : location === now.location ? now.room : null;
      const service = a.serviceId ? await otherServiceName(ctx, a.serviceId) : now.serviceName;
      const setting = await settingOf(ctx, now.workspaceId, service, now.tagIds);
      const takenBy = a.staffId ?? now.timeOff.staffId;
      if (!takenBy) throw new ToolError('This session’s therapist isn’t in VitalHIS, so it can’t be moved here.');
      const [check, more] = await Promise.all([
        call<AvailabilityCheck>(ctx, 'POST', '/api/staff-availability/check', { appointmentId: a.sessionId, staffId: takenBy, start, end, location, setting, projectId: now.projectId, service }),
        // What only the booking check knows: they don't take sessions, or that time is held for a proposal.
        call<AvailabilityCheckMany>(ctx, 'POST', '/api/staff-availability/check-many', { staffId: takenBy, location, projectId: now.projectId, setting, service, sessions: [{ start, end }] }),
      ]);
      const warnings = [
        ...pairReasons(check),
        ...(more.bookingNote === 'not_bookable' ? ['The therapist doesn’t take sessions'] : []),
        ...timeReasons({ ...check, onHold: more.results[0]!.onHold }),
        ...(check.notice ? [NOTICE_TEXT] : []),
      ];
      const ask = askFirst('decide_time_off_session', a, warnings);
      if (ask) return ask;
      return { ...done(await call<AppointmentDetail>(ctx, 'POST', url, { action: a.decision, ...(a.decision === 'cover' ? { staffId: a.staffId, ...(a.serviceId ? { serviceId: a.serviceId } : {}) } : {}), start, location, room })), ...despite(warnings) };
    },
  }),
  tool({
    name: 'update_client',
    title: 'Edit a client',
    description:
      'Changes a client’s care status, start date, last day, date of birth, or whether the family wants notice before a change. Send only what changes; null clears a date. Show the person the change and get their yes first. If sessions are still planned that the change affects, nothing is saved and they are counted.',
    needs: ['clients.read', 'clients.edit'],
    readOnly: false,
    input: z.object({
      clientId: id,
      careStatus: z.enum(CARE_STATUSES).optional(),
      startDate: day.nullable().optional(),
      lastDay: day.nullable().optional(),
      dateOfBirth: day.nullable().optional(),
      noticeBeforeChange: z.boolean().optional(),
    }),
    run: async (ctx, { clientId, careStatus, startDate, lastDay, dateOfBirth, noticeBeforeChange }) => {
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
      if (dateOfBirth !== undefined) steps.push(['dateOfBirth', 'date-of-birth', { dateOfBirth }]);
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
  tool({
    name: 'view',
    title: 'Look at anything else',
    description: `Read-only. Pick what to look at (some may not be allowed for this account): ${VIEW_NAMES.map((n) => {
      const v: View = VIEWS[n];
      const needs = v.of ? `needs id: the ${v.of}’s` : v.week ? 'needs week' : v.range ? 'needs from and to' : '';
      return `${n} = ${v.about}${needs ? ` (${needs})` : ''}`;
    }).join('; ')}.`,
    needs: [],
    readOnly: true,
    input: z.object({ what: z.enum(VIEW_NAMES), id: id.optional(), week: day.optional().describe('The week’s first day, from draft_weeks'), from: day.optional(), to: day.optional() }),
    run: async (ctx, a) => {
      const v: View = VIEWS[a.what];
      if (v.of && !a.id) throw new ToolError(`Send the ${v.of}’s id.`);
      if (v.week && !a.week) throw new ToolError('Send the week’s first day.');
      if (v.range && !(a.from && a.to)) throw new ToolError('Send the first and last date.');
      const result = await v.get(ctx, { id: a.id ?? '', week: a.week ?? '', from: a.from ?? '', to: a.to ?? '' });
      if (JSON.stringify(result).length > MAX_VIEW_CHARS) throw new ToolError('That’s too much to show here. Look at something narrower, or open it in VitalHIS.');
      return result;
    },
  }),
  tool({
    name: 'view_notes',
    title: 'Read notes',
    description: 'Notes on clients, staff, locations, services or sessions, newest first. Read-only. Search narrows by the record’s name or the note’s text.',
    needs: ['clients.read'],
    readOnly: true,
    input: z.object({ types: z.array(z.enum(NOTE_ENTITY_TYPES)).optional(), search: z.string().trim().max(200).optional() }),
    run: (ctx, a) => call(ctx, 'POST', '/api/notes/query', { ...a, status: 'all', limit: 50 }),
  }),
  tool({
    name: 'view_audit_log',
    title: 'See the audit log',
    description: 'Who did what and when, newest first, 50 at a time. Narrow by clinic dates, a person’s email or the kind of event: changes, views (only looked at) or access (sign-ins, accounts and roles).',
    needs: ['audit.read', 'settings.read'],
    readOnly: true,
    input: z.object({ from: day.optional(), to: day.optional(), person: z.string().trim().min(1).max(200).optional(), kind: z.enum(AUDIT_KINDS).optional(), page: z.number().int().min(1).max(200).optional() }),
    run: async (ctx, a) => {
      const items: AuditFilterTree['items'] = [];
      if (a.from || a.to) items.push({ field: 'when', op: 'between', values: [a.from ?? '2000-01-01', a.to ?? '2999-12-31'] });
      if (a.person) items.push({ field: 'user', op: 'contains', values: [a.person] });
      if (a.kind) items.push({ field: 'kind', op: 'is', values: [a.kind] });
      const r = await call<AuditQueryResponse>(ctx, 'POST', '/api/audit-events/query', { ...(items.length ? { filter: { match: 'all', items } } : {}), page: a.page ?? 1 });
      return {
        hasMore: r.hasMore,
        events: r.events.map((e) => {
          const { date, start } = when(ctx.config, e.occurredAt, null);
          return { date, time: start, who: e.actorEmail, did: AUDIT_ACTION_LABELS[e.action], result: e.outcome, record: e.entityType && `${e.entityType}${e.entityId ? `:${e.entityId}` : ''}` };
        }),
      };
    },
  }),
  tool({
    name: 'find_standing_sessions',
    title: 'Find recurring sessions',
    description: 'Recurring sessions (everyWeeks: 1 = every week, 2 = every 2 weeks, on in the week of anchorWeek), with their warnings. Search narrows by client, therapist or service name.',
    needs: PLAN,
    readOnly: true,
    input: z.object({ search: z.string().trim().min(1).max(100).optional(), which: z.enum(['current', 'to_check', 'ended', 'all']).optional(), page: z.number().int().min(1).optional() }),
    run: async (ctx, a) => {
      const r = await call<StandingListResponse>(ctx, 'POST', '/api/standing-sessions/query', { ...(a.search ? { search: a.search } : {}), tab: a.which ?? 'current', page: a.page ?? 1 });
      return { total: r.summary.count, page: r.page, standingSessions: r.rows };
    },
  }),
  tool({
    name: 'add_standing_session',
    title: 'Add a recurring session',
    description:
      'Adds a session that repeats every week or every 2 weeks to a client’s agreed schedule. The clinic’s automatic job can then book it.  When it’s every 2 weeks, tell the person its first dates too. Look at client_schedule first. Show the person exactly what will be saved and get their yes first. If there is any warning, nothing is saved yet: tell the person the warnings, and if they want it anyway, call again with the saveAnyway code.',
    needs: PLAN,
    readOnly: false,
    input: z.object({ clientId: id, ...standingInput, location: standingInput.location.optional().describe('Leave out for where the client has the service (serviceLocations in client_schedule)'), room: standingInput.room.optional(), endsOn: standingInput.endsOn.optional(), saveAnyway }),
    run: async (ctx, a) => {
      const { clientId, saveAnyway: _code, ...s } = a;
      const url = `/api/clients/${clientId}/standing-sessions`;
      let location = s.location;
      if (location === undefined) {
        const { services, options } = (await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`)).serviceLocations;
        const at = services.find((x) => x.serviceId === s.serviceId)?.locationId;
        location = options.find((o) => o.id === at)?.clockifyValue ?? null;
      }
      const body = { ...s, location, room: s.room ?? null, endsOn: s.endsOn ?? null };
      const { warnings } = await call<{ warnings: string[] }>(ctx, 'POST', `${url}?preview=true`, body);
      const ask = askFirst('add_standing_session', a, warnings);
      if (ask) return ask;
      await call(ctx, 'POST', `${url}${warnings.length ? '' : '?onlyIfClear=true'}`, body);
      return { saved: true, ...despite(warnings), ...(s.location === undefined && location ? { location } : {}) };
    },
  }),
  tool({
    name: 'change_standing_session',
    title: 'Change or stop a recurring session',
    description:
      'Changes a recurring session (also to every week or every 2 weeks), or stops it by setting endsOn. Send only what changes. Show the person the change and get their yes first. If sessions were already made from it that the change affects, or there is any warning, nothing is saved yet: tell the person the warnings, and if they want it anyway, call again with the saveAnyway code. Sessions already made stay as they are; change those one by one with change_session.',
    needs: PLAN,
    readOnly: false,
    input: z.object({ clientId: id, standingSessionId: id, ...z.object(standingInput).partial().shape, saveAnyway }),
    run: async (ctx, a) => {
      const { clientId, standingSessionId, saveAnyway: _code, ...changes } = a;
      const given = Object.entries(changes).filter(([, v]) => v !== undefined);
      if (!given.length) throw new ToolError('Say what to change.');
      const schedule = await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`);
      const now = schedule.standing.find((s) => s.id === standingSessionId);
      if (!now) throw new ToolError('This recurring session no longer exists. Look at the client’s schedule again.');
      // Ending it sooner can't cause a new warning, so an old one doesn't stand in the way.
      const endsSooner = given.length === 1 && !!changes.endsOn && (!now.endsOn || changes.endsOn <= now.endsOn);
      const today = clinicToday(ctx.config.timeZone);
      const dayBefore = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
      const { serviceId, staffId, weekday, start, minutes, location, room, startsOn, endsOn, everyWeeks, anchorWeek } = now;
      // Newly every 2 weeks: counted from its next date unless they say which week.
      const repeats = changes.everyWeeks === 2 && everyWeeks === 1 ? { everyWeeks: 2 as const, anchorWeek: nextWeekday(startsOn > today ? startsOn : today, changes.weekday ?? weekday) } : { everyWeeks, anchorWeek };
      const url = `/api/clients/${clientId}/standing-sessions/${standingSessionId}`;
      const body = { serviceId, staffId, weekday, start, minutes, location, room, startsOn, endsOn, ...repeats, ...Object.fromEntries(given) };
      const newWeeks = body.everyWeeks === 2 && !(everyWeeks === 2 && isOnWeek(now, body.anchorWeek ?? startsOn));
      const off = newWeeks ? await call<OffWeeks>(ctx, 'POST', '/api/standing-sessions/off-weeks', { standingSessionId, anchorWeek: body.anchorWeek ?? startsOn }) : null;
      const warnings = [
        ...(off?.sessions.length ? [`Booked sessions in the weeks it would be off, which stay and get a warning until someone cancels them: ${off.sessions.length}`] : []),
        ...(off?.drafts ? [`Draft sessions in the weeks it would be off, which stay and get a warning: ${off.drafts}`] : []),
        ...(await madeReasons(ctx, standingSessionId, endsSooner ? changes.endsOn! : dayBefore)),
        ...(schedule.noticeBeforeChange ? [NOTICE_TEXT] : []),
        ...(endsSooner ? [] : (await call<{ warnings: string[] }>(ctx, 'PUT', `${url}?preview=true`, body)).warnings),
      ];
      const ask = askFirst('change_standing_session', a, warnings);
      if (ask) return ask;
      await call(ctx, 'PUT', `${url}${endsSooner || warnings.length ? '' : '?onlyIfClear=true'}`, body);
      return { saved: true, ...despite(warnings) };
    },
  }),
  tool({
    name: 'save_client_time_off',
    title: 'Add or change a client’s time off',
    description:
      'Records days a client is away. To change one, send its timeOffId from client_schedule and only what changes. For part of one day send start and end; null for both makes it the whole day. Show the person the dates and get their yes first. Recurring sessions not made yet still go on the schedule, cancelled by the client when they said so in time. Sessions already booked then stay as they are, are flagged in VitalHIS and are counted in warnings: tell the person, and ask before cancelling any (change_session). It can’t be removed here.',
    needs: PLAN,
    readOnly: false,
    input: z.object({
      clientId: id,
      timeOffId: id.optional(),
      startsOn: day.optional(),
      endsOn: day.optional(),
      start: quarterHour.nullable().optional(),
      end: quarterHour.nullable().optional(),
      reason: z.enum(CLIENT_AWAY_REASONS).optional(),
      note: z.string().trim().max(200).nullable().optional(),
    }),
    run: async (ctx, { clientId, timeOffId, ...changes }) => {
      const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      if (timeOffId && !Object.keys(given).length) throw new ToolError('Say what to change.');
      const { timeOff } = await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`);
      const now = timeOffId ? timeOff.find((t) => t.id === timeOffId) : undefined;
      if (timeOffId && !now) throw new ToolError('This time off no longer exists, or is over. Look at the client’s schedule again.');
      const { startsOn, endsOn, start, end, reason, note } = { ...now };
      const body = clientTimeOffInputSchema.parse({ startsOn, endsOn, start, end, reason, note, ...given });
      const blocks = (t: { start: string | null; end: string | null }) => (t.start && t.end ? [{ start: t.start, end: t.end }] : []);
      refuseSameTimeOff({ ...body, hours: blocks(body) }, timeOff.filter((t) => t.id !== timeOffId).map((t) => ({ ...t, hours: blocks(t) })));
      const url = `/api/clients/${clientId}/time-off`;
      await call(ctx, timeOffId ? 'PUT' : 'POST', timeOffId ? `${url}/${timeOffId}` : url, body);
      return { saved: true, warnings: await awayReasons(ctx, clientId, body) };
    },
  }),
  tool({
    name: 'save_weekly_goal',
    title: 'Add or change a weekly goal',
    description:
      'Sets how much therapy of a discipline (all of ABA, OT or speech) a client should get each week or every 2 weeks (everyWeeks 2), in hours or sessions. The family can have it at the clinic, at home or online: every one of those sessions counts. Supervision doesn’t count towards it; client_schedule shows its hours this month. To change one, send its goalId and only what changes; to stop one, set endsOn. When the agreement changes from a date, add a new goal from that date instead: the current one then ends the day before. Look at client_schedule first. Show the person the goal and get their yes first. It doesn’t change any session.',
    needs: PLAN,
    readOnly: false,
    input: z.object({
      clientId: id,
      goalId: id.optional(),
      disciplineId: id.optional().describe('The id of one of the disciplines in client_schedule. The client doesn’t need a service of it yet'),
      serviceId: id.optional().describe('Only for a service with no discipline: its id in client_schedule (not the one from get_booking_options)'),
      unit: z.enum(GOAL_UNITS).optional(),
      amount: z.number().positive().optional().describe('For everyWeeks weeks: hours in quarter hours up to 80, or whole sessions up to 40'),
      everyWeeks: repeatWeeksSchema.optional().describe('1 = the amount is a week, 2 = the amount is for every 2 weeks. Left out on a new goal: 1'),
      sessionMinutes: z.number().int().min(5).max(720).multipleOf(5).nullable().optional().describe('The agreed length of each session, in whole 5 minutes; null = flexible'),
      startsOn: day.optional(),
      endsOn: day.nullable().optional().describe('null = ongoing'),
      note: z.string().trim().max(200).nullable().optional(),
    }),
    run: async (ctx, { clientId, goalId, ...changes }) => {
      const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      if (goalId && !Object.keys(given).length) throw new ToolError('Say what to change.');
      const before = await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`);
      const now = goalId ? before.goals.find((g) => g.id === goalId) : undefined;
      if (goalId && !now) throw new ToolError('This goal no longer exists. Look at the client’s schedule again.');
      if (given.disciplineId && given.serviceId) throw new ToolError('Send a disciplineId or a serviceId, not both.');
      const { unit, amount, everyWeeks, sessionMinutes, startsOn, endsOn, note } = now ?? { everyWeeks: undefined, sessionMinutes: null, endsOn: null, note: null };
      const what = given.disciplineId || given.serviceId ? {} : { disciplineId: now?.disciplineId, serviceId: now?.serviceId };
      const body = clientGoalInputSchema.parse({ ...what, unit, amount, everyWeeks, sessionMinutes, startsOn, endsOn, note, ...given });
      const url = `/api/clients/${clientId}/goals`;
      const after = await call<AgreedSchedule>(ctx, goalId ? 'PUT' : 'POST', goalId ? `${url}/${goalId}` : url, body);
      const saved = after.goals.find((g) => (goalId ? g.id === goalId : !before.goals.some((b) => b.id === g.id)))!;
      const ended = after.goals.filter((g) => g.id !== saved.id && g.endsOn !== before.goals.find((b) => b.id === g.id)?.endsOn);

      // What the standing sessions give in the first week it counts, as the app shows beside the goal.
      const today = clinicToday(ctx.config.timeZone);
      const from = saved.startsOn > today ? saved.startsOn : today;
      const sunday = nextWeekday(from, 7);
      const progress = standingProgress(after.standing, saved, addDaysIso(sunday, -6), sunday, (await loadClinicSettings(ctx.db)).goalToleranceMinutes);
      return {
        saved: true,
        goal: { goalId: saved.id, for: saved.name, goal: goalText(saved), startsOn: saved.startsOn, endsOn: saved.endsOn },
        ...(ended.length ? { endedInstead: ended.map((g) => ({ goalId: g.id, goal: goalText(g), endsOn: g.endsOn })) } : {}),
        standingSessionsGive: { booked: progress.booked, of: progress.target, unit: saved.unit, result: progress.status },
      };
    },
  }),
  tool({
    name: 'change_client_availability',
    title: 'Change when a client can come',
    description:
      'Adds or changes the weekly times a client can come. Send everything that changes together: once a client has any time listed, sessions outside the listed times get a warning. To stop a time, change it with an endsOn. Look at client_schedule first. Show the person the change and get their yes first. If a session ahead that fits now would no longer fit, nothing is saved.',
    needs: PLAN,
    readOnly: false,
    input: z.object({
      clientId: id,
      add: z.array(z.object(windowInput)).max(MAX_WINDOWS_PER_CHANGE).optional(),
      change: z.array(z.object({ availabilityId: id.describe('From client_schedule'), ...z.object(windowInput).partial().shape })).max(MAX_WINDOWS_PER_CHANGE).optional(),
    }),
    run: async (ctx, { clientId, add = [], change = [] }) => {
      if (!add.length && !change.length) throw new ToolError('Say what to change.');
      const schedule = await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`);
      if (new Set(change.map((c) => c.availabilityId)).size !== change.length) throw new ToolError('Send each time once.');
      const changed = new Map(
        change.map(({ availabilityId, ...c }) => {
          const now = schedule.availability.find((w) => w.id === availabilityId);
          if (!now) throw new ToolError('One of these times no longer exists. Look at the client’s schedule again.');
          return [availabilityId, clientAvailabilityInputSchema.parse({ ...now, ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined)) })] as const;
        }),
      );
      const added = add.map((w) => clientAvailabilityInputSchema.parse(w));
      const after = [...schedule.availability.map((w) => changed.get(w.id) ?? w), ...added];
      const same = after.map((w) => [w.weekday, w.start, w.end, w.setting, w.location?.toLowerCase(), w.startsOn, w.endsOn].join('|'));
      if (new Set(same).size !== same.length) throw new ToolError('One of these times is already on the list.');
      const warnings = await outsideReasons(ctx, schedule, after);
      if (warnings.length) return heldBack(warnings);

      const url = `/api/clients/${clientId}/availability`;
      let done = 0;
      try {
        for (const [windowId, w] of changed) {
          await call(ctx, 'PUT', `${url}/${windowId}`, w);
          done++;
        }
        for (const w of added) {
          await call(ctx, 'POST', url, w);
          done++;
        }
      } catch (err) {
        if (!(err instanceof ToolError) || !done) throw err;
        throw new ToolError(`Only ${done} of ${changed.size + added.length} were saved. Look at the client’s schedule before trying again. ${err.message}`);
      }
      return { saved: true, changed: changed.size, added: added.length };
    },
  }),
  tool({
    name: 'change_client_service',
    title: 'Change the services a client takes',
    description:
      'One service at a time. add: they start taking it. pause: from a day (today if left out; sessions before it stay) until a day, or with no return date until someone resumes it. For a service with an open pause it changes that pause’s dates. resume: the first day back of the pause that’s open or ahead; the day the pause starts takes a pause off that never happened. Earlier pauses stay as history (get_client). Nothing can be booked on a paused day. After a resume, missingSessions lists what the pause took off the schedule, up to the last week made: tell the person, and only if they want them back, use add_sessions for how=book again and change_session (the usual status) for how=cancelled. end: their last day of it (it stays on their profile as ended). restart: undo an end. remove: only for one added by mistake. location: where they have it, which fills in the location of their sessions (send location, or null for in-home and online: no fixed location); do it after add. Show the person the change and get their yes first. If sessions are still planned that a pause, end, removal or new location affects, nothing is saved.',
    needs: ['clients.read', 'clients.edit', 'schedule.plan'],
    readOnly: false,
    input: z.object({
      clientId: id,
      serviceId: id.describe('From get_client, or service_list in view to add one (not the one from get_booking_options)'),
      action: z.enum(['add', 'pause', 'resume', 'end', 'restart', 'remove', 'location']),
      from: day.optional().describe('pause: its first day. Left out: today, or the day the open pause already starts.'),
      date: day.optional().describe('pause: the day they expect to be back, left out when not known. resume: the first day back, today if left out. end: the last day.'),
      location: place.nullable().optional().describe('location only. From list_locations; null = no fixed location'),
    }),
    run: async (ctx, { clientId, serviceId, action, from, date, location }) => {
      const now = await call<ClientDetail>(ctx, 'GET', `/api/clients/${clientId}`);
      const mine = now.services.find((s) => s.id === serviceId);
      const ids = now.services.map((s) => s.id);
      const url = `/api/clients/${clientId}/services`;
      const one = `${url}/${serviceId}`;
      const planned = async (path: string, body: object) => {
        const p = await call<ServicePlans>(ctx, 'POST', `${one}/${path}`, body);
        return [
          p.booked > 0 && `Booked sessions of this service then: ${p.booked}`,
          p.drafts > 0 && `Draft sessions of this service then: ${p.drafts}`,
          p.standing > 0 && `Recurring sessions of this service still running: ${p.standing}`,
        ].filter((x): x is string => !!x);
      };
      const today = clinicToday(ctx.config.timeZone);
      let missing: ResumePreview | null = null;

      if (action === 'location') {
        if (!mine) throw new ToolError('This client doesn’t take this service.');
        if (location === undefined) throw new ToolError('Send the location, or null for no fixed location.');
        const { options } = (await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`)).serviceLocations;
        const at = location === null ? null : options.find((o) => !isOtherLocation(location, o.clockifyValue));
        if (at === undefined) throw new ToolError('Pick a location from list_locations.');
        if (at) {
          const p = await call<ServiceLocationPlans>(ctx, 'POST', `/api/clients/${clientId}/service-locations/preview`, { serviceId, locationId: at.id });
          const warnings = [
            p.booked > 0 && `Booked sessions of this service somewhere else: ${p.booked}`,
            p.drafts > 0 && `Draft sessions of this service somewhere else: ${p.drafts}`,
            p.standing > 0 && `Recurring sessions of this service somewhere else: ${p.standing}`,
          ].filter((x): x is string => !!x);
          if (warnings.length) return heldBack(warnings);
        }
        await call(ctx, 'PUT', `/api/clients/${clientId}/service-locations`, { locations: [{ serviceId, locationId: at?.id ?? null }] });
        return { saved: true, serviceId, location: at?.clockifyValue ?? null };
      }
      if (action === 'add') {
        if (mine) throw new ToolError(mine.endedOn ? 'They took this service before and it ended. Use restart.' : 'They already take this service.');
        const { services } = await call<ServicesResponse>(ctx, 'GET', '/api/services');
        if (!services.some((s) => s.id === serviceId && s.active && s.kind === 'client')) throw new ToolError('Pick an active client service from service_list.');
        await call(ctx, 'PUT', url, { serviceIds: [...ids, serviceId] });
      } else {
        if (!mine) throw new ToolError('This client doesn’t take this service.');
        if (action === 'end' && !date) throw new ToolError('Send the last day.');
        if (action === 'pause' && mine.endedOn) throw new ToolError('This service has ended. Restart it first.');
        // The open pause, else the next one with a first day back.
        const ahead = pausesAhead(mine.pauses, today);
        const open = ahead.find((p) => p.resumedOn === null);
        const pause = open ?? ahead[0];
        if (action === 'resume' && !pause) throw new ToolError('This service isn’t paused.');
        if (action === 'resume' && !date && pause!.from > today) throw new ToolError(`This pause starts on ${pause!.from}. Send the first day back, or ${pause!.from} to take the pause off.`);
        const dates = { from: from ?? open?.from ?? today, until: date ?? null };
        if (action === 'restart' && !mine.endedOn) throw new ToolError('This service hasn’t ended.');
        const warnings =
          action === 'pause'
            ? await planned('hold-preview', dates)
            : action === 'end'
              ? await planned('end-preview', { endedOn: date })
              : action === 'remove'
                ? await planned('end-preview', { endedOn: addDaysIso(today, -1) })
                : [];
        if (action === 'remove') {
          const { goals, services } = await call<AgreedSchedule>(ctx, 'GET', `/api/clients/${clientId}/agreed-schedule`);
          if (goals.some((g) => (!g.endsOn || g.endsOn >= today) && g.services.some((s) => s.id === serviceId) && !services.some((s) => s.id !== serviceId && g.services.some((x) => x.id === s.id))))
            warnings.push('A weekly goal is still running, and they take no other service that counts towards it');
        }
        if (warnings.length) return heldBack(warnings);
        if (action === 'pause') await (open ? call(ctx, 'PUT', `${one}/pauses/${open.id}`, dates) : call(ctx, 'POST', `${one}/pauses`, dates));
        else if (action === 'resume') {
          const on = { on: date ?? today };
          missing = await call<ResumePreview>(ctx, 'POST', `${one}/pauses/${pause!.id}/resume-preview`, on);
          await call(ctx, 'POST', `${one}/pauses/${pause!.id}/resume`, on);
        }
        else if (action === 'remove') await call(ctx, 'PUT', url, { serviceIds: ids.filter((x) => x !== serviceId) });
        else await call(ctx, 'PUT', `${one}/end`, { endedOn: action === 'end' ? date : null });
      }
      const after = await call<ClientDetail>(ctx, 'GET', `/api/clients/${clientId}`);
      return {
        saved: true,
        services: after.services.map((s) => serviceForReader(s, today)),
        ...(missing?.sessions.length
          ? {
              missingSessions: missing.sessions.map((s) => ({
                ...when(ctx.config, s.startAt, s.endAt),
                staffId: s.staffId,
                therapist: s.staffName,
                location: s.location,
                how: s.how === 'restore' ? 'cancelled' : 'book again',
                ...(s.entryId ? { sessionId: s.entryId } : {}),
                ...(s.toDraft ? { weekNotPublishedYet: true } : {}),
                ...(s.because === 'unsure' ? { maybeAnotherReason: true } : {}),
                ...(s.warnings.length ? { toCheck: s.warnings.map((w) => w.kind) } : {}),
              })),
            }
          : {}),
      };
    },
  }),
  tool({
    name: 'change_therapist_hours',
    title: 'Change a therapist’s hours',
    description:
      'Sets a therapist’s weekly hours from a day on, or between two days. Send the whole week, including days that stay the same: it replaces everything set for those dates, and earlier hours are kept. Look at therapist_hours first. For days off use save_therapist_time_off instead. Show the person the full week and get their yes first. Sessions ahead that fall outside the new hours don’t stop the save: they stay as they are, are flagged in VitalHIS and are counted in warnings, so tell the person. Locked hours are never changed.',
    needs: ['staff.read', 'staff.hours'],
    readOnly: false,
    input: z.object({
      staffId: id,
      startsOn: day.describe('Today at the earliest'),
      endsOn: day.nullable().optional().describe('The last day; null or left out = from then on. After it, the hours set before apply again.'),
      label: z.string().trim().max(60).optional().describe('A short name, such as Spring 2027'),
      hours: z
        .array(z.object({ weekday: z.number().int().min(1).max(7).describe('1 = Monday, 7 = Sunday'), start: quarterHour, end: quarterHour, location: place.nullable().optional().describe('Exactly as in knownLocations; null = any') }))
        .min(1)
        .max(100),
    }),
    run: async (ctx, { staffId, startsOn, endsOn, label, hours }) => {
      const { knownLocations } = await call<Availability>(ctx, 'GET', `/api/staff/${staffId}/availability`);
      if (hours.some((h) => h.location && !knownLocations.includes(h.location))) throw new ToolError('Use a location exactly as it’s written in knownLocations (therapist_hours).');
      const { schedules, warnings } = await call<ReplacedHours>(ctx, 'PUT', `/api/staff/${staffId}/availability/from-date?unlessLocked=true`, {
        startsOn,
        endsOn: endsOn ?? null,
        label: label ?? null,
        blocks: hours.map((h) => ({ ...h, location: h.location ?? null })),
      });
      return { saved: true, schedules, warnings };
    },
  }),
  tool({
    name: 'change_therapist_services',
    title: 'Change the services a therapist offers',
    description:
      'One service at a time. add: they offer it, from and until a day if given. change_dates: a new first or last day (null = no limit); to stop offering a service, set endsOn. remove: only for one added by mistake. Look at therapist_profile first. Show the person the change and get their yes first. If sessions ahead that fit now would be for a service they don’t offer then, nothing is saved.',
    needs: ['staff.read', 'staff.scheduling'],
    readOnly: false,
    input: z.object({
      staffId: id,
      serviceId: id.describe('From therapist_profile, or service_list in view to add one (not the one from get_booking_options)'),
      action: z.enum(['add', 'change_dates', 'remove']),
      startsOn: day.nullable().optional().describe('The first day they offer it'),
      endsOn: day.nullable().optional().describe('The last day they offer it'),
    }),
    run: async (ctx, { staffId, serviceId, action, startsOn, endsOn }) => {
      const now = await call<StaffMember>(ctx, 'GET', `/api/staff/${staffId}`);
      const list = now.services.map((s) => ({ id: s.id, startsOn: s.startsOn, endsOn: s.endedOn }));
      const mine = list.find((s) => s.id === serviceId);
      if (action === 'add' && mine) throw new ToolError('It’s already on their list. Use change_dates to change when they offer it.');
      if (action !== 'add' && !mine) throw new ToolError('This service isn’t on their list.');
      if (action === 'change_dates' && startsOn === undefined && endsOn === undefined) throw new ToolError('Send the first or last day.');
      const next = { id: serviceId, startsOn: startsOn === undefined ? (mine?.startsOn ?? null) : startsOn, endsOn: endsOn === undefined ? (mine?.endsOn ?? null) : endsOn };
      if (next.startsOn && next.endsOn && next.endsOn < next.startsOn) throw new ToolError('The last day can’t be before the first.');
      const services = action === 'add' ? [...list, next] : action === 'remove' ? list.filter((s) => s.id !== serviceId) : list.map((s) => (s.id === serviceId ? next : s));
      const url = `/api/staff/${staffId}/services`;
      const left = await call<ServicesPreview>(ctx, 'PUT', `${url}?preview=true`, { services });
      const warnings = [
        left.booked > 0 && `Booked sessions for a service they wouldn’t offer then: ${left.booked}`,
        left.drafts > 0 && `Draft sessions for a service they wouldn’t offer then: ${left.drafts}`,
        left.standing > 0 && `Recurring sessions for a service they wouldn’t offer then: ${left.standing}`,
      ].filter((x): x is string => !!x);
      if (warnings.length) return heldBack(warnings);
      const saved = await call<StaffMember>(ctx, 'PUT', url, { services });
      return { saved: true, services: saved.services.map((s) => ({ serviceId: s.id, name: s.name, startsOn: s.startsOn, endsOn: s.endedOn })) };
    },
  }),
  tool({
    name: 'change_therapist_scheduling',
    title: 'Change a therapist’s scheduling details',
    description:
      'Changes how many hours a week a therapist should get, where they work, the day they joined the clinic, or their booking status: open, no_new_clients (keeps their current clients only) or not_bookable (takes no sessions). Send only what changes. Look at therapist_profile first. Show the person the change and get their yes first. Sessions already booked don’t stop the save: they stay as they are, and the ones flagged afterwards are counted in warnings, so tell the person. For their hours on each day use change_therapist_hours.',
    needs: ['staff.read', 'staff.scheduling'],
    readOnly: false,
    input: z.object({
      staffId: id,
      minWeekHours: z.number().nullable().optional().describe('Half hours; null = no minimum'),
      maxWeekHours: z.number().nullable().optional().describe('Half hours; null = no maximum'),
      workSettings: z.array(z.enum(WORK_SETTINGS)).max(WORK_SETTINGS.length).optional().describe('The full list of places they work; empty = not set, so it isn’t checked'),
      bookingStatus: z.enum(BOOKING_STATUSES).optional(),
      clinicStartOn: day.nullable().optional().describe('The day they joined the clinic (“Joined the clinic” on the profile), their first day with clients; null = not set'),
    }),
    run: async (ctx, { staffId, minWeekHours, maxWeekHours, workSettings, bookingStatus, clinicStartOn }) => {
      const url = `/api/staff/${staffId}`;
      const now = await call<StaffMember>(ctx, 'GET', url);
      if (bookingStatus && !now.active) throw new ToolError('This therapist is inactive, so they can’t be booked. Someone on the team has to make them active first.');
      const steps: [string, string, object][] = [];
      if (minWeekHours !== undefined || maxWeekHours !== undefined) {
        const hours = { minWeekHours: minWeekHours === undefined ? now.minWeekHours : minWeekHours, maxWeekHours: maxWeekHours === undefined ? now.maxWeekHours : maxWeekHours };
        steps.push(['weekly hours limits', 'week-hours', staffWeekHoursUpdateSchema.parse(hours)]);
      }
      if (workSettings) steps.push(['where they work', 'work-settings', { workSettings }]);
      if (bookingStatus) steps.push(['booking status', 'booking-status', { bookingStatus }]);
      if (clinicStartOn !== undefined) steps.push(['the day they joined', 'clinic-start', { clinicStartOn }]);
      if (!steps.length) throw new ToolError('Say what to change.');
      const done: string[] = [];
      for (const [what, path, body] of steps) {
        try {
          await call(ctx, 'PUT', `${url}/${path}`, body);
        } catch (err) {
          if (!(err instanceof ToolError) || !done.length) throw err;
          throw new ToolError(`Saved: ${done.join(', ')}. Not saved: ${what}. ${err.message}`);
        }
        done.push(what);
      }

      // The sessions the change leaves flagged, as the app lists them on the profile.
      const warnings: string[] = [];
      if (workSettings && !(await loadClinicSettings(ctx.db)).whereTheyWork) warnings.push('Where they work is switched off in the clinic’s settings, so it’s saved but not checked when booking');
      if ((workSettings || bookingStatus || clinicStartOn) && can(ctx.req.auth!.user.permissions, 'schedule.plan')) {
        const { sessions, weeks } = await call<UpcomingWarnings>(ctx, 'POST', '/api/appointments/warnings/upcoming', { staffId });
        const flagged = (kind: string) => sessions.filter((s) => s.warnings.some((w) => w.kind === kind)).length;
        const add = (n: number, text: string) => n > 0 && warnings.push(`${text} in the next ${weeks} weeks: ${n}`);
        if (workSettings) add(flagged('wrong_setting'), 'Booked sessions somewhere they don’t work');
        if (clinicStartOn) add(sessions.filter((s) => s.warnings.some((w) => w.kind === 'not_employed' && w.when === 'before_start')).length, 'Booked sessions before the day they joined');
        if (bookingStatus === 'not_bookable') add(flagged('not_bookable'), 'Booked sessions they still have');
        if (bookingStatus === 'no_new_clients') add(flagged('new_client'), 'Booked sessions with a client who is new to them');
      }
      const after = await call<StaffMember>(ctx, 'GET', url);
      return {
        saved: true,
        therapist: {
          name: after.fullName ?? after.name,
          minWeekHours: after.minWeekHours,
          maxWeekHours: after.maxWeekHours,
          worksAt: after.workSettings.map((s) => WORK_SETTING_LABELS[s]),
          bookingStatus: BOOKING_STATUS_LABELS[after.bookingStatus],
          joinedClinicOn: after.clinicStartOn,
        },
        warnings,
      };
    },
  }),
  tool({
    name: 'save_therapist_time_off',
    title: 'Enter or change a therapist’s time off',
    description:
      'Enters a therapist’s time off as waiting for approval: someone approves it in VitalHIS, not here. To change one, send its timeOffId from therapist_time_off and only what changes; changing approved time off puts it back to waiting for approval, so say so. Once it is approved, its sessions can be marked as therapist time off, and each then needs a decision (decide_time_off_session). For part of one day send hours; an empty list makes it the whole day. Show the person the dates and get their yes first. Sessions booked then stay as they are, are flagged in VitalHIS and are counted in warnings, so tell the person. Keep medical details out of the note. It can’t be removed here.',
    needs: ['staff.read', 'time_off.edit'],
    readOnly: false,
    input: z.object({
      staffId: id,
      timeOffId: id.optional(),
      kind: z.enum(TIME_OFF_KINDS).optional(),
      startsOn: day.optional(),
      endsOn: day.optional(),
      hours: z.array(z.object({ start: quarterHour, end: quarterHour })).max(TIME_OFF_MAX_BLOCKS).optional().describe('The times they are off, on a single day'),
      requestedOn: day.optional().describe('The day they asked, such as the date of their email. Left out = today.'),
      note: z.string().trim().max(300).nullable().optional(),
    }),
    run: async (ctx, { staffId, timeOffId, ...changes }) => {
      const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      if (timeOffId && !Object.keys(given).length) throw new ToolError('Say what to change.');
      const url = `/api/staff/${staffId}/time-off`;
      const { timeOff } = await call<TimeOffList>(ctx, 'GET', url);
      const now = timeOffId ? timeOff.find((t) => t.id === timeOffId) : undefined;
      if (timeOffId && !now) throw new ToolError('This time off no longer exists. Look at therapist_time_off again.');
      const { kind, startsOn, endsOn, hours, note } = { ...now };
      const body = timeOffInputSchema.parse({ kind, startsOn, endsOn, hours: hours ?? [], note, ...given });
      refuseSameTimeOff({ ...body, hours: body.hours ?? [] }, timeOff.filter((t) => t.id !== timeOffId && t.status !== 'declined'));
      // Sessions marked for it stay marked when it goes back to waiting.
      const marked =
        now?.status === 'approved' && can(ctx.req.auth!.user.permissions, 'appointments.edit')
          ? (await call<TimeOffSessionsPlan>(ctx, 'POST', '/api/time-off-sessions/preview', { staffId, timeOffId, to: null })).restore.length
          : 0;
      const saved = await call<TimeOff>(ctx, timeOffId ? 'PUT' : 'POST', timeOffId ? `${url}/${timeOffId}` : url, body);
      return {
        saved: true,
        timeOff: { timeOffId: saved.id, kind: saved.kind, startsOn: saved.startsOn, endsOn: saved.endsOn, hours: saved.hours, status: TIME_OFF_STATUS_LABELS[saved.status] },
        ...(now?.status === 'approved' && saved.status === 'pending' ? { approvalNeededAgain: true } : {}),
        warnings: [
          saved.bookedSessions > 0 && `Booked sessions during it: ${saved.bookedSessions}`,
          marked > 0 && saved.status === 'pending' && `Sessions still marked as therapist time off from before this change, to check in VitalHIS: ${marked}`,
        ].filter((x): x is string => !!x),
      };
    },
  }),
];
