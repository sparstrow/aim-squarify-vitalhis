import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarX2 } from 'lucide-react';
import type { AvailabilityCheck, AvailabilityCheckQuery } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { api } from '@/lib/api';
import { conflictText } from './availability';

/**
 * In the session form: a red warning when the session's therapist is on time off, or the new time
 * is outside their weekly hours. Saving is still allowed (Clockify is the record of what happened);
 * `onConflict` tells the form so the button can say "Save anyway".
 */
export function AvailabilityWarning({ appointmentId, start, end, onConflict }: { appointmentId: string; start: Date | null; end: Date | null; onConflict: (c: boolean) => void }) {
  const body: AvailabilityCheckQuery | null = start && end && start < end ? { appointmentId, start: start.toISOString(), end: end.toISOString() } : null;
  const check = useQuery({
    queryKey: ['staff-availability', 'check', body],
    queryFn: () => api<AvailabilityCheck>('/staff-availability/check', { method: 'POST', body }),
    enabled: !!body,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const conflict = body ? (check.data?.conflict ?? null) : null;
  useEffect(() => onConflict(!!conflict), [conflict, onConflict]);
  if (!conflict) return null;
  return (
    <Alert variant="destructive" role="status">
      <CalendarX2 aria-hidden="true" />
      <AlertTitle>{conflict.kind === 'time_off' ? (conflict.status === 'approved' ? 'Therapist is on time off' : 'Therapist asked for this day off') : 'Therapist isn’t available then'}</AlertTitle>
      <AlertDescription>
        {conflict.kind === 'time_off'
          ? `${conflictText(conflict)}${conflict.startsOn !== conflict.endsOn ? ` (${conflict.startsOn} to ${conflict.endsOn})` : ''}. You can still save if the session really happened.`
          : `${conflictText(conflict)}. You can still save if the session really happened.`}
      </AlertDescription>
    </Alert>
  );
}
