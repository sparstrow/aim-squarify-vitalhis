import { z } from 'zod';
import { notOfferedSchema } from './offered-services.ts';
import { DYAD_REFUSALS } from './dyad.ts';
import { BOOKING_STATUSES, STATUS_NOTE_MAX, WORK_SETTINGS } from './staff.ts';
import { travelGapSchema } from './travel.ts';

/**
 * Staff profile (/staff/:id): availability (when someone can work, per location) and time off.
 * Both are workforce data, not PHI; changes are audited. Sessions shown on the profile come from
 * the calendar and staff-sessions endpoints, which audit their own reads.
 */

// ─── Availability: the weekly hours someone can work, per location ───

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_LABELS: Record<Weekday, string> = { 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat', 7: 'Sun' };

/** "HH:MM", 24-hour, on 15-minute steps; "24:00" allowed as an end. */
const hhmm = z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use HH:MM on a 15-minute step.');
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Location names follow Clockify's location field; null means "any location". */
const locationName = z.string().trim().min(1).max(120).nullable();

export const availabilityBlockSchema = z
  .object({ location: locationName, weekday: z.number().int().min(1).max(7), start: hhmm, end: hhmm })
  .refine((b) => toMinutes(b.start) < toMinutes(b.end), { message: 'Start must be before end.', path: ['end'] });
export type AvailabilityBlock = z.infer<typeof availabilityBlockSchema>;

export const AVAILABILITY_MAX_BLOCKS = 200;

/**
 * Weekly hours grouped into dated schedules: one for this term, another for the next. A null start
 * means "from the start", a null end "ongoing". One person's schedules never overlap in dates.
 */
export const availabilityScheduleSchema = z.object({
  id: z.string().uuid(),
  /** e.g. "Fall 2026". */
  label: z.string().nullable(),
  /** YYYY-MM-DD, inclusive. */
  startsOn: z.string().nullable(),
  endsOn: z.string().nullable(),
  /** By location (nulls first), weekday, start. */
  blocks: z.array(availabilityBlockSchema),
  /** The clinic's lock (e.g. six months): therapists can't send new hours starting before it ends. */
  lockedUntil: z.string().nullable(),
});
export type AvailabilitySchedule = z.infer<typeof availabilityScheduleSchema>;

export const AVAILABILITY_MAX_SCHEDULES = 20;

export const availabilitySchema = z.object({
  /** Earliest first (a schedule with no start comes first). */
  schedules: z.array(availabilityScheduleSchema),
  /**
   * Their main or preferred location, filled in when booking if the hours don't name one: a location
   * with hours in some schedule, or any known one when they have "any location" hours. Or null.
   */
  primaryLocation: z.string().nullable(),
  /** Locations seen on synced sessions in the last year (to offer when adding one), by name. */
  knownLocations: z.array(z.string()),
  /** Prefers to work at one location per day: a session at another location the same day is flagged. */
  oneLocationPerDay: z.boolean(),
  /** New hours the person sent that wait for approval (they don't count yet). */
  requests: z.array(z.lazy(() => hoursRequestSchema)),
});
export type Availability = z.infer<typeof availabilitySchema>;

/** PUT /api/staff/:id/availability/preference (staff.edit). */
export const availabilityPreferenceSchema = z.object({ oneLocationPerDay: z.boolean() }).strict();
export type AvailabilityPreference = z.infer<typeof availabilityPreferenceSchema>;

/**
 * Create or replace one schedule: its dates and all its hours. Hours on the same weekday may not
 * overlap, even at different locations (one person, one place). The server also checks the dates
 * don't overlap another schedule, and that they have hours at the primary location (or anywhere).
 */
export const availabilityScheduleInputSchema = z
  .object({
    label: z
      .string()
      .trim()
      .max(60)
      .nullable()
      .transform((v) => v || null),
    startsOn: z.iso.date().nullable(),
    endsOn: z.iso.date().nullable(),
    blocks: z.array(availabilityBlockSchema).max(AVAILABILITY_MAX_BLOCKS),
    primaryLocation: z.string().trim().min(1).max(120).nullable(),
    /** Left out = unchanged. */
    lockedUntil: z.iso.date().nullable().optional(),
  })
  .superRefine(checkSchedule);
export type AvailabilityScheduleInput = z.input<typeof availabilityScheduleInputSchema>;

/** Dates in order, and no overlapping hours on a weekday (even at different locations). */
function checkSchedule(u: { startsOn: string | null; endsOn: string | null; blocks: AvailabilityBlock[] }, ctx: z.RefinementCtx) {
  if (u.startsOn && u.endsOn && u.startsOn > u.endsOn) {
    ctx.addIssue({ code: 'custom', message: 'The end date can’t be before the start.', path: ['endsOn'] });
  }
  for (const d of WEEKDAYS) {
    const day = u.blocks.filter((b) => b.weekday === d).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
    for (let i = 1; i < day.length; i++) {
      if (toMinutes(day[i]!.start) < toMinutes(day[i - 1]!.end)) {
        ctx.addIssue({ code: 'custom', message: `Hours overlap on ${WEEKDAY_LABELS[d]}.`, path: ['blocks'] });
        break;
      }
    }
  }
}

/** What a save of someone's hours leaves outside them: sessions ahead that fitted before. */
const hoursOutsideCounts = {
  booked: z.number().int(),
  drafts: z.number().int(),
  standing: z.number().int(),
};
export const hoursOutsideSchema = z.object(hoursOutsideCounts);
export type HoursOutside = z.infer<typeof hoursOutsideSchema>;

/** Sessions listed by name in the preview; the counts always cover them all. */
export const HOURS_OUTSIDE_LISTED = 100;

/**
 * POST/PUT …/availability/schedules?preview=true: the same checks as saving, with nothing saved. A
 * warning only: saving is never refused for it. `sessions` holds what the account may see (booked:
 * all sessions; drafts and standing: planning), standing first, then by date.
 */
export const hoursPreviewSchema = z.object({
  ...hoursOutsideCounts,
  sessions: z.array(
    z.object({
      kind: z.enum(['standing', 'booked', 'draft']),
      /** The day it's on; for a standing session, the first one that no longer fits. */
      date: z.string(),
      start: z.string(),
      end: z.string(),
      client: z.string(),
      service: z.string(),
      location: z.string().nullable(),
      problem: z.enum(['outside_hours', 'wrong_location']),
    }),
  ),
});
export type HoursPreview = z.infer<typeof hoursPreviewSchema>;

/** PUT /api/staff/:id/services?preview=true: the same for a change to the services they offer. */
export const servicesPreviewSchema = z.object({
  ...hoursOutsideCounts,
  sessions: z.array(hoursPreviewSchema.shape.sessions.element.omit({ problem: true })),
});
export type ServicesPreview = z.infer<typeof servicesPreviewSchema>;

/** A saved schedule: the availability after it, and what is now outside the hours. */
export type AvailabilitySaved = Availability & { outside: HoursOutside };

// ─── New hours sent by a therapist (scheduling plan step 9) ───

export const HOURS_REQUEST_STATUSES = ['pending', 'approved', 'declined'] as const;
export type HoursRequestStatus = (typeof HOURS_REQUEST_STATUSES)[number];

/**
 * A schedule a therapist sent: it waits until the scheduling team approves it, then replaces their
 * hours from its start date (to its end, if it has one). Workforce data, not PHI.
 */
export const hoursRequestSchema = z.object({
  id: z.string().uuid(),
  staff: z.object({ id: z.string().uuid(), name: z.string() }),
  status: z.enum(HOURS_REQUEST_STATUSES),
  label: z.string().nullable(),
  /** YYYY-MM-DD: always set on a request. */
  startsOn: z.string(),
  endsOn: z.string().nullable(),
  blocks: z.array(availabilityBlockSchema),
  /** The therapist's short note to the team. */
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().nullable(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  /** Days between sending it and its first day. */
  noticeDays: z.number().int(),
  /** Booked sessions from its start (or today) that fall outside its hours. Count only. */
  outsideSessions: z.number().int(),
  /** The latest lock on hours it would replace, or null. */
  lockedUntil: z.string().nullable(),
});
export type HoursRequest = z.infer<typeof hoursRequestSchema>;

export const hoursRequestsSchema = z.object({
  /** Waiting, soonest start first. */
  pending: z.array(hoursRequestSchema),
  /** Decided in the last TIME_OFF_DECIDED_DAYS days, newest first. */
  decided: z.array(hoursRequestSchema),
});
export type HoursRequests = z.infer<typeof hoursRequestsSchema>;

/** My hours: each linked staff member's approved schedules, and what they sent. */
export const myHoursSchema = z.object({
  staff: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      /** Approved schedules, earliest first. */
      schedules: z.array(availabilityScheduleSchema),
      /** The latest lock on their hours that hasn't ended, or null. */
      lockedUntil: z.string().nullable(),
    }),
  ),
  /** The clinic's notice rule, and the first day new hours can start (YYYY-MM-DD). */
  noticeDays: z.number().int(),
  earliestStart: z.string(),
  /** Waiting and recently decided requests, newest first. */
  requests: z.array(hoursRequestSchema),
  /** Locations seen on sessions, to offer in the form. */
  knownLocations: z.array(z.string()),
});
export type MyHours = z.infer<typeof myHoursSchema>;

