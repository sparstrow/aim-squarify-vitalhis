import { ageText } from './age.ts';
import { CLIENT_MISSING_LABELS, needsClientInfo } from './client-missing.ts';
import { needsSwitch, type Caseload } from './caseload.ts';
import type { CalendarSession } from './calendar.ts';
import { pauseOn, pausesAhead, type ClientDetail } from './clients.ts';
import type { Exclusion } from './exclusions.ts';
import type { Note } from './notes.ts';
import { goalCounts, goalProgress, goalsInWeek, recurringWeek, standingToCheckCount, type AgreedSchedule, type ClientGoal, type GoalProgress, type StandingSession } from './schedule.ts';
import { isOnWeek, nextRepeat } from './repeat.ts';
import type { DraftWarning } from './schedule.ts';
import type { UpcomingWarnings } from './session-warnings.ts';
import { STAFF_MISSING_LABELS, type StaffMissing } from './staff-missing.ts';
import { availabilityMinutes, scheduleOn, TIME_OFF_LABELS, toMinutes, weekHoursLabel, weekHoursStatus, yearsOfExperience, type Availability, type TimeOff } from './staff-profile.ts';
import { notEnded, type StaffMember } from './staff.ts';

/**
 * The Summary on a client's or therapist's Overview: the profile in plain English, one short line per
 * topic, each naming the tab it comes from. Written by these rules, never by AI, from what the page has
 * already read for this person: something they can't read is passed as null and its line is left out.
 * A line with nothing to say is left out too.
 */

export type ClientSummaryTab = 'schedule' | 'agreed' | 'recurring' | 'availability' | 'preferences' | 'services';
export type StaffSummaryTab = 'schedule' | 'recurring' | 'availability' | 'services' | 'clients' | 'timeoff';

export interface SummaryLine<Tab extends string> {
  key: string;
  label: string;
  text: string;
  /** Where the facts are; null when they are on the Overview itself. */
  tab: Tab | null;
  /** Something to act on. */
  look?: boolean;
}

// Technical limits: how much one line lists before "and N more".
const PLAN_LINES = 4;
const LISTED = 5;

// ─── Words ───

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const num = (n: number) => String(+n.toFixed(2));
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** "A", "A and B", "A, B and C", "A, B, C, D, E and 2 more". */
function listed(items: readonly string[], max = LISTED): string {
  const shown = items.length > max ? [...items.slice(0, max), `${items.length - max} more`] : [...items];
  return shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dateFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dateYearFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** "Mon, Jan 4", with the year when it isn't this one. */
const dayText = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? dateFmt : dateYearFmt).format(utc(iso));

/** "9 AM", "2:30 PM". */
function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}
const span = (start: number, end: number) => `${clock(start)} to ${end === 24 * 60 ? 'the end of the day' : clock(end)}`;

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** ISO weekdays: "Monday and Wednesday", "Monday to Thursday". */
function daysText(weekdays: readonly number[]): string {
  const d = [...new Set(weekdays)].sort((a, b) => a - b);
  if (d.length > 2 && d.at(-1)! - d[0]! === d.length - 1) return `${DAYS[d[0]! - 1]} to ${DAYS[d.at(-1)! - 1]}`;
  return listed(d.map((n) => DAYS[n - 1]!), 7);
}

