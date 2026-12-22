import type { OfferedService } from '@vitalhis/shared';
import type { ComboNarrow } from '@/components/appointment-panel';

/** A therapist in a picker: the services on their list, and the dates of the ones that have any. */
interface Offers {
  id: string;
  serviceIds: readonly string[];
  serviceDates: readonly OfferedService[];
}

/** Do they offer the service on this day (YYYY-MM-DD)? */
export function offersOn(s: Pick<Offers, 'serviceIds' | 'serviceDates'>, serviceId: string, date: string): boolean {
  const d = s.serviceDates.find((x) => x.serviceId === serviceId);
  return s.serviceIds.includes(serviceId) && (!d?.startsOn || d.startsOn <= date) && (!d?.endsOn || d.endsOn >= date);
}

/**
 * Narrows a therapist picker to the staff who offer the chosen service(s) (their "Services offered",
 * kept on each staff profile). With no service picked yet, nothing is narrowed. "Show all therapists"
 * at the bottom of the list still lets a cover therapist be picked.
 */
export function narrowToService(staff: readonly Offers[], serviceIds: readonly string[], date: string): ComboNarrow | undefined {
  const wanted = [...new Set(serviceIds.filter(Boolean))];
  if (!wanted.length) return undefined;
  const offers = new Set(staff.filter((s) => wanted.every((id) => offersOn(s, id, date))).map((s) => s.id));
  const one = wanted.length === 1;
  return {
    key: [...wanted].sort().join(',') + date,
    keep: (id) => offers.has(id),
    allLabel: 'Show all therapists',
    onlyLabel: one ? 'Only therapists who offer this service' : 'Only therapists who offer these services',
    emptyText: one ? 'No therapist offers this service.' : 'No therapist offers all of these services.',
    outsideNote: one ? 'doesn’t offer this service' : 'doesn’t offer all of these services',
  };
}

/**
 * Narrows a service picker to the services the client takes (their profile's services) and, when a
 * therapist is picked, the ones that therapist offers. A side with none recorded doesn't narrow, and
 * "Show all services" at the bottom still lists every service on the client's Clockify project.
 */
export function narrowServices(
  data: { clientTakes: readonly string[] | null; staffOffers: readonly string[] | null } | undefined,
  /** Changes with the client and therapist, so a new pair starts narrowed again. */
  key: string,
): ComboNarrow | undefined {
  if (!data) return undefined;
  const client = data.clientTakes ? new Set(data.clientTakes) : null;
  const staff = data.staffOffers ? new Set(data.staffOffers) : null;
  if (!client && !staff) return undefined;
  const who = client && staff ? 'this client takes and this therapist offers' : client ? 'this client takes' : 'this therapist offers';
  return {
    key,
    keep: (id) => (!client || client.has(id)) && (!staff || staff.has(id)),
    allLabel: 'Show all services',
    onlyLabel: `Only services ${who}`,
    emptyText: `No service that ${who}.`,
    outsideNote: `not one ${who}`,
  };
}

/**
 * Narrows a picker of the client's services (our service ids) to the ones the picked therapist
 * offers. No therapist picked, or one with no services recorded: nothing is narrowed.
 */
export function narrowToTherapist(staff: readonly Offers[], staffId: string, date: string): ComboNarrow | undefined {
  const therapist = staff.find((s) => s.id === staffId);
  if (!therapist?.serviceIds.length) return undefined;
  return {
    key: staffId + date,
    keep: (id) => offersOn(therapist, id, date),
    allLabel: 'Show all services',
    onlyLabel: 'Only services this therapist offers',
    emptyText: 'This therapist offers none of this client’s services.',
    outsideNote: 'not one this therapist offers',
  };
}