/** Send new hours: from a start date (required), optionally to an end date. */
export const myHoursInputSchema = z
  .object({
    staffId: z.string().uuid().optional(),
    label: z
      .string()
      .trim()
      .max(60)
      .nullable()
      .transform((v) => v || null),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable(),
    blocks: z.array(availabilityBlockSchema).min(1, 'Add the hours you can work.').max(AVAILABILITY_MAX_BLOCKS),
    note: z
      .string()
      .trim()
      .max(300)
      .nullable()
      .optional()
      .transform((v) => v || null),
  })
  .strict()
  .superRefine(checkSchedule);
export type MyHoursInput = z.input<typeof myHoursInputSchema>;

/** PUT /api/staff/:id/availability/from-date: new weekly hours from a day (to a day), replacing what was set for those dates. */
export const replaceHoursInputSchema = z
  .object({
    label: z
      .string()
      .trim()
      .max(60)
      .nullish()
      .transform((v) => v || null),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable(),
    blocks: z.array(availabilityBlockSchema).min(1, 'Add the hours they can work.').max(AVAILABILITY_MAX_BLOCKS),
  })
  .strict()
  .superRefine(checkSchedule);
export type ReplaceHoursInput = z.input<typeof replaceHoursInputSchema>;

// ─── Which schedule applies when ───

