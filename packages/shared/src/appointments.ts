import { z } from 'zod';
import { BULK_EDIT_MAX } from './limits.ts';
import { repeatWeeksSchema } from './repeat.ts';
import { usualLocationSchema } from './service-locations.ts';
import { filterTreeSchema } from './table-filter.ts';
import { BOOKING_STATUSES, WORK_SETTINGS } from './staff.ts';
import { SESSION_STATUS_KINDS } from './name-rules.ts';
import { sessionTypeChange, sessionTypeFields } from './session-type.ts';
import { timeOffFields } from './time-off-sessions.ts';
import { draftWarningSchema } from './schedule.ts';
import { cancellationResultSchema, type CancellationResult } from './status-billing.ts';

/**
 * Appointments = sessions logged in Clockify and synced into the app.
 * Client = Clockify project, service = Clockify task, staff = Clockify user.
 *
 * The query is a POST body, not URL parameters: search text and filter values
 * can contain a client's name, and URLs end up in logs and browser history.
 */

export const APPOINTMENT_TABS = ['all', 'billable', 'non_billable'] as const;
export type AppointmentTab = (typeof APPOINTMENT_TABS)[number];

/**
 * `startTime` / `endTime` are clinic clock times ("HH:MM"); `amount` is in dollars and needs billing access.
 * `warnings` is a warning kind (notes left out), empty = nothing to check; it needs `schedule.plan`.
 */
export const APPOINTMENT_FILTER_FIELDS = ['client', 'service', 'staff', 'location', 'room', 'status', 'type', 'coveringFor', 'billable', 'tags', 'startTime', 'endTime', 'duration', 'amount', 'date', 'warnings'] as const;
export type AppointmentFilterField = (typeof APPOINTMENT_FILTER_FIELDS)[number];

export const APPOINTMENT_GROUP_BY = ['none', 'client', 'service', 'staff', 'location', 'room', 'status', 'type', 'date', 'billable'] as const;
export type AppointmentGroupBy = (typeof APPOINTMENT_GROUP_BY)[number];

export const APPOINTMENT_SORT_KEYS = ['start', 'startTime', 'endTime', 'client', 'service', 'staff', 'location', 'room', 'status', 'type', 'billable', 'tags', 'duration', 'amount', 'warnings'] as const;
export type AppointmentSortKey = (typeof APPOINTMENT_SORT_KEYS)[number];

export const appointmentFilterTreeSchema = filterTreeSchema(APPOINTMENT_FILTER_FIELDS);
export type AppointmentFilterTree = z.infer<typeof appointmentFilterTreeSchema>;

export const appointmentSortSchema = z.object({
  key: z.enum(APPOINTMENT_SORT_KEYS),
  dir: z.enum(['asc', 'desc']),
});
export type AppointmentSort = z.infer<typeof appointmentSortSchema>;

export const appointmentsQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
    search: z.string().trim().max(100).optional(),
    /** A location name (case-insensitive), or null for sessions with no location set. Omit for all. */
    location: z.string().trim().min(1).max(100).nullable().optional(),
    /** A room, same rules as location. */
    room: z.string().trim().min(1).max(100).nullable().optional(),
    tab: z.enum(APPOINTMENT_TABS).default('all'),
    filter: appointmentFilterTreeSchema.optional(),
    /**
     * Check the sessions, which needs `schedule.plan`: `show` adds each one's warnings and how many have
     * one; `only` also leaves out those with nothing to check. Omit to skip the checks.
     */
    warnings: z.enum(['show', 'only']).optional(),
    groupBy: z.enum(APPOINTMENT_GROUP_BY).default('none'),
    sort: appointmentSortSchema.optional(),
    /** 1-based page number. */
    page: z.number().int().min(1).max(10_000).default(1),
    pageSize: z.union([z.literal(100), z.literal(200), z.literal(500)]).default(100),
  })
  .refine((q) => new Date(q.from) < new Date(q.to), { message: 'from must be before to', path: ['to'] })
  .refine((q) => new Date(q.to).getTime() - new Date(q.from).getTime() <= 400 * 86_400_000, {
    message: 'range is limited to about a year',
    path: ['to'],
  });
/** Rows-per-page choices. */
export const PAGE_SIZES = [100, 200, 500] as const;
export type AppointmentsQuery = z.input<typeof appointmentsQuerySchema>;

/**
 * A session that is one of a weekly series: `standing` = made from a client's standing session (the
 * "Make sessions ahead" job or a published draft week), `booked` = booked with "Repeats weekly".
 */
