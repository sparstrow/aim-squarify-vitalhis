import { z } from 'zod';
import { CLIENT_AWAY_REASONS } from './schedule.ts';
import { DYAD_REFUSALS } from './dyad.ts';
import { repeatWeeksSchema } from './repeat.ts';
import { BOOKING_STATUSES, WORK_SETTINGS } from './staff.ts';

/**
 * Slot Finder (scheduling plan step 10): who can take this slot? Every active therapist, checked
 * with the same rules as booking (hours, time off, first and last day, location, setting, booking
 * status, already booked, weekly maximum, clients to avoid, services offered), then grouped:
 * Fits, Almost fits (one problem) and Can't.
 */

export const SLOT_FINDER_MAX_WEEKS = 26;
const HHMM = /^([01]\d|2[0-3]):(00|15|30|45)$|^24:00$/;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export const slotFinderQuerySchema = z
  .object({
    /** The (first) day. */
    date: z.iso.date(),
    /** 1 = that day only; more = the same weekday every week for that many weeks. */
    weeks: z.number().int().min(1).max(SLOT_FINDER_MAX_WEEKS).default(1),
    start: z.string().regex(HHMM, 'Use a time on the quarter hour.'),
    end: z.string().regex(HHMM, 'Use a time on the quarter hour.'),
    serviceId: z.uuid(),
    /** A clinic location (as on sessions), or null for any / not at a clinic. */
    location: z.string().trim().min(1).max(120).nullable().default(null),
    /** Adds the client's checks: therapists to avoid, client time off, their other sessions. */
    clientId: z.uuid().nullable().default(null),
  })
  .strict()
  .refine((q) => toMin(q.start) < toMin(q.end), { message: 'The end must be after the start.', path: ['end'] });
export type SlotFinderQuery = z.input<typeof slotFinderQuerySchema>;

export const SLOT_PROBLEMS = [
  'no_service',
  'not_bookable',
  'new_client',
  'excluded',
  /** The clinic's gender rule: a male therapist with a female client. */
  'gender_rule',
  'wrong_setting',
  'not_employed',
  'time_off',
  'no_hours',
  'outside_hours',
  'wrong_location',
  'booked',
  'over_max',
  /** Their session at another location is too close to leave time to travel: a warning, not a block. */
  'travel_gap',
  /** Held for another client's proposed schedule (Schedule Proposals): a warning, not a block. */
  'on_hold',
  /** The client keeps their therapist (a client flag), and this isn't them. */
  'keep_therapist',
] as const;
export type SlotProblemKind = (typeof SLOT_PROBLEMS)[number];

/** Problems that rule someone out on their own, whatever else fits (unless it's only on some of the days). */
export const SLOT_HARD_PROBLEMS: readonly SlotProblemKind[] = ['no_service', 'not_bookable', 'excluded', 'gender_rule'];

export const slotProblemSchema = z.object({
  kind: z.enum(SLOT_PROBLEMS),
  /** The days it applies to (empty when it isn't about a day). */
  dates: z.array(z.string()),
  /** outside_hours: their hours that day (first date). */
  hours: z.array(z.object({ start: z.string(), end: z.string() })).optional(),
  /** keep_therapist: who the client keeps. */
  names: z.array(z.string()).optional(),
  /** wrong_location: where their hours are. */
  locations: z.array(z.string()).optional(),
  /** wrong_setting. */
  setting: z.enum(WORK_SETTINGS).optional(),
  /** not_employed: before their first day or after their last. */
  when: z.enum(['before_start', 'after_last_day']).optional(),
  /** not_employed: the first or last day. time_off: its first day. */
  date: z.string().optional(),
  /** time_off. */
  status: z.enum(['approved', 'pending']).optional(),
  /** travel_gap: the other session's location, minutes between, minutes needed. */
  travel: z.object({ location: z.string(), gap: z.number().int(), needed: z.number().int(), side: z.enum(['before', 'after']), oneLocation: z.boolean().optional() }).optional(),
  /** over_max: hours that week with this slot, and their maximum. */
  weekHours: z.number().optional(),
  max: z.number().optional(),
});
export type SlotProblem = z.infer<typeof slotProblemSchema>;

