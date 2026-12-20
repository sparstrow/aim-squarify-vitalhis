import { z } from 'zod';
import { draftWarningSchema, isWarningNote } from './schedule.ts';

/**
 * Programs & events (step 1): camps and multi-day group programs. Each day has therapists (one
 * Clockify entry per therapist per day on a shared project) and clients, marked per program as
 * prepaid (never goes to Clockify), regular session (a billable session on the client's own project
 * with a therapist and service per day), or null (not chosen yet; no default).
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
    clients: z.array(programPlanClientSchema).max(PROGRAM_CLIENTS_MAX),
    days: z.array(programPlanDaySchema).max(PROGRAM_DAYS_MAX),
  })
  .strict()
  .refine((p) => new Set(p.clients.map((c) => c.clientId)).size === p.clients.length, { message: 'Each client once per program.', path: ['clients'] })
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

const namedOption = z.object({ id: z.string().uuid(), name: z.string() });

export const programOptionsSchema = z.object({
  clients: z.array(namedOption),
  staff: z.array(namedOption),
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
