import type { ClinicSettings } from './clinic-settings.ts';
import { z } from 'zod';
import { notOfferedSchema, serviceDatesSchema } from './offered-services.ts';
import { agreedAssistantSchema } from './assistant.ts';
import { agreedServiceLocationsSchema, otherLocationWarningSchema } from './service-locations.ts';
import { BOOKING_STATUSES, WORK_SETTINGS } from './staff.ts';
import { availabilityCheckSchema, WEEKDAY_LABELS, type HoursOutside, type HoursPreview, type Weekday } from './staff-profile.ts';
import { DYAD_REFUSALS } from './dyad.ts';
import { clientSupervisionSchema } from './supervision.ts';
import { travelGapSchema } from './travel.ts';
import { isOnWeek, mondayOfWeek, nextRepeat, perWeeks, repeatWeeksSchema, type RepeatWeeks } from './repeat.ts';

/**
 * Scheduling assistant, step 2: each client's agreed schedule (weekly goal per discipline), as settled
 * with the family when they start. Stored here only, never in Clockify. PHI (ties a client to
 * services and amounts), so every read and write is audited and needs `schedule.plan`.
 *
 * A goal is an amount per week in hours or in sessions, plus (optionally) the agreed session length:
 * "6 h a week in 2 h sessions" or "2 sessions a week of 45 min". Goals have dates so a renewal can
 * change one without losing the old; one client's goals for a discipline never overlap in dates.
 *
 * The family agrees one amount for the discipline and has it at the clinic, at home or online as it suits:
 * the split is whatever the recurring sessions are. A service with no discipline has a goal of its own.
 * Supervision isn't part of it (supervision.ts).
 */

export const GOAL_UNITS = ['hours', 'sessions'] as const;
export type GoalUnit = (typeof GOAL_UNITS)[number];
export const GOAL_NOTE_MAX = 200;
/** How long a planned session can be, typed in hours and minutes: weekly goals, recurring and draft sessions. */
const plannedMinutes = z.number().int().min(5, 'At least 5 minutes').max(720, 'At most 12 hours').multipleOf(5, 'Use whole 5 minutes');

const isoDate = z.iso.date();

export const clientGoalSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().uuid(),
  /** What it's for: a discipline, or one service that has none. Exactly one is set. */
  disciplineId: z.string().uuid().nullable(),
  serviceId: z.string().uuid().nullable(),
  /** The discipline's or the service's name. */
  name: z.string(),
  /** The services whose sessions count: the discipline's own, without supervision, the assistant's, fees and one-offs such as assessments. */
  services: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  unit: z.enum(GOAL_UNITS),
  /** Hours (in quarter hours) or sessions, for `everyWeeks` weeks. */
  amount: z.number(),
  /** The amount is for one week, or for 2 (periods run from the week it starts in). */
  everyWeeks: repeatWeeksSchema,
  /** Agreed length of each session; null = flexible. */
  sessionMinutes: z.number().int().nullable(),
  /** Inclusive dates; endsOn null = ongoing. */
  startsOn: isoDate,
  endsOn: isoDate.nullable(),
  note: z.string().nullable(),
});
export type ClientGoal = z.infer<typeof clientGoalSchema>;
/** `otherWeek`: for a goal that is for 2 weeks, the lengths of the sessions in the other week of the period that count towards it (booked, drafted or still to be made). */
export const weekGoalSchema = clientGoalSchema.extend({ otherWeek: z.array(z.number().int()).optional() });
export type WeekGoal = z.infer<typeof weekGoalSchema>;

export const clientGoalInputSchema = z
  .object({
    /** One of the two: a service only when it has no discipline. */
    disciplineId: z.string().uuid().nullable().default(null),
    serviceId: z.string().uuid().nullable().default(null),
    unit: z.enum(GOAL_UNITS),
    amount: z.number().positive(),
    everyWeeks: repeatWeeksSchema.default(1),
    sessionMinutes: plannedMinutes.nullable(),
    startsOn: isoDate,
    endsOn: isoDate.nullable(),
    note: z
      .string()
      .trim()
      .max(GOAL_NOTE_MAX)
      .nullable()
      .transform((v) => (v ? v : null)),
  })
  .refine((g) => (g.unit === 'hours' ? g.amount <= 80 && Number.isInteger(g.amount * 4) : g.amount <= 40 && Number.isInteger(g.amount)), {
    message: 'Hours go in quarter hours up to 80; sessions are whole numbers up to 40',
    path: ['amount'],
  })
  .refine((g) => !g.endsOn || g.endsOn >= g.startsOn, { message: 'The end date is before the start date', path: ['endsOn'] })
  .refine((g) => (g.disciplineId === null) !== (g.serviceId === null), { message: 'Pick a discipline, or a service that has none', path: ['disciplineId'] });
export type ClientGoalInput = z.input<typeof clientGoalInputSchema>;

// ─── Standing weekly sessions (step 3): how the agreement is normally booked ───

/** "HH:MM", 24-hour, on 5-minute steps (clinic-local time). */
const startTime = z.string().regex(/^([01]\d|2[0-3]):[0-5][05]$/, 'Use HH:MM on a 5-minute step.');
const hhmmMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const placeText = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .transform((v) => (v ? v : null));

// ─── Client time off: days, or part of one day, a client is away ───

export const CLIENT_AWAY_REASONS = ['vacation', 'sick', 'school', 'other'] as const;
export type ClientAwayReason = (typeof CLIENT_AWAY_REASONS)[number];
export const CLIENT_AWAY_REASON_LABELS: Record<ClientAwayReason, string> = {
  vacation: 'Vacation',
  sick: 'Sick',
  school: 'School / activity',
  other: 'Other',
};
export const CLIENT_TIME_OFF_NOTE_MAX = 200;

/** "HH:MM" on a 15-minute step, or 24:00 for "to the end of the day". */
const awayTime = z.string().regex(/^(([01]\d|2[0-3]):(00|15|30|45)|24:00)$/, 'Use HH:MM on a 15-minute step.');

export const clientTimeOffSchema = z.object({
  id: z.string().uuid(),
  /** Inclusive dates. */
  startsOn: isoDate,
  endsOn: isoDate,
  /** Part of the day (one day only); both null = the whole day(s). */
  start: z.string().nullable(),
  end: z.string().nullable(),
  reason: z.enum(CLIENT_AWAY_REASONS),
  note: z.string().nullable(),
});
export type ClientTimeOff = z.infer<typeof clientTimeOffSchema>;