type DateRange = { startsOn: string | null; endsOn: string | null };

/** Two schedules' dates overlap (open ends reach forever). */
export const rangesOverlap = (a: DateRange, b: DateRange) =>
  (a.startsOn === null || b.endsOn === null || a.startsOn <= b.endsOn) && (b.startsOn === null || a.endsOn === null || b.startsOn <= a.endsOn);

/** The schedule in effect on a day (YYYY-MM-DD), or undefined. */
export const scheduleOn = <T extends DateRange>(schedules: readonly T[], date: string): T | undefined =>
  schedules.find((s) => (s.startsOn === null || s.startsOn <= date) && (s.endsOn === null || date <= s.endsOn));

/** The day after a YYYY-MM-DD date. */
export function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * How far someone's hours reach from today, for the Staff page badge:
 * - none: no schedule at all;
 * - ongoing: schedules run on with no end;
 * - ends: covered without a gap until lastDay, then nothing (e.g. Fall ends Dec 31, no Winter yet);
 * - ended: nothing covers today; the last one ended on lastDay (or never started: nextStart).
 */
export type HoursCoverage =
  | { state: 'none' }
  | { state: 'ongoing' }
  | { state: 'ends'; lastDay: string }
  | { state: 'gap'; lastDay: string | null; nextStart: string | null };

export function hoursCoverage(schedules: readonly DateRange[], today: string): HoursCoverage {
  if (!schedules.length) return { state: 'none' };
  let cur: DateRange | undefined = scheduleOn(schedules, today);
  if (!cur) {
    const ended = schedules.filter((s) => s.endsOn !== null && s.endsOn < today).map((s) => s.endsOn!);
    const upcoming = schedules.filter((s) => s.startsOn !== null && s.startsOn > today).map((s) => s.startsOn!);
    return { state: 'gap', lastDay: ended.sort().at(-1) ?? null, nextStart: upcoming.sort()[0] ?? null };
  }
  // Follow schedules that start the day after the previous one ends.
  for (let i = 0; i <= schedules.length; i++) {
    if (cur.endsOn === null) return { state: 'ongoing' };
    const next: DateRange | undefined = scheduleOn(schedules, nextDay(cur.endsOn));
    if (!next) return { state: 'ends', lastDay: cur.endsOn };
    cur = next;
  }
  return { state: 'ongoing' };
}

/** Minutes of availability in a week. */
export const availabilityMinutes = (blocks: readonly AvailabilityBlock[]) => blocks.reduce((n, b) => n + toMinutes(b.end) - toMinutes(b.start), 0);

// ─── Time off ───

export const TIME_OFF_KINDS = ['vacation', 'sick', 'personal', 'training', 'other'] as const;
export type TimeOffKind = (typeof TIME_OFF_KINDS)[number];
export const TIME_OFF_LABELS: Record<TimeOffKind, string> = {
  vacation: 'Vacation',
  sick: 'Sick leave',
  personal: 'Personal',
  training: 'Training',
  other: 'Other',
};

const isoDate = z.iso.date();

/** Time blocks one time-off day can have. */
export const TIME_OFF_MAX_BLOCKS = 8;

/**
 * Requested by the therapist (time_off.request), or entered on a profile as waiting for the
 * owner's OK: pending until someone with time_off.approve approves or declines it. Entered on a
 * profile as already approved: approved straight away.
 */
export const TIME_OFF_STATUSES = ['pending', 'approved', 'declined'] as const;
export type TimeOffStatus = (typeof TIME_OFF_STATUSES)[number];
export const TIME_OFF_STATUS_LABELS: Record<TimeOffStatus, string> = { pending: 'Waiting for approval', approved: 'Approved', declined: 'Declined' };

