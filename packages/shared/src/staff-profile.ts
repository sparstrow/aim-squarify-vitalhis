import { z } from 'zod';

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

export const availabilitySchema = z.object({
  /** By location (nulls first), weekday, start. */
  blocks: z.array(availabilityBlockSchema),
  /** Shown as PRIMARY on the profile; one of the block locations, or null. */
  primaryLocation: z.string().nullable(),
  /** Locations seen on synced sessions in the last year (to offer when adding one), by name. */
  knownLocations: z.array(z.string()),
});
export type Availability = z.infer<typeof availabilitySchema>;

/**
 * Replace all of a staff member's availability. Blocks on the same weekday may not overlap, even
 * at different locations (one person, one place). primaryLocation must be one of the blocks' locations.
 */
export const availabilityUpdateSchema = z
  .object({
    blocks: z.array(availabilityBlockSchema).max(AVAILABILITY_MAX_BLOCKS),
    primaryLocation: z.string().trim().min(1).max(120).nullable(),
  })
  .superRefine((u, ctx) => {
    for (const d of WEEKDAYS) {
      const day = u.blocks.filter((b) => b.weekday === d).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
      for (let i = 1; i < day.length; i++) {
        if (toMinutes(day[i]!.start) < toMinutes(day[i - 1]!.end)) {
          ctx.addIssue({ code: 'custom', message: `Hours overlap on ${WEEKDAY_LABELS[d]}.`, path: ['blocks'] });
          break;
        }
      }
    }
    if (u.primaryLocation !== null && !u.blocks.some((b) => b.location === u.primaryLocation)) {
      ctx.addIssue({ code: 'custom', message: 'The primary location needs hours.', path: ['primaryLocation'] });
    }
  });
export type AvailabilityUpdate = z.infer<typeof availabilityUpdateSchema>;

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

/**
 * Entered on a profile (staff.edit): approved straight away. Requested by the therapist
 * (time_off.request): pending until someone with time_off.approve approves or declines it.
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
  /** Inclusive local dates, YYYY-MM-DD. */
  startsOn: z.string(),
  endsOn: z.string(),
  /** Days in the range, both ends included. */
  days: z.number().int(),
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

/** Create or replace one entry. The note is optional and short: never put health details in it. */
export const timeOffInputSchema = z
  .object({
    kind: z.enum(TIME_OFF_KINDS),
    startsOn: isoDate,
    endsOn: isoDate,
    note: z.string().trim().max(300).nullable().optional(),
  })
  .refine((t) => t.startsOn <= t.endsOn, { message: 'The end date can’t be before the start.', path: ['endsOn'] });
export type TimeOffInput = z.infer<typeof timeOffInputSchema>;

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

export const timeOffDecisionSchema = z.object({ decision: z.enum(['approved', 'declined']) });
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
  .object({
    staffId: z.string().uuid().optional(),
    kind: z.enum(TIME_OFF_KINDS),
    startsOn: isoDate,
    endsOn: isoDate,
    note: z.string().trim().max(300).nullable().optional(),
  })
  .refine((t) => t.startsOn <= t.endsOn, { message: 'The end date can’t be before the start.', path: ['endsOn'] });
export type MyTimeOffInput = z.infer<typeof myTimeOffInputSchema>;

// ─── Header details ───

export const CAREER_START_MIN_YEAR = 1940;
const careerStartSchema = z.object({
  year: z.number().int().min(CAREER_START_MIN_YEAR).max(2100),
  month: z.number().int().min(1).max(12).nullable(),
});

/** Replace the header details. Career start is a year and optional month (the form can also take years of experience). */
export const staffDetailsUpdateSchema = z.object({
  jobTitle: z.string().trim().max(80).nullable().transform((v) => (v ? v.replace(/\s+/g, ' ') : null)),
  clinicStartOn: isoDate.nullable(),
  careerStart: careerStartSchema.nullable(),
});
export type StaffDetailsUpdate = z.input<typeof staffDetailsUpdateSchema>;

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
  status: TimeOffStatus;
}

/** A session in local clinic time: its day, ISO weekday and minutes from midnight (end up to 1440). */
export interface LocalSpan {
  date: string;
  weekday: number;
  startMin: number;
  endMin: number;
}

export type AvailabilityConflict =
  | { kind: 'time_off'; status: 'approved' | 'pending'; startsOn: string; endsOn: string }
  | { kind: 'outside_hours'; hours: { start: string; end: string }[] };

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

/** Time off covering a day (declined requests don't count); approved wins over pending. */
export function timeOffOn(timeOff: readonly AvailabilityTimeOff[], date: string): AvailabilityTimeOff | null {
  const hits = timeOff.filter((t) => t.status !== 'declined' && t.startsOn <= date && date <= t.endsOn);
  return hits.find((t) => t.status === 'approved') ?? hits[0] ?? null;
}

/**
 * Why someone can't take a session at this time, or null. Time off first; then their weekly hours,
 * but only when they have any (no hours set means nothing to check).
 */
export function availabilityConflict(
  blocks: readonly Pick<AvailabilityBlock, 'weekday' | 'start' | 'end'>[],
  timeOff: readonly AvailabilityTimeOff[],
  span: LocalSpan,
): AvailabilityConflict | null {
  const off = timeOffOn(timeOff, span.date);
  if (off) return { kind: 'time_off', status: off.status === 'approved' ? 'approved' : 'pending', startsOn: off.startsOn, endsOn: off.endsOn };
  if (!blocks.length) return null;
  const day = dayIntervals(blocks, span.weekday);
  if (day.some(([a, b]) => a <= span.startMin && span.endMin <= b)) return null;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return { kind: 'outside_hours', hours: day.map(([a, b]) => ({ start: hhmm(a), end: hhmm(b) })) };
}

/** The session form's check: is the session's staff member available at the new time? */
export const availabilityCheckQuerySchema = z
  .object({ appointmentId: z.string().uuid(), start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) })
  .refine((q) => new Date(q.start) < new Date(q.end), { message: 'end must be after start', path: ['end'] });
export type AvailabilityCheckQuery = z.infer<typeof availabilityCheckQuerySchema>;

export const availabilityCheckSchema = z.object({
  /** Our staff record for the session, or null when Clockify's user isn't one of ours. */
  staffId: z.string().uuid().nullable(),
  /** Weekly hours are set for them (otherwise only time off is checked). */
  hoursSet: z.boolean(),
  conflict: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('time_off'), status: z.enum(['approved', 'pending']), startsOn: z.string(), endsOn: z.string() }),
      z.object({ kind: z.literal('outside_hours'), hours: z.array(z.object({ start: z.string(), end: z.string() })) }),
    ])
    .nullable(),
});
export type AvailabilityCheck = z.infer<typeof availabilityCheckSchema>;