export const clientTimeOffInputSchema = z
  .object({
    startsOn: isoDate,
    endsOn: isoDate,
    start: awayTime.nullish().transform((v) => v ?? null),
    end: awayTime.nullish().transform((v) => v ?? null),
    reason: z.enum(CLIENT_AWAY_REASONS),
    note: z
      .string()
      .trim()
      .max(CLIENT_TIME_OFF_NOTE_MAX)
      .nullish()
      .transform((v) => (v ? v : null)),
  })
  .refine((t) => t.startsOn <= t.endsOn, { message: 'The last day can’t be before the first', path: ['endsOn'] })
  .refine((t) => (t.start === null) === (t.end === null), { message: 'Set both times, or neither for the whole day', path: ['end'] })
  .refine((t) => t.start === null || t.startsOn === t.endsOn, { message: 'Times only go with a single day', path: ['start'] })
  .refine((t) => t.start === null || t.end === null || t.start < t.end, { message: 'The end must be after the start', path: ['end'] });
export type ClientTimeOffInput = z.input<typeof clientTimeOffInputSchema>;

/**
 * POST /api/clients/:id/time-off/preview: what time off does to the client's booked sessions, before it's
 * saved. `to`: the days as they will be, null when it's removed. `timeOffId`: the entry being changed.
 */
export const clientOffPreviewSchema = z
  .object({
    timeOffId: z.string().uuid().optional(),
    to: z.object({ startsOn: isoDate, endsOn: isoDate, start: awayTime.nullable(), end: awayTime.nullable() }).refine((t) => t.endsOn >= t.startsOn).nullable(),
  })
  .strict();
const clientOffSessionSchema = z.object({ id: z.string().uuid(), startAt: z.string(), endAt: z.string(), serviceName: z.string().nullable(), staffName: z.string().nullable() });
export type ClientOffSession = z.infer<typeof clientOffSessionSchema>;
export const clientOffPlanSchema = z.object({
  /** Booked then, with enough notice to cancel at no charge, and with less than that. */
  onTime: z.array(clientOffSessionSchema),
  late: z.array(clientOffSessionSchema),
  /** Cancelled by the client then, though they won't be away any more. */
  restore: z.array(clientOffSessionSchema),
  /** Sessions in drafts not published yet. */
  drafts: z.number().int(),
  noticeHours: z.number().int(),
  /** The Session Statuses they get: enough notice, less, and back to normal. */
  statuses: z.object({ onTime: z.string(), late: z.string(), normal: z.string() }),
});
export type ClientOffPlan = z.infer<typeof clientOffPlanSchema>;

/** Away dates without the reason or note: what everyone who sees sessions gets (the calendar's "Away"). */
export const clientAwaySchema = z.object({ clientId: z.string().uuid(), startsOn: isoDate, endsOn: isoDate, start: z.string().nullable(), end: z.string().nullable() });
export type ClientAway = z.infer<typeof clientAwaySchema>;

/**
 * The time off that covers a clinic-local date and time span (minutes from midnight), or undefined.
 * A whole-day entry covers every minute of its days; a part-day one only overlapping times.
 */
export function clientAwayAt<T extends Pick<ClientTimeOff, 'startsOn' | 'endsOn' | 'start' | 'end'>>(entries: readonly T[], date: string, startMin: number, endMin: number): T | undefined {
  return entries.find((t) => {
    if (date < t.startsOn || date > t.endsOn) return false;
    if (t.start === null || t.end === null) return true;
    return hhmmMinutes(t.start) < endMin && startMin < hhmmMinutes(t.end);
  });
}

/** Does any time off touch one of these dates (whole or part day)? */
export const clientAwayOnAny = (entries: readonly Pick<ClientTimeOff, 'startsOn' | 'endsOn'>[], dates: readonly string[]) =>
  entries.some((t) => dates.some((d) => d >= t.startsOn && d <= t.endsOn));

// ─── When the client can come, and preferred therapists (scheduling plan step 11a) ───

/** "HH:MM" on a 15-minute step, or 24:00 for the end of the day. */
const windowTime = awayTime;

export const clientAvailabilitySchema = z.object({
  id: z.string().uuid(),
  /** ISO weekday, 1 = Monday. */
  weekday: z.number().int().min(1).max(7),
  start: z.string(),
  end: z.string(),
  /** Where the family wants sessions in this window (Clinic, In-home…); null = any. */
  setting: z.enum(WORK_SETTINGS).nullable(),
  /** For clinic: which location. */
  location: z.string().nullable(),
  /** Optional dates ("until school ends"); null = no limit. */
  startsOn: isoDate.nullable(),
  endsOn: isoDate.nullable(),
});
export type ClientAvailability = z.infer<typeof clientAvailabilitySchema>;

export const clientAvailabilityInputSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    start: windowTime,
    end: windowTime,
    setting: z.enum(WORK_SETTINGS).nullish().transform((v) => v ?? null),
    location: placeText.optional().transform((v) => v ?? null),
    startsOn: isoDate.nullish().transform((v) => v ?? null),
    endsOn: isoDate.nullish().transform((v) => v ?? null),
  })
  .refine((w) => w.start < w.end, { message: 'The end must be after the start', path: ['end'] })
  .refine((w) => !w.startsOn || !w.endsOn || w.startsOn <= w.endsOn, { message: 'The last day can’t be before the first', path: ['endsOn'] });
export type ClientAvailabilityInput = z.input<typeof clientAvailabilityInputSchema>;

export const CLIENT_AVAILABILITY_MAX = 200;
const windowDates = z.object({ startsOn: isoDate.nullable(), endsOn: isoDate.nullable() }).strict();

/** Where a client can come, as one key: the same setting and location. */
export const clientPlaceKey = (w: { setting: string | null; location: string | null }) => `${w.setting ?? ''}|${w.location?.trim().toLowerCase() ?? ''}`;

/**
 * PUT /api/clients/:id/availability/schedule (schedule.plan): one schedule, meaning all the times that
 * share the same dates, saved as a whole. `replaces`: the dates it had until now (null = a new one).
 * No windows = delete it. Times at two places may overlap (either is fine for the family), not at one.
 */
