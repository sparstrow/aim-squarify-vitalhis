import { z } from 'zod';

/**
 * Locations per service: a client can take different services at different clinics. When switched on,
 * a service's location is filled in when booking it (and on standing sessions), and choosing another
 * one gets a warning; nothing is blocked. The therapist assistant's session takes the location of the
 * session it supports, so the assistant service never has one of its own.
 */

/** PUT /api/clients/:id/service-locations (schedule.plan). */
export const clientServiceLocationsInputSchema = z.object({
  enabled: z.boolean(),
  /** One entry per service being set; locationId null = no usual location. Left out = unchanged. */
  locations: z
    .array(z.object({ serviceId: z.string().uuid(), locationId: z.string().uuid().nullable() }))
    .max(50)
    .refine((l) => new Set(l.map((x) => x.serviceId)).size === l.length, 'Each service once.'),
});
export type ClientServiceLocationsInput = z.input<typeof clientServiceLocationsInputSchema>;

/** Part of the agreed schedule. */
export const agreedServiceLocationsSchema = z.object({
  enabled: z.boolean(),
  /** Client services with a location set (kept, but unused, while switched off). */
  services: z.array(z.object({ serviceId: z.string().uuid(), locationId: z.string().uuid() })),
  /** The clinic's locations to pick from. */
  options: z.array(z.object({ id: z.string().uuid(), name: z.string(), clockifyValue: z.string() })),
});
export type AgreedServiceLocations = z.infer<typeof agreedServiceLocationsSchema>;

/** A client's usual location for a service: our name and the Location value sessions carry. */
export const usualLocationSchema = z.object({ name: z.string(), value: z.string() });
export type UsualLocation = z.infer<typeof usualLocationSchema>;

/** Is `location` (a session's Location value) somewhere other than the usual one? */
export const isOtherLocation = (location: string | null | undefined, usual: string) =>
  (location ?? '').trim().toLowerCase() !== usual.trim().toLowerCase();

export const usualLocationText = (name: string) => `This client usually has this service at ${name}`;
