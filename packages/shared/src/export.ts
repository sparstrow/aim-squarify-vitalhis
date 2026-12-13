import { z } from 'zod';
import { clientsQuerySchema } from './clients.ts';

/**
 * Excel export of the Clients and Staff tables (needs `data.export` on top of the table's read
 * permission). The request says which rows and which columns, in the order they're on screen; the
 * server builds the .xlsx from its own data. POST bodies, so names never land in a URL.
 */
export const EXPORT_SCOPES = ['selected', 'page', 'all'] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

export const EXPORT_MAX_ROWS = 10_000;

export const CLIENT_EXPORT_COLUMNS = ['name', 'careStatus', 'priceGroup', 'services', 'lastSession', 'nextSession'] as const;
export type ClientExportColumn = (typeof CLIENT_EXPORT_COLUMNS)[number];

export const STAFF_EXPORT_COLUMNS = ['name', 'status', 'services', 'account', 'lastSession', 'nextSession', 'sessions', 'hours'] as const;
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
