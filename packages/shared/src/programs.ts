import { z } from 'zod';
import { draftWarningSchema, isWarningNote } from './schedule.ts';

/**
 * Programs & events (step 1): camps and multi-day group programs. Each day has therapists (one
 * Clockify entry per therapist per day on a shared project) and clients, marked per program as
 * prepaid (never goes to Clockify), regular session (a billable session on the client's own project
 * with a therapist and service per day), or null (not chosen yet; no default).
 *
 * A program can also repeat every week (a skills group every Monday): it has one weekday and time, a
 * therapist who leads it and clients who come each week. Its dates are the same program days, added a
 * few weeks ahead by the "Make sessions ahead" job.
 */

export const PROGRAM_BILLING = ['prepaid', 'session'] as const;
export type ProgramBilling = (typeof PROGRAM_BILLING)[number];
export const PROGRAM_BILLING_LABELS: Record<ProgramBilling, string> = {
  prepaid: 'Prepaid',
  session: 'Regular session',
};

export const PROGRAM_BOOKED_STATES = ['none', 'some', 'all'] as const;
export type ProgramBookedState = (typeof PROGRAM_BOOKED_STATES)[number];

export const PROGRAM_NAME_MAX = 120;
export const PROGRAM_PLACE_MAX = 120;
export const PROGRAM_DAY_LABEL_MAX = 80;
export const PROGRAM_DAYS_MAX = 60;
export const PROGRAM_DAY_STAFF_MAX = 30;
export const PROGRAM_CLIENTS_MAX = 60;
export const PROGRAM_MINUTES_MIN = 5;
export const PROGRAM_MINUTES_MAX = 720;

const isoDate = z.iso.date();
const startTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
const hhmmMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v ? v : null));

const programDetailFields = {
  name: z.string().trim().min(1).max(PROGRAM_NAME_MAX),
  clientId: z.string().uuid().nullable(),
  serviceId: z.string().uuid().nullable(),
  tagId: optText(PROGRAM_PLACE_MAX),
  tagName: optText(PROGRAM_PLACE_MAX),
  location: optText(PROGRAM_PLACE_MAX),
  room: optText(PROGRAM_PLACE_MAX),
};

const weeklyFields = {
  /** ISO weekday, 1 = Monday. */
  weekday: z.number().int().min(1).max(7),
  start: startTime,
  minutes: z.number().int().min(PROGRAM_MINUTES_MIN).max(PROGRAM_MINUTES_MAX),
  /** The first date is the first such weekday on or after this. */
  startsOn: isoDate,
  /** The last date it may run; null: no end. */
  endsOn: isoDate.nullable(),
  leadStaffId: z.string().uuid(),
};
const endsByMidnight = (w: { start: string; minutes: number }) => hhmmMinutes(w.start) + w.minutes <= 24 * 60;
const endsAfterStart = (w: { startsOn: string; endsOn: string | null }) => w.endsOn === null || w.endsOn >= w.startsOn;
const MIDNIGHT_ISSUE = { message: 'The group must end by midnight.', path: ['minutes'] };
const LAST_DATE_ISSUE = { message: 'The last date must be on or after the first.', path: ['endsOn'] };

/** The weekly pattern of a program that repeats. */
export const programWeeklyInputSchema = z.object(weeklyFields).strict().refine(endsByMidnight, MIDNIGHT_ISSUE).refine(endsAfterStart, LAST_DATE_ISSUE);
export type ProgramWeeklyInput = z.input<typeof programWeeklyInputSchema>;

/**
 * What to do with dates already booked in Clockify that a change touches. `replace`: delete those
 * sessions and, where the date still runs, book them again with the change. `keep`: leave those dates as they are.
 */
export const PROGRAM_BOOKED_CHOICES = ['replace', 'keep'] as const;
export type ProgramBookedChoice = (typeof PROGRAM_BOOKED_CHOICES)[number];

/** PUT /api/programs/:id/weekly (and POST .../weekly/preview): change the pattern from now on. */
export const programWeeklyChangeSchema = z
  .object({
    ...weeklyFields,
    version: z.string().min(1),
    location: optText(PROGRAM_PLACE_MAX),
    room: optText(PROGRAM_PLACE_MAX),
    /** Left out: refused with `booked_affected` when booked dates are touched. */
    booked: z.enum(PROGRAM_BOOKED_CHOICES).optional(),
  })
  .strict()
  .refine(endsByMidnight, MIDNIGHT_ISSUE)
  .refine(endsAfterStart, LAST_DATE_ISSUE);
