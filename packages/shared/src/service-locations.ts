import { z } from 'zod';

/**
 * Where a client has each service: the one place a session's location comes from. Every form fills it
 * in from here once the client and service are picked, and choosing another one gets a warning; nothing
 * is blocked. A service is answered with a location or "No fixed location" (in-home, online). The
 * therapist assistant's session takes the location of the session it supports, so the assistant
 * service never has one of its own.
 */

/** PUT /api/clients/:id/service-locations (schedule.plan). */
export const clientServiceLocationsInputSchema = z.object({
  /** One entry per service being set; locationId null = no fixed location. Left out = unchanged. */
  locations: z
    .array(z.object({ serviceId: z.string().uuid(), locationId: z.string().uuid().nullable() }))
    .min(1)
    .max(50)
    .refine((l) => new Set(l.map((x) => x.serviceId)).size === l.length, 'Each service once.'),
  /** Also move the recurring and draft sessions of these services that are somewhere else (their room is cleared). */
  move: z.boolean().default(false),
});
export type ClientServiceLocationsInput = z.input<typeof clientServiceLocationsInputSchema>;

/** POST /api/clients/:id/service-locations/preview (schedule.plan): what is planned somewhere else. */
export const serviceLocationPreviewInputSchema = z.object({ serviceId: z.string().uuid(), locationId: z.string().uuid() });
export type ServiceLocationPreviewInput = z.input<typeof serviceLocationPreviewInputSchema>;

/** Counts of sessions of the service still to come that aren't at the location. */
export const serviceLocationPlansSchema = z.object({
  standing: z.number().int(),
  /** In drafts that aren't published. */
  drafts: z.number().int(),
  /** Booked, not started and not cancelled. */
  booked: z.number().int(),
  /** Of the booked ones, those starting within the notice hours: the family has little time to hear about it. */
  bookedSoon: z.number().int(),
  noticeHours: z.number().int(),
  /** Of all of them, those whose therapist's hours are at another location then. */
  therapistElsewhere: z.number().int(),
  /** The booked ones to move, capped at one bulk edit. Empty when this user can't edit sessions. */
  bookedIds: z.array(z.string().uuid()),
  canEditBooked: z.boolean(),
});
export type ServiceLocationPlans = z.infer<typeof serviceLocationPlansSchema>;

/** Part of the agreed schedule. */
export const agreedServiceLocationsSchema = z.object({
  /** Answered services: a location, or null = no fixed location. One that isn't listed has no answer yet. */
  services: z.array(z.object({ serviceId: z.string().uuid(), locationId: z.string().uuid().nullable() })),
  /** Services with no answer whose recurring sessions are all at one location: offered, never saved by itself. */
  suggested: z.array(z.object({ serviceId: z.string().uuid(), locationId: z.string().uuid() })),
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

/** A session isn't where the client usually has this service; `location` is the usual one's name. */
export const otherLocationWarningSchema = z.object({ kind: z.literal('other_location'), location: z.string() });

export const usualLocationText = (name: string) => `This client usually has this service at ${name}`;

/**
 * What a form puts in Location once the client and service are picked. `usual`: the service's answer
 * (null = no fixed location, undefined = none yet); then where the therapist works. Undefined: nothing
 * to go by, so leave it.
 */
export function locationToFill(usual: UsualLocation | null | undefined, workLocation: string | null | undefined): string | undefined {
  if (usual === null) return '';
  return usual?.value ?? workLocation ?? undefined;
}