export const SLOT_GROUPS = ['fits', 'almost', 'cant'] as const;
export type SlotGroup = (typeof SLOT_GROUPS)[number];

export const slotCandidateSchema = z.object({
  staffId: z.uuid(),
  name: z.string(),
  jobTitle: z.string().nullable(),
  group: z.enum(SLOT_GROUPS),
  /** Days (of the ones asked) with no problem. */
  fitsDays: z.number().int(),
  problems: z.array(slotProblemSchema),
  bookingStatus: z.enum(BOOKING_STATUSES),
  /** Has had a session with the chosen client. */
  seesClient: z.boolean(),
  /** One of the chosen client's preferred therapists. */
  preferred: z.boolean(),
  /** Booked hours in the first week (Clockify sessions), and their weekly goal. */
  weekHours: z.number(),
  minWeekHours: z.number().nullable(),
  maxWeekHours: z.number().nullable(),
  /** Sick-day cover: times they covered this client before, in the last year, and the last day. */
  coveredBefore: z.object({ count: z.number().int(), lastOn: z.string() }).optional(),
  /** Sick-day cover: they had this session and cancelled it. Still free then: only time off says they aren't. */
  cancelledThis: z.literal(true).optional(),
  /** Booked with one other client then, and both can be in a dyad: the scheduler's call. */
  dyadWith: z.object({ clientName: z.string(), start: z.string(), end: z.string() }).optional(),
});
export type SlotCandidate = z.infer<typeof slotCandidateSchema>;

export const slotFinderResultSchema = z.object({
  /** The days looked at: closed ones are left out. */
  dates: z.array(z.string()),
  /** Days asked for that the clinic is closed at that time, with the holiday's name. */
  closed: z.array(z.object({ date: z.string(), name: z.string() })),
  service: z.object({ id: z.uuid(), name: z.string(), setting: z.enum(WORK_SETTINGS).nullable() }),
  /** Notes about the client at this slot, when one was chosen. */
  client: z
    .object({
      id: z.uuid(),
      name: z.string(),
      takesService: z.boolean(),
      away: z.array(z.object({ date: z.string(), reason: z.enum(CLIENT_AWAY_REASONS) })),
      /** Days they already have a session at this time. */
      booked: z.array(z.string()),
      /** Days the slot is outside when they can come (their availability is set). */
      outside: z.array(z.string()),
      /** What it does to the family's week: siblings' pick-up, therapies on the same or separate days. */
      grouping: z.array(z.object({ text: z.string(), dates: z.array(z.string()) })),
    })
    .nullable(),
  /** Days every room that suits the service at the chosen location is full then. */
  noRoom: z.array(z.string()),
  candidates: z.array(slotCandidateSchema),
});
export type SlotFinderResult = z.infer<typeof slotFinderResultSchema>;

/** Fits / Almost fits / Can't from someone's problems (several kinds = Can't). */
export function slotGroup(problems: readonly (Pick<SlotProblem, 'kind'> & Partial<Pick<SlotProblem, 'dates'>>)[]): SlotGroup {
  if (!problems.length) return 'fits';
  if (problems.some((p) => SLOT_HARD_PROBLEMS.includes(p.kind) && !p.dates?.length)) return 'cant';
  return new Set(problems.map((p) => p.kind)).size === 1 ? 'almost' : 'cant';
}

/** The Slot Finder's pickers: services clients take, active clients, clinic locations, and weeks with a draft. */
export const slotFinderOptionsSchema = z.object({
  services: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /** projectId: to open the booking form with the client filled in. */
  clients: z.array(z.object({ id: z.uuid(), name: z.string(), projectId: z.string() })),
  /** value: the Location as written on sessions (what hours are checked against). */
  locations: z.array(z.object({ name: z.string(), value: z.string() })),
  /** Weeks (Monday) with a draft that can still take sessions. */
  draftWeeks: z.array(z.string()),
});
export type SlotFinderOptions = z.infer<typeof slotFinderOptionsSchema>;

