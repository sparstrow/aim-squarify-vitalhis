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

/** A discipline (ABA, Speech, OT, ...): a category for services. Ours only, not in Clockify. */
export const disciplineSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** Services in this discipline, inactive ones included. */
  serviceCount: z.number().int(),
});
export type Discipline = z.infer<typeof disciplineSchema>;

export const DISCIPLINE_NAME_MAX = 60;
export const disciplineInputSchema = z.object({ name: z.string().trim().min(1).max(DISCIPLINE_NAME_MAX) });
export type DisciplineInput = z.infer<typeof disciplineInputSchema>;
export const disciplineDeleteResultSchema = z.object({ id: z.string().uuid(), servicesCleared: z.number().int() });
export type DisciplineDeleteResult = z.infer<typeof disciplineDeleteResultSchema>;

export const catalogServiceSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  active: z.boolean(),
  kind: z.enum(SERVICE_KINDS),
  disciplineId: z.string().uuid().nullable(),
  /** Two clients with one therapist at once can be a dyad in this service (both on this service). */
  dyadAllowed: z.boolean(),
  /** Hourly rate in cents per template price group id; a group that doesn't price it is absent. */
  rates: z.record(z.string(), z.number().int()),
  /** By price group: the day its price last changed (clinic day) and what it was; null: it had none. */
  priceChanges: z.record(z.string(), z.object({ from: z.string(), previousCents: z.number().int().nullable() })),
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
  /** By name. */
  disciplines: z.array(disciplineSchema),
  services: z.array(catalogServiceSchema),
  rateCheck: rateCheckSchema,
});
export type ServicesCatalog = z.infer<typeof servicesCatalogSchema>;

/** What a service edit may change: its type, its discipline (null clears it), whether it allows dyads. */
const serviceChanges = {
  kind: z.enum(SERVICE_KINDS).optional(),
  disciplineId: z.string().uuid().nullable().optional(),
};
const someChange = (b: { kind?: unknown; disciplineId?: unknown; dyadAllowed?: unknown }) =>
  b.kind !== undefined || b.disciplineId !== undefined || b.dyadAllowed !== undefined;
const someChangeMessage = { message: 'Pick a type or a discipline to change.' };

export const serviceUpdateSchema = z.object({ ...serviceChanges, dyadAllowed: z.boolean().optional() }).refine(someChange, someChangeMessage);
export type ServiceUpdate = z.infer<typeof serviceUpdateSchema>;
export const serviceUpdateResultSchema = z.object({ id: z.string().uuid(), kind: z.enum(SERVICE_KINDS), disciplineId: z.string().uuid().nullable(), dyadAllowed: z.boolean() });
export type ServiceUpdateResult = z.infer<typeof serviceUpdateResultSchema>;

export const assignSuggestedResultSchema = z.object({ assigned: z.number().int() });
export type AssignSuggestedResult = z.infer<typeof assignSuggestedResultSchema>;

export const SERVICE_BULK_MAX = 200;
export const serviceBulkUpdateSchema = z
  .object({ ids: z.array(z.string().uuid()).min(1).max(SERVICE_BULK_MAX), ...serviceChanges })
  .refine(someChange, someChangeMessage);
export type ServiceBulkUpdate = z.infer<typeof serviceBulkUpdateSchema>;
export const serviceBulkResultSchema = z.object({ updated: z.number().int(), unchanged: z.number().int() });
export type ServiceBulkResult = z.infer<typeof serviceBulkResultSchema>;