export const clientAvailabilityScheduleInputSchema = z
  .object({
    replaces: windowDates.nullable(),
    startsOn: isoDate.nullable(),
    endsOn: isoDate.nullable(),
    windows: z
      .array(
        z
          .object({
            weekday: z.number().int().min(1).max(7),
            start: windowTime,
            end: windowTime,
            setting: z.enum(WORK_SETTINGS).nullable(),
            location: placeText.optional().transform((v) => v ?? null),
          })
          .strict(),
      )
      .max(CLIENT_AVAILABILITY_MAX),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.startsOn && s.endsOn && s.startsOn > s.endsOn) ctx.addIssue({ code: 'custom', message: 'The end date can’t be before the start.', path: ['endsOn'] });
    if (s.windows.some((w) => w.start >= w.end)) ctx.addIssue({ code: 'custom', message: 'Each start must be before its end.', path: ['windows'] });
    const sorted = [...s.windows].sort((a, b) => a.weekday - b.weekday || clientPlaceKey(a).localeCompare(clientPlaceKey(b)) || a.start.localeCompare(b.start));
    const clash = sorted.find((w, i) => i > 0 && sorted[i - 1]!.weekday === w.weekday && clientPlaceKey(sorted[i - 1]!) === clientPlaceKey(w) && w.start < sorted[i - 1]!.end);
    if (clash) ctx.addIssue({ code: 'custom', message: `Times overlap on ${WEEKDAY_LABELS[clash.weekday as Weekday]}.`, path: ['windows'] });
  });
export type ClientAvailabilityScheduleInput = z.input<typeof clientAvailabilityScheduleInputSchema>;

/** The same with ?preview=true: nothing saved, only the sessions ahead that fitted before and won't after. */
export type ClientAvailabilityPreview = HoursOutside & {
  sessions: (Omit<HoursPreview['sessions'][number], 'client' | 'problem'> & { staff: string | null })[];
};

export const PREFERRED_NOTE_MAX = 200;
export const clientPreferredStaffSchema = z.object({ staffId: z.string().uuid(), note: z.string().nullable() });
export type ClientPreferredStaff = z.infer<typeof clientPreferredStaffSchema>;
export const clientPreferredStaffInputSchema = z.object({
  staffId: z.string().uuid(),
  note: z
    .string()
    .trim()
    .max(PREFERRED_NOTE_MAX)
    .nullish()
    .transform((v) => (v ? v : null)),
});
export type ClientPreferredStaffInput = z.input<typeof clientPreferredStaffInputSchema>;

/**
 * A client's therapists for one service. `keep` off = preferred (they come first in lists); on = the
 * client keeps this therapist for the service, so nobody else should cover it (a warning, never a block).
 */
export const clientServiceStaffSchema = z.object({
  serviceId: z.string().uuid(),
  staffId: z.string().uuid(),
  staffName: z.string(),
  keep: z.boolean(),
  note: z.string().nullable(),
  /** From when until when (inclusive), set by switching the client to someone else; null = no limit. */
  startsOn: isoDate.nullable(),
  endsOn: isoDate.nullable(),
});
export type ClientServiceStaff = z.infer<typeof clientServiceStaffSchema>;
export const CLIENT_SERVICE_STAFF_MAX = 100;
/** PUT /api/clients/:id/service-staff (schedule.plan): the whole set of rows, replacing what is saved. */
export const clientServiceStaffInputSchema = z
  .object({
    rows: z
      .array(
        z.object({
          serviceId: z.string().uuid(),
          staffId: z.string().uuid(),
          keep: z.boolean(),
          note: z
            .string()
            .trim()
            .max(PREFERRED_NOTE_MAX)
            .nullish()
            .transform((v) => (v ? v : null)),
        }),
      )
      .max(CLIENT_SERVICE_STAFF_MAX)
      .refine((rows) => new Set(rows.map((r) => `${r.serviceId}|${r.staffId}`)).size === rows.length, 'Each therapist once for a service.'),
  })
  .strict();
export type ClientServiceStaffInput = z.input<typeof clientServiceStaffInputSchema>;

/**
 * Is a clinic-local span inside the client's availability? null when no window is in effect that day
 * (none set, or all outside their dates): nothing to check. Otherwise true when one window of that
 * weekday covers the whole span.
 */
export function clientAvailableAt(
  windows: readonly Pick<ClientAvailability, 'weekday' | 'start' | 'end' | 'startsOn' | 'endsOn'>[],
  date: string,
  weekday: number,
  startMin: number,
  endMin: number,
): boolean | null {
  const live = windows.filter((w) => (!w.startsOn || w.startsOn <= date) && (!w.endsOn || date <= w.endsOn));
  if (!live.length) return null;
  return live.some((w) => w.weekday === weekday && hhmmMinutes(w.start) <= startMin && endMin <= hhmmMinutes(w.end));
}

/** What the app says about a session outside the client's availability. */
export const OUTSIDE_AVAILABILITY_TEXT = 'Outside when the client can come';
/** A session outside the times the client can come. */
export const outsideAvailabilityWarningSchema = z.object({ kind: z.literal('outside_availability') });

/**
 * A draft or standing session falls in the client's time off. `marked`: nothing to do, it goes on the
 * schedule as cancelled by the client (they said so in time, and Settings says to).
 */
export const clientAwayWarningSchema = z.object({ kind: z.literal('client_away'), reason: z.enum(CLIENT_AWAY_REASONS), marked: z.literal(true).optional() });
/** What the app says about a recurring session on a day the clinic is closed: nothing has to be done. */
export const clinicClosedMarkedText = (name: string) => `Clinic closed (${name}): goes on the schedule as a holiday, not billed`;
/** What the app says when nothing has to be done about it. */
export const clientAwayMarkedText = (reason: ClientAwayReason) => `Client away (${CLIENT_AWAY_REASON_LABELS[reason]}): goes on the schedule as cancelled by the client`;
/** The client's service is paused (until a day, or not known) or has ended: no session should happen for it then. */
/** `from`: a recurring session whose pause hasn't started yet. */
export const serviceHeldWarningSchema = z.object({ kind: z.literal('service_held'), until: isoDate.nullable(), from: isoDate.optional() });
export const serviceEndedWarningSchema = z.object({ kind: z.literal('service_ended'), endedOn: isoDate });
/** The service's setting (Clinic, In-home, Online) isn't one the therapist works in. */
export const wrongSettingWarningSchema = z.object({ kind: z.literal('wrong_setting'), setting: z.enum(WORK_SETTINGS) });
/** The therapist doesn't offer the service that day: not on their list, or outside its dates. */
export const serviceNotOfferedWarningSchema = notOfferedSchema.extend({ kind: z.literal('service_not_offered') });
/** On the clients-to-avoid list: the reason is never sent. Publishing refuses it. */
export const clientExcludedWarningSchema = z.object({ kind: z.literal('client_excluded') });
/** The clinic's gender rule: a male therapist with a female client. Publishing refuses it. */
export const genderRuleWarningSchema = z.object({ kind: z.literal('gender_rule') });