export const timeOffSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(TIME_OFF_KINDS),
  status: z.enum(TIME_OFF_STATUSES),
  /** Who approved or declined it, and when (null while pending). */
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  /** The day it was approved (YYYY-MM-DD): entered by the team, else the day it was approved in the app. Null unless approved. */
  approvedOn: z.string().nullable(),
  /** True when approvedOn was entered by hand, false when it's the day it was approved in the app. */
  approvedOnEntered: z.boolean(),
  /** Inclusive local dates, YYYY-MM-DD. */
  startsOn: z.string(),
  endsOn: z.string(),
  /** Days in the range, both ends included. */
  days: z.number().int(),
  /** Time blocks on a single day ("HH:MM", end up to "24:00"), earliest first; empty = the whole day(s). */
  hours: z.array(z.object({ start: z.string(), end: z.string() })),
  /** The staff member's sessions during it (inside its time blocks) with nothing decided yet; 0 once it's over. Count only. */
  bookedSessions: z.number().int(),
  /** Their sessions during it that somebody else already has, or that moved to another day. Count only; 0 once it's over. */
  coveredSessions: z.number().int(),
  /** Their sessions during it with no cover because the family didn't want it, or cancelled it. Count only; 0 once it's over. */
  declinedSessions: z.number().int(),
  /** The next day during it they still have a session on, where cover is needed first. */
  nextBookedOn: z.string().nullable(),
  /** The day it was asked for (YYYY-MM-DD): entered by the team, else the day it was added. */
  requestedOn: z.string(),
  /** Days between asking (requestedOn) and its first day: under the clinic's notice days is short notice. */
  noticeDays: z.number().int(),
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().nullable(),
});
export type TimeOff = z.infer<typeof timeOffSchema>;

export const timeOffListSchema = z.object({
  /** Newest start first. */
  timeOff: z.array(timeOffSchema),
});
export type TimeOffList = z.infer<typeof timeOffListSchema>;

/** Fields of an entry or request, checked together. */
const timeOffFields = {
  kind: z.enum(TIME_OFF_KINDS),
  startsOn: isoDate,
  endsOn: isoDate,
  /** Part of the day: one or more time blocks, only when it's a single day. Empty = whole day. */
  hours: z.array(z.object({ start: hhmm, end: hhmm })).max(TIME_OFF_MAX_BLOCKS).optional(),
  note: z.string().trim().max(300).nullable().optional(),
};
type TimeOffFields = { startsOn: string; endsOn: string; hours?: { start: string; end: string }[] };
const checkTimeOff = (t: TimeOffFields, ctx: z.RefinementCtx) => {
  if (t.startsOn > t.endsOn) ctx.addIssue({ code: 'custom', message: 'The end date can’t be before the start.', path: ['endsOn'] });
  const hours = [...(t.hours ?? [])].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  if (!hours.length) return;
  if (t.startsOn !== t.endsOn) ctx.addIssue({ code: 'custom', message: 'Times only go with a single day.', path: ['hours'] });
  for (const h of hours)
    if (h.start === '24:00' || toMinutes(h.start) >= toMinutes(h.end)) {
      ctx.addIssue({ code: 'custom', message: 'Each start time must be before its end.', path: ['hours'] });
      return;
    }
  for (let i = 1; i < hours.length; i++)
    if (toMinutes(hours[i]!.start) < toMinutes(hours[i - 1]!.end)) {
      ctx.addIssue({ code: 'custom', message: 'These times overlap.', path: ['hours'] });
      return;
    }
};

/**
 * Create or replace one entry on a profile. The note is optional and short: never put health
 * details in it. `requestedOn`: the day the therapist asked (often by email), not after today;
 * left out = today. `status` only counts when adding: `pending` while the owner hasn't said yes,
 * `approved` (the default) when they already have. Change it later with a decision.
 */
export const timeOffInputSchema = z
  .object({
    ...timeOffFields,
    requestedOn: isoDate.optional(),
    status: z.enum(['pending', 'approved']).optional(),
    /** Approved entries only: the day the owner said yes, not after today or before it was asked for. Null clears it; left out = unchanged. */
    approvedOn: isoDate.nullable().optional(),
  })
  .superRefine(checkTimeOff);
export type TimeOffInput = z.infer<typeof timeOffInputSchema>;

/** Whole days from asking to the first day ("2026-12-01" → "2026-12-15" = 14). */
export const noticeDaysBetween = (requestedOn: string, startsOn: string) =>
  Math.round((Date.parse(`${startsOn}T00:00:00Z`) - Date.parse(`${requestedOn}T00:00:00Z`)) / 86_400_000);

// ─── Time off requests (therapists ask; the scheduling team approves) ───

/** A request as the approvers see it: with whose it is. */
export const timeOffRequestSchema = timeOffSchema.extend({ staff: z.object({ id: z.string().uuid(), name: z.string() }) });
export type TimeOffRequest = z.infer<typeof timeOffRequestSchema>;

export const TIME_OFF_DECIDED_DAYS = 60;
export const timeOffRequestsSchema = z.object({
  /** Waiting, soonest start first. */
  pending: z.array(timeOffRequestSchema),
  /** Approved or declined requests in the last TIME_OFF_DECIDED_DAYS days, newest decision first. */
  decided: z.array(timeOffRequestSchema),
});
export type TimeOffRequests = z.infer<typeof timeOffRequestsSchema>;

export const timeOffSummarySchema = z.object({ pending: z.number().int() });
export type TimeOffSummary = z.infer<typeof timeOffSummarySchema>;

