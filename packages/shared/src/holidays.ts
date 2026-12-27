import { z } from 'zod';

/**
 * Holidays: days, or part of a day, the clinic is closed (Settings → Holidays). For the whole clinic
 * (in-home and online sessions included) or one location. Not PHI.
 *
 * Recurring sessions in a closed time go on the schedule with the holiday status and tag, not billed.
 * Nothing else is booked there: booking, moving and publishing are refused, copied drafts skip it, the
 * Slot Finder leaves the day out and the calendar shows it. Sessions booked before
 * the holiday was added stay until someone marks them. `closedAt` is the one rule for all of these.
 */
export const HOLIDAYS_MAX = 300;
export const HOLIDAY_NAME_MAX = 80;

/** "HH:MM" on a 15-minute step, or 24:00 for "to the end of the day". */
const time = z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use HH:MM on a 15-minute step.');

export const holidaySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The day (YYYY-MM-DD); for a yearly one, the first. */
  date: z.string(),
  repeatsYearly: z.boolean(),
  /** Null = the whole clinic. */
  locationId: z.uuid().nullable(),
  /** Closed from and to; both null = all day. */
  start: z.string().nullable(),
  end: z.string().nullable(),
  /** Its next day from today on (clinic time), or null when it's over. */
  next: z.string().nullable(),
  /** Sessions still booked in the closed time on `next`, cancelled ones left out. */
  booked: z.number().int(),
});
export type Holiday = z.infer<typeof holidaySchema>;

export const holidayInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Required.').max(HOLIDAY_NAME_MAX),
    date: z.iso.date(),
    repeatsYearly: z.boolean(),
    locationId: z.uuid().nullable(),
    start: time.nullable(),
    end: time.nullable(),
  })
  .strict()
  .refine((h) => (h.start === null) === (h.end === null), { message: 'Set both times, or neither for the whole day.', path: ['end'] })
  .refine((h) => h.start === null || h.end === null || h.start < h.end, { message: 'The end must be after the start.', path: ['end'] });
export type HolidayInput = z.infer<typeof holidayInputSchema>;

export const holidayListSchema = z.object({
  /** By next day, then the ones that are over (latest first). */
  holidays: z.array(holidaySchema),
  /** To pick from and to show names. */
  locations: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /** The Session Status that marks a session as a holiday, or null when Clockify doesn't offer it. */
  holidayStatus: z.string().nullable(),
  /** Why `holidayStatus` is null: the server has no (known) status field, Clockify couldn't be read, or no choice has that name. */
  holidayStatusProblem: z.enum(['not_set_up', 'unreadable', 'no_match']).nullable(),
});
export type HolidayList = z.infer<typeof holidayListSchema>;

/** GET /api/holidays/:id/sessions: what's still booked on its next day, to mark them (appointments.edit). */
export const HOLIDAY_SESSIONS_MAX = 500;
export const holidaySessionsSchema = z.object({ date: z.string().nullable(), ids: z.array(z.uuid()).max(HOLIDAY_SESSIONS_MAX) });
export type HolidaySessions = z.infer<typeof holidaySessionsSchema>;

/** One closed day (or part of it), as the calendar and the checks use it. */
export const closedDaySchema = z.object({
  date: z.string(),
  name: z.string(),
  /** Null = the whole clinic; else the location's "Location" value in Clockify, as sessions carry it. */
  location: z.string().nullable(),
  locationName: z.string().nullable(),
  start: z.string().nullable(),
  end: z.string().nullable(),
});
export type ClosedDay = z.infer<typeof closedDaySchema>;

/** Is this day one of the holiday's? A yearly Feb 29 only happens in leap years. */
export const holidayFallsOn = (h: { date: string; repeatsYearly: boolean }, date: string) =>
  h.date === date || (h.repeatsYearly && date > h.date && date.slice(5) === h.date.slice(5));

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const place = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The closure a clinic-local time overlaps, or undefined. A location's closure only covers sessions at
 * that location; the clinic's covers every session, with or without one.
 */
export function closedAt(
  closed: readonly ClosedDay[],
  span: { date: string; startMin: number; endMin: number },
  location: string | null | undefined,
): ClosedDay | undefined {
  return closed.find(
    (c) =>
      c.date === span.date &&
      (c.location === null || place(c.location) === place(location)) &&
      (c.start === null || c.end === null || (minutes(c.start) < span.endMin && span.startMin < minutes(c.end))),
  );
}