/** After the client's last day, or (`lastDay` null) they stopped service without one. Publishing leaves it out. */
export const clientLeftWarningSchema = z.object({ kind: z.literal('client_left'), lastDay: isoDate.nullable() });
/** The client's status is On hold (all their services; one paused service is `service_held`). Publishing leaves it out. */
export const clientOnHoldWarningSchema = z.object({ kind: z.literal('client_on_hold') });

/** Warnings that are only worth knowing: they don't count as something to check. */
export const isWarningNote = (w: { kind: string; marked?: boolean }) => w.kind === 'no_hours' || w.kind === 'dyad' || w.marked === true;

/**
 * Why a standing session may not work out, checked on its next date (warnings only, never blocking).
 * The availability kinds are those of the booking checks; then:
 * - before_client_start: it starts before the client's start date (date);
 * - last_day: it runs past the therapist's last day (date);
 * - not_bookable / new_client: the therapist's booking status (takes no sessions / no new clients and
 *   has had no session with this client);
 * - therapist_clash / client_clash: other standing sessions at the same weekday and time (count);
 * - no_hours: no weekly hours set for that date, so hours and location weren't checked (a note);
 * - hours_change: fits on its next date, but not from a later date (`from`), when the therapist's
 *   hours change.
 */
export const standingWarningSchema = z.union([
  availabilityCheckSchema.shape.conflict.unwrap(),
  z.object({ kind: z.literal('before_client_start'), date: z.string() }),
  z.object({ kind: z.literal('last_day'), date: z.string() }),
  z.object({ kind: z.literal('not_bookable') }),
  z.object({ kind: z.literal('new_client') }),
  z.object({ kind: z.literal('therapist_clash'), count: z.number().int() }),
  z.object({ kind: z.literal('client_clash'), count: z.number().int() }),
  travelGapSchema.extend({ kind: z.literal('travel_gap') }),
  z.object({ kind: z.literal('no_hours') }),
  z.object({ kind: z.literal('hours_change'), from: z.string(), problem: z.enum(['outside_hours', 'wrong_location']) }),
  /** A note, not a problem: the therapist's other session then makes a dyad. */
  z.object({ kind: z.literal('dyad') }),
  /** The client keeps their therapist (a client flag), and this isn't them. */
  z.object({ kind: z.literal('keep_therapist'), names: z.array(z.string()) }),
  /** Grouping (siblings, therapies on the same or separate days). */
  z.object({ kind: z.literal('sibling_apart'), names: z.array(z.string()) }),
  z.object({ kind: z.literal('not_stacked') }),
  z.object({ kind: z.literal('split_days'), reason: z.enum(['aba_same_day', 'apart']) }),
  /** A therapist_clash where someone said no to a dyad. */
  z.object({ kind: z.literal('dyad_refused'), by: z.array(z.enum(DYAD_REFUSALS)).min(1) }),
  /** The client needs a therapist assistant for this service and no standing assistant session covers it. */
  z.object({ kind: z.literal('needs_assistant') }),
  otherLocationWarningSchema,
  clientAwayWarningSchema,
  serviceHeldWarningSchema,
  serviceEndedWarningSchema,
  wrongSettingWarningSchema,
  serviceNotOfferedWarningSchema,
  clientExcludedWarningSchema,
  genderRuleWarningSchema,
  outsideAvailabilityWarningSchema,
]);
export type StandingWarning = z.infer<typeof standingWarningSchema>;

export const standingSessionSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().uuid(),
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  /** The service's discipline: colours it on a profile's recurring calendar. */
  disciplineId: z.string().uuid().nullable().optional(),
  staffId: z.string().uuid(),
  staffName: z.string(),
  /** ISO weekday, 1 = Monday. */
  weekday: z.number().int().min(1).max(7),
  everyWeeks: repeatWeeksSchema,
  /** Every 2 weeks: the Monday of a week it's on. */
  anchorWeek: isoDate.nullable(),
  /** Clinic-local "HH:MM". */
  start: z.string(),
  minutes: z.number().int(),
  location: z.string().nullable(),
  room: z.string().nullable(),
  startsOn: isoDate,
  endsOn: isoDate.nullable(),
  /** The date the checks ran on (its next date from today), or null when it has ended. */
  checkedOn: isoDate.nullable(),
  warnings: z.array(standingWarningSchema),
});
export type StandingSession = z.infer<typeof standingSessionSchema>;
/** How many of these have a warning that is a problem, not only a note. */
export const standingToCheckCount = (standing: readonly StandingSession[]) => standing.filter((s) => s.warnings.some((w) => !isWarningNote(w))).length;

/** What these come to in a week: one that is every 2 weeks counts for half. */
export const weekMinutes = (standing: readonly Pick<StandingSession, 'minutes' | 'everyWeeks'>[]) => standing.reduce((sum, s) => sum + s.minutes / s.everyWeeks, 0);

/** Over: no date left before it ends, even when its Until date is still a few days away. */
export const isPastStanding = (s: Pick<StandingSession, 'checkedOn'>) => s.checkedOn === null;

/**
 * The ones with a date still to come, and what a week of them adds up to today (one that is every 2 weeks
 * counts for half). Ones that start later are counted apart, so a change of schedule from a future date isn't counted twice.
 */
export function recurringWeek<T extends StandingSession>(standing: readonly T[], today: string) {
  const current = standing.filter((s) => !isPastStanding(s));
  const running = current.filter((s) => s.startsOn <= today);
  return { current, running, later: current.length - running.length, minutes: weekMinutes(running), everyTwo: running.filter((s) => s.everyWeeks === 2).length };
}

export const standingSessionInputSchema = z
  .object({
    serviceId: z.string().uuid(),
    staffId: z.string().uuid(),
    weekday: z.number().int().min(1).max(7),
    start: startTime,
    minutes: plannedMinutes,
    location: placeText,
    room: placeText,
    startsOn: isoDate,
    endsOn: isoDate.nullable(),
    everyWeeks: repeatWeeksSchema.default(1),
    /** Every 2 weeks: any day of a week it's on. Left out: the week of its first date. */
    anchorWeek: isoDate.nullable().default(null),
  })
  .refine((s) => hhmmMinutes(s.start) + s.minutes <= 24 * 60, { message: 'The session must end by midnight', path: ['minutes'] })
  .refine((s) => !s.endsOn || s.endsOn >= s.startsOn, { message: 'The end date is before the start date', path: ['endsOn'] })
  .refine((s) => !s.room || !!s.location, { message: 'Pick a location for the room', path: ['room'] })
  .transform((s) => ({ ...s, anchorWeek: s.everyWeeks === 1 ? null : mondayOfWeek(s.anchorWeek ?? nextRepeat({ everyWeeks: 1, anchorWeek: null }, s.weekday, s.startsOn)) }));
