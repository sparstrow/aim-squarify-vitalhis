import { z } from 'zod';
import {
  AMOUNT_PROBLEM_LABELS,
  AUDIT_ACTION_LABELS,
  AUDIT_KINDS,
  can,
  canAll,
  canAny,
  APPOINTMENT_READ_PERMISSIONS,
  CARE_STATUS_LABELS,
  CLIENT_MISSING,
  CLIENT_MISSING_LABELS,
  CLIENT_MISSING_WHY,
  GENDER_LABELS,
  NOTE_ENTITY_TYPES,
  NOTE_READ_PERMISSION,
  notEnded,
  pauseOn,
  pausesForReader,
  PLAN_ONLY_MISSING,
  STAFF_MISSING,
  STAFF_MISSING_LABELS,
  staffMissing,
  BOOKING_STATUS_LABELS,
  WARNINGS_MAX_WEEKS,
  ageText,
  type AgreedSchedule,
  INVOICE_PROBLEM_LABELS,
  INVOICE_STATUS_LABELS,
  LEFT_OFF_LABELS,
  type AmountsCheck,
  type Cancellations,
  type Invoice,
  type InvoiceList,
  type InvoiceWeek,
  type AmountWeek,
  type AmountWeekDetail,
  type AiChatSource,
  type AuditFilterTree,
  type AuditQueryResponse,
  type Appointment,
  type AppointmentsResponse,
  type ClientContactsResponse,
  type ClientDetail,
  type ClientListRow,
  type ClientProposalResponse,
  type ClientsResponse,
  type ClinicSettings,
  type DraftWeek,
  type ExclusionList,
  type LocationsResponse,
  type LocationUsageResponse,
  type NotesQueryResponse,
  type NotesResponse,
  type Permission,
  type ProgramDetail,
  type ProgramListResponse,
  type ServicesCatalog,
  type SessionWarnings,
  type SessionWarningsList,
  type StaffListResponse,
  type StandingListResponse,
  type UpcomingWarnings,
  recurringCountText,
} from '@vitalhis/shared';
import { addDaysIso } from './agreed-schedule.ts';
import { clinicMidnight, clinicToday } from './clinic-time.ts';
import { dateInput, LookupError, matching, nameInput, pick, pickCurrent, tidy, type LookupKit, type ReadRoute } from './ai-lookup-kit.ts';

/**
 * The rest of the app for Ask VitalHIS: each page this person can open, read through that page's own
 * route as them. Clients, staff, recurring sessions, drafts and notes have their own lookup, so they can
 * be searched; everything else is one of PAGES. Team chat isn't here: colleagues wrote it to each other.
 */

const CLIENT_PAGE = 500;
const MAX_CLIENT_PAGES = 10;
/** More than this many, and each one is only its name, status and what's missing. */
const FULL_ROWS = 40;
const MAX_ROWS = 200;
const MAX_NOTES = 50;
const MAX_TO_CHECK = 25;
const MAX_INVOICES = 60;
const MAX_CANCELLED = 120;
export const FILL_IN = 'Open their profile. On the Overview tab, click the item under Missing information.';

const inList = <T extends string>(values: readonly T[]) => z.enum(values as [T, ...T[]]);
const notesInWords = (r: NotesResponse) => r.notes.slice(0, MAX_NOTES).map((n) => ({ note: n.body, by: n.author.name, on: n.createdAt, ...(n.invalid ? { markedInvalid: n.invalid.reason } : {}) }));
const includes = (list: readonly { name: string }[], text: string) => matching(list, text).length > 0;

