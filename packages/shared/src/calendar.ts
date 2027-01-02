import { z } from 'zod';
import { SERIES_KINDS } from './appointments.ts';
import { CARE_STATUSES } from './clients.ts';
import { sessionTypeFields } from './session-type.ts';
import { timeOffFields } from './time-off-sessions.ts';
import { closedDaySchema } from './holidays.ts';
import { SESSION_STATUS_KINDS } from './name-rules.ts';
import { clientAwaySchema } from './schedule.ts';
import { WORK_SETTINGS } from './staff.ts';

/**
 * Calendar: synced sessions laid out in time. Three screens read one endpoint:
 * - schedule: Day / Week / Month / Agenda,
 * - staff:    a week matrix (rows = staff, columns = days) and a day view (columns = staff),
 * - clients:  the same week matrix with rows = clients.
 * This endpoint only reads. Clicking a session opens the appointment details pane; moving, resizing or
 * duplicating one on the calendar fills in the same forms, which save through the appointment routes.
 *
 * The query is a POST body like the appointments list. Dates, the screen and optionally a staff id
 * (staff profile) go in it, never a client id; filtering by client happens in the browser.
 */

/** client_profile: a range filtered to one client in the browser (the client id never goes to the API here). */
export const CALENDAR_VIEWS = ['schedule', 'staff', 'clients', 'profile', 'client_profile'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** Six weeks plus a day: enough for a month grid. */
export const CALENDAR_MAX_DAYS = 43;
/** More sessions than this in one range and the response is cut (`truncated`). */
export const CALENDAR_SESSION_LIMIT = 5000;

export const calendarQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
    /** Which screen is asking: recorded in the audit event only. */
    view: z.enum(CALENDAR_VIEWS),
    /** Only this staff member's sessions (the Schedule tab of a staff profile). A staff id isn't PHI. */
    staffId: z.string().uuid().optional(),
  })
  .refine((q) => new Date(q.from) < new Date(q.to), { message: 'from must be before to', path: ['to'] })
  .refine((q) => new Date(q.to).getTime() - new Date(q.from).getTime() <= CALENDAR_MAX_DAYS * 86_400_000, {
    message: `range is limited to ${CALENDAR_MAX_DAYS} days`,
    path: ['to'],
  });
export type CalendarQuery = z.input<typeof calendarQuerySchema>;

export const calendarSessionSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string(),
  /** Null while a Clockify timer is still running. */
  endAt: z.string().nullable(),
  /** Our client record (the Clockify project), when there is one. */
  clientId: z.string().uuid().nullable(),
  clientName: z.string().nullable(),
  serviceName: z.string().nullable(),
  /** The service's discipline (ABA, Speech, OT, ...): colours the session. */
  disciplineId: z.string().uuid().nullable(),
  /** Our staff record (the Clockify user), when there is one. */
  staffId: z.string().uuid().nullable(),
  staffName: z.string().nullable(),
  location: z.string().nullable(),
  room: z.string().nullable(),
  /** What to show (`shownStatus`), without "(Billable)" words for people without billing.status. Null: not known. */
  status: z.object({ label: z.string(), kind: z.enum(SESSION_STATUS_KINDS) }).nullable(),
  /** Clinic, In-home, Online, Community or School, from the service (null = not known). */
  setting: z.enum(WORK_SETTINGS).nullable(),
  /** The therapist and client are on the clients-to-avoid list (shown to those who may see it). */
  excluded: z.boolean().optional(),
  /** The gender rule keeps the therapist and client apart (shown to those who may see both lists). */
  genderRule: z.boolean().optional(),
  /** Part of a standing session or a booked series: the repeat symbol (left out when it isn't). */
  recurring: z.enum(SERIES_KINDS).optional(),
  /** Standing, One-time or Coverage, and who is covered (left out when not set). */
  type: sessionTypeFields.type,
  coveringFor: sessionTypeFields.coveringFor,
  /** Marked as the therapist's time off, and what was decided; or booked in such a session's place. */
  ...timeOffFields,
  /** Locked in Clockify (approved, or in a locked period): can't be moved, edited or deleted. Left out when it isn't. */
  locked: z.literal(true).optional(),
  /** Set in the browser only, while a move, resize or copy waits to be saved: `new` is where it would go, `was` where it still is. */
  unsaved: z.enum(['new', 'was']).optional(),
  /** Set in the browser only: a draft session (scheduling assistant), not in Clockify yet. */
  draft: z.boolean().optional(),
  /** Draft and recurring sessions: why it needs a look, as text (set in the browser). */
  warnings: z.array(z.string()).optional(),
  /** Set in the browser only: one more line on the card, such as a recurring session's From and Until. */
  note: z.string().optional(),
});
export type CalendarSession = z.infer<typeof calendarSessionSchema>;