export type StandingSessionInput = z.input<typeof standingSessionInputSchema>;

/** What's behind the missing items on the agreed schedule (client-missing.ts): which services and recurring sessions. */
export const agreedMissingSchema = z.object({
  /** Services they take with no therapist picked. */
  therapistServiceIds: z.array(z.string().uuid()),
  /** Services they take with no answer to where they have it. */
  locationServiceIds: z.array(z.string().uuid()),
  /** Recurring sessions with no location, and with no room. */
  locationStandingIds: z.array(z.string().uuid()),
  roomStandingIds: z.array(z.string().uuid()),
});
export type AgreedMissing = z.infer<typeof agreedMissingSchema>;

/** GET /api/clients/:id/agreed-schedule. */
export const agreedScheduleSchema = z.object({
  /** Client flag: remind the user to tell the family before changing a session. */
  noticeBeforeChange: z.boolean(),
  /** The client's start date (YYYY-MM-DD), or null: a new standing session's From defaults to it when it's later than today. */
  clientStartDate: z.string().nullable(),
  /** Therapist assistant: which services need one, and who the family prefers. */
  assistant: agreedAssistantSchema,
  /** Where the client has each service. */
  serviceLocations: agreedServiceLocationsSchema,
  clientId: z.string().uuid(),
  /** The client's Clockify project (for the room picker's checks). */
  projectId: z.string(),
  /** Services the client takes (client services only): the ones a standing session can be for, with their discipline (null = none). */
  services: z.array(z.object({ id: z.string().uuid(), name: z.string(), discipline: z.string().nullable(), disciplineId: z.string().uuid().nullable() })),
  /** The disciplines the clinic has services for, by name, with those services: a goal can be agreed before any is added. `goal`: can one be set (false when all it has is supervision)? */
  disciplines: z.array(z.object({ id: z.string().uuid(), name: z.string(), goal: z.boolean(), serviceIds: z.array(z.string().uuid()) })),
  /** Every goal, current and past, by name then start date (newest first). `otherWeek` is for this week. */
  goals: z.array(weekGoalSchema),
  /** Hours of supervision this month, for each discipline that has a goal now and a supervision service. */
  supervision: z.array(clientSupervisionSchema),
  /** Every standing session, current and past, by weekday then start time. */
  standing: z.array(standingSessionSchema),
  /** Therapists a standing session can be with: active staff in the client's workspace, by name. */
  staff: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      bookingStatus: z.enum(BOOKING_STATUSES),
      /** Settings they work in (empty = not set): the draft form warns before adding a session in another. */
      workSettings: z.array(z.enum(WORK_SETTINGS)),
      /** Every client service they offer, so a service just added to the client can list them before it's saved. */
      serviceIds: z.array(z.string().uuid()),
      serviceDates: serviceDatesSchema,
    }),
  ),
  /** Time off that hasn't ended yet (clinic today), by first day. */
  timeOff: z.array(clientTimeOffSchema),
  /** Therapists on this client's avoid list: they can't be picked for a new session (never the reason). */
  excludedStaffIds: z.array(z.string().uuid()),
  /** Therapists the gender rule keeps from this client: they can't be picked for a new session. */
  genderBlockedStaffIds: z.array(z.string().uuid()),
  /** When the client can come (step 11a), by weekday then start. */
  availability: z.array(clientAvailabilitySchema),
  /** Preferred and kept therapists, per service. */
  serviceStaff: z.array(clientServiceStaffSchema),
  missing: agreedMissingSchema,
});
export type AgreedSchedule = z.infer<typeof agreedScheduleSchema>;

/** POST /api/schedule/goals/week: the goals in effect in one week (Monday), for every client. */
export const weekGoalsQuerySchema = z.object({ weekStart: isoDate });
export type WeekGoalsQuery = z.infer<typeof weekGoalsQuerySchema>;
export const weekGoalsResponseSchema = z.object({ goals: z.array(weekGoalSchema) });
export type WeekGoalsResponse = z.infer<typeof weekGoalsResponseSchema>;

// ─── Progress against a goal ───

/** Default for the setting `goalToleranceMinutes`: within this many minutes of the target counts as on target (Clockify times drift a little). */
export const DEFAULT_GOAL_TOLERANCE = 5;

export type GoalStatus = 'met' | 'short' | 'over';

export interface GoalProgress {
  status: GoalStatus;
  /** Booked so far in the goal's unit (hours or sessions). */
  booked: number;
  target: number;
  sessions: number;
  minutes: number;
  /** A session length was agreed and at least one session differs from it. */
  lengthDiffers: boolean;
}

/** Progress of one goal from the sessions of that client that count towards it (minutes each), in its week or its 2 weeks. */
export function goalProgress(goal: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes'>, sessionMinutes: readonly number[], tolerance: number = DEFAULT_GOAL_TOLERANCE): GoalProgress {
  const minutes = sessionMinutes.reduce((a, b) => a + b, 0);
  const sessions = sessionMinutes.length;
  let status: GoalStatus;
  if (goal.unit === 'hours') {
    const diff = minutes - goal.amount * 60;
    status = Math.abs(diff) <= tolerance ? 'met' : diff < 0 ? 'short' : 'over';
  } else {
    status = sessions === goal.amount ? 'met' : sessions < goal.amount ? 'short' : 'over';
  }
  const lengthDiffers = goal.sessionMinutes !== null && sessionMinutes.some((m) => Math.abs(m - goal.sessionMinutes!) > tolerance);
  return { status, booked: goal.unit === 'hours' ? minutes / 60 : sessions, target: goal.amount, sessions, minutes, lengthDiffers };
}

/** For a goal that is for 2 weeks: the Monday of the other week of the period a week (any day of it) is in. */
export function otherGoalWeek(goal: Pick<ClientGoal, 'everyWeeks' | 'startsOn'>, date: string): string | null {
  if (goal.everyWeeks === 1) return null;
  const monday = mondayOfWeek(date);
  const other = new Date(`${monday}T00:00:00Z`);
  other.setUTCDate(other.getUTCDate() + (isOnWeek({ everyWeeks: 2, anchorWeek: goal.startsOn }, monday) ? 7 : -7));
  return other.toISOString().slice(0, 10);
}

/** "45 min", "2 h", "1.5 h". */
export function minutesText(m: number): string {
  return m < 60 ? `${m} min` : `${+(m / 60).toFixed(2)} h`;
}

