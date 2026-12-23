import type { FastifyInstance, FastifyRequest } from 'fastify';
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import {
  allowedTo,
  APPOINTMENT_READ_PERMISSIONS,
  BOOKING_STATUS_LABELS,
  can,
  GUIDES,
  PROCEDURES,
  procedureText,
  toMinutes,
  WEEKDAY_LABELS,
  WORK_SETTING_LABELS,
  type AiChatSource,
  type AppointmentsResponse,
  type Availability,
  type AvailabilityBlock,
  type CalendarResponse,
  type CoverResult,
  type CoverStaff,
  type SlotCandidate,
  type SlotFinderOptions,
  type SlotFinderResult,
  type StaffListResponse,
  type SyncStatus,
  type TimeOffList,
  type Weekday,
  isCancelledSession,
  type ClinicSettings,
} from '@vitalhis/shared';
import { CSRF_HEADER } from '../auth/plugin.ts';
import { addDaysIso } from './agreed-schedule.ts';
import { clinicDateTimeParts, clinicMidnight, clinicToday } from './clinic-time.ts';

/**
 * What Ask VitalHIS can look up. Each lookup calls one of the app's own read-only routes with the
 * person's own session, so the route's permission check, own-sessions scope, dollar-value rule and
 * audit event apply exactly as they do on the page. The AI has no other way to reach data: no
 * database, no other routes, and nothing that changes anything.
 */

/** The only routes a lookup may call. Every one only reads. */
type ReadRoute =
  | 'POST /api/appointments/query'
  | 'GET /api/clockify/sync-status'
  | 'POST /api/calendar/query'
  | 'GET /api/slot-finder/options'
  | 'POST /api/slot-finder'
  | 'GET /api/staff'
  | `GET /api/staff/${string}/availability`
  | `GET /api/staff/${string}/time-off`
  | 'GET /api/cover/staff'
  | 'POST /api/cover'
  | 'GET /api/settings';

/** A lookup's problem, in words the AI can pass on. */
class LookupError extends Error {}

const MAX_SESSIONS = 100;
const MAX_CANDIDATES = 15;
/** The route's largest page: up to this many, hours are added up here without the cancelled ones. */
const PAGE = 500;
const hours = (seconds: number) => Math.round(seconds / 36) / 100;
const date = z.iso.date().describe('YYYY-MM-DD');
const name = (what: string) => z.string().trim().min(1).max(100).nullish().describe(what);

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The one item a name (or its `aka`, a full name beside the Clockify one) means: the exact name, or the only one with every word of it ("in-home ABA" is "ABA Direct - In home"). */
function pick<T extends { name: string; aka?: string | null }>(items: readonly T[], text: string, what: string, listAll = false): T {
  const t = words(text);
  const exact = items.filter((i) => [i.name, i.aka ?? ''].some((n) => words(n).join(' ') === t.join(' ')));
  const hits = exact.length
    ? exact
    : items.filter((i) => {
        const has = words(`${i.name} ${i.aka ?? ''}`);
        return t.length > 0 && t.every((w) => has.some((h) => h.startsWith(w)));
      });
  if (hits.length === 1) return hits[0]!;
  if (!hits.length) throw new LookupError(`No ${what} matches that name.${listAll ? ` Look again with one of these: ${items.map((i) => i.name).join('; ')}.` : ''}`);
  throw new LookupError(`More than one ${what} matches: ${hits.slice(0, 10).map((h) => h.name).join('; ')}. Ask which one.`);
}

/**
 * Writes every day as "Tue, Dec 22, 2026" and every time as "4:30 PM". Models get weekdays wrong when
 * they work them out from a date, so they are only ever given ones to copy.
 */
