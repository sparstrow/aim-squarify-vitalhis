import { Check } from 'lucide-react';
import { weekHoursLabel, weekHoursStatus } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { cn } from '@/lib/utils';
import { CALENDAR_HELP } from './help';

/**
 * Booked hours this week against the therapist's weekly hours goal: "20–30 h" with a tick inside
 * the range, "under" (grey) below it and "over" (amber) above it. Nothing when no goal is set.
 */
export function WeekHoursGoal({ seconds, min, max }: { seconds: number; min: number | null; max: number | null }) {
  const label = weekHoursLabel(min, max);
  const status = weekHoursStatus(seconds / 3600, min, max);
  if (!label || !status) return null;
  return (
    <HelpTarget help={CALENDAR_HELP.weekHoursGoal} reveal="hover">
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded px-1 text-[11px] leading-4',
          status === 'in' && 'text-emerald-700 dark:text-emerald-400',
          status === 'under' && 'bg-muted text-muted-foreground',
          status === 'over' && 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
        )}
      >
        {status === 'in' && <Check className="size-3" aria-hidden="true" />}
        <span>Goal {label}</span>
        {status !== 'in' && <span className="font-medium">· {status}</span>}
        <span className="sr-only">{status === 'in' ? ', met' : ''}</span>
      </span>
    </HelpTarget>
  );
}