/** Approve, decline, or (`pending`) put an approved or declined entry back to waiting, to undo a mistake. */
export const timeOffDecisionSchema = z.object({ decision: z.enum(['approved', 'declined', 'pending']) });
export type TimeOffDecision = z.infer<typeof timeOffDecisionSchema>;

/** One's own time off (the staff members the account is linked to). */
export const myTimeOffSchema = z.object({
  /** Linked staff: usually one. Empty means the account isn't linked yet. */
  staff: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  timeOff: z.array(timeOffRequestSchema),
});
export type MyTimeOff = z.infer<typeof myTimeOffSchema>;

/** A request: the same fields, plus which linked staff member when an account has more than one. */
export const myTimeOffInputSchema = z
  .object({ staffId: z.string().uuid().optional(), ...timeOffFields })
  .superRefine(checkTimeOff);
export type MyTimeOffInput = z.infer<typeof myTimeOffInputSchema>;

// ─── Header details ───

export const CAREER_START_MIN_YEAR = 1940;
const careerStartSchema = z.object({
  year: z.number().int().min(CAREER_START_MIN_YEAR).max(2100),
  month: z.number().int().min(1).max(12).nullable(),
});

/** Weekly hours goal: 0–80 h in half hours. */
export const WEEK_HOURS_MAX = 80;
const weekHoursSchema = z.number().min(0).max(WEEK_HOURS_MAX).multipleOf(0.5).nullable();

/** Set a staff member's weekly hours goal (its own save on the profile). Null = no limit. */
export const staffWeekHoursUpdateSchema = z
  .object({ minWeekHours: weekHoursSchema, maxWeekHours: weekHoursSchema })
  .refine((d) => d.minWeekHours === null || d.maxWeekHours === null || d.minWeekHours <= d.maxWeekHours, {
    message: 'The minimum can’t be more than the maximum.',
    path: ['minWeekHours'],
  })
  .refine((d) => d.maxWeekHours !== 0, { message: 'The maximum must be more than 0.', path: ['maxWeekHours'] });
export type StaffWeekHoursUpdate = z.infer<typeof staffWeekHoursUpdateSchema>;

/**
 * Where booked hours sit against a therapist's weekly hours goal: null when no goal is set.
 * Inside the range (inclusive) is 'in'; below the minimum 'under'; above the maximum 'over'.
 */
export function weekHoursStatus(hours: number, min: number | null, max: number | null): 'in' | 'under' | 'over' | null {
  if (min === null && max === null) return null;
  if (min !== null && hours < min) return 'under';
  if (max !== null && hours > max) return 'over';
  return 'in';
}

/** "20–30 h", "at least 20 h", "up to 30 h", or null with no goal. */
export function weekHoursLabel(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null) return min === max ? `${min} h` : `${min}–${max} h`;
  if (min !== null) return `at least ${min} h`;
  if (max !== null) return `up to ${max} h`;
  return null;
}

/**
 * Replace the header details (full name, job title…). Career start is a year and optional month (the form can also take
 * years of experience). Last day, booking status and status note are left as they are when omitted.
 */
export const STAFF_FULL_NAME_MAX = 120;

export const staffDetailsUpdateSchema = z
  .object({
    /** Left as it is when omitted. */
    fullName: z
      .string()
      .trim()
      .max(STAFF_FULL_NAME_MAX)
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v ? v.replace(/\s+/g, ' ') : null)),
    jobTitle: z.string().trim().max(80).nullable().transform((v) => (v ? v.replace(/\s+/g, ' ') : null)),
    clinicStartOn: isoDate.nullable(),
    careerStart: careerStartSchema.nullable(),
    lastDay: isoDate.nullable().optional(),
    bookingStatus: z.enum(BOOKING_STATUSES).optional(),
    statusNote: z
      .string()
      .trim()
      .max(STATUS_NOTE_MAX)
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v ? v.replace(/\s+/g, ' ') : null)),
  })
  .refine((d) => !d.lastDay || !d.clinicStartOn || d.clinicStartOn <= d.lastDay, { message: 'The last day can’t be before they joined.', path: ['lastDay'] });
export type StaffDetailsUpdate = z.input<typeof staffDetailsUpdateSchema>;

/** The day they joined the clinic alone, so the assistant can set it without the rest of the profile. null = not set. */
export const staffClinicStartUpdateSchema = z.object({ clinicStartOn: isoDate.nullable() });

/**
 * What saving a last day did on its own, to tell the user: booking moved (from Open to No new
 * clients; for a last day already past, to Not bookable), and for a past last day they were set
 * to inactive (account turned off too). bookingFrom is the status before, or null if unchanged.
 */
export const lastDayEffectsSchema = z.object({
  bookingFrom: z.enum(BOOKING_STATUSES).nullable(),
  setInactive: z.boolean(),
  accountTurnedOff: z.boolean(),
  /** Clients only they have, or with a standing session with them, and nobody to take over yet (0 for someone who can’t plan schedules). */
  clientsToHandOver: z.number().int(),
  /** Others who see them without a standing session (coverage left out): to check by hand. */
  clientsToCheck: z.number().int(),
});
export type LastDayEffects = z.infer<typeof lastDayEffectsSchema>;

