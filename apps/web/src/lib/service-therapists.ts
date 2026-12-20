import type { ComboNarrow } from '@/components/appointment-panel';

/**
 * Narrows a therapist picker to the staff who offer the chosen service(s) (their "Services offered",
 * kept on each staff profile). With no service picked yet, nothing is narrowed. "Show all therapists"
 * at the bottom of the list still lets a cover therapist be picked.
 */
export function narrowToService(staff: readonly { id: string; serviceIds: readonly string[] }[], serviceIds: readonly string[]): ComboNarrow | undefined {
  const wanted = [...new Set(serviceIds.filter(Boolean))];
  if (!wanted.length) return undefined;
  const offers = new Set(staff.filter((s) => wanted.every((id) => s.serviceIds.includes(id))).map((s) => s.id));
  const one = wanted.length === 1;
  return {
    key: [...wanted].sort().join(','),
    keep: (id) => offers.has(id),
    allLabel: 'Show all therapists',
    onlyLabel: one ? 'Only therapists who offer this service' : 'Only therapists who offer these services',
    emptyText: one ? 'No therapist offers this service.' : 'No therapist offers all of these services.',
    outsideNote: one ? 'doesn’t offer this service' : 'doesn’t offer all of these services',
  };
}
