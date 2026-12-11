import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarX2, TriangleAlert } from 'lucide-react';
import type { AvailabilityCheck, AvailabilityCheckQuery, WorkSetting } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { api } from '@/lib/api';
import { conflictText, wrongSettingText } from './availability';

/**
 * In the session form: a red warning when the session's therapist is on time off, or the new time
 * is outside their weekly hours or at another location; an amber one when they have another session
 * then. Saving is still allowed (Clockify is the record of what happened); `onConflict` tells the
 * form so the button can say "Save anyway".
 */
export function AvailabilityWarning({
  appointmentId,
  start,
  end,
  location,
  setting,
  onConflict,
}: {
  appointmentId: string;
  start: Date | null;
  end: Date | null;
  location: string;
  /** The form's setting (from its service and tags); undefined = the session's own. */
  setting?: WorkSetting | null;
  onConflict: (c: boolean) => void;
}) {
  const body: AvailabilityCheckQuery | null =
    start && end && start < end
      ? { appointmentId, start: start.toISOString(), end: end.toISOString(), location: location.trim() || null, ...(setting !== undefined ? { setting } : {}) }
      : null;
  const check = useQuery({
    queryKey: ['staff-availability', 'check', body],
    queryFn: () => api<AvailabilityCheck>('/staff-availability/check', { method: 'POST', body }),
    enabled: !!body,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const conflict = body ? (check.data?.conflict ?? null) : null;
  const booked = body ? (check.data?.booked ?? 0) : 0;
  const clientAway = body ? !!check.data?.clientAway : false;
  const wrongSetting = body ? (check.data?.wrongSetting ?? null) : null;
  useEffect(() => onConflict(!!conflict || booked > 0 || clientAway || !!wrongSetting), [conflict, booked, clientAway, wrongSetting, onConflict]);
  if (!conflict && !booked && !clientAway && !wrongSetting) return null;
  return (
    <div className="space-y-2">
      {conflict && (
        <Alert variant="destructive" role="status">
          <CalendarX2 aria-hidden="true" />
          <AlertTitle>
            {conflict.kind === 'not_employed'
              ? conflict.when === 'after_last_day'
                ? 'After the therapist’s last day'
                : 'Before the therapist starts'
              : conflict.kind === 'time_off'
              ? conflict.status === 'approved'
                ? 'Therapist is on time off'
                : 'Therapist asked for this day off'
              : conflict.kind === 'wrong_location'
                ? 'Therapist works elsewhere then'
                : 'Therapist isn’t available then'}
          </AlertTitle>
          <AlertDescription>
            {conflict.kind === 'time_off'
              ? `${conflictText(conflict)}${conflict.startsOn !== conflict.endsOn ? ` (${conflict.startsOn} to ${conflict.endsOn})` : ''}. You can still save if the session really happened.`
              : `${conflictText(conflict)}. You can still save if the session really happened.`}
          </AlertDescription>
        </Alert>
      )}
      {booked > 0 && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>Already has a session then</AlertTitle>
          <AlertDescription>
            {booked === 1 ? 'The therapist has another session at this time.' : `The therapist has ${booked} other sessions at this time.`} Check before saving.
          </AlertDescription>
        </Alert>
      )}
      {wrongSetting && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>{wrongSettingText(wrongSetting)}</AlertTitle>
          <AlertDescription>This therapist’s profile doesn’t list this setting under Where they work. Check before saving.</AlertDescription>
        </Alert>
      )}
      {clientAway && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>Client away then</AlertTitle>
          <AlertDescription>The client has time off at this time. You can still save, for example for a make-up.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