export const SERIES_KINDS = ['standing', 'booked'] as const;
export type SeriesKind = (typeof SERIES_KINDS)[number];

/** The profiles behind a session's names. Each is left out for someone who can't open it, or when the name matches no profile. */
export const sessionPeopleFields = {
  /** Needs clients.read. */
  clientId: z.string().uuid().optional(),
  /** Needs staff.read. */
  staffId: z.string().uuid().optional(),
};
export type SessionPeople = { clientId?: string; staffId?: string };

export const appointmentSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string(),
  startAt: z.string(),
  endAt: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  clientName: z.string().nullable(),
  serviceName: z.string().nullable(),
  staffName: z.string().nullable(),
  location: z.string().nullable(),
  room: z.string().nullable(),
  /** What to show (`shownStatus`), without "(Billable)" words for people without billing.status. Null: not known. */
  status: z.object({ label: z.string(), kind: z.enum(SESSION_STATUS_KINDS) }).nullable(),
  tags: z.array(z.string()),
  /** Null without billing.status. */
  billable: z.boolean().nullable(),
  amountCents: z.number().int().nullable(),
  currency: z.string().nullable(),
  /** The client needs a therapist assistant for this service and no assistant session covers it. */
  assistantMissing: z.boolean().optional(),
  /**
   * Problems found by the scheduling checks, when asked for (`warnings` in the query). Left out for a
   * session that isn't checked: cancelled, still running, or not a client session.
   */
  warnings: z.array(draftWarningSchema).optional(),
  /** Part of a recurring series (left out when it isn't). */
  recurring: z.enum(SERIES_KINDS).optional(),
  ...sessionPeopleFields,
  ...sessionTypeFields,
  ...timeOffFields,
});
export type Appointment = z.infer<typeof appointmentSchema>;

export const appointmentsSummarySchema = z.object({
  count: z.number().int(),
  totalSeconds: z.number().int(),
  /** Hours of the billable sessions; the rest are non-billable. Null without billing.status. */
  billableSeconds: z.number().int().nullable(),
  billableAmountCents: z.number().int(),
  currency: z.string().nullable(),
  /** How many of them have something to check, when `warnings` was asked for. */
  withWarnings: z.number().int().optional(),
});
export type AppointmentsSummary = z.infer<typeof appointmentsSummarySchema>;

export const appointmentsTabCountsSchema = z.object({
  all: z.number().int(),
  billable: z.number().int(),
  non_billable: z.number().int(),
});
export type AppointmentsTabCounts = z.infer<typeof appointmentsTabCountsSchema>;

export const appointmentGroupSummarySchema = z.object({
  key: z.string().nullable(),
  count: z.number().int(),
  totalSeconds: z.number().int(),
});
export type AppointmentGroupSummary = z.infer<typeof appointmentGroupSummarySchema>;

export const appointmentsResponseSchema = z.object({
  appointments: z.array(appointmentSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** Totals for the whole filter, not just this page. summary.count gives the number of pages. */
  summary: appointmentsSummarySchema,
  /** Counts per tab for the current filter (excluding the tab itself). */
  tabCounts: appointmentsTabCountsSchema,
  /** Group totals across the whole filtered set (present when groupBy !== 'none', capped at 500). */
  groups: z.array(appointmentGroupSummarySchema).optional(),
  /**
   * Present when the signed-in account sees only its own sessions (appointments.read_own):
   * how many Clockify staff it is linked to. Amounts are left out (null / 0) for these accounts.
   */
  own: z.object({ linkedStaff: z.number().int() }).optional(),
});
export type AppointmentsResponse = z.infer<typeof appointmentsResponseSchema>;

export const appointmentsFacetsQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  })
  .refine((q) => new Date(q.from) < new Date(q.to), { message: 'from must be before to', path: ['to'] })
  .refine((q) => new Date(q.to).getTime() - new Date(q.from).getTime() <= 400 * 86_400_000, {
    message: 'range is limited to about a year',
    path: ['to'],
  });
export type AppointmentsFacetsQuery = z.input<typeof appointmentsFacetsQuerySchema>;

export const facetBucketSchema = z.object({
  value: z.string().nullable(),
  count: z.number().int(),
});
export type FacetBucket = z.infer<typeof facetBucketSchema>;

