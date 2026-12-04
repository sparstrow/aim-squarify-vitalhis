import { z } from 'zod';

/**
 * Appointments = sessions logged in Clockify and synced into the app.
 * Client = Clockify project, service = Clockify task, staff = Clockify user.
 *
 * The query is a POST body, not URL parameters: search text can contain a
 * client's name, and URLs end up in logs and browser history.
 */
export const appointmentsQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
    search: z.string().trim().max(100).optional(),
    /** A location name (case-insensitive), or null for sessions with no location set. Omit for all. */
    location: z.string().trim().min(1).max(100).nullable().optional(),
    /** A room, same rules as location. */
    room: z.string().trim().min(1).max(100).nullable().optional(),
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
  tags: z.array(z.string()),
  billable: z.boolean(),
  amountCents: z.number().int().nullable(),
  currency: z.string().nullable(),
});
export type Appointment = z.infer<typeof appointmentSchema>;

export const appointmentsSummarySchema = z.object({
  count: z.number().int(),
  totalSeconds: z.number().int(),
  billableAmountCents: z.number().int(),
  currency: z.string().nullable(),
});
export type AppointmentsSummary = z.infer<typeof appointmentsSummarySchema>;

export const appointmentsResponseSchema = z.object({
  appointments: z.array(appointmentSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** Totals for the whole filter, not just this page. summary.count gives the number of pages. */
  summary: appointmentsSummarySchema,
});
export type AppointmentsResponse = z.infer<typeof appointmentsResponseSchema>;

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