export type ProgramWeeklyChange = z.input<typeof programWeeklyChangeSchema>;

/** POST /api/programs/:id/clients/:clientId/leave (and .../leave/preview): not in the group from `from` on; null: they stay after all. */
export const programClientLeaveSchema = z
  .object({ version: z.string().min(1), from: isoDate.nullable(), booked: z.enum(PROGRAM_BOOKED_CHOICES).optional() })
  .strict();
export type ProgramClientLeave = z.input<typeof programClientLeaveSchema>;

/** POST /api/programs: create a program with its details. */
export const programInputSchema = z
  .object({
    name: programDetailFields.name,
    clientId: programDetailFields.clientId.optional().transform((v) => v ?? null),
    serviceId: programDetailFields.serviceId.optional().transform((v) => v ?? null),
    tagId: programDetailFields.tagId.optional().transform((v) => v ?? null),
    tagName: programDetailFields.tagName.optional().transform((v) => v ?? null),
    location: programDetailFields.location.optional().transform((v) => v ?? null),
    room: programDetailFields.room.optional().transform((v) => v ?? null),
    /** Repeats every week. Left out or null: runs on the dates added by hand. */
    weekly: programWeeklyInputSchema
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .strict();
export type ProgramInput = z.input<typeof programInputSchema>;

/** PATCH /api/programs/:id: update any subset of program details. */
export const programPatchSchema = z.object(programDetailFields).partial().strict();
export type ProgramPatch = z.input<typeof programPatchSchema>;

const programPlanClientSchema = z
  .object({
    clientId: z.string().uuid(),
    billing: z.enum(PROGRAM_BILLING).nullable().optional(),
    /** Weekly programs, regular session: what each new date starts with (staffId null: the lead). */
    staffId: z.string().uuid().nullable().optional(),
    serviceId: z.string().uuid().nullable().optional(),
  })
  .strict();

const programPlanDayClientSchema = z
  .object({
    clientId: z.string().uuid(),
    staffId: z.string().uuid().nullable().optional(),
    serviceId: z.string().uuid().nullable().optional(),
  })
  .strict();

const programPlanDaySchema = z
  .object({
    id: z.string().uuid().optional(),
    date: isoDate,
    start: startTime,
    minutes: z.number().int().min(PROGRAM_MINUTES_MIN).max(PROGRAM_MINUTES_MAX),
    label: optText(PROGRAM_DAY_LABEL_MAX)
      .optional()
      .transform((v) => v ?? null),
    staffIds: z.array(z.string().uuid()).max(PROGRAM_DAY_STAFF_MAX),
    clients: z.array(programPlanDayClientSchema).max(PROGRAM_CLIENTS_MAX),
  })
  .strict()
  .refine((d) => hhmmMinutes(d.start) + d.minutes <= 24 * 60, { message: 'The day must end by midnight.', path: ['minutes'] })
  .refine((d) => new Set(d.staffIds).size === d.staffIds.length, { message: 'Each therapist once per day.', path: ['staffIds'] })
  .refine((d) => new Set(d.clients.map((c) => c.clientId)).size === d.clients.length, { message: 'Each client once per day.', path: ['clients'] });

/** PUT /api/programs/:id/plan: save the whole plan (roster and days) at once. */
export const programPlanSchema = z
  .object({
    version: z.string().min(1),
    /** Weekly programs: the `weekly.daysFrom` that was read. Days before it aren't part of this save and stay as they are. */
    daysFrom: isoDate.optional(),
    clients: z.array(programPlanClientSchema).max(PROGRAM_CLIENTS_MAX),
    days: z.array(programPlanDaySchema).max(PROGRAM_DAYS_MAX),
  })
  .strict()
  .refine((p) => new Set(p.clients.map((c) => c.clientId)).size === p.clients.length, { message: 'Each client once per program.', path: ['clients'] })
  .refine((p) => p.daysFrom === undefined || p.days.every((d) => d.date >= p.daysFrom!), { message: 'Earlier dates can’t be changed here.', path: ['days'] })
  .refine((p) => new Set(p.days.map((d) => d.date)).size === p.days.length, { message: 'Each date once per program.', path: ['days'] })
  .refine(
    (p) => {
      const ids = p.days.flatMap((d) => (d.id ? [d.id] : []));
      return new Set(ids).size === ids.length;
    },
    { message: 'Each day id once per program.', path: ['days'] },
  )
  .refine(
    (p) => {
      const roster = new Set(p.clients.map((c) => c.clientId));
      return p.days.every((d) => d.clients.every((c) => roster.has(c.clientId)));
    },
    { message: 'Every client on a day must be in the program’s client list.', path: ['days'] },
  );
export type ProgramPlanInput = z.input<typeof programPlanSchema>;

/** POST /api/programs/:id/book: book all unbooked rows of a program to Clockify. */
export const programBookSchema = z.object({ version: z.string().min(1) }).strict();
export type ProgramBookInput = z.input<typeof programBookSchema>;

/** Warnings on a program day's therapist or client row (reuses DraftWarning where it fits). */
export const programWarningSchema = z.union([
  draftWarningSchema,
  /** Live, non-cancelled Clockify session(s) for this client overlapping this program day (not the program's own). */
  z.object({ kind: z.literal('client_has_session'), count: z.number().int().positive() }),
  /** Info: this session client's therapist is also on the day's therapist list (Clockify will count both). */
  z.object({ kind: z.literal('camp_overlap') }),
]);
export type ProgramWarning = z.infer<typeof programWarningSchema>;

export const clientHasSessionText = (count: number) =>
  count === 1 ? 'Has another session in Clockify at this time' : `Has ${count} other sessions in Clockify at this time`;
export const CAMP_OVERLAP_TEXT = 'Therapist is also on the program’s staff list for this day (Clockify will count both)';
export const isProgramWarningNote = (w: ProgramWarning) => isWarningNote(w) || w.kind === 'camp_overlap';

// ─── Read models ───

export const programSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  firstDate: isoDate.nullable(),
  lastDate: isoDate.nullable(),
  dayCount: z.number().int(),
  staffCount: z.number().int(),
  clientCount: z.number().int(),
  bookedState: z.enum(PROGRAM_BOOKED_STATES),
  /** Repeats every week. The dates and counts are then those from this week on. */
  weekly: z
    .object({ weekday: z.number().int(), start: z.string(), minutes: z.number().int(), endsOn: isoDate.nullable(), leadName: z.string() })
    .nullable(),
});
export type ProgramSummary = z.infer<typeof programSummarySchema>;