/** An instant as its day and time where the reader is, or in `timeZone`. */
function whenText(iso: string, today: string, timeZone?: string): string {
  const at = new Date(iso);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(at).split(':').map(Number) as [number, number];
  return `${day === today ? 'today' : dayText(day, today)} at ${clock(h * 60 + m)}`;
}
const dayOf = (iso: string, timeZone?: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** "Mon, Jan 4 to Fri, Jan 8", "today, 2 PM to 4 PM", "now, until Fri, Jan 8". */
function awayText(t: { startsOn: string; endsOn: string }, hours: readonly { start: string; end: string }[], today: string): string {
  const times = hours.map((h) => span(toMinutes(h.start), toMinutes(h.end)));
  if (t.startsOn === t.endsOn) return `${t.startsOn === today ? 'today' : dayText(t.startsOn, today)}${times.length ? `, ${listed(times)}` : ''}`;
  return t.startsOn <= today ? `now, until ${dayText(t.endsOn, today)}` : `${dayText(t.startsOn, today)} to ${dayText(t.endsOn, today)}`;
}

const addDays = (iso: string, n: number) => new Date(utc(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
/** Monday and Sunday of the week holding a day. */
function weekOf(today: string): [string, string] {
  const monday = addDays(today, -((utc(today).getUTCDay() + 6) % 7));
  return [monday, addDays(monday, 6)];
}

/** Sentences that apply, as one text; null when none do. */
const say = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || null;

type Draft<Tab extends string> = Omit<SummaryLine<Tab>, 'text'> & { text: string | null };
const kept = <Tab extends string>(lines: (Draft<Tab> | null)[]) => lines.filter((l): l is SummaryLine<Tab> => !!l?.text);

/** The newest note that wasn't marked invalid, as written. */
function noteLine(notes: readonly Note[] | null, today: string, timeZone?: string): Draft<never> | null {
  const n = notes?.filter((x) => x.status === 'valid').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return n ? { key: 'note', label: 'Latest note', text: `“${n.body.trim()}” (${n.author.name}, ${dayText(dayOf(n.createdAt, timeZone), today)})`, tab: null } : null;
}

type Upcoming = Pick<UpcomingWarnings, 'weeks' | 'sessions'>;
type WarningWords = (w: DraftWarning) => string;
function warningsText(w: Upcoming | null, today: string, timeZone?: string, words?: WarningWords): string | null {
  const first = w?.sessions[0];
  if (!w || !first) return null;
  const n = w.sessions.length;
  const at = whenText(first.startAt, today, timeZone);
  const when = `${at}${words && first.warnings.length ? ` (${first.warnings.map(words).join('; ')})` : ''}`;
  const next = w.weeks === 1 ? 'week' : `${w.weeks} weeks`;
  return n === 1 ? `1 appointment in the next ${next} has a warning: ${when}.` : `${n} appointments in the next ${next} have a warning, the first ${at.startsWith('today') ? when : `on ${when}`}.`;
}
const missingText = (labels: readonly string[]) => (labels.length ? `Not filled in yet: ${listed(labels.map(lower), 11)}.` : null);

/** Recurring sessions with no location, no room, or neither. */
function placeText(noLocation: readonly string[], noRoom: readonly string[]): string[] {
  const line = (n: number, what: string) => (n ? [`${plural(n, 'recurring session has', 'recurring sessions have')} no ${what}.`] : []);
  const neither = noLocation.filter((id) => noRoom.includes(id)).length;
  return [...line(neither, 'location or room'), ...line(noLocation.length - neither, 'location'), ...line(noRoom.length - neither, 'room')];
}

// ─── Client ───

export interface ClientSummaryInput {
  client: ClientDetail;
  /** Null without schedule.plan. */
  agreed: AgreedSchedule | null;
  /** Null without schedule.plan. */
  warnings: Upcoming | null;
  notes: readonly Note[] | null;
  /** YYYY-MM-DD. */
  today: string;
  /** The clinic's goal tolerance in minutes. */
  goalTolerance?: number;
  /** How the app words a warning. */
  warningWords?: WarningWords;
  /** For the times of sessions; left out = the reader's own. */
  timeZone?: string;
}

const STATUS_WORDS = { new: 'is a new client', active: 'is an active client', on_hold: 'is on hold', discharged: 'has stopped service' } as const;

/** Cancelled sessions count towards the goal, as they do in Client view, so say when some did. */
function goalSentence(goal: ClientGoal, p: GoalProgress, cancelled: number): string {
  const unit = goal.unit === 'hours' ? 'hour' : 'session';
  const units = p.target === 1 ? unit : `${unit}s`;
  const how =
    p.status === 'met'
      ? `${p.target === 1 ? 'the' : 'all'} ${num(p.target)} ${units} agreed`
      : p.status === 'over'
        ? `${num(p.booked)}, over the ${num(p.target)} ${units} agreed`
        : `${num(p.booked)} of the ${num(p.target)} ${units} agreed`;
  return `${goal.name} has ${how}${goal.everyWeeks === 2 ? ' for these 2 weeks' : ''}${cancelled ? `, counting the cancelled ${cancelled === 1 ? 'one' : 'ones'}` : ''}.`;
}

/** Recurring sessions said together when only the weekday differs. */
function planText(standing: AgreedSchedule['standing'], today: string): string | null {
  const live = recurringWeek(standing, today).current;
  if (!live.length) return null;
  const groups = new Map<string, typeof live>();
  for (const s of [...live].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))) {
    const from = s.startsOn > today ? s.startsOn : '';
    const key = [s.serviceId, s.staffId, s.start, s.minutes, s.location ?? '', from, s.endsOn ?? '', s.everyWeeks === 2 ? isOnWeek(s, today) : ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const all = [...groups.values()];
  const lines = all.slice(0, PLAN_LINES).map((g) => {
    const s = g[0]!;
    const start = toMinutes(s.start);
    const next = g.map((x) => nextRepeat(x, x.weekday, x.startsOn > today ? x.startsOn : today)).sort()[0]!;
    return `${s.serviceName} with ${s.staffName} on ${daysText(g.map((x) => x.weekday))}, ${span(start, start + s.minutes)}${s.everyWeeks === 2 ? `, every 2 weeks (next on ${dayText(next, today)})` : ''}${s.location ? `, at ${s.location}` : ''}${s.startsOn > today ? `, from ${dayText(s.startsOn, today)}` : ''}${s.endsOn ? `, until ${dayText(s.endsOn, today)}` : ''}.`;
  });
  const more = all.slice(PLAN_LINES).reduce((n, g) => n + g.length, 0);
  return say(...lines, more > 0 && `And ${plural(more, 'more recurring session', 'more recurring sessions')}.`);
}

function clientWeek({ client: c, agreed, today, goalTolerance, timeZone }: ClientSummaryInput): string | null {
  const n = c.thisWeek.length;
  const cancelled = c.thisWeek.filter((s) => s.cancelled).length;
  const [from, to] = weekOf(today);
  const of = (g: ClientGoal) => c.thisWeek.filter((s) => goalCounts(g, s.serviceName));
  const goals = agreed ? [...goalsInWeek(agreed.goals, from, to).values()].sort((a, b) => a.name.localeCompare(b.name)) : [];
  const served = needsClientInfo(c);
  const on = (iso: string) => (dayOf(iso, timeZone) === today ? '' : 'on ') + whenText(iso, today, timeZone);
  if (!n && !served) return null;
  return say(
    n ? `${plural(n, 'session')}, ${num(c.thisWeek.reduce((sum, s) => sum + s.minutes, 0) / 60)} h in all${cancelled ? ` (${cancelled} cancelled)` : ''}.` : 'No sessions.',
    ...goals.map((g) => goalSentence(g, goalProgress(g, [...of(g).map((s) => s.minutes), ...(g.otherWeek ?? [])], goalTolerance), of(g).filter((s) => s.cancelled).length)),
    c.nextSessionAt && c.nextSessionAt !== c.nextGoingAheadAt && `The one ${on(c.nextSessionAt)} isn’t going ahead.`,
    c.nextGoingAheadAt
      ? `The next one is ${whenText(c.nextGoingAheadAt, today, timeZone)}.`
      : served && `Nothing ${c.nextSessionAt ? 'else ' : ''}is booked ahead${c.lastSessionAt ? `. The last session was ${whenText(c.lastSessionAt, today, timeZone)}` : ''}.`,
  );
}

export function clientSummary(input: ClientSummaryInput): SummaryLine<ClientSummaryTab>[] {
  const { client: c, agreed, warnings, notes, today, timeZone, warningWords } = input;
  const servicesTab = agreed ? 'agreed' : 'services';
  const current = c.services.filter((s) => !s.endedOn || s.endedOn >= today);
  const running = current.filter((s) => !pauseOn(s.pauses, today));
  const paused = current.flatMap((s) => pausesAhead(s.pauses, today).map((p) => ({ name: s.name, ahead: p.from > today, from: p.from, back: p.resumedOn ?? p.until })));
  const served = needsClientInfo(c);
  const toCheck = agreed ? standingToCheckCount(agreed.standing) : 0;
  const review = c.services.filter((s) => s.needsReview).length;
  // On the agreed schedule: said in full below, naming the services. By label only when it couldn't be read.
  const gaps = agreed && served ? agreed.missing : null;
  const spelled = ['therapistLeft', ...(gaps ? ['serviceTherapist', 'standingLocation', 'standingRoom'] : [])];
  const missing = c.missing.filter((k) => !spelled.includes(k)).map((k) => CLIENT_MISSING_LABELS[k]);
  const noTherapist = c.services.filter((s) => gaps?.therapistServiceIds.includes(s.id)).map((s) => s.name);
  const noPlace = placeText(gaps?.locationStandingIds ?? [], gaps?.roomStandingIds ?? []);
  const avoid = agreed ? agreed.excludedStaffIds.flatMap((id) => agreed.staff.find((s) => s.id === id)?.name ?? []) : [];
  // Who may do each service. Someone who has left is under "Needs a look" instead.
  const only = new Map<string, string[]>();
  for (const s of c.flags.keptStaff)
    for (const name of s.services) if (!c.therapistLeft.some((x) => x.staffId === s.id && x.serviceName === name)) only.set(name, [...(only.get(name) ?? []), s.name]);
  const look = say(
    ...c.therapistLeft.map((x) => `${x.staffName} has left, and nobody has taken over ${x.serviceName}.`),
    warningsText(warnings, today, timeZone, warningWords),
    toCheck > 0 && `${plural(toCheck, 'recurring session needs', 'recurring sessions need')} checking.`,
    review > 0 && `${plural(review, 'service needs', 'services need')} review.`,
    noTherapist.length > 0 && `No therapist is picked for ${listed(noTherapist)}.`,
    ...noPlace,
    missingText(missing),
  );
  // Services and recurring sessions each have a tab; the rest has its own card on Overview.
  const ofServices = review > 0 || noTherapist.length > 0;
  const ofRecurring = toCheck > 0 || noPlace.length > 0;
  const lookTab = ofServices === ofRecurring || c.therapistLeft.length || warnings?.sessions.length || missing.length ? null : ofRecurring ? 'recurring' : servicesTab;

  return kept<ClientSummaryTab>([
    {
      key: 'about',
      label: 'Who they are',
      tab: servicesTab,
      text: say(
        `${c.name} ${STATUS_WORDS[c.careStatus]}${c.startDate ? (c.startDate > today ? `, starting ${dayText(c.startDate, today)}` : c.careStatus === 'active' ? ` since ${monthFmt.format(utc(c.startDate))}` : '') : ''}.`,
        served && !!ageText(c.dateOfBirth, today) && `They are ${ageText(c.dateOfBirth, today)} old.`,
        c.lastDay && c.lastDay < today && `Their last day was ${dayText(c.lastDay, today)}.`,
        c.archived && 'They’re archived in Clockify.',
        running.length ? `They ${c.careStatus === 'discharged' ? 'took' : 'take'} ${listed(running.map((s) => s.name))}.` : served && !paused.length && 'No services are entered yet.',
        ...paused.map((p) => `${p.name} ${p.ahead ? `will be paused from ${dayText(p.from, today)}` : 'is paused'}${p.back ? ` until ${dayText(p.back, today)}` : ', with no date to restart'}.`),
      ),
    },
    agreed && { key: 'plan', label: 'Usual week', tab: 'recurring', text: planText(agreed.standing, today) ?? (served ? 'No recurring sessions are entered.' : null) },
    { key: 'week', label: 'This week', tab: 'schedule', text: clientWeek(input) },
    {
      key: 'ahead',
      label: 'Coming up',
      tab: agreed ? 'availability' : null,
      text: say(
        ...(agreed?.timeOff ?? []).slice(0, 3).map((t) => `Away ${awayText(t, t.start && t.end ? [{ start: t.start, end: t.end }] : [], today)}.`),
        ...(agreed?.serviceStaff ?? []).flatMap((r) => {
          const service = c.services.find((s) => s.id === r.serviceId)?.name;
          if (!service) return [];
          if (r.startsOn && r.startsOn > today) return [`${r.staffName} starts ${service} with them on ${dayText(r.startsOn, today)}.`];
          return r.endsOn && r.endsOn >= today ? [`${r.staffName} stops ${service} with them after ${dayText(r.endsOn, today)}.`] : [];
        }),
        ...current.filter((s) => s.endedOn).map((s) => `${s.name} ends on ${dayText(s.endedOn!, today)}.`),
        c.lastDay && c.lastDay >= today && `Their last day is ${dayText(c.lastDay, today)}.`,
      ),
    },
    { key: 'look', label: 'Needs a look', tab: look ? lookTab : null, look: !!look, text: look ?? (served && warnings ? 'Nothing right now.' : null) },
    {
      key: 'mind',
      label: 'Keep in mind',
      tab: 'preferences',
      text: say(
        c.flags.noticeBeforeChange && 'Tell the family before changing a session.',
        ...[...only].map(([name, staff]) => `Only ${staff.join(' or ')} for ${name}.`),
        avoid.length > 0 && `Never book with ${listed(avoid)}.`,
        c.grouping.siblings.length > 0 && `Sibling of ${listed(c.grouping.siblings.map((s) => s.name))}.`,
        c.grouping.sessionDays === 'stack' && 'Their therapies go on the same day.',
        c.grouping.sessionDays === 'split' && 'OT and speech go on one day, ABA on another.',
        c.dyad === 'yes' && 'They can share a therapist with another client (dyad).',
        c.dyad === 'no_parents' && 'The parents said no to sharing a therapist with another client (dyad).',
        c.dyad === 'no_clinician' && 'The clinician said no to sharing a therapist with another client (dyad).',
      ),
    },
    noteLine(notes, today, timeZone),
  ]);
}

// ─── Staff ───

export interface StaffSummaryInput {
  member: StaffMember;
  availability: Availability | null;
  timeOff: readonly TimeOff[] | null;
  /** Theirs this week, Monday to Sunday. Null for someone who can't see sessions. */
  week: readonly Pick<CalendarSession, 'startAt' | 'endAt' | 'status' | 'timeOff'>[] | null;
  /** Their recurring sessions. Null without schedule.plan. */
  recurring: readonly StandingSession[] | null;
  /** Null without schedule.plan. */
  caseload: Pick<Caseload, 'rows'> | null;
  /** Null without schedule.plan. */
  warnings: Upcoming | null;
  /** Null without clients.read. */
  avoid: readonly Pick<Exclusion, 'clientName'>[] | null;
  notes: readonly Note[] | null;
  /** What the Overview lists as missing. */
  missing: readonly StaffMissing[];
  today: string;
  warningWords?: WarningWords;
  timeZone?: string;
}

function hoursText(a: Availability, today: string, active: boolean): string | null {
  const now = scheduleOn(a.schedules, today);
  const next = a.schedules.filter((s) => s.startsOn && s.startsOn > today).sort((x, y) => x.startsOn!.localeCompare(y.startsOn!))[0];
  if (!now?.blocks.length) return next ? `No working hours right now. Hours start on ${dayText(next.startsOn!, today)}.` : active ? 'No working hours are entered.' : null;
  const groups = new Map<string, typeof now.blocks>();
  for (const b of [...now.blocks].sort((x, y) => x.weekday - y.weekday || x.start.localeCompare(y.start))) {
    const key = `${b.start}|${b.end}|${b.location ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), b]);
  }
  const place = (l: string | null) => (l ? `at ${l}` : 'at any location');
  const all = [...groups.values()];
  const total = `${num(availabilityMinutes(now.blocks) / 60)} h a week`;
  const places = [...new Set(now.blocks.map((b) => place(b.location)))];
  return say(
    ...(all.length <= PLAN_LINES
      ? [...all.map((g) => `${daysText(g.map((b) => b.weekday))}, ${span(toMinutes(g[0]!.start), toMinutes(g[0]!.end))}, ${place(g[0]!.location)}.`), `That’s ${total}.`]
      : [`${daysText(now.blocks.map((b) => b.weekday))}, ${total}, ${listed(places)}. The times differ by day.`]),
    now.endsOn && `These hours end on ${dayText(now.endsOn, today)}${next ? `, and new ones start on ${dayText(next.startsOn!, today)}` : ''}.`,
  );
}

/** The same counts as the Recurring sessions tab; the sessions themselves are listed there. */
function staffUsualWeek(m: StaffMember, standing: readonly StandingSession[], today: string): string | null {
  const w = recurringWeek(standing, today);
  if (!w.current.length) return m.active ? 'No recurring sessions are entered.' : null;
  return say(
    w.running.length
      ? `${w.everyTwo ? `${plural(w.running.length, 'recurring session')} (${w.everyTwo === w.running.length ? 'every 2 weeks' : `${w.everyTwo} of them every 2 weeks`}), about` : `${plural(w.running.length, 'recurring session')} a week,`} ${num(Math.round((w.minutes / 60) * 10) / 10)} h ${w.everyTwo ? 'a week' : 'in all'}, on ${daysText(w.running.map((s) => s.weekday))}.`
      : 'No recurring sessions are running yet.',
    w.later > 0 && `${w.later} more ${w.later === 1 ? 'starts' : 'start'} later.`,
  );
}

function staffAbout(m: StaffMember, today: string): string | null {
  const name = `${m.fullName ?? m.name}${m.jobTitle ? `, ${m.jobTitle},` : ''}`;
  const years = m.careerStart ? yearsOfExperience(m.careerStart, utc(today)) : null;
  const experience = years === null ? null : `has ${years < 1 ? 'less than a year' : plural(years, 'year')} of experience`;
  const starting = !!m.clinicStartOn && m.clinicStartOn > today;
  const at = m.clinicStartOn ? (starting ? `starts on ${dayText(m.clinicStartOn, today)}` : `has worked at the clinic since ${monthFmt.format(utc(m.clinicStartOn))}`) : null;
  const facts = [at, experience].filter((x): x is string => !!x);
  const services = notEnded(m.services, today);
  const left = !!m.lastDay && m.lastDay < today;
  return say(
    `${name} ${facts.length ? facts.join(' and ') : m.active ? 'is on the team' : 'isn’t active'}.`,
    left ? `They left on ${dayText(m.lastDay!, today)}.` : !m.active && facts.length > 0 && 'They’re inactive.',
    !left && (services.length ? `They offer ${listed(services.map((s) => s.name))}.` : m.active && 'No services are entered yet.'),
    m.active && m.bookingStatus === 'no_new_clients' && 'They take no new clients.',
    m.active && m.bookingStatus === 'not_bookable' && 'They can’t be booked.',
    m.statusNote && `Status note: “${m.statusNote}”`,
  );
}

function staffWeek(m: StaffMember, week: NonNullable<StaffSummaryInput['week']>, today: string, timeZone?: string): string | null {
  const n = week.length;
  // As the numbers on Overview and the weekly goal count them: finished time of every session.
  const hours = week.reduce((sum, s) => sum + (s.endAt ? Math.max(0, Date.parse(s.endAt) - Date.parse(s.startAt)) : 0), 0) / 3_600_000;
  const goal = weekHoursLabel(m.minWeekHours, m.maxWeekHours);
  const status = goal && weekHoursStatus(hours, m.minWeekHours, m.maxWeekHours);
  if (!n && !m.active) return null;
  const off = week.filter((s) => s.timeOff && !s.timeOff.therapistCancelled).length;
  const cancelled = week.filter((s) => (!s.timeOff || s.timeOff.therapistCancelled) && s.status?.kind === 'cancelled').length;
  const onToday = week.filter((s) => dayOf(s.startAt, timeZone) === today).length;
  return say(
    `${n ? `${plural(n, 'session')}, ${num(Math.round(hours * 10) / 10)} h in all` : 'No sessions'}${status ? `, ${status === 'in' ? 'within' : status} the goal of ${goal}` : ''}.`,
    onToday > 0 && `${onToday} ${onToday === 1 ? 'is' : 'are'} today.`,
    cancelled > 0 && `${cancelled} ${cancelled === 1 ? 'is' : 'are'} cancelled.`,
    off > 0 && `${off} ${off === 1 ? 'is' : 'are'} during their time off.`,
  );
}

/** What needs a look on a therapist, counted once for the Summary's sentence and the buttons beside its title. */
export function staffToCheck({ member: m, availability, timeOff, recurring, caseload, today }: Pick<StaffSummaryInput, 'member' | 'availability' | 'timeOff' | 'recurring' | 'caseload' | 'today'>) {
  return {
    /** Clients with nobody to take over from someone who is leaving. */
    orphans: caseload && m.lastDay ? new Set(caseload.rows.filter(needsSwitch).map((r) => r.clientId)).size : 0,
    recurring: recurring ? standingToCheckCount(recurringWeek(recurring, today).current) : 0,
    /** Sessions during time off, still to be decided. */
    undecided: (timeOff ?? []).filter((t) => t.endsOn >= today && t.status !== 'declined').reduce((n, t) => n + t.bookedSessions, 0),
    /** New working hours waiting for approval. */
    requests: availability?.requests.length ?? 0,
    review: m.services.filter((s) => s.needsReview).length,
  };
}

export function staffSummary({ member: m, availability, timeOff, week, recurring, caseload, warnings, avoid, notes, missing, today, timeZone, warningWords }: StaffSummaryInput): SummaryLine<StaffSummaryTab>[] {
  const names = (rows: Caseload['rows']) => [...new Map(rows.map((r) => [r.clientId, r.clientName])).values()];
  const regular = caseload ? names(caseload.rows.filter((r) => r.group === 'regular' && !r.endsOn)) : [];
  const leaving = caseload ? names(caseload.rows.filter((r) => r.endsOn)) : [];
  const { orphans, recurring: toCheck, undecided, requests, review } = staffToCheck({ member: m, availability, timeOff, recurring, caseload, today });
  const ahead = (timeOff ?? []).filter((t) => t.endsOn >= today && t.status !== 'declined').sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const look = say(
    orphans > 0 && `${plural(orphans, 'client still needs', 'clients still need')} someone else${m.lastDay! >= today ? ' before they leave' : ''}.`,
    warningsText(warnings, today, timeZone, warningWords),
    toCheck > 0 && `${plural(toCheck, 'recurring session needs', 'recurring sessions need')} checking.`,
    undecided > 0 && `${plural(undecided, 'session')} during their time off still ${undecided === 1 ? 'needs' : 'need'} a decision.`,
    requests > 0 && 'New working hours are waiting for approval.',
    review > 0 && `${plural(review, 'service needs', 'services need')} review.`,
    missingText(missing.map((k) => STAFF_MISSING_LABELS[k])),
  );

  return kept<StaffSummaryTab>([
    { key: 'about', label: 'Who they are', tab: 'services', text: staffAbout(m, today) },
    availability && { key: 'hours', label: 'Working hours', tab: 'availability', text: hoursText(availability, today, m.active) },
    recurring && { key: 'plan', label: 'Usual week', tab: 'recurring', text: staffUsualWeek(m, recurring, today) },
    week && { key: 'week', label: 'This week', tab: 'schedule', text: staffWeek(m, week, today, timeZone) },
    caseload && {
      key: 'clients',
      label: 'Clients',
      tab: 'clients',
      text: say(
        regular.length ? `${plural(regular.length, 'regular client')}: ${listed(regular)}.` : m.active && 'No regular clients.',
        leaving.length > 0 && `Handing over ${listed(leaving)}.`,
      ),
    },
    {
      key: 'ahead',
      label: 'Coming up',
      tab: ahead.length ? 'timeoff' : null,
      text: say(
        ...ahead.slice(0, 3).map((t) => `Off ${awayText(t, t.hours, today)} (${lower(TIME_OFF_LABELS[t.kind])}${t.status === 'pending' ? ', waiting for approval' : ''}).`),
        ahead.length > 3 && `And ${plural(ahead.length - 3, 'more time off entry', 'more time off entries')}.`,
        m.lastDay && m.lastDay >= today && `Their last day is ${dayText(m.lastDay, today)}.`,
      ),
    },
    { key: 'look', label: 'Needs a look', tab: null, look: !!look, text: look ?? (m.active && warnings ? 'Nothing right now.' : null) },
    {
      key: 'mind',
      label: 'Keep in mind',
      tab: avoid?.length ? 'clients' : 'availability',
      text: say(!!avoid?.length && `Never book with ${listed(avoid.map((x) => x.clientName))}.`, availability?.oneLocationPerDay && 'They prefer one location a day.'),
    },
    noteLine(notes, today, timeZone),
  ]);
}
