import { serviceWarningText } from '@/lib/service-warning';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarX2, CircleSlash, Megaphone, TriangleAlert, Users } from 'lucide-react';
import { GENDER_RULE_TEXT, CLIENT_EXCLUDED_TEXT, OUTSIDE_AVAILABILITY_TEXT, type AvailabilityCheck, type AvailabilityCheckQuery, type WorkSetting, DYAD_TEXT, dyadRefusedText, keepTherapistText, NOTICE_TEXT, notOfferedText, travelGapText } from '@vitalhis/shared';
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
  projectId,
  service,
  staffId,
  onConflict,
  onClosed,
}: {
  appointmentId: string;
  start: Date | null;
  end: Date | null;
  location: string;
  /** The form's setting (from its service and tags); undefined = the session's own. */
  setting?: WorkSetting | null;
  /** The form's client (Clockify project); undefined = the session's own. */
  projectId?: string | null;
  /** The form's service name; null = the session's own. */
  service?: string | null;
  /** The form's therapist (our staff id), when it may change them; undefined = the session's own. */
  staffId?: string | null;
  onConflict: (c: boolean) => void;
  onClosed?: (name: string | null) => void;
}) {
  const body: AvailabilityCheckQuery | null =
    start && end && start < end
      ? { appointmentId, start: start.toISOString(), end: end.toISOString(), location: location.trim() || null, ...(setting !== undefined ? { setting } : {}), ...(projectId !== undefined ? { projectId } : {}), ...(service ? { service } : {}), ...(staffId ? { staffId } : {}) }
      : null;
  const check = useQuery({
    queryKey: ['staff-availability', 'check', body],
    queryFn: () => api<AvailabilityCheck>('/staff-availability/check', { method: 'POST', body }),
    enabled: !!body,
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });
  const conflict = body ? (check.data?.conflict ?? null) : null;
  const sessions = body ? (check.data?.booked ?? 0) : 0;
  const dyad = body ? (check.data?.dyad ?? null) : null;
  // Sessions that make a dyad aren't a double-booking.
  const booked = dyad === 'ok' ? 0 : sessions;
  const clientAway = body ? !!check.data?.clientAway : false;
  const serviceHold = body ? (check.data?.serviceHold ?? null) : null;
  const closed = body ? (check.data?.closed ?? null) : null;
  const outside = body ? !!check.data?.outsideAvailability : false;
  const wrongSetting = body ? (check.data?.wrongSetting ?? null) : null;
  const unoffered = body ? (check.data?.notOffered ?? null) : null;
  const excluded = body ? !!check.data?.excluded : false;
  const genderRule = body ? !!check.data?.genderRule : false;
  const keep = body ? (check.data?.keep ?? null) : null;
  const notice = body ? !!check.data?.notice : false;
  const travel = body ? (check.data?.travel ?? null) : null;
  useEffect(() => onConflict(!!conflict || booked > 0 || clientAway || !!serviceHold || !!closed || outside || !!wrongSetting || !!unoffered || excluded || genderRule || !!keep || !!travel), [conflict, booked, clientAway, serviceHold, closed, outside, wrongSetting, unoffered, excluded, genderRule, keep, travel, onConflict]);
  useEffect(() => onClosed?.(closed), [closed, onClosed]);
  if (!conflict && !sessions && !clientAway && !serviceHold && !closed && !outside && !wrongSetting && !unoffered && !excluded && !genderRule && !keep && !notice && !travel) return null;
  return (
    <div className="space-y-2">
      {closed && (
        <Alert variant="destructive" role="alert">
          <CircleSlash aria-hidden="true" />
          <AlertTitle>The clinic is closed then: {closed}</AlertTitle>
          <AlertDescription>A session already booked then can stay, or have its status changed, but a session can’t be moved to a closed time.</AlertDescription>
        </Alert>
      )}
      {excluded && (
        <Alert variant="destructive" role="alert">
          <CircleSlash aria-hidden="true" />
          <AlertTitle>{CLIENT_EXCLUDED_TEXT}</AlertTitle>
          <AlertDescription>They’re on the avoid list. A session already booked can stay, but a session can’t be moved to this client.</AlertDescription>
        </Alert>
      )}
      {genderRule && (
        <Alert variant="destructive" role="alert">
          <CircleSlash aria-hidden="true" />
          <AlertTitle>{GENDER_RULE_TEXT}</AlertTitle>
          <AlertDescription>The clinic doesn’t book this. A session already booked can stay, but a session can’t be moved to this pair. Pick another therapist.</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert role="status" className="border-warning/40">
          <Megaphone aria-hidden="true" className="text-warning" />
          <AlertTitle>{NOTICE_TEXT}</AlertTitle>
          <AlertDescription>This family wants to hear before a session is changed.</AlertDescription>
        </Alert>
      )}
      {keep && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>{keepTherapistText(keep)}</AlertTitle>
          <AlertDescription>This therapist isn’t one of them. Check with the family before saving.</AlertDescription>
        </Alert>
      )}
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
              ? `${conflictText(conflict)}${conflict.startsOn !== conflict.endsOn ? ` (${conflict.startsOn} to ${conflict.endsOn})` : ''}. ${
                  conflict.status === 'pending' ? 'It’s still waiting for approval: check with the team before booking.' : 'You can still save if the session really happened.'
                }`
              : `${conflictText(conflict)}. You can still save if the session really happened.`}
          </AlertDescription>
        </Alert>
      )}
      {travel && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>Not much time to travel</AlertTitle>
          <AlertDescription>{travelGapText(travel)}. Check before saving.</AlertDescription>
        </Alert>
      )}
      {dyad === 'ok' && (
        <Alert role="status">
          <Users aria-hidden="true" />
          <AlertTitle>{DYAD_TEXT}</AlertTitle>
          <AlertDescription>Both clients are set as able to be in a dyad.</AlertDescription>
        </Alert>
      )}
      {booked > 0 && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>Already has a session then</AlertTitle>
          <AlertDescription>
            {booked === 1 ? 'The therapist has another session at this time.' : `The therapist has ${booked} other sessions at this time.`}{' '}
            {Array.isArray(dyad) && `${dyadRefusedText(dyad)}. `}Check before saving.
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
      {unoffered && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>{notOfferedText(unoffered)}</AlertTitle>
          <AlertDescription>Their profile’s Services tab says so. You can still save, for example for coverage.</AlertDescription>
        </Alert>
      )}
      {clientAway && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>Client away then</AlertTitle>
          <AlertDescription>The client has time off at this time. You can still save, for example for a make-up.</AlertDescription>
        </Alert>
      )}
      {serviceHold && (
        <Alert role="status" variant={serviceHold.kind === 'service_held' ? 'destructive' : 'default'} className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>{serviceWarningText(serviceHold)}</AlertTitle>
          <AlertDescription>
            {serviceHold.kind === 'service_held'
              ? 'A session already booked then can stay, or have its status changed, but none can be booked or moved to a paused day. Press Resume on the client’s profile first.'
              : 'This client’s service has ended. You can still save, for example for a make-up.'}
          </AlertDescription>
        </Alert>
      )}
      {outside && (
        <Alert role="status" className="border-warning/40">
          <TriangleAlert aria-hidden="true" className="text-warning" />
          <AlertTitle>{OUTSIDE_AVAILABILITY_TEXT}</AlertTitle>
          <AlertDescription>This time isn’t in the client’s availability on their agreed schedule. Check with the family before saving.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