export const programListResponseSchema = z.object({
  programs: z.array(programSummarySchema),
});
export type ProgramListResponse = z.infer<typeof programListResponseSchema>;

export const programDetailClientSchema = z.object({
  clientId: z.string().uuid(),
  name: z.string(),
  billing: z.enum(PROGRAM_BILLING).nullable().optional(),
  /** Weekly programs, regular session: what each new date starts with (staffId null: the lead). */
  staffId: z.string().uuid().nullable().optional(),
  serviceId: z.string().uuid().nullable().optional(),
  serviceName: z.string().nullable().optional(),
  /** Weekly programs: not in the group from this date on. */
  leftOn: isoDate.nullable().optional(),
});
export type ProgramDetailClient = z.infer<typeof programDetailClientSchema>;

export const programDayStaffSchema = z.object({
  staffId: z.string().uuid(),
  name: z.string(),
  booked: z.boolean(),
  entryId: z.string().uuid().nullable().optional(),
  bookError: z.string().nullable().optional(),
  tagMissing: z.boolean().optional(),
  warnings: z.array(programWarningSchema).optional(),
});
export type ProgramDayStaff = z.infer<typeof programDayStaffSchema>;

export const programDayClientSchema = z.object({
  clientId: z.string().uuid(),
  name: z.string(),
  staffId: z.string().uuid().nullable().optional(),
  serviceId: z.string().uuid().nullable().optional(),
  serviceName: z.string().nullable().optional(),
  booked: z.boolean().optional(),
  entryId: z.string().uuid().nullable().optional(),
  bookError: z.string().nullable().optional(),
  notBillable: z.boolean().optional(),
  warnings: z.array(programWarningSchema).optional(),
});
export type ProgramDayClient = z.infer<typeof programDayClientSchema>;

export const programDetailDaySchema = z.object({
  id: z.string().uuid(),
  date: isoDate,
  start: z.string(),
  minutes: z.number().int(),
  label: z.string().nullable(),
  staff: z.array(programDayStaffSchema),
  clients: z.array(programDayClientSchema),
});
export type ProgramDetailDay = z.infer<typeof programDetailDaySchema>;