export function readable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, readable(v)]));
  if (typeof value !== 'string') return value;
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return dayLabel(value);
  const time = /^(\d\d):(\d\d)$/.exec(value);
  if (!time) return value;
  const h = Number(time[1]) % 24;
  return `${h % 12 || 12}:${time[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Tue, Dec 22, 2026" */
export const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));

export interface Lookups {
  tools: ToolSet;
  /** Lookups this person's access doesn't allow, in words. */
  unavailable: string[];
  /** Filled in as lookups run. */
  used: { names: string[]; sources: AiChatSource[]; syncedAt: string | null };
}

export function createLookups(app: FastifyInstance, req: FastifyRequest, timeZone: string): Lookups {
  const granted = req.auth!.user.permissions;
  const money = can(granted, 'billing.read');
  const used: Lookups['used'] = { names: [], sources: [], syncedAt: null };
  const unavailable: string[] = [];
  const tools: ToolSet = {};

  async function read<T>(route: ReadRoute, payload?: object): Promise<T> {
    const [method, url] = route.split(' ') as ['GET' | 'POST', string];
    const res = await app.inject({
      method,
      url,
      remoteAddress: req.ip,
      headers: { cookie: req.headers.cookie ?? '', 'user-agent': req.headers['user-agent'] ?? '', [CSRF_HEADER]: '1' },
      ...(payload ? { payload } : {}),
    });
    if (res.statusCode === 200) return res.json() as T;
    if (res.statusCode === 403 || res.statusCode === 401) throw new LookupError('This person doesn’t have access to that.');
    // The app's own 4xx messages are written for people and never hold input values.
    throw new LookupError(res.statusCode < 500 ? (res.json() as { error: { message: string } }).error.message : 'The lookup failed.');
  }

  /** Adds a lookup; problems go back to the AI as text, never as a crash or a stack trace. */
  function add<S extends z.ZodType>(id: string, description: string, inputSchema: S, run: (input: z.output<S>) => Promise<{ data: unknown; source: AiChatSource }>) {
    tools[id] = tool({
      description,
      inputSchema,
      execute: async (input: unknown) => {
        used.names.push(id);
        try {
          const { data, source } = await run(inputSchema.parse(input));
          if (!used.sources.some((s) => s.to === source.to && s.guide === source.guide && s.staffId === source.staffId)) used.sources.push(source);
          return readable(data);
        } catch (e) {
          if (e instanceof LookupError) return { lookupFailed: e.message };
          req.log.error({ lookup: id, type: e instanceof Error ? e.name : 'unknown' }, 'ai lookup failed');
          return { lookupFailed: 'The lookup failed.' };
        }
      },
    } as never);
  }

  /** Clinic days, both included, as the instants the routes take. */
  const range = (from: string, to: string, maxDays: number) => {
    if (to < from) throw new LookupError('The end date is before the start date.');
    if (addDaysIso(from, maxDays - 1) < to) throw new LookupError(`Ask about ${maxDays} days or fewer at a time.`);
    return { from: clinicMidnight(timeZone, from).toISOString(), to: clinicMidnight(timeZone, addDaysIso(to, 1)).toISOString() };
  };
  const local = (iso: string) => {
    const p = clinicDateTimeParts(timeZone, new Date(iso));
    return { date: p.date, time: `${p.hour}:${p.minute}` };
  };

  if (allowedTo(granted, APPOINTMENT_READ_PERMISSIONS)) {
    add(
      'find_sessions',
      `Sessions booked between two dates, filtered by client, therapist, service or location. Gives up to ${MAX_SESSIONS} sessions, and counts and hours for all that match, cancelled ones counted apart. Use groupBy for hours per client, therapist, service or location. A session not listed isn't booked (it may have been deleted).`,
      z.object({
        from: date,
        to: date,
        client: name('All or part of the client’s name'),
        therapist: name('All or part of the therapist’s name'),
        service: name('All or part of the service, such as ABA, Speech or Occupational'),
        location: name('All or part of the clinic location'),
        groupBy: z.enum(['client', 'staff', 'service', 'location']).nullish(),
      }),
      async (i) => {
        const conditions = (
          [
            ['client', i.client],
            ['staff', i.therapist],
            ['service', i.service],
            ['location', i.location],
          ] as const
        ).flatMap(([field, v]) => (v ? [{ field, op: 'contains' as const, values: [v] }] : []));
        const r = await read<AppointmentsResponse>('POST /api/appointments/query', {
          ...range(i.from, i.to, 366),
          ...(conditions.length ? { filter: { match: 'all', items: conditions } } : {}),
          groupBy: i.groupBy ?? 'none',
          sort: { key: 'start', dir: 'asc' },
          pageSize: PAGE,
        });
        const sync = await read<SyncStatus>('GET /api/clockify/sync-status');
        used.syncedAt = sync.workspaces.map((w) => w.lastSuccessAt).filter((d) => d !== null).sort()[0] ?? null;
        const all = r.summary.count <= r.appointments.length;
        // The clinic's name rules (Settings): which statuses, services and tags mean a cancelled session.
        const { nameRules } = await read<ClinicSettings>('GET /api/settings');
        const cancelled = (a: AppointmentsResponse['appointments'][number]) =>
          a.status?.kind === 'cancelled' || isCancelledSession(a.serviceName, a.tags, nameRules);
        const on = r.appointments.filter((a) => !cancelled(a));
        const groups = new Map<string | null, { sessions: number; seconds: number }>();
        const key = { client: 'clientName', staff: 'staffName', service: 'serviceName', location: 'location' } as const;
        if (i.groupBy)
          for (const a of on) {
            const g = groups.get(a[key[i.groupBy]]) ?? { sessions: 0, seconds: 0 };
            groups.set(a[key[i.groupBy]], { sessions: g.sessions + 1, seconds: g.seconds + (a.durationSeconds ?? 0) });
          }
        return {
          source: { label: 'Appointments', to: '/appointments' },
          data: {
            matching: r.summary.count,
            // A later week may only be planned so far: "none" there must not read as "nothing's on".
            ...(i.to > clinicToday(timeZone) ? { note: 'Booked sessions only. Days still to come may also have sessions in a draft schedule or recurring sessions not booked yet, which this can’t see: say so, and to check the Calendar’s draft week.' } : {}),
            ...(all
              ? { cancelled: r.appointments.length - on.length, hoursWithoutCancelled: hours(on.reduce((n, a) => n + (a.durationSeconds ?? 0), 0)) }
              : { hoursIncludingCancelled: hours(r.summary.totalSeconds), warning: 'Too many sessions to leave cancelled ones out of the hours. Say the hours include them, or ask about fewer days.' }),
            // Without billing access the route sends none; left out so "0" is never read as an amount.
            ...(money ? { billableSessionsTotal: r.summary.billableAmountCents / 100, currency: r.summary.currency } : {}),
            ...(r.own ? { note: r.own.linkedStaff ? 'Only this person’s own sessions are included.' : 'This account isn’t linked to a staff member, so it has no sessions.' } : {}),
            ...(r.groups ? { groups: all ? [...groups].map(([n, g]) => ({ name: n, sessions: g.sessions, hours: hours(g.seconds) })) : r.groups.map((g) => ({ name: g.key, sessions: g.count, hours: hours(g.totalSeconds) })) } : {}),
            sessions: r.appointments.slice(0, MAX_SESSIONS).map((a) => ({
              date: local(a.startAt).date,
              start: local(a.startAt).time,
              end: a.endAt ? local(a.endAt).time : null,
              client: a.clientName,
              service: a.serviceName,
              therapist: a.staffName,
              location: a.location,
              room: a.room,
              ...(a.status ? { status: a.status.label } : {}),
              ...(cancelled(a) ? { cancelled: true } : {}),
              tags: a.tags,
              ...(money && a.amountCents !== null ? { amount: a.amountCents / 100 } : {}),
            })),
          },
        };
      },
    );

    add(
      'who_is_away',
      'Therapists’ time off (approved, or pending the owner’s OK), clients’ time away, clinic holidays (closed days), and therapists’ last days, between two dates (up to 42 days). Never says why someone is away: that isn’t shared here.',
      z.object({ from: date, to: date }),
      async (i) => {
        const r = await read<CalendarResponse>('POST /api/calendar/query', { ...range(i.from, i.to, 42), view: 'staff' });
        const staff = new Map([...r.staff.map((s) => [s.id, s.name] as const), ...r.sessions.flatMap((s) => (s.staffId && s.staffName ? [[s.staffId, s.staffName] as const] : []))]);
        const clients = new Map(r.clients.map((c) => [c.id, c.name]));
        return {
          source: { label: 'Calendar: Staff view', to: '/calendar/staff' },
          data: {
            therapistsAway: r.timeOff.map((t) => ({ therapist: staff.get(t.staffId), from: t.startsOn, to: t.endsOn, hours: t.hours.length ? t.hours : 'whole day', status: t.status })),
            clientsAway: r.clientAway.map((c) => ({ client: clients.get(c.clientId), from: c.startsOn, to: c.endsOn, hours: c.start ? { start: c.start, end: c.end } : 'whole day' })),
            closed: r.closed.map((c) => ({ date: c.date, name: c.name, where: c.locationName ?? 'whole clinic', hours: c.start ? { start: c.start, end: c.end } : 'whole day' })),
            lastDays: r.employment.flatMap((e) => (e.lastDay && e.lastDay >= i.from && e.lastDay <= i.to ? [{ therapist: staff.get(e.staffId), lastDay: e.lastDay }] : [])),
          },
        };
      },
    );
  } else unavailable.push('sessions, and who is away');

  if (can(granted, 'staff.read')) {
    add(
      'staff_profile',
      'One staff member’s profile: the weekly hours they can work (their availability, by day and location, now and in later schedules), new hours waiting for approval, time off, services, where they work, job title, experience, last day and booking status. Use it for "X’s availability", "when does X work", "what does X do". Needs only the name. These are working hours, not free time: use who_is_free for whether a slot is open, find_sessions for what is booked. Sessions are listed under nameOnSessions, so use that name in the other lookups.',
      z.object({ name: z.string().trim().min(1).max(100).describe('All or part of their name') }),
      async (i) => {
        const { staff } = await read<StaffListResponse>('GET /api/staff');
        const named = staff.map((s) => ({ ...s, aka: s.fullName }));
        // Someone who left only gets in the way of a first name that is otherwise clear.
        const hit = (list: typeof named) => pick(list, i.name, 'staff member');
        let s: (typeof named)[number];
        try {
          s = hit(named.filter((m) => m.active));
        } catch (e) {
          if (e instanceof LookupError && e.message.startsWith('No ')) s = hit(named);
          else throw e;
        }
        const [a, off] = await Promise.all([read<Availability>(`GET /api/staff/${s.id}/availability`), read<TimeOffList>(`GET /api/staff/${s.id}/time-off`)]);
        const now = clinicToday(timeZone);
        const week = (blocks: AvailabilityBlock[]) => ({
          hoursAWeek: blocks.reduce((n, b) => n + toMinutes(b.end) - toMinutes(b.start), 0) / 60,
          hours: [...blocks]
            .sort((x, y) => x.weekday - y.weekday || x.start.localeCompare(y.start))
            .map((b) => ({ day: WEEKDAY_LABELS[b.weekday as Weekday], from: b.start, to: b.end, location: b.location ?? 'any location' })),
        });
        return {
          source: { label: `Staff profile: ${s.name}`, to: '/staff/$staffId', staffId: s.id },
          data: {
            name: s.fullName ?? s.name,
            nameOnSessions: s.name,
            active: s.active,
            jobTitle: s.jobTitle,
            startedAtClinic: s.clinicStartOn,
            workingInTheFieldSince: s.careerStart?.year ?? null,
            lastDay: s.lastDay,
            bookingStatus: BOOKING_STATUS_LABELS[s.bookingStatus],
            statusNote: s.statusNote,
            weeklyHoursGoal: { min: s.minWeekHours, max: s.maxWeekHours },
            worksIn: s.workSettings.map((w) => WORK_SETTING_LABELS[w]),
            services: s.services.map((v) => ({ name: v.name, ...(v.startsOn ? { from: v.startsOn } : {}), ...(v.endedOn ? { until: v.endedOn } : {}) })),
            primaryLocation: a.primaryLocation,
            // Ended schedules are history: left out so they're never read as current.
            availability: a.schedules
              .filter((h) => h.endsOn === null || h.endsOn >= now)
              .map((h) => ({
                schedule: h.label,
                status: h.startsOn === null || h.startsOn <= now ? 'current' : 'starts later',
                from: h.startsOn,
                until: h.endsOn ?? 'ongoing',
                ...week(h.blocks),
              })),
            newHoursWaitingForApproval: a.requests.filter((r) => r.status === 'pending').map((r) => ({ from: r.startsOn, until: r.endsOn ?? 'ongoing', ...week(r.blocks) })),
            // Dates only: the reason and the note can be about someone's health.
            timeOff: off.timeOff
              .filter((t) => t.status !== 'declined' && t.endsOn >= now)
              .map((t) => ({ from: t.startsOn, to: t.endsOn, hours: t.hours.length ? t.hours : 'whole day', status: t.status })),
          },
        };
      },
    );
  } else unavailable.push('other people’s staff profiles and working hours');

  /** A candidate without ids, so the AI only sees what it can say. */
  const candidate = (c: SlotCandidate) => ({
    therapist: c.name,
    result: { fits: 'fits', almost: 'almost fits', cant: 'can’t' }[c.group],
    problems: c.problems,
    seesClient: c.seesClient,
    preferredByClient: c.preferred,
    hoursBookedThatWeek: c.weekHours,
    ...(c.dyadWith ? { couldBeDyadWith: c.dyadWith } : {}),
  });

  if (can(granted, 'schedule.plan')) {
    add(
      'who_is_free',
      'Which therapists could take a session at a day and time, checked against their hours, time off, location, services, sessions already booked and clients to avoid. With a therapist’s name, checks just that person and says what is in the way. Read-only: it books nothing. Times are 24-hour on the quarter hour. If the service isn’t known, ask.',
      z.object({
        date,
        start: z.string().describe('HH:MM'),
        end: z.string().describe('HH:MM'),
        weeks: z.number().int().min(1).max(26).nullish().describe('Same weekday for this many weeks; leave out for one day'),
        service: z.string().trim().min(1).max(100).describe('Service name, or enough of it to be the only match. In-home, clinic and online are separate services.'),
        client: name('Adds the client’s own checks'),
        therapist: name('Only check this therapist'),
        location: name('Clinic location; leave out for any'),
      }),
      async (i) => {
        const options = await read<SlotFinderOptions>('GET /api/slot-finder/options');
        const service = pick(options.services, i.service, 'service', true);
        const r = await read<SlotFinderResult>('POST /api/slot-finder', {
          date: i.date,
          start: i.start,
          end: i.end,
          weeks: i.weeks ?? 1,
          serviceId: service.id,
          clientId: i.client ? pick(options.clients, i.client, 'client').id : null,
          location: i.location ? pick(options.locations, i.location, 'location', true).value : null,
        });
        const { client } = r;
        const shown = !r.dates.length
          ? []
          : i.therapist
            ? [pick(r.candidates, i.therapist, 'active therapist')]
            : r.candidates.filter((c) => c.group !== 'cant').slice(0, MAX_CANDIDATES);
        return {
          source: { label: 'Slot Finder', to: '/slot-finder' },
          data: {
            service: service.name,
            dates: r.dates,
            closed: r.closed,
            ...(client ? { client: { name: client.name, takesService: client.takesService, awayOn: client.away.map((a) => a.date), alreadyBookedOn: client.booked, outsideTheirTimesOn: client.outside } } : {}),
            fitCount: r.candidates.filter((c) => c.group === 'fits').length,
            therapists: shown.map(candidate),
          },
        };
      },
    );

    add(
      'sick_day_cover',
      'For a therapist who can’t make it one day (today or later): each client session they have that day, and which therapists could take it. Read-only: it moves nothing.',
      z.object({ therapist: z.string().trim().min(1).max(100), date }),
      async (i) => {
        const { staff } = await read<CoverStaff>('GET /api/cover/staff');
        const r = await read<CoverResult>('POST /api/cover', { staffId: pick(staff, i.therapist, 'active therapist').id, date: i.date });
        return {
          source: { label: 'Sick-day cover', to: '/cover' },
          data: {
            therapist: r.staffName,
            date: r.date,
            alreadyCancelled: r.cancelled,
            standingSessionsNotBookedOrDrafted: r.standingNotBooked,
            sessions: r.sessions.map((s) => ({
              status: s.source === 'draft' ? 'only in the draft schedule, not booked yet' : 'booked',
              start: s.start,
              end: s.end,
              client: s.clientName,
              service: s.serviceName,
              location: s.location,
              clientAway: s.clientAway,
              closed: s.closed,
              tellFamilyBeforeAChange: s.notice,
              clientKeepsOnly: s.keptOnly,
              couldTakeIt: s.candidates.slice(0, 6).map(candidate),
              dyadIdeas: s.dyads.map(({ kind, staffName, withClientName, withStart, withEnd }) => ({ kind, therapist: staffName, withClient: withClientName, from: withStart, to: withEnd })),
            })),
          },
        };
      },
    );
  } else unavailable.push('who is free for a slot, and sick-day cover');

  add(
    'how_to',
    `A step-by-step guide to doing something in the app. Guides: ${GUIDES.map((g) => `${g.id} (${g.title})`).join('; ')}.`,
    z.object({ guide: z.string().describe('The guide’s id from the list') }),
    async (i) => {
      const g = GUIDES.find((x) => x.id === i.guide);
      if (!g) throw new LookupError('There is no guide with that id.');
      return {
        source: { label: g.title, to: '/knowledge', guide: g.id },
        data: { title: g.title, summary: g.summary, who: g.who, steps: g.steps.map((s) => s.text), situations: g.situations },
      };
    },
  );

  add(
    'what_to_update',
    `The clinic’s procedure for a scheduling situation: what to update on the therapist profile, the client profile and the schedule, for each way it can go. Situations: ${PROCEDURES.map((p) => `${p.id} (${p.title})`).join('; ')}.`,
    z.object({ situation: z.string().describe('The situation’s id from the list') }),
    async (i) => {
      const p = PROCEDURES.find((x) => x.id === i.situation);
      if (!p) throw new LookupError('There is no procedure with that id.');
      return { source: { label: p.title, to: '/procedures', situation: p.id }, data: procedureText(p) };
    },
  );

  return { tools, unavailable, used };
}
