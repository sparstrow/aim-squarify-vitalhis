import { z } from 'zod';
import { serviceDatesSchema } from './offered-services.ts';
import { PAGE_SIZES } from './appointments.ts';
import { standingSessionSchema, type StandingWarning } from './schedule.ts';
import { BOOKING_STATUSES } from './staff.ts';
import { filterTreeSchema, type FilterTree } from './table-filter.ts';

/**
 * The Standing sessions page: every client's standing weekly sessions in one table. Adding and
 * changing one uses the per-client routes (schedule.ts); this file has the list, export and bulk
 * changes. PHI: everything needs `schedule.plan` and is audited, but someone who sees only their own
 * sessions (`appointments.read_own`) can list their own recurring ones.
 */

/** Current = still has a date to come; To check = current with warnings; Ended = no more dates. */
export const STANDING_TABS = ['current', 'to_check', 'ended', 'all'] as const;
export type StandingTab = (typeof STANDING_TABS)[number];

export const STANDING_GROUP_BY = ['none', 'client', 'service', 'staff', 'location', 'room', 'weekday'] as const;
export type StandingGroupBy = (typeof STANDING_GROUP_BY)[number];

export const STANDING_SORT_KEYS = ['client', 'day', 'time', 'service', 'staff', 'location', 'room', 'duration', 'startsOn', 'endsOn', 'checks'] as const;
export type StandingSortKey = (typeof STANDING_SORT_KEYS)[number];

/** `start` is the start time ("HH:MM"); `checks` is a warning kind, and empty means nothing to check. */
export const STANDING_FILTER_FIELDS = ['client', 'service', 'staff', 'location', 'room', 'weekday', 'start', 'duration', 'startsOn', 'endsOn', 'checks'] as const;
export type StandingFilterField = (typeof STANDING_FILTER_FIELDS)[number];
export type StandingFilterTree = FilterTree<StandingFilterField>;

export const standingFilterSchema = filterTreeSchema(STANDING_FILTER_FIELDS);
export const standingSortSchema = z.object({ key: z.enum(STANDING_SORT_KEYS), dir: z.enum(['asc', 'desc']) });
export type StandingSort = z.infer<typeof standingSortSchema>;

export const standingQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  tab: z.enum(STANDING_TABS).default('current'),
  /** One therapist's or one client's, for their profile. */
  staffId: z.string().uuid().optional(),
  clientId: z.string().uuid().optional(),
  filter: standingFilterSchema.optional(),
  /** Only the ones with something to check (notes don't count), on any tab. */
  onlyWarnings: z.boolean().default(false),
  groupBy: z.enum(STANDING_GROUP_BY).default('none'),
  sort: standingSortSchema.optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.union(PAGE_SIZES.map((n) => z.literal(n))).default(100),
});
export type StandingQuery = z.input<typeof standingQuerySchema>;

export const standingListRowSchema = standingSessionSchema.extend({ clientName: z.string() });
export type StandingListRow = z.infer<typeof standingListRowSchema>;

const bucketSchema = z.object({ value: z.string().nullable(), count: z.number().int() });

