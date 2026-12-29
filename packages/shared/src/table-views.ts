import { z } from 'zod';
import { genericFilterTreeSchema } from './table-filter.ts';

/**
 * Server-side saved table views.
 * Views are stored in Postgres (never localStorage) because filter values can
 * contain PHI (such as client names). Search text is deliberately excluded.
 */

/** The calendars have views of their own: each has different modes, so a view belongs to one of them. */
export const CALENDAR_VIEW_KEYS = ['calendar_schedule', 'calendar_staff', 'calendar_clients'] as const;
export type CalendarViewKey = (typeof CALENDAR_VIEW_KEYS)[number];

export const TABLE_KEYS = ['appointments', 'clients', 'services', 'staff', 'standing_sessions', ...CALENDAR_VIEW_KEYS] as const;
export type TableKey = (typeof TABLE_KEYS)[number];

export const TABLE_DENSITIES = ['compact', 'standard', 'comfortable'] as const;
export type TableDensity = (typeof TABLE_DENSITIES)[number];

export const tableViewSortSchema = z.object({
  key: z.string().min(1).max(40),
  dir: z.enum(['asc', 'desc']),
});

/** Saved view configuration. Strictly rejects unknown keys (e.g. search text). */
export const tableViewConfigSchema = z
  .object({
    tab: z.string().min(1).max(40).optional(),
    filter: genericFilterTreeSchema.optional(),
    groupBy: z.string().min(1).max(40).optional(),
    sort: tableViewSortSchema.nullable().optional(),
    columns: z.array(z.string().min(1).max(40)).max(50).optional(),
    pinned: z.record(z.string().min(1).max(40), z.enum(['left', 'right'])).optional(),
    density: z.enum(TABLE_DENSITIES).optional(),
    /** Staff and Client view: list only the people with sessions. */
    onlyWithSessions: z.boolean().optional(),
  })
  .strict();
export type TableViewConfig = z.infer<typeof tableViewConfigSchema>;

export const tableViewsListQuerySchema = z.object({
  table: z.enum(TABLE_KEYS),
});

export const createTableViewSchema = z.object({
  table: z.enum(TABLE_KEYS),
  name: z.string().trim().min(1).max(60),
  isDefault: z.boolean().default(false),
  config: tableViewConfigSchema.default({}),
});
export type CreateTableView = z.input<typeof createTableViewSchema>;

export const updateTableViewSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    isDefault: z.boolean().optional(),
    config: tableViewConfigSchema.optional(),
  })
  .refine((u) => u.name !== undefined || u.isDefault !== undefined || u.config !== undefined, {
    message: 'provide at least one field to update',
  });
export type UpdateTableView = z.input<typeof updateTableViewSchema>;

export const tableViewSchema = z.object({
  id: z.string().uuid(),
  table: z.enum(TABLE_KEYS),
  name: z.string(),
  isDefault: z.boolean(),
  config: tableViewConfigSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TableView = z.infer<typeof tableViewSchema>;

export const tableViewsResponseSchema = z.object({
  views: z.array(tableViewSchema),
});
export type TableViewsResponse = z.infer<typeof tableViewsResponseSchema>;
