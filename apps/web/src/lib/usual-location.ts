import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { locationToFill, type AgreedSchedule, type AvailabilityCheckMany, type UsualLocation } from '@vitalhis/shared';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

/** Where the client has a service: null = no fixed location, undefined = no answer yet. */
export function usualOf(schedule: AgreedSchedule | undefined, serviceId: string): UsualLocation | null | undefined {
  const answer = schedule?.serviceLocations.services.find((s) => s.serviceId === serviceId);
  if (!answer) return undefined;
  const place = schedule!.serviceLocations.options.find((o) => o.id === answer.locationId);
  return place ? { name: place.name, value: place.clockifyValue } : null;
}

/**
 * Keeps a form's location filled in while `on` (until it's picked by hand): where the client has the
 * service, else where the therapist's hours put them then, else their primary location. With nothing to
 * go by, a new session's is blank and an existing one's (`existing`) stays.
 */
export function useFillLocation(f: {
  on: boolean;
  existing: boolean;
  usual: UsualLocation | null | undefined;
  staffId: string | null;
  start: Date | null;
  end: Date | null;
  location: string;
  fill: (location: string) => void;
}) {
  const canCreate = useCan('appointments.create');
  const canEdit = useCan('appointments.edit');
  const start = f.start?.toISOString();
  const end = f.end?.toISOString();
  const wanted = f.on && f.usual === undefined && (canCreate || canEdit) && !!f.staffId && !!start && !!end && start < end;
  const work = useQuery({
    queryKey: ['staff-availability', 'work-location', f.staffId, start, end],
    queryFn: () => api<AvailabilityCheckMany>('/staff-availability/check-many', { method: 'POST', body: { staffId: f.staffId, location: null, sessions: [{ start, end }] } }),
    enabled: wanted,
    staleTime: 30_000,
  });
  const found = wanted ? work.data?.results[0]?.workLocation : null;
  const waiting = wanted && work.isPending;
  useEffect(() => {
    if (!f.on || waiting) return;
    const next = locationToFill(f.usual, found) ?? (f.existing ? undefined : '');
    if (next !== undefined && next !== f.location) f.fill(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.on, waiting, f.usual?.value, f.usual === null, found]);
}
