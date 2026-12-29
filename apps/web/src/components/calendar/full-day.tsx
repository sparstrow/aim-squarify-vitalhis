import { useSyncExternalStore } from 'react';
import { Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import { cn } from '@/lib/utils';
import { CALENDAR_HELP } from './help';

/**
 * Full day or only the hours with sessions, for every calendar with a time grid. One choice, kept in
 * the browser (a display choice, no data): the button is above the grid, which reads it itself.
 */
const KEY = 'vitalhis.calendar.fullDay';
const listeners = new Set<() => void>();
let fullDay = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();

function setFullDay(on: boolean) {
  fullDay = on;
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // Storage unavailable: the choice just isn't remembered.
  }
  listeners.forEach((f) => f());
}

export const useFullDay = () =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => fullDay,
  );

export function FullDayButton() {
  const on = useFullDay();
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={on}
        onClick={() => setFullDay(!on)}
        className={cn('h-6 gap-1.5 px-2 text-xs font-normal text-muted-foreground max-md:h-8 max-md:border', on && 'bg-accent font-medium text-foreground')}
      >
        <Clock className="size-3.5" aria-hidden="true" />
        Full day
      </Button>
      <HelpTarget help={CALENDAR_HELP.fullDay} label="Full day">
        {null}
      </HelpTarget>
    </span>
  );
}