/** Row for the staff view: active staff, plus anyone with a session in the range. */
export const calendarStaffSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  active: z.boolean(),
  /** Weekly hours goal (min and max hours a week); either may be null. */
  minWeekHours: z.number().nullable(),
  maxWeekHours: z.number().nullable(),
});
export type CalendarStaff = z.infer<typeof calendarStaffSchema>;

/** Row for the client view: clients in care (active or on hold), plus anyone with a session in the range. */
export const calendarClientSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  careStatus: z.enum(CARE_STATUSES),
  /** The client's Clockify project id, to fill in the booking form. */
  projectId: z.string(),
  /** Their last day of service (YYYY-MM-DD): the days after it show "Left". */
  lastDay: z.string().nullable(),
});
export type CalendarClient = z.infer<typeof calendarClientSchema>;

export const calendarResponseSchema = z.object({
  /** By start time. */
  sessions: z.array(calendarSessionSchema),
  /** By name. Staff-role accounts get only the staff they are linked to. */
  staff: z.array(calendarStaffSchema),
  /** By name. Staff-role accounts get only clients in their own sessions in the range. */
  clients: z.array(calendarClientSchema),
  /** By name, for colours and the legend. */
  disciplines: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** More than CALENDAR_SESSION_LIMIT sessions: the rest were left out. */
  truncated: z.boolean(),
  /**
   * Weekly hours of the staff in `staff`, per dated schedule, to mark (red) when they can't work.
   * Staff with no hours set have none here, and nothing is marked for them.
   */
  availability: z.array(
    z.object({
      staffId: z.string().uuid(),
      /** The schedule's dates (null = open). A day no schedule covers isn't marked. */
      startsOn: z.string().nullable(),
      endsOn: z.string().nullable(),
      /** location: where those hours are (null = any location). */
      blocks: z.array(z.object({ weekday: z.number().int(), start: z.string(), end: z.string(), location: z.string().nullable() })),
    }),
  ),
  /** Time off of the clients shown, in the range (dates and times only, no reason): "Away" in the Client view. */
  clientAway: z.array(clientAwaySchema),
  /** Days in the range the clinic or a location is closed (Settings → Holidays), by date. */
  closed: z.array(closedDaySchema),
  /** First and last day (YYYY-MM-DD) of the people shown who have either set: days outside are marked. */
  employment: z.array(z.object({ staffId: z.string().uuid(), startsOn: z.string().nullable(), lastDay: z.string().nullable() })),
  /** Settings the people shown work in, for those who have any set: a session in another gets the red outline. */
  workSettings: z.array(z.object({ staffId: z.string().uuid(), settings: z.array(z.enum(WORK_SETTINGS)) })),
  /** Their time off overlapping the range, pending or approved. No kind or note: only that they're away. */
  timeOff: z.array(
    z.object({
      staffId: z.string().uuid(),
      startsOn: z.string(),
      endsOn: z.string(),
      /** Time blocks on a single day ("HH:MM"); empty = whole day(s). */
      hours: z.array(z.object({ start: z.string(), end: z.string() })),
      status: z.enum(['pending', 'approved']),
    }),
  ),
  /** Present when the account sees only its own sessions: how many Clockify staff it is linked to. */
  own: z.object({ linkedStaff: z.number().int() }).optional(),
});
export type CalendarResponse = z.infer<typeof calendarResponseSchema>;

/** GET /api/calendar/filter-values: what the calendar's Filter lists whatever the dates. No client or staff names. */
export const calendarFilterValuesSchema = z.object({
  location: z.array(z.string()),
  room: z.array(z.string()),
  service: z.array(z.string()),
  status: z.array(z.object({ label: z.string(), kind: z.enum(SESSION_STATUS_KINDS) })),
});
export type CalendarFilterValues = z.infer<typeof calendarFilterValuesSchema>;