/** "6 h a week · 2 h sessions", "2 sessions a week · 45 min" or "1 session every 2 weeks". */
export function goalText(goal: Pick<ClientGoal, 'unit' | 'amount' | 'sessionMinutes' | 'everyWeeks'>): string {
  const often = perWeeks(goal.everyWeeks);
  const amount = goal.unit === 'hours' ? `${+goal.amount.toFixed(2)} h ${often}` : `${goal.amount} ${goal.amount === 1 ? 'session' : 'sessions'} ${often}`;
  if (goal.sessionMinutes === null) return amount;
  if (goal.unit === 'hours') {
    const per = (goal.amount * 60) / goal.sessionMinutes;
    const count = Number.isInteger(per) ? ` (${per} ${often})` : '';
    return `${amount} · ${minutesText(goal.sessionMinutes)} sessions${count}`;
  }
  return `${amount} · ${minutesText(goal.sessionMinutes)} each`;
}

/** By ISO weekday: [0] is Monday. */
export const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** "ABA 6 h" or "Speech 2 sessions", for tables. */
export const goalShort = (g: { name: string; unit: GoalUnit; amount: number; everyWeeks: RepeatWeeks }) =>
  `${g.name} ${g.unit === 'hours' ? `${+g.amount.toFixed(2)} h` : `${g.amount} ${g.amount === 1 ? 'session' : 'sessions'}`}${g.everyWeeks === 2 ? ' every 2 weeks' : ''}`;

/** Same service name: whitespace collapsed, case ignored (sessions carry the Clockify task name). */
export const serviceKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Does a session of this service (by its name, as written on it) count towards the goal? */
export const goalCounts = (goal: Pick<ClientGoal, 'services'>, serviceName: string | null | undefined) =>
  !!serviceName && goal.services.some((s) => serviceKey(s.name) === serviceKey(serviceName));

/**
 * The goal in effect for each client and discipline in a week (from..to inclusive, YYYY-MM-DD): if a goal
 * changes mid-week, the one that started last wins. Keyed `${clientId}:${disciplineId or serviceId}`.
 */
export function goalsInWeek<G extends ClientGoal>(goals: readonly G[], from: string, to: string): Map<string, G> {
  const out = new Map<string, G>();
  for (const g of goals) {
    if (g.startsOn > to || (g.endsOn !== null && g.endsOn < from)) continue;
    const key = `${g.clientId}:${g.disciplineId ?? g.serviceId}`;
    const had = out.get(key);
    if (!had || g.startsOn > had.startsOn) out.set(key, g);
  }
  return out;
}

/**
 * The standing sessions that apply in the week from..to (YYYY-MM-DD, inclusive) for a goal: those of its services
 * whose dates overlap the week. Their lengths, for `goalProgress`.
 */
export function standingMinutesInWeek(
  standing: readonly Pick<StandingSession, 'serviceId' | 'minutes' | 'startsOn' | 'endsOn'>[],
  goal: Pick<ClientGoal, 'services'>,
  from: string,
  to: string,
): number[] {
  return standing.filter((s) => goal.services.some((x) => x.id === s.serviceId) && s.startsOn <= to && (s.endsOn === null || s.endsOn >= from)).map((s) => s.minutes);
}

/**
 * How the standing sessions of the week from..to measure up to a goal. When the goal or one of them is every 2
 * weeks it's worked out over 2 weeks and given in the goal's own amount, so 1 of a weekly 1 with a
 * session every 2 weeks is 0.5.
 */
export function standingProgress(
  standing: readonly Pick<StandingSession, 'serviceId' | 'minutes' | 'startsOn' | 'endsOn' | 'everyWeeks'>[],
  goal: Pick<ClientGoal, 'services' | 'unit' | 'amount' | 'sessionMinutes' | 'everyWeeks'>,
  from: string,
  to: string,
  tolerance: number = DEFAULT_GOAL_TOLERANCE,
): GoalProgress {
  const mine = standing.filter((s) => standingMinutesInWeek([s], goal, from, to).length);
  if (goal.everyWeeks === 1 && mine.every((s) => s.everyWeeks === 1)) return goalProgress(goal, mine.map((s) => s.minutes), tolerance);
  const share = goal.everyWeeks / 2;
  const p = goalProgress({ ...goal, amount: goal.amount / share }, mine.flatMap((s) => (s.everyWeeks === 1 ? [s.minutes, s.minutes] : [s.minutes])), tolerance);
  return { ...p, target: goal.amount, booked: p.booked * share, sessions: p.sessions * share, minutes: p.minutes * share };
}

// ─── Step 5: weekly drafts ───

/**
 * A draft week (Monday–Sunday), planned in VitalHIS before it goes to Clockify. Built from standing
 * sessions (default), a copy of last week's Clockify sessions, a copy of another draft, or empty.
 * Draft → Ready → Published (steps 6–7). PHI: `schedule.plan`, every read and write audited. Never
 * shown to therapists.
 */
export const DRAFT_SOURCES = ['standing', 'last_week', 'draft', 'empty'] as const;
export type DraftSource = (typeof DRAFT_SOURCES)[number];
export const DRAFT_SOURCE_LABELS: Record<DraftSource, string> = {
  standing: 'From recurring sessions',
  last_week: 'Copy of last week in Clockify',
  draft: 'Copy of an earlier draft',
  empty: 'Empty',
};
export const WEEK_STATUSES = ['draft', 'ready', 'published'] as const;
export type WeekStatus = (typeof WEEK_STATUSES)[number];

