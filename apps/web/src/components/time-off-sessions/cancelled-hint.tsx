import { startsWithAny } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { useNameRules } from '@/lib/clinic-settings';
import { useCan } from '@/lib/session';
import { TIME_OFF_SESSIONS_HELP } from './help';

/**
 * Under a status that says the therapist cancelled: that alone leaves their time open, so if they're
 * away, their time off has to be entered too.
 */
export function TherapistCancelHint({ status, staffId, staffName }: { status: string | null; staffId?: string | null; staffName?: string | null }) {
  const rules = useNameRules();
  const canOpen = useCan('staff.read');
  if (!startsWithAny(status, rules.therapistCancelStatuses)) return null;
  const who = staffName ?? 'the therapist';
  return (
    <p role="status" className="rounded-md border border-warning/50 bg-warning/10 px-2.5 py-2 text-xs">
      <HelpTarget help={TIME_OFF_SESSIONS_HELP.cancelledNotAway}>
        <span className="font-medium">Is {who} away then?</span>
      </HelpTarget>{' '}
      Add their time off too. Without it, their time shows as free for other sessions.{' '}
      {staffId && canOpen && (
        <a href={`/staff/${staffId}?tab=timeoff`} target="_blank" rel="noopener" className="font-medium underline underline-offset-4">
          Open their Time off
        </a>
      )}
    </p>
  );
}
