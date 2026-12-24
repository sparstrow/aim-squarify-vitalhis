import { z } from 'zod';

/**
 * Services therapists offer: kept by hand on the profile, each with an optional first and last day.
 * This is the one rule for "do they offer it that day?", used by every session check. Imports nothing
 * of ours, so any schema file can use it.
 */

/** One service a therapist offers. Both days count; null = no limit. */
export interface OfferedService {
  serviceId: string;
  startsOn: string | null;
  endsOn: string | null;
}

/**
 * Why a therapist doesn't offer a service on a day: not on their list, before the first day they
 * offer it, or after the last (`date`: that day).
 */
export const notOfferedSchema = z.object({ reason: z.enum(['not_listed', 'before', 'ended']), date: z.string().nullable() });
export type NotOffered = z.infer<typeof notOfferedSchema>;

/** null = they offer it that day, or their services were never entered (`offers` undefined: nothing to check against). */
export function notOffered(offers: readonly OfferedService[] | undefined, serviceId: string, date: string): NotOffered | null {
  if (!offers) return null;
  const o = offers.find((x) => x.serviceId === serviceId);
  if (!o) return { reason: 'not_listed', date: null };
  if (o.startsOn && date < o.startsOn) return { reason: 'before', date: o.startsOn };
  if (o.endsOn && date > o.endsOn) return { reason: 'ended', date: o.endsOn };
  return null;
}

const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** "Doesn't offer this service", "Offers this service from Jan 15, 2027", "Stopped offering…". */
export const notOfferedText = (n: NotOffered): string =>
  n.reason === 'not_listed' || !n.date
    ? 'The therapist doesn’t offer this service'
    : n.reason === 'before'
      ? `The therapist offers this service from ${longDay(n.date)}`
      : `The therapist offers this service until ${longDay(n.date)}`;

/** Sent beside a list of offered service ids: the ones that have a first or last day. */
export const serviceDatesSchema = z.array(z.object({ serviceId: z.string().uuid(), startsOn: z.string().nullable(), endsOn: z.string().nullable() }));