/**
 * Whole years since a career start, on `today` (local). A year without a month counts from January.
 * Never negative.
 */
export function yearsOfExperience(start: { year: number; month: number | null }, today: Date): number {
  const months = (today.getFullYear() - start.year) * 12 + (today.getMonth() + 1 - (start.month ?? 1));
  return Math.max(0, Math.floor(months / 12));
}

/** The career start that gives `years` of experience on `today`: that many years back, this month. */
export function careerStartFromYears(years: number, today: Date): { year: number; month: number } {
  return { year: today.getFullYear() - years, month: today.getMonth() + 1 };
}

// ─── Is someone available? (calendars and the session form) ───

/** Only what's needed to place a session: no kind or note. */
export interface AvailabilityTimeOff {
  startsOn: string;
  endsOn: string;
  /** Time blocks on a single day; empty = whole day(s). */
  hours: { start: string; end: string }[];
  status: TimeOffStatus;
  /** The type of leave, where the check needs it: sick leave marks sessions as cancelled by them. */
  kind?: TimeOffKind;
}

/** Minutes [from, to) of the day it covers: the whole day unless it has time blocks. */
export const timeOffMinutes = (t: Pick<AvailabilityTimeOff, 'hours'>): [number, number][] =>
  t.hours.length ? t.hours.map((h): [number, number] => [toMinutes(h.start), toMinutes(h.end)]) : [[0, 24 * 60]];

/** A session in local clinic time: its day, ISO weekday and minutes from midnight (end up to 1440). */
export interface LocalSpan {
  date: string;
  weekday: number;
  startMin: number;
  endMin: number;
}

/** When they work with clients at all: clinic start (first day) and last day, YYYY-MM-DD or null. */
export interface Employment {
  startsOn: string | null;
  lastDay: string | null;
}

/** Before their first day or after their last, or null when the date is inside (or nothing is set). */
export function employmentOn(e: Employment | null | undefined, date: string): 'before_start' | 'after_last_day' | null {
  if (e?.startsOn && date < e.startsOn) return 'before_start';
  if (e?.lastDay && date > e.lastDay) return 'after_last_day';
  return null;
}

export type AvailabilityConflict =
  /** Before their first day (date = first day) or after their last day (date = last day). */
  | { kind: 'not_employed'; when: 'before_start' | 'after_last_day'; date: string }
  /** `marksCancelled`: sick leave, so its sessions are marked as cancelled by them. */
  | { kind: 'time_off'; status: 'approved' | 'pending'; startsOn: string; endsOn: string; hours: { start: string; end: string }[]; marksCancelled?: true }
  | { kind: 'outside_hours'; hours: { start: string; end: string }[] }
  /** Inside their hours, but those hours are at another location. */
  | { kind: 'wrong_location'; locations: string[] };

