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

export const timeOffSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(TIME_OFF_KINDS),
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