export function addPageLookups(kit: LookupKit, granted: readonly Permission[]) {
  const { read, add, without, timeZone } = kit;
  const plan = can(granted, 'schedule.plan');
  const money = can(granted, 'billing.read');
  const today = () => clinicToday(timeZone);
  const say = (value: unknown, also?: Iterable<readonly [string, string]>) => tidy(value, timeZone, also);

  /** Every client this person can see that matches; the route decides which and what of them. */
  async function clients(search?: string): Promise<ClientListRow[]> {
    const all: ClientListRow[] = [];
    for (let page = 1; page <= MAX_CLIENT_PAGES; page++) {
      const r = await read<ClientsResponse>('POST /api/clients/query', { ...(search ? { search } : {}), tab: 'all', page, pageSize: CLIENT_PAGE });
      all.push(...r.clients);
      if (all.length >= r.total || !r.clients.length) break;
    }
    return all;
  }
  const isCurrent = (c: ClientListRow) => !c.archived && c.careStatus !== 'discharged';
  const status = (c: { archived: boolean; careStatus: ClientDetail['careStatus'] }) => (c.archived ? 'Archived' : CARE_STATUS_LABELS[c.careStatus]);

  // ─── Clients ───

  if (can(granted, 'clients.read')) {
    const canMiss = CLIENT_MISSING.filter((k) => plan || !PLAN_ONLY_MISSING.includes(k));
    add(
      'find_clients',
      `The clients list: search and filter clients, count them, and see what information is missing for each. Use it for "which clients…" and "how many clients…", and to find a client by a parent's name. Leave everything out for all current clients. What can be missing: ${canMiss.map((k) => `${k} (${CLIENT_MISSING_LABELS[k]})`).join(', ')}.`,
      z.object({
        search: nameInput('Part of the client’s name, or a parent’s name or email'),
        status: z.enum(['new', 'active', 'on_hold', 'discharged', 'archived', 'all']).nullish().describe('Leave out for current clients: not stopped or archived'),
        missing: inList(['anything', ...canMiss]).nullish().describe('Only clients missing this'),
        service: nameInput('Only clients who take this service'),
      }),
      async (i) => {
        const wanted = i.status ?? (i.search ? 'all' : null);
        const hits = (await clients(i.search ?? undefined)).filter(
          (c) =>
            (wanted === 'all' || (wanted === null ? isCurrent(c) : wanted === 'archived' ? c.archived : !c.archived && c.careStatus === wanted)) &&
            (!i.missing || (i.missing === 'anything' ? c.missing.length > 0 : c.missing.includes(i.missing))) &&
            (!i.service || includes(notEnded(c.services, today()), i.service)),
        );
        const full = hits.length <= FULL_ROWS;
        const missingCounts = Object.fromEntries(canMiss.map((k) => [CLIENT_MISSING_LABELS[k], hits.filter((c) => c.missing.includes(k)).length] as const).filter(([, n]) => n > 0));
        return {
          source: { label: 'Clients', to: '/clients' },
          data: say({
            matching: hits.length,
            clientsMissing: missingCounts,
            ...(Object.keys(missingCounts).length ? { whereToFillIn: FILL_IN } : {}),
            ...(hits.length > MAX_ROWS ? { note: `Only the first ${MAX_ROWS} are listed. The counts are for all of them.` } : {}),
            clients: hits.slice(0, MAX_ROWS).map((c) => ({
              name: c.name,
              status: status(c),
              missing: c.missing.map((k) => CLIENT_MISSING_LABELS[k]),
              ...(full
                ? {
                    services: notEnded(c.services, today()).map((s) => (pauseOn(s.pauses, today()) ? `${s.name} (on hold)` : s.name)),
                    startDate: c.startDate,
                    lastDay: c.lastDay,
                    parentOrContact: c.contact,
                    lastSession: c.lastSessionAt,
                    nextSession: c.nextSessionAt,
                    ...(c.plan ? { weeklyGoals: c.plan.goals, recurringSessions: recurringCountText(c.plan.standing, c.plan.standingEveryTwo) } : {}),
                    ...(money ? { priceGroup: c.priceGroup?.name ?? null } : {}),
                  }
                : {}),
            })),
          }),
        };
      },
    );

    add(
      'client_profile',
      `Everything on one client's profile: what information is missing, status, dates, age, gender, services, parents and contacts, notes, recent sessions${plan ? ', weekly goals, recurring sessions, when they can come, time off, therapists they prefer or keep, proposed schedule, and upcoming sessions with a warning' : ''}${can(granted, 'staff.read') ? ', therapists to avoid' : ''}${money ? ', price group and rates' : ''}. Use it for any question about one client. Needs only the name. For all their sessions between two dates, use find_sessions.`,
      z.object({ name: z.string().trim().min(1).max(200).describe('The client’s name, or enough of it') }),
      async (i) => {
        // The route searches for one piece of text; the longest word narrows it, then every word has to match.
        const word = i.name.split(/[^\p{L}\p{N}]+/u).sort((a, b) => b.length - a.length)[0];
        const { id } = pickCurrent(await clients(word || undefined), isCurrent, i.name, 'client');
        const [c, { contacts }, notes, avoid, schedule, proposal, warnings] = await Promise.all([
          read<ClientDetail>(`GET /api/clients/${id}`),
          read<ClientContactsResponse>(`GET /api/clients/${id}/contacts`),
          read<NotesResponse>(`GET /api/notes/client/${id}`),
          can(granted, 'staff.read') ? read<ExclusionList>(`GET /api/clients/${id}/exclusions`) : null,
          plan ? read<AgreedSchedule>(`GET /api/clients/${id}/agreed-schedule`) : null,
          plan ? read<ClientProposalResponse>(`GET /api/clients/${id}/proposal`) : null,
          plan ? read<UpcomingWarnings>('POST /api/appointments/warnings/upcoming', { clientId: id }) : null,
        ]);
        const names = [...(schedule?.staff ?? []), ...(schedule?.services ?? [])].map((x) => [x.id, x.name] as const);
        const now = today();
        const running = <T extends { endsOn: string | null }>(list: readonly T[]) => list.filter((x) => x.endsOn === null || x.endsOn >= now);
        return {
          source: { label: `Client profile: ${c.name}`, to: '/clients/profile', clientId: id },
          data: say(
            {
              name: c.name,
              status: status(c),
              missingInformation: c.missing.length
                ? { list: c.missing.map((k) => ({ missing: CLIENT_MISSING_LABELS[k], whyItMatters: CLIENT_MISSING_WHY[k] })), whereToFillIn: FILL_IN }
                : 'Nothing is missing.',
              // The age is enough for a question about the client; the date itself stays in the app.
              age: ageText(c.dateOfBirth, now),
              startDate: c.startDate,
              lastDay: c.lastDay,
              gender: c.gender && GENDER_LABELS[c.gender],
              dyad: c.dyad,
              tellFamilyBeforeAChange: c.flags.noticeBeforeChange,
              siblingsAndSessionDays: c.grouping,
              services: c.services.map((s) => ({ name: s.name, onHold: !!pauseOn(s.pauses, now), pauses: pausesForReader(s.pauses), ended: s.endedOn, needsReview: s.needsReview })),
              parentsAndContacts: contacts,
              ...(money ? { priceGroup: c.priceGroup?.name ?? null, suggestedPriceGroup: c.suggestedPriceGroup?.name ?? null, hourlyRates: c.rates } : {}),
              sessionsInTheLastYear: c.sessionsLastYear,
              lastSession: c.lastSessionAt,
              nextSession: c.nextSessionAt,
              recentSessions: c.recentSessions,
              sessionsThisWeek: c.thisWeek,
              nextSessionGoingAhead: c.nextGoingAheadAt,
              needsANewTherapist: c.therapistLeft,
              ...(avoid ? { therapistsToAvoid: avoid.exclusions.map((e) => ({ therapist: e.staffName, reason: e.reason, note: e.note })) } : {}),
              ...(schedule
                ? {
                    weeklyGoals: running(schedule.goals),
                    recurringSessions: running(schedule.standing),
                    canCome: running(schedule.availability),
                    timeOff: schedule.timeOff,
                    preferredOrKeptTherapists: running(schedule.serviceStaff),
                    assistant: schedule.assistant,
                    serviceLocations: schedule.serviceLocations,
                  }
                : {}),
              ...(proposal ? { proposedSchedule: proposal.proposal ?? 'None open.' } : {}),
              ...(warnings ? { upcomingSessionsToCheck: { until: warnings.to, sessions: warnings.sessions } } : {}),
              notes: notesInWords(notes),
            },
            names,
          ),
        };
      },
    );
  } else without('client lists and client profiles');

  // ─── Staff ───

  if (can(granted, 'staff.read')) {
    add(
      'find_staff',
      `The staff list: search and filter therapists and other staff, count them, and see what information is missing for each. Use it for "which therapists…" and "how many…". Leave everything out for all active staff. What can be missing: ${STAFF_MISSING.map((k) => `${k} (${STAFF_MISSING_LABELS[k]})`).join(', ')}. For one person, use staff_profile.`,
      z.object({
        search: nameInput('Part of their name'),
        service: nameInput('Only those who offer this service'),
        missing: inList(['anything', ...STAFF_MISSING]).nullish().describe('Only those missing this'),
        inactive: z.boolean().nullish().describe('True to include people who are no longer active'),
      }),
      async (i) => {
        const [{ staff }, { whereTheyWork }] = await Promise.all([read<StaffListResponse>('GET /api/staff'), read<ClinicSettings>('GET /api/settings')]);
        const hits = staff
          .map((s) => ({ s, missing: staffMissing(s, { today: today(), whereTheyWork }) }))
          .filter(
            ({ s, missing }) =>
              (i.inactive || s.active) &&
              (!i.search || matching([{ name: s.name, aka: s.fullName }], i.search).length > 0) &&
              (!i.service || includes(notEnded(s.services, today()), i.service)) &&
              (!i.missing || (i.missing === 'anything' ? missing.length > 0 : missing.includes(i.missing))),
          );
        return {
          source: { label: 'Staff', to: '/staff' },
          data: say({
            matching: hits.length,
            ...(hits.some((x) => x.missing.length) ? { whereToFillIn: FILL_IN } : {}),
            ...(hits.length > MAX_ROWS ? { note: `Only the first ${MAX_ROWS} are listed.` } : {}),
            staff: hits.slice(0, MAX_ROWS).map(({ s, missing }) => ({
              name: s.fullName ?? s.name,
              active: s.active,
              jobTitle: s.jobTitle,
              bookingStatus: BOOKING_STATUS_LABELS[s.bookingStatus],
              lastDay: s.lastDay,
              missing: missing.map((k) => STAFF_MISSING_LABELS[k]),
              services: notEnded(s.services, today()).map((v) => v.name),
              weeklyHoursGoal: { min: s.minWeekHours, max: s.maxWeekHours },
              nextSession: s.nextSessionAt,
            })),
          }),
        };
      },
    );
  }

  // ─── The schedule ───

  if (plan || can(granted, 'appointments.read_own')) {
    add(
      'recurring_sessions',
      `Recurring sessions (the repeating plan; everyWeeks 2 = every 2 weeks, on in the week of anchorWeek)${plan ? '' : ', only this person’s own'}: client, therapist, service, weekday, time, place, dates and any warnings. Narrow by client, therapist or service.`,
      z.object({
        search: nameInput('Client, therapist or service'),
        which: z.enum(['current', 'to_check', 'ended', 'all']).nullish().describe('to_check = with a warning; leave out for current'),
      }),
      async (i) => {
        const r = await read<StandingListResponse>('POST /api/standing-sessions/query', { ...(i.search ? { search: i.search } : {}), tab: i.which ?? 'current', pageSize: 200 });
        return {
          source: { label: 'Recurring sessions', to: '/standing-sessions' },
          data: say({ matching: r.summary.count, hoursAWeek: Math.round(r.summary.minutes / 6) / 10, listed: r.rows.length, recurringSessions: r.rows }),
        };
      },
    );
  }

  if (plan) {
    add(
      'draft_week',
      'One week’s draft schedule: planned sessions, which are booked already, and their warnings. Use it for weeks ahead that aren’t booked yet. Narrow by client or therapist in a busy week.',
      z.object({ day: dateInput.describe('Any day of the week wanted, YYYY-MM-DD'), client: nameInput('Only this client'), therapist: nameInput('Only this therapist') }),
      async (i) => {
        const weekday = new Date(`${i.day}T00:00:00Z`).getUTCDay() || 7;
        const w = await read<DraftWeek>(`GET /api/schedule/weeks/${addDaysIso(i.day, 1 - weekday)}`);
        const sessions = w.sessions.filter((s) => (!i.client || includes([{ name: s.clientName }], i.client)) && (!i.therapist || includes([{ name: s.staffName }], i.therapist)));
        return {
          source: { label: 'Calendar: draft week', to: '/calendar' },
          data: say({
            weekStarts: w.weekStart,
            draft: w.week ?? 'No draft has been started for this week.',
            matching: sessions.length,
            sessions: sessions.map((s) => ({ client: s.clientName, therapist: s.staffName, service: s.serviceName, date: s.date, start: s.start, minutes: s.minutes, location: s.location, room: s.room, booked: s.published, warnings: s.warnings })),
          }),
        };
      },
    );

    add(
      'sessions_to_check',
      `Booked sessions with something wrong, such as a therapist who is away or double-booked, between two dates from today on (up to ${WARNINGS_MAX_WEEKS} weeks). Counts for each problem, and the first ${MAX_TO_CHECK} sessions.`,
      z.object({ from: dateInput, to: dateInput }),
      async (i) => {
        const from = i.from < today() ? today() : i.from;
        const found = await read<SessionWarningsList>(`GET /api/appointments/warnings?from=${from}&to=${i.to}`);
        const wanted = new Set(found.ids);
        const sessions: Appointment[] = [];
        for (let page = 1; wanted.size && sessions.length < MAX_TO_CHECK; page++) {
          const r = await read<AppointmentsResponse>('POST /api/appointments/query', {
            from: clinicMidnight(timeZone, from).toISOString(),
            to: clinicMidnight(timeZone, addDaysIso(i.to, 1)).toISOString(),
            sort: { key: 'start', dir: 'asc' },
            page,
            pageSize: CLIENT_PAGE,
          });
          sessions.push(...r.appointments.filter((a) => wanted.has(a.id)));
          if (page * r.pageSize >= r.summary.count) break;
        }
        const first = sessions.slice(0, MAX_TO_CHECK);
        const why = await Promise.all(first.map((a) => read<SessionWarnings>(`GET /api/appointments/${a.id}/warnings`)));
        return {
          source: { label: 'Appointments', to: '/appointments' },
          data: say({
            sessionsWithAProblem: found.ids.length,
            sessionsPerProblem: found.kinds,
            sessions: first.map((a, n) => ({ start: a.startAt, end: a.endAt, client: a.clientName, therapist: a.staffName, service: a.serviceName, location: a.location, warnings: why[n]!.warnings })),
          }),
        };
      },
    );
  } else without(`${can(granted, 'appointments.read_own') ? 'other people’s recurring sessions' : 'recurring sessions'}, draft weeks, weekly goals and schedule warnings`);

  // ─── Notes and the audit log ───

  const noteTypes = NOTE_ENTITY_TYPES.filter((t) => can(granted, NOTE_READ_PERMISSION[t]));
  if (noteTypes.length)
    add(
      'notes',
      `Notes people wrote on records, newest first (up to ${MAX_NOTES}). Search looks in the note and the record's name.`,
      z.object({ search: z.string().trim().min(1).max(200).nullish(), on: z.array(inList(noteTypes)).nullish().describe('Only notes on these kinds of record') }),
      async (i) => {
        const r = await read<NotesQueryResponse>('POST /api/notes/query', { ...(i.search ? { search: i.search } : {}), ...(i.on?.length ? { types: i.on } : {}), status: 'all', limit: MAX_NOTES });
        return {
          source: { label: 'Notes', to: '/notes' },
          data: say({ listed: r.notes.length, notes: r.notes.map((n) => ({ on: `${n.entity.type}: ${n.entity.name}`, session: n.entity.session, note: n.body, by: n.author.name, written: n.createdAt, ...(n.invalid ? { markedInvalid: n.invalid.reason } : {}) })) }),
        };
      },
    );

  if (canAll(granted, ['audit.read', 'settings.access']))
    add(
      'audit_log',
      'Who did what in the app and when, newest first, 50 at a time. It never says what a value was before or after.',
      z.object({ from: dateInput.nullish(), to: dateInput.nullish(), person: nameInput('Part of the person’s email'), kind: z.enum(AUDIT_KINDS).nullish().describe('changes, views (only looked at) or access (sign-ins, accounts and roles)'), page: z.number().int().min(1).max(200).nullish() }),
      async (i) => {
        const items: AuditFilterTree['items'] = [];
        if (i.from || i.to) items.push({ field: 'when', op: 'between', values: [i.from ?? '2000-01-01', i.to ?? '2999-12-31'] });
        if (i.person) items.push({ field: 'user', op: 'contains', values: [i.person] });
        if (i.kind) items.push({ field: 'kind', op: 'is', values: [i.kind] });
        const r = await read<AuditQueryResponse>('POST /api/audit-events/query', { ...(items.length ? { filter: { match: 'all', items } } : {}), page: i.page ?? 1 });
        return {
          source: { label: 'Audit log', to: '/settings/audit-log' },
          data: say({ hasMore: r.hasMore, events: r.events.map((e) => ({ at: e.occurredAt, who: e.actorEmail, did: AUDIT_ACTION_LABELS[e.action], result: e.outcome, on: e.entityType })) }),
        };
      },
    );
  else without('the audit log');

  // ─── Every other page ───

  interface Page {
    about: string;
    allowed: boolean;
    source: AiChatSource;
    /** What it reads: one route as it is, or something put together. */
    get: ReadRoute | ((a: { name?: string | null; from?: string | null; to?: string | null }) => Promise<{ data: unknown; source?: AiChatSource }>);
  }
  const settings = can(granted, 'settings.access');
  const accounts = canAll(granted, ['users.manage', 'settings.access']);
  const programs = async () => (await read<ProgramListResponse>('GET /api/programs')).programs;
  const PAGES: Record<string, Page> = {
    services: { about: `every service, its discipline, whether dyads are allowed, clients and sessions${money ? ', and hourly rates per price group' : ''}`, allowed: can(granted, 'services.read'), source: { label: 'Services', to: '/services' }, get: async () => {
        const { services: list, rateCheck, ...rest } = await read<ServicesCatalog>('GET /api/services/catalog');
        // The page's rates are cents, with nothing in their names to say so.
        const dollars = (rates: Record<string, number>) => Object.fromEntries(Object.entries(rates).map(([group, cents]) => [group, cents / 100]));
        return { data: say({ ...rest, services: list.map(({ rates, currency, ...s }) => ({ ...s, ...(money ? { hourlyRateByPriceGroup: dollars(rates), currency } : {}) })), ...(money ? { rateCheck } : {}) }) };
      } },
    amounts_check: {
      about: 'the last weeks: what VitalHIS works out for the sessions next to Clockify’s amounts, how many differ, and why for one week (send from: its Monday)',
      allowed: money && can(granted, 'appointments.read'),
      source: { label: 'Amounts check', to: '/amounts-check' },
      get: async ({ from }) => {
        // The page's amounts are cents, with nothing in their names to say so.
        const dollars = (cents: number | null) => (cents === null ? null : cents / 100);
        const week = ({ clockifyCents, vitalhisCents, ...w }: AmountWeek) => ({ ...w, clockifyAmount: dollars(clockifyCents), vitalhisAmount: dollars(vitalhisCents) });
        if (from) {
          const r = await read<AmountWeekDetail>(`GET /api/amounts-check/weeks/${from}`);
          return {
            data: say({
              week: week(r.week),
              differences: r.differences.slice(0, MAX_TO_CHECK).map((d) => ({ start: d.startAt, client: d.clientName, service: d.serviceName, therapist: d.staffName, priceGroup: d.priceGroup, why: AMOUNT_PROBLEM_LABELS[d.problem], clockifyAmount: dollars(d.clockifyCents), vitalhisAmount: dollars(d.vitalhisCents) })),
            }),
          };
        }
        const { weeks, ...rest } = await read<AmountsCheck>('GET /api/amounts-check');
        return { data: say({ ...rest, weeks: weeks.map(week) }) };
      },
    },
    cancellations: {
      about: 'one month’s cancelled and missed sessions by kind (free emergency, late, no-show, by the therapist, enough notice), and which clients still have their free emergency cancellation (send from: any date in the month; this month without it)',
      allowed: can(granted, 'appointments.read'),
      source: { label: 'Cancellations', to: '/cancellations' },
      get: async ({ from }) => {
        const r = await read<Cancellations>(`GET /api/cancellations?${from ? `month=${from.slice(0, 7)}` : ''}`);
        const now = r.months.find((m) => m.month === r.month);
        return {
          data: say({
            month: r.month,
            counts: now?.counts,
            freePerClientPerMonth: r.rules.freePerMonth,
            sessions: r.sessions.slice(0, MAX_CANCELLED).map((s) => ({ start: s.startAt, client: s.clientName, service: s.serviceName, therapist: s.staffName, kind: s.kind, ...(s.billed === undefined ? {} : { billed: s.billed }), decided: s.timeOff?.state })),
            stillHaveFreeOne: r.clients.filter((c) => c.left > 0).map((c) => c.name),
            usedFreeOne: r.clients.filter((c) => c.used > 0).map((c) => c.name),
          }),
        };
      },
    },
    invoices: {
      about: 'client invoices made in VitalHIS that are drafts or unpaid, or one week’s: what is ready to invoice, what was made, what was left out and why (send from: its Monday)',
      allowed: can(granted, 'invoices.read'),
      source: { label: 'Invoices', to: '/invoices' },
      get: async ({ from }) => {
        const made = (i: Invoice) => ({ client: i.clientName, number: i.number, for: i.kind === 'late_fees' ? 'Late cancellation fees' : i.group, week: i.week, status: INVOICE_STATUS_LABELS[i.status], overdue: i.overdue, dueDate: i.dueDate, amount: i.totalCents / 100, paid: i.paidCents / 100 });
        if (!from) {
          const { invoices } = await read<InvoiceList>('GET /api/invoices');
          return { data: say({ total: invoices.length, invoices: invoices.slice(0, MAX_INVOICES).map(made) }) };
        }
        const w = await read<InvoiceWeek>(`GET /api/invoices/weeks/${from}`);
        return {
          data: say({
            from: w.from,
            to: w.to,
            readyToInvoice: { total: w.proposed.length, amount: w.proposed.reduce((n, p) => n + p.totalCents, 0) / 100, invoices: w.proposed.slice(0, MAX_INVOICES).map((p) => ({ client: p.clientName, for: p.kind === 'late_fees' ? 'Late cancellation fees' : p.group, hours: p.hours, amount: p.totalCents / 100, toCheck: p.problems.map((x) => INVOICE_PROBLEM_LABELS[x]) })) },
            made: { total: w.invoices.length, invoices: w.invoices.slice(0, MAX_INVOICES).map(made) },
            leftOut: w.leftOff.slice(0, MAX_INVOICES).map((l) => ({ client: l.clientName, start: l.startAt, service: l.serviceName, status: l.status, why: LEFT_OFF_LABELS[l.reason] })),
          }),
        };
      },
    },
    locations: {
      about: 'locations, addresses, opening hours, units and rooms',
      allowed: can(granted, 'locations.read'),
      source: { label: 'Locations', to: '/locations' },
      get: async () => {
        const r = await read<LocationsResponse>('GET /api/locations');
        return { data: say(r.locations, r.disciplines.map((d) => [d.id, d.name] as const)) };
      },
    },
    room_use: {
      about: 'how full each location and room gets (needs from and to, up to 31 days)',
      allowed: can(granted, 'locations.read'),
      source: { label: 'Locations', to: '/locations' },
      get: async ({ from, to }) => {
        if (!from || !to) throw new LookupError('Send the first and last date.');
        const [use, { locations }] = await Promise.all([read<LocationUsageResponse>(`GET /api/locations/usage?from=${from}&to=${to}`), read<LocationsResponse>('GET /api/locations')]);
        return { data: say(use, locations.flatMap((l) => [[l.id, l.name] as const, ...l.rooms.map((x) => [x.id, x.name] as const)])) };
      },
    },
    holidays: { about: 'clinic holidays and closed days', allowed: can(granted, 'locations.read'), source: settings ? { label: 'Holidays', to: '/settings/holidays' } : { label: 'Locations', to: '/locations' }, get: 'GET /api/holidays' },
    programs: { about: 'programs and events: camps with their dates, and groups that repeat every week with their day, time and lead therapist', allowed: canAny(granted, APPOINTMENT_READ_PERMISSIONS), source: { label: 'Programs', to: '/programs' }, get: 'GET /api/programs' },
    program: {
      about: 'one program: its days, therapists and clients, and for a weekly group its pattern, coming dates and skipped weeks (needs name)',
      allowed: canAny(granted, APPOINTMENT_READ_PERMISSIONS),
      source: { label: 'Programs', to: '/programs' },
      get: async ({ name }) => {
        if (!name) throw new LookupError('Send the program’s name.');
        const p = pick(await programs(), name, 'program', true);
        const { canEdit: _, version: __, ...rest } = await read<ProgramDetail>(`GET /api/programs/${p.id}`);
        return { data: say(rest), source: { label: `Program: ${p.name}`, to: '/programs/$programId', programId: p.id } };
      },
    },
    schedule_proposals: { about: 'clients with a proposed schedule, or waiting for one', allowed: plan, source: { label: 'Schedule proposals', to: '/schedule-proposals' }, get: 'GET /api/schedule-proposals' },
    time_off_requests: { about: 'staff time off requests, waiting and decided', allowed: can(granted, 'time_off.approve'), source: { label: 'Time off', to: '/time-off' }, get: 'GET /api/time-off/requests' },
    hours_requests: { about: 'requests for new working hours, waiting and decided', allowed: can(granted, 'time_off.approve'), source: { label: 'Time off', to: '/time-off' }, get: 'GET /api/hours/requests' },
    my_time_off: { about: 'this person’s own time off and requests', allowed: can(granted, 'time_off.request'), source: { label: 'Time off', to: '/time-off' }, get: 'GET /api/time-off/mine' },
    my_hours: { about: 'this person’s own working hours and requests to change them', allowed: can(granted, 'time_off.request'), source: { label: 'Time off', to: '/time-off' }, get: 'GET /api/hours/mine' },
    notifications: {
      about: 'open notifications: services to review, people who left, services due back',
      allowed: canAny(granted, ['clients.read', 'staff.read']),
      source: { label: 'Notifications', to: '/notifications' },
      get: async () => ({ data: say(await read('POST /api/notifications/query', { status: 'open' })) }),
    },
    clinic_settings: { about: 'the clinic’s scheduling, cancellation and name rules', allowed: settings, source: { label: 'Settings', to: '/settings' }, get: 'GET /api/settings' },
    users: { about: 'app accounts, their roles and last sign-in, and open invites', allowed: accounts, source: { label: 'Users', to: '/settings/users' }, get: 'GET /api/users' },
    roles: { about: 'what each role can do', allowed: accounts, source: { label: 'Roles & access', to: '/settings/roles' }, get: 'GET /api/roles' },
    notification_settings: { about: 'which notifications the clinic gets', allowed: accounts, source: { label: 'Notification settings', to: '/settings/notifications' }, get: 'GET /api/notification-settings' },
    scheduled_jobs: { about: 'automatic jobs, when they run and how the last runs went', allowed: settings, source: { label: 'Scheduled jobs', to: '/settings/scheduled-jobs' }, get: 'GET /api/jobs' },
  };
  const open = Object.entries(PAGES).filter(([, p]) => p.allowed);
  if (open.length)
    add(
      'open_page',
      `Reads another page of the app: ${open.map(([k, p]) => `${k} = ${p.about}`).join('; ')}.`,
      z.object({ page: inList(open.map(([k]) => k)), name: nameInput('For program: its name'), from: dateInput.nullish(), to: dateInput.nullish() }),
      async (i) => {
        const p = PAGES[i.page]!;
        const r = typeof p.get === 'string' ? { data: say(await read(p.get)) } : await p.get(i);
        return { data: r.data, source: ('source' in r && r.source) || p.source };
      },
    );
  if (!can(granted, 'services.read')) without('the services list');
  if (!can(granted, 'locations.read')) without('locations and rooms');
  if (!can(granted, 'time_off.approve')) without('other people’s time off requests');
  if (!settings) without('Settings and app accounts');
}

/** What a staff profile adds to staff_profile, for whoever can open the page. */
export async function staffExtras({ read, timeZone }: LookupKit, granted: readonly Permission[], staffId: string) {
  const [notes, avoid, caseload, warnings] = await Promise.all([
    read<NotesResponse>(`GET /api/notes/staff/${staffId}`),
    can(granted, 'clients.read') ? read<ExclusionList>(`GET /api/staff/${staffId}/exclusions`) : null,
    can(granted, 'schedule.plan') ? read<{ rows: unknown }>(`GET /api/staff/${staffId}/caseload`) : null,
    can(granted, 'schedule.plan') ? read<UpcomingWarnings>('POST /api/appointments/warnings/upcoming', { staffId }) : null,
  ]);
  return tidy(
    {
      ...(avoid ? { clientsToAvoid: avoid.exclusions.map((e) => ({ client: e.clientName, reason: e.reason, note: e.note })) } : {}),
      ...(caseload ? { clients: caseload.rows } : {}),
      ...(warnings ? { upcomingSessionsToCheck: { until: warnings.to, sessions: warnings.sessions } } : {}),
      notes: notesInWords(notes),
    },
    timeZone,
  ) as object;
}
