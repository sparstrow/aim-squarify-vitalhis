import { z } from 'zod';
import { auditSearchSchema } from './audit.ts';
import { appointmentsQuerySchema } from './appointments.ts';
import { notesQuerySchema } from './notes.ts';
import { clientsQuerySchema } from './clients.ts';

/**
 * Excel export of the app's tables (needs `data.export` on top of the table's read
 * permission). The request says which rows and which columns, in the order they're on screen; the
 * server builds the .xlsx from its own data. POST bodies, so names never land in a URL.
 */
export const EXPORT_SCOPES = ['selected', 'page', 'all'] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

export const EXPORT_MAX_ROWS = 10_000;

export const CLIENT_EXPORT_COLUMNS = [
  'name',
  'careStatus',
  'missing',
  'priceGroup',
  'services',
  'dyad',
  'goal',
  'standing',
  'gender',
  'dateOfBirth',
  'age',
  'startDate',
  'availability',
  'sessionDays',
  'lastSession',
  'nextSession',
] as const;
export type ClientExportColumn = (typeof CLIENT_EXPORT_COLUMNS)[number];

export const STAFF_EXPORT_COLUMNS = [
  'name',
  'status',
  'missing',
  'services',
  'availability',
  'weekHours',
  'booking',
  'gender',
  'workSettings',
  'jobTitle',
  'joined',
  'lastDay',
  'account',
  'lastSession',
  'nextSession',
  'sessions',
  'hours',
] as const;
export type StaffExportColumn = (typeof STAFF_EXPORT_COLUMNS)[number];

const columnsOf = <T extends readonly [string, ...string[]]>(keys: T) =>
  z
    .array(z.enum(keys))
    .min(1)
    .max(keys.length)
    .refine((cols) => new Set(cols).size === cols.length, 'Each column once.');

/** Row ids in the order they're on screen; the file keeps that order. */
const rowIds = z.array(z.string().uuid()).min(1).max(EXPORT_MAX_ROWS);

export const clientsExportSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.enum(['selected', 'page']), columns: columnsOf(CLIENT_EXPORT_COLUMNS), ids: rowIds }),
  // Every client in the current view: the table's own search, tab, filter, grouping and sort.
  // `page` and `pageSize` are ignored.
  z.object({ scope: z.literal('all'), columns: columnsOf(CLIENT_EXPORT_COLUMNS), query: clientsQuerySchema }),
]);
export type ClientsExport = z.input<typeof clientsExportSchema>;

/** The Staff table is filtered in the browser, so every scope sends ids. */
export const staffExportSchema = z.object({
  scope: z.enum(EXPORT_SCOPES),
  columns: columnsOf(STAFF_EXPORT_COLUMNS),
  ids: rowIds,
});
export type StaffExport = z.input<typeof staffExportSchema>;

/**
 * Appointments. Ticked rows and this page send ids (on-screen order); "all" sends the table's own
 * query (`page` and `pageSize` ignored). `amount` needs billing.read.
 */
export const APPOINTMENT_EXPORT_COLUMNS = [
  'client', 'date', 'start', 'end', 'service', 'staff', 'location', 'room', 'status', 'type', 'coveringFor', 'billable', 'tags', 'duration', 'amount', 'warnings',
] as const;
export type AppointmentExportColumn = (typeof APPOINTMENT_EXPORT_COLUMNS)[number];

export const appointmentsExportSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.enum(['selected', 'page']), columns: columnsOf(APPOINTMENT_EXPORT_COLUMNS), ids: rowIds }),
  z.object({ scope: z.literal('all'), columns: columnsOf(APPOINTMENT_EXPORT_COLUMNS), query: appointmentsQuerySchema }),
]);
export type AppointmentsExport = z.input<typeof appointmentsExportSchema>;

/**
 * Services. Filtered in the browser, so both scopes send ids. Besides the fixed columns, each price
 * group's rate column is `rate:<priceGroupId>` (needs billing.read).
 */
export const SERVICE_EXPORT_COLUMNS = ['name', 'discipline', 'status', 'kind', 'sessions', 'clients'] as const;
export type ServiceExportColumn = (typeof SERVICE_EXPORT_COLUMNS)[number] | `rate:${string}`;

const serviceColumn = z.union([z.enum(SERVICE_EXPORT_COLUMNS), z.templateLiteral(['rate:', z.string().uuid()])]);
export const servicesExportSchema = z.object({
  scope: z.enum(['selected', 'all']),
  columns: z
    .array(serviceColumn)
    .min(1)
    .max(40)
    .refine((cols) => new Set(cols).size === cols.length, 'Each column once.'),
  ids: rowIds,
});
export type ServicesExport = z.input<typeof servicesExportSchema>;

/** Notes: every note matching the page's filters, not just the newest 200 shown (`limit` ignored). */
export const notesExportSchema = z.object({ query: notesQuerySchema });
export type NotesExport = z.input<typeof notesExportSchema>;

/** Audit log: the events loaded on screen (ids), or the first EXPORT_MAX_ROWS matching the table's filter and sort. */
export const auditExportSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('page'), ids: z.array(z.string().regex(/^\d{1,18}$/)).min(1).max(EXPORT_MAX_ROWS) }),
  z.object({ scope: z.literal('all'), query: auditSearchSchema.optional() }),
]);
export type AuditExport = z.input<typeof auditExportSchema>;

/** The rooms table of one location (or one unit), with the week's use as shown. */
export const roomsExportSchema = z.object({
  locationId: z.string().uuid(),
  unitId: z.string().uuid().nullable(),
  /** Monday of the week on screen. */
  week: z.iso.date(),
});
export type RoomsExport = z.input<typeof roomsExportSchema>;
// Roles & access (POST /api/roles/export) takes no options: the whole saved matrix.