export const appointmentsFacetsResponseSchema = z.object({
  client: z.array(facetBucketSchema),
  service: z.array(facetBucketSchema),
  staff: z.array(facetBucketSchema),
  location: z.array(facetBucketSchema),
  room: z.array(facetBucketSchema),
  status: z.array(facetBucketSchema),
  /** Values are SESSION_TYPES; null = not set. */
  type: z.array(facetBucketSchema),
  /** Coverage only: whose session it was (null = not known). */
  coveringFor: z.array(facetBucketSchema),
  tags: z.array(facetBucketSchema),
  startTime: z.array(facetBucketSchema),
  endTime: z.array(facetBucketSchema),
  /** Sessions per warning kind (null = nothing to check). Only with `schedule.plan`. */
  warnings: z.array(facetBucketSchema).optional(),
});
export type AppointmentsFacetsResponse = z.infer<typeof appointmentsFacetsResponseSchema>;

/** Values found on synced sessions for one Clockify custom field (location, room). */
export const filterOptionSchema = z.object({
  /** False when the field isn't configured on the server. */
  enabled: z.boolean(),
  values: z.array(z.object({ name: z.string(), count: z.number().int() })),
  notSetCount: z.number().int(),
});
export type FilterOption = z.infer<typeof filterOptionSchema>;

export const appointmentFilterOptionsSchema = z.object({ location: filterOptionSchema, room: filterOptionSchema });
export type AppointmentFilterOptions = z.infer<typeof appointmentFilterOptionsSchema>;

export const SYNC_RUN_STATUSES = ['running', 'succeeded', 'failed'] as const;

export const syncRunSchema = z.object({
  status: z.enum(SYNC_RUN_STATUSES),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  fetched: z.number().int(),
  inserted: z.number().int(),
  updated: z.number().int(),
  removed: z.number().int(),
  error: z.string().nullable(),
});
export type SyncRun = z.infer<typeof syncRunSchema>;

export const syncStatusSchema = z.object({
  /** False until CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS are set on the server. */
  configured: z.boolean(),
  workspaces: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      lastRun: syncRunSchema.nullable(),
      lastSuccessAt: z.string().nullable(),
    }),
  ),
});
export type SyncStatus = z.infer<typeof syncStatusSchema>;

// ─── One appointment, and editing it (writes go to Clockify) ───

export const appointmentDetailSchema = appointmentSchema.extend({
  projectId: z.string().nullable(),
  taskId: z.string().nullable(),
  tagIds: z.array(z.string()),
  /** The Session Status saved in Clockify (same words left out as `status`), or null when blank. */
  savedStatus: z.string().nullable(),
  /** Locked in Clockify (approved, or in a locked period): can't be edited here. */
  locked: z.boolean(),
});
export type AppointmentDetail = z.infer<typeof appointmentDetailSchema>;

const clockifyId = z.string().regex(/^[a-zA-Z0-9]{1,64}$/);
const optionalText = z
  .string()
  .trim()
  .max(100)
  .nullable()
  .transform((v) => (v ? v.replace(/\s+/g, ' ') : null));

/** The full editable state of a session. Fields not here (staff, notes) are kept as they are in Clockify. */
export const appointmentUpdateSchema = z
  .object({
    projectId: clockifyId,
    taskId: clockifyId.nullable(),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    /** Left out to keep it as it is. Needs billing.status. */
    billable: z.boolean().optional(),
    tagIds: z.array(clockifyId).max(50),
    location: optionalText,
    room: optionalText,
    /** One of the edit options' statuses, as listed there. Left out to keep it as it is. */
    status: z.string().trim().min(1).max(100).optional(),
    /** With a late cancellation status, while the cancellation policy is on: false charges the fee and keeps the client's free one. Left out: the free one is used when there is one. */
    useFree: z.boolean().optional(),
    /**
     * A new therapist (our staff id). Clockify can't move an entry to another user, so the session is
     * created for them and the old one deleted. Needs appointments.create and appointments.delete too.
     */
    staffId: z.string().uuid().optional(),
    ...sessionTypeChange,
  })
  .refine((u) => new Date(u.start) < new Date(u.end), { message: 'end must be after start', path: ['end'] })
  .refine((u) => new Date(u.end).getTime() - new Date(u.start).getTime() <= 24 * 3_600_000, {
    message: 'a session is at most 24 hours',
    path: ['end'],
  });
export type AppointmentUpdate = z.input<typeof appointmentUpdateSchema>;

/** What saving a session answers with besides the session: what the cancellation policy did, for the pop-up. */
export type AppointmentSaved = AppointmentDetail & { cancellations?: CancellationResult[] };

// ─── Bulk edit: the same change applied to many sessions ───