/** A Monday (YYYY-MM-DD). */
export const weekStartSchema = isoDate.refine((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 1, { message: 'Pick a Monday.' });

/**
 * Why a draft session needs a look (step 6). Warnings only: nothing is blocked. The therapist's
 * availability (first/last day, time off, hours, location) as in booking, then:
 * - `no_hours`: no weekly hours set to check against (a note, not counted);
 * - `not_bookable` / `new_client`: the therapist's booking status;
 * - `staff_booked`: the therapist has other sessions then (other drafts, and sessions in Clockify);
 * - `client_booked`: the client has sessions then with someone else;
 * - `travel_gap`: another session of theirs at a different location, or the clinic beside in-home, is closer than the travel time;
 * - `room_full`: the room has no space left then (Clockify sessions and other drafts in it).
 */
export const draftWarningSchema = z.union([
  availabilityCheckSchema.shape.conflict.unwrap(),
  z.object({ kind: z.literal('no_hours') }),
  z.object({ kind: z.literal('not_bookable') }),
  z.object({ kind: z.literal('new_client') }),
  z.object({ kind: z.literal('staff_booked'), drafts: z.number().int(), clockify: z.number().int() }),
  z.object({ kind: z.literal('client_booked'), drafts: z.number().int(), clockify: z.number().int() }),
  z.object({ kind: z.literal('room_full'), capacity: z.number().int() }),
  /** The therapist's session at another location, or the clinic beside in-home, is too close to leave time to travel. */
  travelGapSchema.extend({ kind: z.literal('travel_gap') }),
  clientAwayWarningSchema,
  serviceHeldWarningSchema,
  serviceEndedWarningSchema,
  wrongSettingWarningSchema,
  serviceNotOfferedWarningSchema,
  clientExcludedWarningSchema,
  genderRuleWarningSchema,
  outsideAvailabilityWarningSchema,
  otherLocationWarningSchema,
  z.object({ kind: z.literal('dyad') }),
  z.object({ kind: z.literal('dyad_refused'), by: z.array(z.enum(DYAD_REFUSALS)).min(1) }),
  z.object({ kind: z.literal('keep_therapist'), names: z.array(z.string()) }),
  /** The draft moved a standing session of a family that wants notice. */
  z.object({ kind: z.literal('tell_family') }),
  /** Grouping (siblings, therapies on the same or separate days). */
  z.object({ kind: z.literal('sibling_apart'), names: z.array(z.string()) }),
  z.object({ kind: z.literal('not_stacked') }),
  z.object({ kind: z.literal('split_days'), reason: z.enum(['aba_same_day', 'apart']) }),
  /** Coverage at the same weekly time as last week's: it may have been copied by mistake. */
  z.object({ kind: z.literal('coverage_again') }),
  /** Marked as its therapist's time off (or `therapistCancelled`: cancelled by them), and nobody decided yet whether it's covered, moved or cancelled. */
  z.object({ kind: z.literal('time_off_undecided'), therapistCancelled: z.literal(true).optional() }),
  /** Marked as its therapist's time off, but they have no time off then (a copied week, or time off that was removed). */
  z.object({ kind: z.literal('not_time_off') }),
  /** Its recurring session is every 2 weeks, and this is a week it's off. */
  z.object({ kind: z.literal('off_week') }),
  /**
   * The clinic is closed then (a holiday): publishing leaves it out. `marked`: nothing to do, it's a
   * recurring session and goes on the schedule with the holiday status, not billed.
   */
  z.object({ kind: z.literal('clinic_closed'), name: z.string(), marked: z.literal(true).optional() }),
  clientLeftWarningSchema,
  clientOnHoldWarningSchema,
]);
export type DraftWarning = z.infer<typeof draftWarningSchema>;

/** Warnings that keep a draft session from being published at all. Same rules as `publishWeek`. */
const NOT_PUBLISHED: readonly DraftWarning['kind'][] = ['clinic_closed', 'client_excluded', 'gender_rule', 'client_left', 'client_on_hold', 'service_held'];
export const draftNotPublished = (warnings: readonly DraftWarning[]) => warnings.some((w) => NOT_PUBLISHED.includes(w.kind) && !(w.kind === 'clinic_closed' && w.marked));

/** Warnings that count as "to check" (everything but the no-hours note). */
export const draftToCheck = (warnings: readonly DraftWarning[]) => warnings.some((w) => !isWarningNote(w));

/**
 * The Session Status a draft session gets by itself when it's published: a clinic holiday, cancelled by
 * the client, or its therapist's time off (sick leave: cancelled by them). Null: the usual one. Same rule as `publishWeek`.
 */
export function draftStatus(warnings: readonly DraftWarning[], s: Pick<ClinicSettings, 'markTimeOffSessions' | 'statusBilling' | 'nameRules'>): { by: 'clinic' | 'client' | 'therapist'; status: string } | null {
  // Not published at all.
  if (draftNotPublished(warnings)) return null;
  if (warnings.some((w) => w.kind === 'clinic_closed' && w.marked)) return { by: 'clinic', status: s.nameRules.holidayStatus };
  if (warnings.some((w) => w.kind === 'client_away' && w.marked)) return { by: 'client', status: s.statusBilling.clientCancelStatus };
  const leave = s.markTimeOffSessions ? warnings.filter((w) => w.kind === 'time_off' && w.status === 'approved') : [];
  if (!leave.length) return null;
  const sick = leave.some((w) => w.kind === 'time_off' && w.marksCancelled);
  return { by: 'therapist', status: sick ? (s.nameRules.therapistCancelStatuses[0] ?? s.nameRules.therapistOffStatus) : s.nameRules.therapistOffStatus };
}

export const draftSessionSchema = z.object({
  id: z.string().uuid(),
  /** The standing session it came from; "from now on" changes go back to it. */
  standingSessionId: z.string().uuid().nullable(),
  clientId: z.string().uuid(),
  clientName: z.string(),
  serviceId: z.string().uuid(),
  serviceName: z.string(),
  disciplineId: z.string().uuid().nullable(),
  staffId: z.string().uuid(),
  staffName: z.string(),
  /** Clinic-local date and start time, and length. */
  date: isoDate,
  start: z.string(),
  minutes: z.number().int(),
  /** The same moment as an instant (ISO), for the calendars. */
  startAt: z.string(),
  endAt: z.string(),
  location: z.string().nullable(),
  room: z.string().nullable(),
  /** Checked whenever the week is read, so time off approved later shows straight away. Empty once published. */
  warnings: z.array(draftWarningSchema),
  /** Created in Clockify (step 7): it now shows as a real session, and changes go through the session form. */
  published: z.boolean(),
  /** Why the last publish couldn't create it (a code from PUBLISH_ERRORS), or null. */
  publishError: z.string().nullable(),
});
export type DraftSession = z.infer<typeof draftSessionSchema>;

/** One client's or one therapist's part of the clinic-wide draft: to plan and publish people one by one. */
export const draftPersonSchema = z.object({ kind: z.enum(['client', 'staff']), id: z.string().uuid() }).strict();
export type DraftPerson = z.infer<typeof draftPersonSchema>;
/** GET /api/schedule/weeks/:weekStart (and the result of every change). */
export const draftWeekSchema = z.object({
  weekStart: isoDate,
  week: z
    .object({
      status: z.enum(WEEK_STATUSES),
      source: z.enum(DRAFT_SOURCES),
      createdAt: z.string(),
      readyAt: z.string().nullable(),
      publishedAt: z.string().nullable(),
    })
    .nullable(),
  /** The newest auto scheduling recommendation that can still be undone (auto-schedule.ts). */
  undo: z.object({ id: z.string().uuid(), strategy: z.enum(['fewest_changes', 'familiar', 'even_hours']), changes: z.number().int(), person: draftPersonSchema.nullable() }).nullable().optional(),
  /** By date then start time. */
  sessions: z.array(draftSessionSchema),
  /** Only after adding missing recurring sessions: how many were added. */
  added: z.number().int().optional(),
  /** Only after adding missing recurring sessions: how many of those somebody had removed from this week. */
  removed: z.number().int().optional(),
  /** Only when just created: standing or copied sessions already in Clockify that week, so not drafted again. */
  linked: z.number().int().optional(),
  /** Only when just created by copying: sessions that were only for their day, left out; and coverage given back to who was covered. */
  oneOff: z.number().int().optional(),
  givenBack: z.number().int().optional(),
  /** Only when just created by copying: sessions of an every-2-weeks recurring session left out, as the week is one it's off. */
  offWeek: z.number().int().optional(),
  /** Only when just created: sessions left out because the client has time off then. */
  away: z.number().int().optional(),
  /** Create and fill: added though the client is away then. They're saved as cancelled when published. */
  clientAway: z.number().int().optional(),
  /** Create and fill: recurring sessions added on a day the clinic is closed. They're saved as a holiday when published. */
  holiday: z.number().int().optional(),
  /** Starting a draft: copied sessions left out because the clinic is closed then. */
  closed: z.number().int().optional(),
});
export type DraftWeek = z.infer<typeof draftWeekSchema>;

/** Why a draft session couldn't be published, in plain words. */
export const PUBLISH_ERRORS = {
  client_not_in_clockify: 'This client’s project isn’t active in Clockify.',
  service_not_on_project: 'The service isn’t on this client’s project in Clockify.',
  already_linked: 'A matching session in Clockify is already linked to another draft.',
  client_excluded: 'This therapist can’t be booked with this client. Pick another therapist.',
  gender_rule: 'A male therapist isn’t booked with a female client. Pick another therapist.',
  clinic_closed: 'The clinic is closed then. Move or remove this session. To keep it as a holiday, remove it here and book it with New session.',
  no_holiday_status: 'The clinic is closed then, and Clockify has no holiday choice in its Session Status field. Add it there (its name is in Settings, Name rules), then publish again.',
  client_left: 'The client has stopped service by then. Remove this session, or correct their last day or status.',
  client_on_hold: 'The client is on hold. Remove this session, or set their status back to Active and publish again.',
  service_paused: 'This service is paused then. Resume it on the client’s profile, or remove this session.',
  locked: 'Clockify refused it: the date is locked.',
  plan_date_range: 'Clockify’s plan doesn’t allow sessions that far ahead.',
  unconfirmed: 'Clockify didn’t confirm it. It may exist there: publish again after the next sync to check.',
  clockify_failed: 'Clockify couldn’t create it. Try again.',
} as const;
export type PublishError = keyof typeof PUBLISH_ERRORS;
export const publishErrorText = (code: string | null) => (code ? ((PUBLISH_ERRORS as Record<string, string>)[code] ?? PUBLISH_ERRORS.clockify_failed) : null);

/** POST /api/schedule/weeks/:weekStart/publish: what happened, and the week as it is now. */
export const draftPublishResultSchema = draftWeekSchema.extend({
  /** Created in Clockify by this publish. */
  created: z.number().int(),
  /** Matched to a session already in Clockify (same therapist, client and times) instead of creating it again. */
  matched: z.number().int(),
  failed: z.number().int(),
  /** Failures by reason. */
  errors: z.array(z.object({ code: z.string(), count: z.number().int() })),
});
export type DraftPublishResult = z.infer<typeof draftPublishResultSchema>;

/** Undoing a recommendation: the week, how many sessions went back, and how many were left because they changed since. */
export const draftUndoResultSchema = draftWeekSchema.extend({ restored: z.number().int(), kept: z.number().int() });
export type DraftUndoResult = z.infer<typeof draftUndoResultSchema>;

/** GET /api/schedule/weeks: the draft weeks there are (for "Copy of an earlier draft"). Counts only. */
export const draftWeekListSchema = z.object({
  weeks: z.array(z.object({ weekStart: isoDate, status: z.enum(WEEK_STATUSES), sessions: z.number().int() })),
});
export type DraftWeekList = z.infer<typeof draftWeekListSchema>;

/** Body of .../fill and .../publish. Left out: everyone. */
export const draftScopeOfPeopleSchema = z.object({ person: draftPersonSchema.optional() }).strict();

export const draftWeekCreateSchema = z
  .object({
    weekStart: weekStartSchema,
    /** Only this person's sessions of the source. Left out: everyone's. */
    person: draftPersonSchema.optional(),
    source: z.enum(DRAFT_SOURCES),
    /** With source 'draft': the draft week to copy. */
    copyFrom: weekStartSchema.optional(),
  })
  .refine((d) => d.source !== 'draft' || (!!d.copyFrom && d.copyFrom !== d.weekStart), { message: 'Pick the draft to copy.', path: ['copyFrom'] });
export type DraftWeekCreate = z.input<typeof draftWeekCreateSchema>;

/** Just this week (the draft only) or from now on (the standing session too, from this date). */
export const DRAFT_SCOPES = ['week', 'from_now'] as const;
export type DraftScope = (typeof DRAFT_SCOPES)[number];

const draftFields = {
  serviceId: z.string().uuid(),
  staffId: z.string().uuid(),
  date: isoDate,
  start: startTime,
  minutes: plannedMinutes,
  location: placeText,
  room: placeText,
};
const draftRefines = <T extends z.ZodType<{ start: string; minutes: number; room: string | null; location: string | null }>>(s: T) =>
  s
    .refine((d) => hhmmMinutes(d.start) + d.minutes <= 24 * 60, { message: 'The session must end by midnight', path: ['minutes'] })
    .refine((d) => !d.room || !!d.location, { message: 'Pick a location for the room', path: ['room'] });

export const draftSessionCreateSchema = draftRefines(z.object({ clientId: z.string().uuid(), ...draftFields }));
export type DraftSessionCreate = z.input<typeof draftSessionCreateSchema>;

export const draftSessionUpdateSchema = draftRefines(z.object({ ...draftFields, scope: z.enum(DRAFT_SCOPES) }));
export type DraftSessionUpdate = z.input<typeof draftSessionUpdateSchema>;

/** The 7 dates (YYYY-MM-DD) of the week starting on a Monday. */
export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${weekStart}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}