/** Location names compare trimmed, inner spaces collapsed, ignoring case (as Clockify's free-text field varies). */
export const normLocation = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** A weekday's hours with touching blocks joined (9–12 and 12–5 are 9–5), in minutes. */
export function dayIntervals(blocks: readonly Pick<AvailabilityBlock, 'weekday' | 'start' | 'end'>[], weekday: number): [number, number][] {
  const day = blocks
    .filter((b) => b.weekday === weekday)
    .map((b): [number, number] => [toMinutes(b.start), toMinutes(b.end)])
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of day) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Time off on a day (declined requests don't count), or only what overlaps `minutes` [from, to)
 * when given. Approved wins over pending, then the whole day over part of it.
 */
export function timeOffOn(timeOff: readonly AvailabilityTimeOff[], date: string, minutes?: [number, number]): AvailabilityTimeOff | null {
  const hits = timeOff.filter((t) => {
    if (t.status === 'declined' || t.startsOn > date || date > t.endsOn) return false;
    if (!minutes) return true;
    return timeOffMinutes(t).some(([a, b]) => a < minutes[1] && minutes[0] < b);
  });
  const rank = (t: AvailabilityTimeOff) => (t.status === 'approved' ? 0 : 2) + (t.hours.length ? 1 : 0);
  return [...hits].sort((x, y) => rank(x) - rank(y))[0] ?? null;
}

/** A schedule as the checks need it: its dates and weekly hours (with their location; null = any). */
export interface ScheduleHours {
  startsOn: string | null;
  endsOn: string | null;
  blocks: readonly (Pick<AvailabilityBlock, 'weekday' | 'start' | 'end'> & { location?: string | null })[];
}

/** The hours blocks of the schedule in effect that day that overlap the session. */
function blocksAt(schedules: readonly ScheduleHours[], span: LocalSpan) {
  return (scheduleOn(schedules, span.date)?.blocks ?? []).filter(
    (b) => b.weekday === span.weekday && toMinutes(b.start) < Math.max(span.endMin, span.startMin + 1) && span.startMin < toMinutes(b.end),
  );
}

/** Where they work at this time by their hours (the first located block), or null. */
export function workLocationAt(schedules: readonly ScheduleHours[], span: LocalSpan): string | null {
  return blocksAt(schedules, span).find((b) => b.location)?.location ?? null;
}

/** Checks the clinic can switch off (Settings, Scheduling rules). Left out = on. */
export interface AvailabilityChecks {
  /** The weekly hours. */
  hours: boolean;
  /** Where those hours are. */
  workLocation: boolean;
  /** Time off that isn't approved yet. */
  pendingTimeOff: boolean;
}

/**
 * Why someone can't take a session at this time, or null. Before their first day or after their
 * last first; then time off; then the weekly hours of
 * the schedule in effect that day, but only when there is one with hours (else nothing to check);
 * then, when the session's `location` is known, whether those hours are at that location.
 * `checks`: the ones the clinic switched off are skipped.
 */
export function availabilityConflict(
  schedules: readonly ScheduleHours[],
  timeOff: readonly AvailabilityTimeOff[],
  span: LocalSpan,
  location?: string | null,
  employment?: Employment | null,
  checks?: AvailabilityChecks,
): AvailabilityConflict | null {
  const away = employmentOn(employment, span.date);
  if (away) return { kind: 'not_employed', when: away, date: away === 'before_start' ? employment!.startsOn! : employment!.lastDay! };
  // A session of no length still counts if it starts inside the time off.
  const counted = checks?.pendingTimeOff === false ? timeOff.filter((t) => t.status === 'approved') : timeOff;
  const off = timeOffOn(counted, span.date, [span.startMin, Math.max(span.endMin, span.startMin + 1)]);
  if (off) {
    const { startsOn, endsOn, hours } = off;
    return { kind: 'time_off', status: off.status === 'approved' ? 'approved' : 'pending', startsOn, endsOn, hours, ...(off.kind === 'sick' ? { marksCancelled: true as const } : {}) };
  }
  const blocks = scheduleOn(schedules, span.date)?.blocks ?? [];
  if (!blocks.length) return null;
  const day = dayIntervals(blocks, span.weekday);
  if (day.some(([a, b]) => a <= span.startMin && span.endMin <= b)) {
    if (!location?.trim() || checks?.workLocation === false) return null;
    const here = blocksAt(schedules, span);
    if (here.some((b) => !b.location || normLocation(b.location) === normLocation(location))) return null;
    return { kind: 'wrong_location', locations: [...new Set(here.map((b) => b.location!))] };
  }
  if (checks?.hours === false) return null;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { kind: 'outside_hours', hours: day.map(([a, b]) => ({ start: hhmm(a), end: hhmm(b) })) };
}

/** The session form's check: is the session's staff member available at the new time? */
export const availabilityCheckQuerySchema = z
  .object({
    appointmentId: z.string().uuid(),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    /** The form's location, to check it against where their hours are. */
    location: z.string().trim().max(120).nullish(),
    /** The form's setting (from its service); left out = the session's own. */
    setting: z.enum(WORK_SETTINGS).nullish(),
    /** The form's client (Clockify project); left out = the session's own. */
    projectId: z.string().trim().min(1).max(64).nullish(),
    /** The form's service name (for "keep this therapist"); left out = the session's own. */
    service: z.string().trim().max(200).nullish(),
    /** The form's therapist (our staff id), when it may change them; left out = the session's own. */
    staffId: z.string().uuid().optional(),
  })
  .refine((q) => new Date(q.start) < new Date(q.end), { message: 'end must be after start', path: ['end'] });
export type AvailabilityCheckQuery = z.infer<typeof availabilityCheckQuerySchema>;

/** 'ok': the overlap makes a dyad. Otherwise who said no to one, if anyone. */
const dyadCheckSchema = z.union([z.literal('ok'), z.array(z.enum(DYAD_REFUSALS)).min(1)]).nullable();

/** The session's service is on hold for the client, or the session is after it ended (a warning, never a refusal). */
export const serviceHoldCheckSchema = z
  .union([z.object({ kind: z.literal('service_held'), until: z.string().nullable() }), z.object({ kind: z.literal('service_ended'), endedOn: z.string() })])
  .nullable();

export const availabilityCheckSchema = z.object({
  /** Our staff record for the session, or null when Clockify's user isn't one of ours. */
  staffId: z.string().uuid().nullable(),
  /** Weekly hours are set for them (otherwise only time off is checked). */
  hoursSet: z.boolean(),
  conflict: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('not_employed'), when: z.enum(['before_start', 'after_last_day']), date: z.string() }),
      z.object({
        kind: z.literal('time_off'),
        status: z.enum(['approved', 'pending']),
        startsOn: z.string(),
        endsOn: z.string(),
        hours: z.array(z.object({ start: z.string(), end: z.string() })),
        marksCancelled: z.literal(true).optional(),
      }),
      z.object({ kind: z.literal('outside_hours'), hours: z.array(z.object({ start: z.string(), end: z.string() })) }),
      z.object({ kind: z.literal('wrong_location'), locations: z.array(z.string()) }),
    ])
    .nullable(),
  /** Their other sessions overlapping the new time (count only). */
  booked: z.number().int(),
  /** Another session of theirs at a different location (or the clinic beside in-home) is too close to leave time to travel. */
  travel: travelGapSchema.nullable(),
  /** Those sessions as a dyad with this client: null when nothing overlaps. */
  dyad: dyadCheckSchema,
  /** The session's client has time off at the new time. */
  clientAway: z.boolean(),
  /** The client's service is on hold, or the new time is after it ended. */
  serviceHold: serviceHoldCheckSchema,
  /** The clinic is closed then: the holiday's name (saving the new time is refused). */
  closed: z.string().nullable(),
  /** The new time is outside when the client can come (their availability is set and doesn't cover it). */
  outsideAvailability: z.boolean(),
  /** The session's setting when they don't work in it (their settings are set and it isn't one). */
  wrongSetting: z.enum(WORK_SETTINGS).nullable(),
  /** The therapist doesn't offer the session's service that day (a warning, never a refusal). */
  notOffered: notOfferedSchema.nullable(),
  /** The therapist and client are on the clients-to-avoid list (saving is refused). */
  excluded: z.boolean(),
  /** A male therapist with a female client, and the clinic's gender rule is on (a new pair is refused). */
  genderRule: z.boolean(),
  /** The client keeps their therapist and this isn't them: who they keep. */
  keep: z.array(z.string()).nullable(),
  /** Whose standing session with this client and service it is then (our staff id), or null: suggests who's covered. */
  standingStaffId: z.string().uuid().nullable(),
  /** The time or client is changing for a family that wants notice. */
  notice: z.boolean(),
});
export type AvailabilityCheck = z.infer<typeof availabilityCheckSchema>;