/** Most sessions one bulk edit can change (the largest page). */
export { BULK_EDIT_MAX };
export const TAG_MODES = ['add', 'remove', 'replace'] as const;

/** Only the fields present are changed; everything else on each session stays as it is. */
export const appointmentBulkChangesSchema = z
  .object({
    billable: z.boolean().optional(),
    /** Client and service go together: a service belongs to one client. */
    client: z.object({ projectId: clockifyId, taskId: clockifyId.nullable() }).optional(),
    /** null clears the field. */
    location: optionalText.optional(),
    room: optionalText.optional(),
    status: z.string().trim().min(1).max(100).optional(),
    /** As on a single session: false charges the fee and keeps each client's free one. */
    useFree: z.boolean().optional(),
    ...sessionTypeChange,
    tags: z.object({ mode: z.enum(TAG_MODES), tagIds: z.array(clockifyId).max(50) }).optional(),
  })
  .refine((c) => Object.entries(c).some(([k, v]) => k !== 'useFree' && v !== undefined), { message: 'pick at least one field to change' })
  .refine((c) => !c.tags || c.tags.mode === 'replace' || c.tags.tagIds.length > 0, { message: 'pick tags', path: ['tags'] });
export type AppointmentBulkChanges = z.input<typeof appointmentBulkChangesSchema>;

export const appointmentBulkUpdateSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(BULK_EDIT_MAX),
  changes: appointmentBulkChangesSchema,
});
export type AppointmentBulkUpdate = z.input<typeof appointmentBulkUpdateSchema>;

export const BULK_RESULT_STATUSES = ['updated', 'unchanged', 'failed'] as const;
export const appointmentBulkResultSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      status: z.enum(BULK_RESULT_STATUSES),
      /** For failures: a code (locked, changed_in_clockify, not_found, running, clockify_failed) and a safe message. */
      code: z.string().optional(),
      message: z.string().optional(),
    }),
  ),
  updated: z.number().int(),
  unchanged: z.number().int(),
  failed: z.number().int(),
  /** Late and free cancellations among them: what the cancellation policy did with each. */
  cancellations: z.array(cancellationResultSchema).optional(),
});
export type AppointmentBulkResult = z.infer<typeof appointmentBulkResultSchema>;

// ─── Bulk delete: removes the sessions in Clockify (permanent there) ───

export const appointmentBulkDeleteSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(BULK_EDIT_MAX) });
export type AppointmentBulkDelete = z.input<typeof appointmentBulkDeleteSchema>;

export const appointmentBulkDeleteResultSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      status: z.enum(['deleted', 'failed']),
      /** For failures: locked, changed_in_clockify, not_found, clockify_failed; and a safe message. */
      code: z.string().optional(),
      message: z.string().optional(),
    }),
  ),
  deleted: z.number().int(),
  failed: z.number().int(),
});
export type AppointmentBulkDeleteResult = z.infer<typeof appointmentBulkDeleteResultSchema>;

export const namedOptionSchema = z.object({ id: z.string(), name: z.string() });
export type NamedOption = z.infer<typeof namedOptionSchema>;

/** Choices for the edit form: Clockify projects (clients) and tags. Services come per client. */
export const editOptionsSchema = z.object({
  clients: z.array(namedOptionSchema),
  /** `canAdd` false: an old tag, which can only be taken off a session. */
  tags: z.array(namedOptionSchema.extend({ canAdd: z.boolean() })),
  /** Session Status choices, in Clockify's order. Empty when the field isn't set up: hide the control. */
  statuses: z.array(z.string()),
  /** The one a new session gets unless another is picked; null when the field isn't set up. */
  defaultStatus: z.string().nullable(),
  /** The Session Type field is set up in Clockify, so a type can be picked. */
  typesOn: z.boolean(),
  /** Active therapists, by name: who a session can cover for. */
  therapists: z.array(namedOptionSchema),
});
export type EditOptions = z.infer<typeof editOptionsSchema>;
export const serviceOptionsSchema = z.object({
  /** `usualLocation`: where this client has the service; null = no fixed location, left out = no answer yet. */
  services: z.array(namedOptionSchema.extend({ usualLocation: usualLocationSchema.nullable().optional() })),
  /**
   * Ids (from `services`) of the services the client takes on their profile. Null when the client has
   * none recorded (or isn't in our records), so the picker doesn't narrow by client.
   */
  clientTakes: z.array(z.string()).nullable(),
  /**
   * Ids of the services the therapist (`staffId` in the query) offers. Null when no therapist was
   * asked for or they have none recorded, so the picker doesn't narrow by therapist.
   */
  staffOffers: z.array(z.string()).nullable(),
});
export type ServiceOptions = z.infer<typeof serviceOptionsSchema>;

