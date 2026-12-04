import { z } from 'zod';

/**
 * Clients = Clockify projects, synced in (created and renamed in Clockify). The services a client
 * takes are ours: picked here from the services catalogue (Clockify task names) and used for scheduling.
 */

export const CLIENT_STATUSES = ['active', 'archived', 'all'] as const;
export const CLIENT_PAGE_SIZES = [100, 200, 500] as const;

/** POST body, so search text (a client's name) never lands in a URL. */
export const clientsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(CLIENT_STATUSES).default('active'),
  /** A service id: clients taking it. 'none': clients with no services picked yet. */
  service: z.union([z.string().uuid(), z.literal('none')]).optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.union([z.literal(100), z.literal(200), z.literal(500)]).default(100),
});
export type ClientsQuery = z.input<typeof clientsQuerySchema>;

export const serviceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** False once no active Clockify project has a task with this name. */
  active: z.boolean(),
});
export type Service = z.infer<typeof serviceSchema>;
export const servicesResponseSchema = z.object({ services: z.array(serviceSchema) });
export type ServicesResponse = z.infer<typeof servicesResponseSchema>;

export const clientSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string(),
  name: z.string(),
  archived: z.boolean(),
  services: z.array(serviceSchema),
  /** Latest session that has started, and the next one ahead (sessions logged ahead in Clockify). */
  lastSessionAt: z.string().nullable(),
  nextSessionAt: z.string().nullable(),
});
export type Client = z.infer<typeof clientSchema>;

export const clientsResponseSchema = z.object({
  clients: z.array(clientSchema),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
});
export type ClientsResponse = z.infer<typeof clientsResponseSchema>;

export const clientSessionSchema = z.object({
  id: z.string().uuid(),
  startAt: z.string(),
  endAt: z.string().nullable(),
  durationSeconds: z.number().int().nullable(),
  serviceName: z.string().nullable(),
  staffName: z.string().nullable(),
});
export type ClientSession = z.infer<typeof clientSessionSchema>;

export const clientDetailSchema = clientSchema.extend({
  /** Sessions in the last 12 months, and the 10 most recent. */
  sessionsLastYear: z.number().int(),
  recentSessions: z.array(clientSessionSchema),
});
export type ClientDetail = z.infer<typeof clientDetailSchema>;

/** The full list of services the client takes (replaces the current list). */
export const clientServicesUpdateSchema = z.object({
  serviceIds: z.array(z.string().uuid()).max(50),
});
export type ClientServicesUpdate = z.input<typeof clientServicesUpdateSchema>;