/** Booking form: is this therapist free at each of these times? (One, or every session of a series.) */
export const availabilityCheckManyQuerySchema = z.object({
  staffId: z.string().uuid(),
  /** The form's location, to check it against where their hours are. */
  location: z.string().trim().max(120).nullish(),
  /** The form's client (Clockify project), for "No new clients". */
  projectId: z.string().trim().min(1).max(64).nullish(),
  /** The form's setting (from its service), to check against where they work. */
  setting: z.enum(WORK_SETTINGS).nullish(),
  /** The form's service name, for "keep this therapist". */
  service: z.string().trim().max(200).nullish(),
  sessions: z
    .array(
      z
        .object({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) })
        .refine((q) => new Date(q.start) < new Date(q.end), { message: 'end must be after start', path: ['end'] }),
    )
    .min(1)
    .max(104),
});
export type AvailabilityCheckManyQuery = z.infer<typeof availabilityCheckManyQuerySchema>;

export const availabilityCheckManySchema = z.object({
  /** In the order sent. */
  results: z.array(
    z.object({
      conflict: availabilityCheckSchema.shape.conflict,
      /** A schedule covers this date (false: no hours set, so nothing to check against). */
      hoursSet: z.boolean(),
      /** Sessions they already have that overlap this time (count only). */
      booked: z.number().int(),
      /** Those sessions as a dyad with this client: null when nothing overlaps. */
      dyad: dyadCheckSchema,
      /** The client (projectId sent) has time off then. */
      clientAway: z.boolean(),
      /** The client's service (projectId and service sent) is on hold, or this time is after it ended. */
      serviceHold: serviceHoldCheckSchema,
      /** The therapist doesn't offer the service (sent) on this day. */
      notOffered: notOfferedSchema.nullable(),
      /** The clinic is closed then: the holiday's name (booking is refused). */
      closed: z.string().nullable(),
      /** The client (projectId sent) can't come then (their availability is set and doesn't cover it). */
      outsideAvailability: z.boolean(),
      /** The therapist's time is held for another client's proposed schedule (a warning). */
      onHold: z.boolean(),
      /** Another session of theirs at a different location (or the clinic beside in-home) is too close to travel (null: fine, or not checked). */
      travel: travelGapSchema.nullable(),
      /** Whose standing session with this client and service it is then (our staff id), or null. */
      standingStaffId: z.string().uuid().nullable(),
      /** Where their hours put them at this time, else their primary location (fills the form's Location). */
      workLocation: z.string().nullable(),
    }),
  ),
  /**
   * About the therapist rather than a time: not_bookable (doesn't take sessions); new_client (takes
   * no new clients, and has had no session with this client). Null when neither.
   */
  bookingNote: z.enum(['not_bookable', 'new_client']).nullable(),
  /** The setting sent when they don't work in it, else null. */
  wrongSetting: z.enum(WORK_SETTINGS).nullable(),
  /** The therapist and the client sent are on the clients-to-avoid list (booking is refused). */
  excluded: z.boolean(),
  /** A male therapist with a female client, and the clinic's gender rule is on (a new pair is refused). */
  genderRule: z.boolean(),
  /** The client sent keeps their therapist and this isn't them: who they keep. */
  keep: z.array(z.string()).nullable(),
});
export type AvailabilityCheckMany = z.infer<typeof availabilityCheckManySchema>;