// ─── Booking: one session, or a repeating series, saved to Clockify ───

/** Most sessions one booking can create (e.g. twice a week for a year). */
export const APPOINTMENT_CREATE_MAX = 104;

const sessionTime = z
  .object({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) })
  .refine((t) => new Date(t.start) < new Date(t.end), { message: 'end must be after start', path: ['end'] })
  .refine((t) => new Date(t.end).getTime() - new Date(t.start).getTime() <= 24 * 3_600_000, { message: 'a session is at most 24 hours', path: ['end'] });

/**
 * New sessions for one therapist and client: the same service, place and tags at each time in
 * `sessions` (one for a single booking, several for a repeating series).
 */
export const appointmentCreateSchema = z
  .object({
    /** Our staff record; its Clockify user gets the sessions. */
    staffId: z.string().uuid(),
    projectId: clockifyId,
    /** Required: the clinic's Clockify workspace requires a task (service) on every entry, and rates come from it. */
    taskId: clockifyId,
    /** Billable unless said otherwise. Needs billing.status. */
    billable: z.boolean().optional(),
    tagIds: z.array(clockifyId).max(50),
    location: optionalText,
    room: optionalText,
    /** Left out: the default status. */
    status: z.string().trim().min(1).max(100).optional(),
    /** Left out: Standing with `standing`, One-time for a single session, else not set. */
    ...sessionTypeChange,
    sessions: z.array(sessionTime).min(1).max(APPOINTMENT_CREATE_MAX),
    /**
     * "Repeats weekly": makes a standing session per weekday and joins `sessions` (the first weeks) to it;
     * the "Make sessions ahead" job makes the later weeks. Needs schedule.plan. Dates are clinic-local.
     */
    standing: z
      .object({
        /** ISO weekdays, 1 = Monday. */
        weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
        startsOn: z.iso.date(),
        endsOn: z.iso.date().nullable(),
        /** Every 2 weeks: counted from the week of `startsOn`. */
        everyWeeks: repeatWeeksSchema.default(1),
        /** Dates left out on purpose: never made later either. */
        skip: z.array(z.iso.date()).max(APPOINTMENT_CREATE_MAX),
      })
      .optional(),
  })
  .superRefine((c, ctx) => {
    const spans = c.sessions.map((t) => [new Date(t.start).getTime(), new Date(t.end).getTime()] as const).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++)
      if (spans[i]![0] < spans[i - 1]![1]) {
        ctx.addIssue({ code: 'custom', message: 'Two of these sessions overlap.', path: ['sessions'] });
        return;
      }
  });
export type AppointmentCreate = z.input<typeof appointmentCreateSchema>;

export const CREATE_RESULT_STATUSES = ['created', 'skipped', 'failed'] as const;
export const appointmentCreateResultSchema = z.object({
  /** One per requested session, in the order sent. */
  results: z.array(
    z.object({
      start: z.string(),
      status: z.enum(CREATE_RESULT_STATUSES),
      /** The new session (created). */
      id: z.string().uuid().optional(),
      /**
       * Why not: duplicate (the same session is already booked), room_full, locked, clockify_failed,
       * unconfirmed (Clockify didn't answer; check after the next sync); and a safe message.
       */
      code: z.string().optional(),
      message: z.string().optional(),
    }),
  ),
  created: z.number().int(),
  skipped: z.number().int(),
  failed: z.number().int(),
});
export type AppointmentCreateResult = z.infer<typeof appointmentCreateResultSchema>;

/** Who sessions can be booked for: active staff with a Clockify user, by name. */
export const createOptionsSchema = z.object({
  /** The "Make sessions ahead" job is switched on: weekly sessions keep being made after the first weeks. */
  autoSessionsOn: z.boolean(),
  /** bookingStatus: not_bookable staff are only offered when searched for. */
  /** workSettings: Clinic, In-home…; the picker sorts those who work in the service's setting first. */
  staff: z.array(z.object({ id: z.string().uuid(), name: z.string(), workspaceId: z.string(), bookingStatus: z.enum(BOOKING_STATUSES), workSettings: z.array(z.enum(WORK_SETTINGS)) })),
  /** Workspaces sessions can be booked in. With one, client and service can be picked before the therapist. */
  workspaceIds: z.array(z.string()),
});
export type CreateOptions = z.infer<typeof createOptionsSchema>;