export const standingListResponseSchema = z.object({
  rows: z.array(standingListRowSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** Over every match, not just this page: how many, their minutes in a week (every 2 weeks counts for half), and how many have something to check. */
  summary: z.object({ count: z.number().int(), minutes: z.number(), withWarnings: z.number().int() }),
  tabCounts: z.object({ current: z.number().int(), to_check: z.number().int(), ended: z.number().int(), all: z.number().int() }),
  groups: z.array(z.object({ key: z.string().nullable(), count: z.number().int(), minutes: z.number() })).optional(),
  /** For the calendar view's colours. */
  disciplines: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** Only their own sessions are listed: how many staff members the account is linked to. No warnings are given then. */
  own: z.object({ linkedStaff: z.number().int() }).optional(),
  /** Values for the Filter menu, counted over the open tab (before search and filters). */
  facets: z.object({
    client: z.array(bucketSchema),
    service: z.array(bucketSchema),
    staff: z.array(bucketSchema),
    location: z.array(bucketSchema),
    room: z.array(bucketSchema),
    weekday: z.array(bucketSchema),
    start: z.array(bucketSchema),
    checks: z.array(bucketSchema),
  }),
});
export type StandingListResponse = z.infer<typeof standingListResponseSchema>;

/** GET /api/standing-sessions/options: the clients and therapists to pick from. */
export const standingOptionsSchema = z.object({
  clients: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** serviceIds: the client services each therapist offers, so the bulk edit can list those who offer the selected rows' services. */
  staff: z.array(z.object({ id: z.string().uuid(), name: z.string(), bookingStatus: z.enum(BOOKING_STATUSES), serviceIds: z.array(z.string().uuid()), serviceDates: serviceDatesSchema })),
});
export type StandingOptions = z.infer<typeof standingOptionsSchema>;

// ─── Export ───

export const STANDING_EXPORT_COLUMNS = ['client', 'day', 'repeats', 'start', 'end', 'duration', 'service', 'staff', 'location', 'room', 'startsOn', 'endsOn', 'checks'] as const;
export type StandingExportColumn = (typeof STANDING_EXPORT_COLUMNS)[number];

const exportColumns = z.array(z.enum(STANDING_EXPORT_COLUMNS)).min(1).max(STANDING_EXPORT_COLUMNS.length);
export const standingExportSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('all'), columns: exportColumns, query: standingQuerySchema }),
  z.object({ scope: z.enum(['selected', 'page']), columns: exportColumns, ids: z.array(z.string().uuid()).min(1).max(500) }),
]);
export type StandingExport = z.input<typeof standingExportSchema>;

/** Short names for the Warnings column of the export (the table words them in full). */
export const STANDING_WARNING_LABELS: Record<StandingWarning['kind'], string> = {
  not_employed: 'Outside therapist’s first and last day',
  time_off: 'Therapist on time off',
  outside_hours: 'Outside therapist’s hours',
  wrong_location: 'Therapist works elsewhere then',
  before_client_start: 'Starts before client’s start date',
  last_day: 'Runs past therapist’s last day',
  not_bookable: 'Therapist not taking sessions',
  new_client: 'Therapist takes no new clients',
  therapist_clash: 'Therapist double-booked',
  dyad: 'Dyad',
  dyad_refused: 'Dyad refused',
  keep_therapist: 'Not the client’s therapist',
  sibling_apart: 'Sibling apart',
  not_stacked: 'Not stacked',
  split_days: 'Day split',
  client_clash: 'Client double-booked',
  travel_gap: 'Too little time to travel between locations',
  no_hours: 'No hours set',
  hours_change: 'Clashes with therapist’s later hours',
  needs_assistant: 'Needs a therapist assistant',
  other_location: 'Not the client’s usual location',
  client_away: 'Client away',
  service_held: 'Service on hold',
  service_ended: 'Service ended',
  wrong_setting: 'Therapist doesn’t work in this setting',
  service_not_offered: 'Therapist doesn’t offer this service',
  client_excluded: 'Can’t be booked together',
  gender_rule: 'Male therapist with a female client',
  outside_availability: 'Outside when the client can come',
};

// ─── Bulk changes ───

export const STANDING_BULK_MAX = 200;
const bulkIds = z.array(z.string().uuid()).min(1).max(STANDING_BULK_MAX);
const place = z
  .string()
  .trim()
  .max(120)
  .nullable()
  .transform((v) => v || null);

/** Only the fields sent are changed. `place` sets both (null clears); `endsOn` null = ongoing. */
export const standingBulkUpdateSchema = z.object({
  ids: bulkIds,
  changes: z
    .object({
      staffId: z.string().uuid().optional(),
      place: z
        .object({ location: place, room: place })
        .refine((p) => !p.room || !!p.location, { message: 'Pick a location for the room', path: ['room'] })
        .optional(),
      endsOn: z.iso.date().nullable().optional(),
    })
    .strict()
    .refine((c) => Object.values(c).some((v) => v !== undefined), { message: 'Turn on a field to change' }),
});
export type StandingBulkUpdate = z.input<typeof standingBulkUpdateSchema>;

export const standingBulkDeleteSchema = z.object({ ids: bulkIds });
export type StandingBulkDelete = z.input<typeof standingBulkDeleteSchema>;

export const standingBulkResultSchema = z.object({
  done: z.number().int(),
  unchanged: z.number().int(),
  failed: z.number().int(),
  results: z.array(z.object({ id: z.string(), status: z.enum(['done', 'unchanged', 'failed']), message: z.string().optional() })),
});
export type StandingBulkResult = z.infer<typeof standingBulkResultSchema>;