// ─── The smart therapist picker: the same check from inside a session form ───

const ANY_MINUTE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;

/** The session a form is changing: it's in nobody's way. */
const pickIgnore = {
  /** A booked session (the app's id). */
  entryId: z.uuid().optional(),
  draftId: z.uuid().optional(),
  /** A recurring session, with the sessions already made from it. */
  standingId: z.uuid().optional(),
};

/** Who can take the session in the form, as far as it is filled in. Only the day and time are needed. */
export const therapistPickQuerySchema = z
  .object({
    /** Every day it's on. */
    dates: z.array(z.iso.date()).min(1).max(SLOT_FINDER_MAX_WEEKS),
    start: z.string().regex(ANY_MINUTE),
    /** On the same day: a session past midnight is checked up to 24:00. */
    end: z.string().regex(ANY_MINUTE),
    clientId: z.uuid().nullable().optional(),
    /** The client's Clockify project, for forms that know only that. */
    projectId: z.string().min(1).max(64).nullable().optional(),
    serviceId: z.uuid().nullable().optional(),
    /** The service as written on the session. */
    serviceName: z.string().trim().min(1).max(250).nullable().optional(),
    location: z.string().trim().min(1).max(120).nullable().default(null),
    /** Left out: from the service's name. */
    setting: z.enum(WORK_SETTINGS).nullable().optional(),
    /**
     * It will repeat every week from the first day: says who could take it for good, telling the sessions
     * they have every week from the one-offs, and looks for sessions booked after the days asked too.
     */
    weekly: z.boolean().optional(),
    /** With `weekly`: it comes every 2 weeks, and `dates` are the days it's on. */
    everyWeeks: repeatWeeksSchema.optional(),
    /** A weekly session's last day, when it has one: what comes after isn't in its way. */
    until: z.iso.date().nullable().optional(),
    ...pickIgnore,
  })
  .strict()
  .refine((q) => toMin(q.start) < toMin(q.end), { message: 'The end must be after the start.', path: ['end'] });
export type TherapistPickQuery = z.input<typeof therapistPickQuerySchema>;

export const PICK_SESSION_KINDS = ['booked', 'draft', 'recurring'] as const;

/** A session in a therapist's way. */
export const pickSessionSchema = z.object({
  kind: z.enum(PICK_SESSION_KINDS),
  id: z.uuid(),
  /** The day (a recurring one: the first day it's in the way). */
  date: z.string(),
  /** Drafts: their week. */
  weekStart: z.string().nullable(),
  /** Null: not a client's session (admin time and the like), so nobody has to cover it. */
  clientId: z.uuid().nullable(),
  clientName: z.string().nullable(),
  serviceName: z.string().nullable(),
  start: z.string(),
  end: z.string(),
  location: z.string().nullable(),
  /** A recurring one's last day, when it has one (only for a weekly session). */
  until: z.string().nullable().optional(),
});
export type PickSession = z.infer<typeof pickSessionSchema>;

/**
 * Could they take a session every week? free: nothing in the way. sort: yes, once a few single days are sorted
 * out (a one-off session, a day off). busy: another session every week then. Anything else has no answer here.
 */
export const WEEKLY_FITS = ['free', 'sort', 'busy'] as const;
export type WeeklyFit = (typeof WEEKLY_FITS)[number];

/** What can be in the way on single days without stopping a weekly session for good. */
const SINGLE_DAY: readonly SlotProblemKind[] = ['booked', 'time_off', 'over_max', 'travel_gap'];