export const programWeeklySchema = z.object({
  weekday: z.number().int(),
  start: z.string(),
  minutes: z.number().int(),
  startsOn: isoDate,
  endsOn: isoDate.nullable(),
  /** `active` false: they no longer work here, so new dates have no therapist until someone else leads. */
  lead: z.object({ staffId: z.string().uuid(), name: z.string(), active: z.boolean() }),
  /** `days` holds the dates from here on (this week's Monday). */
  daysFrom: isoDate,
  /** Dates before that. Read them with ?earlier=true. */
  earlierDays: z.number().int(),
  /** Coming weeks without the group: the clinic is closed, or somebody removed the date. */
  skipped: z.array(z.object({ date: isoDate, reason: z.enum(['closed', 'removed']), name: z.string().nullable() })),
  /** The last date the job covers. New dates after it are added later. */
  datesUntil: isoDate,
  /** Whether the "Make sessions ahead" job is on (planners only). */
  jobOn: z.boolean().optional(),
  /** Somebody has booked it, so the job books new dates too (planners only). */
  bookWeekly: z.boolean().optional(),
});
export type ProgramWeekly = z.infer<typeof programWeeklySchema>;

export const programDetailSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  version: z.string(),
  canEdit: z.boolean(),
  project: z.object({ clientId: z.string().uuid(), name: z.string() }).nullable(),
  service: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
  tag: z.object({ id: z.string(), name: z.string() }).nullable(),
  location: z.string().nullable(),
  room: z.string().nullable(),
  /** Set when it repeats every week. */
  weekly: programWeeklySchema.nullable(),
  clients: z.array(programDetailClientSchema),
  days: z.array(programDetailDaySchema),
});
export type ProgramDetail = z.infer<typeof programDetailSchema>;

export const programBookResultSchema = z.object({
  detail: programDetailSchema,
  created: z.number().int(),
  matched: z.number().int(),
  failed: z.number().int(),
  errors: z.array(z.object({ code: z.string(), count: z.number().int() })),
});
export type ProgramBookResult = z.infer<typeof programBookResultSchema>;

/** What a change to a weekly program does to its coming dates, worked out before saving. */
export const programWeeklyPreviewSchema = z.object({
  days: z.array(
    z.object({
      date: isoDate,
      start: z.string(),
      minutes: z.number().int(),
      /** Where the date goes; null: it no longer runs (or the client is no longer on it). */
      to: z.object({ date: isoDate, start: z.string(), minutes: z.number().int() }).nullable(),
      /** Sessions in Clockify have to be deleted for this change. */
      booked: z.boolean(),
      /** How many; null without billing access. */
      sessions: z.number().int().nullable(),
      /** Starts within the cancellation notice. */
      late: z.boolean(),
      /** What there is to check on that date once changed. */
      warnings: z.array(z.object({ name: z.string(), warning: programWarningSchema })),
    }),
  ),
  /** Dates it adds. */
  added: z.array(isoDate),
  noticeHours: z.number().int(),
  /** Whether this person may delete the booked sessions and book them again. */
  canReplace: z.boolean(),
});
export type ProgramWeeklyPreview = z.infer<typeof programWeeklyPreviewSchema>;

export const programWeeklyResultSchema = z.object({
  detail: programDetailSchema,
  /** Coming dates changed or taken away. */
  changed: z.number().int(),
  /** Dates left as they were: chosen, or because a session couldn't be deleted in Clockify. */
  kept: z.number().int(),
  added: z.number().int(),
  /** Sessions deleted in Clockify, booked again, and those that failed either way. */
  deleted: z.number().int(),
  rebooked: z.number().int(),
  failed: z.number().int(),
});
export type ProgramWeeklyResult = z.infer<typeof programWeeklyResultSchema>;

const namedOption = z.object({ id: z.string().uuid(), name: z.string() });

export const programOptionsSchema = z.object({
  clients: z.array(namedOption),
  /** `group`: a shared account group program clients are booked under (Settings). */
  staff: z.array(namedOption.extend({ group: z.boolean() })),
  projects: z.array(namedOption),
  services: z.array(namedOption),
  locations: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string(),
      clockifyValue: z.string(),
      rooms: z.array(z.object({ id: z.string().uuid(), name: z.string(), clockifyValue: z.string() })),
    }),
  ),
});
export type ProgramOptions = z.infer<typeof programOptionsSchema>;

export const programClientServicesSchema = z.object({
  services: z.array(namedOption),
});
export type ProgramClientServices = z.infer<typeof programClientServicesSchema>;
