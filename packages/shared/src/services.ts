import { z } from 'zod';
import { PRICE_GROUP_KINDS } from './clients.ts';

/**
 * The services catalogue (Clockify task names) with each price group's rates. Price groups are
 * Clockify template projects ("Project Template - Brampton" = Brampton) plus one Custom rates group.
 */

export const SERVICE_KINDS = ['client', 'internal'] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const priceGroupSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  kind: z.enum(PRICE_GROUP_KINDS),
  /** Active clients on this group. */
  clientCount: z.number().int(),
});
export type PriceGroupSummary = z.infer<typeof priceGroupSummarySchema>;

export const catalogServiceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  active: z.boolean(),
  kind: z.enum(SERVICE_KINDS),
  /** Hourly rate in cents per template price group id; a group that doesn't price it is absent. */
  rates: z.record(z.string(), z.number().int()),
  currency: z.string().nullable(),
  /** Sessions last week: the previous Monday to Sunday, in the clinic's time zone. */
  sessionsLastWeek: z.number().int(),
  /** Active clients who have it picked. */
  clientCount: z.number().int(),
});
export type CatalogService = z.infer<typeof catalogServiceSchema>;

/** Counts only: no client names. */
export const rateCheckSchema = z.object({
  /** Active clients with no price group yet. */
  unassigned: z.number().int(),
  /** Of those, how many a suggestion exists for (a template, or Custom rates), per group id. */
  suggested: z.record(z.string(), z.number().int()),
  /** Unassigned clients with no suggestion (no comparable rates, or several templates match). */
  noSuggestion: z.number().int(),
  /** Clients on a group their Clockify rates don't match. */
  mismatched: z.number().int(),
});
export type RateCheck = z.infer<typeof rateCheckSchema>;

export const servicesCatalogSchema = z.object({
  /** The week sessionsLastWeek counts: Monday and Sunday as YYYY-MM-DD (clinic time zone). */
  lastWeek: z.object({ from: z.string(), to: z.string() }),
  priceGroups: z.array(priceGroupSummarySchema),
  services: z.array(catalogServiceSchema),
  rateCheck: rateCheckSchema,
});
export type ServicesCatalog = z.infer<typeof servicesCatalogSchema>;

export const serviceUpdateSchema = z.object({ kind: z.enum(SERVICE_KINDS) });
export type ServiceUpdate = z.infer<typeof serviceUpdateSchema>;

export const assignSuggestedResultSchema = z.object({ assigned: z.number().int() });
export type AssignSuggestedResult = z.infer<typeof assignSuggestedResultSchema>;

export const SERVICE_BULK_MAX = 200;
export const serviceBulkUpdateSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(SERVICE_BULK_MAX),
  kind: z.enum(SERVICE_KINDS),
});
export type ServiceBulkUpdate = z.infer<typeof serviceBulkUpdateSchema>;
export const serviceBulkResultSchema = z.object({ updated: z.number().int(), unchanged: z.number().int() });
export type ServiceBulkResult = z.infer<typeof serviceBulkResultSchema>;