/** `days`: how many were checked. `sessions`: what they have then, weekly ones as `recurring`. */
export function weeklyFit(problems: readonly Pick<SlotProblem, 'kind' | 'dates'>[], sessions: readonly { kind: string }[], days: number): WeeklyFit | null {
  // With one week checked, being booked or away then says nothing about the other weeks.
  const some = (p: Pick<SlotProblem, 'kind' | 'dates'>) => p.dates.length > 0 && (p.dates.length < days || (days === 1 && (p.kind === 'booked' || p.kind === 'time_off')));
  const everyWeek = sessions.some((s) => s.kind === 'recurring') || problems.some((p) => p.kind === 'booked' && !some(p));
  if (!problems.every((p) => p.kind === 'booked' || (SINGLE_DAY.includes(p.kind) && some(p)))) return null;
  if (everyWeek) return 'busy';
  return problems.length || sessions.length ? 'sort' : 'free';
}

export const therapistPickSchema = slotCandidateSchema.extend({
  /** What they have then, soonest first. */
  sessions: z.array(pickSessionSchema),
  /** Booked with a client then, and why the two can't be a dyad when somebody said no. */
  dyadRefused: z.array(z.enum(DYAD_REFUSALS)),
  /** Only when asked for a weekly session. */
  weekly: z.enum(WEEKLY_FITS).nullable().optional(),
});
export type TherapistPick = z.infer<typeof therapistPickSchema>;

export const therapistPickResultSchema = z.object({
  /** The days checked: closed ones are left out, unless they all are. */
  dates: z.array(z.string()),
  closed: z.array(z.object({ date: z.string(), name: z.string() })),
  /** False: not picked yet, or not one of ours, so its checks were left out. */
  clientChecked: z.boolean(),
  serviceChecked: z.boolean(),
  /** A weekly session: the last day looked at for sessions already booked. */
  bookedUntil: z.string().optional(),
  /** Every active therapist, in the order to ask them. */
  candidates: z.array(therapistPickSchema),
});
export type TherapistPickResult = z.infer<typeof therapistPickResultSchema>;

/** Who could take over a session that's in a therapist's way. */
export const sessionCoverQuerySchema = z
  .object({
    kind: z.enum(PICK_SESSION_KINDS),
    id: z.uuid(),
    /** The days it's wanted for: one, except for a recurring session. */
    dates: z.array(z.iso.date()).min(1).max(SLOT_FINDER_MAX_WEEKS),
    /** The session being changed in the form: whoever has it now is free once it moves. */
    ignore: z.object(pickIgnore).strict().optional(),
  })
  .strict();
export type SessionCoverQuery = z.input<typeof sessionCoverQuerySchema>;

export const sessionCoverResultSchema = z.object({
  session: pickSessionSchema.extend({ staffId: z.uuid(), staffName: z.string() }),
  dates: z.array(z.string()),
  /** The family wants to hear before a session is changed (a client flag). */
  notice: z.boolean(),
  /** "Keep this therapist": only these may take it. */
  keptOnly: z.array(z.string()).nullable(),
  /** Fits and almost fits, best first. */
  candidates: z.array(therapistPickSchema),
  /** How many more can't take it. */
  cantCount: z.number().int(),
});
export type SessionCoverResult = z.infer<typeof sessionCoverResultSchema>;

const NOT_THERE: readonly SlotProblemKind[] = ['time_off', 'not_employed', 'no_hours', 'outside_hours', 'booked'];

/**
 * The order to ask, inside each group: who's free then, who could be with both clients (a dyad), who
 * isn't there or is busy, and last those no other time or swap would help (don't offer it, avoid list…).
 */
export function pickRank(c: Pick<SlotCandidate, 'group' | 'problems' | 'dyadWith'>): number {
  const group = SLOT_GROUPS.indexOf(c.group) * 4;
  if (c.problems.some((p) => SLOT_HARD_PROBLEMS.includes(p.kind) && !p.dates.length)) return group + 3;
  if (!c.problems.some((p) => NOT_THERE.includes(p.kind))) return group;
  return group + (c.dyadWith && c.problems.every((p) => p.kind === 'booked' || !NOT_THERE.includes(p.kind)) ? 1 : 2);
}
