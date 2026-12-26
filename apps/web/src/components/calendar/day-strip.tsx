import { useCallback, useState } from 'react';
import { format } from 'date-fns';
import type { ClosedDay } from '@vitalhis/shared';
import { dayKey, isToday } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { closedAccessibleText, closedOnDay, hasClinicClosure } from './closed-days';

/**
 * Picks one day of the shown week, defaulting to today when today is in the week, else the first
 * day. Resets automatically whenever the shown week changes.
 */
export function useWeekDay(days: Date[]): [Date, (day: Date) => void, () => void] {
  const week = days[0] ? dayKey(days[0]) : '';
  const [picked, setPicked] = useState<{ week: string; day: string } | null>(null);
  const selected =
    (picked?.week === week ? days.find((d) => dayKey(d) === picked.day) : undefined) ??
    days.find(isToday) ??
    days[0]!;
  const select = useCallback((d: Date) => setPicked({ week, day: dayKey(d) }), [week]);
  const reset = useCallback(() => setPicked(null), []);
  return [selected, select, reset];
}

/**
 * Phone day picker for week views: seven equal buttons (weekday letter over date number), today
 * marked, selected filled, and a dot on days that have sessions.
 */
export function DayStrip({
  days,
  selected,
  onSelect,
  hasSessions,
  closed,
  undated = false,
  className,
}: {
  days: Date[];
  selected: Date;
  onSelect: (day: Date) => void;
  /** Local day keys (YYYY-MM-DD) that have at least one session. */
  hasSessions?: ReadonlySet<string>;
  closed?: readonly ClosedDay[];
  /** A usual week: weekdays only, no dates. */
  undated?: boolean;
  className?: string;
}) {
  const selectedKey = dayKey(selected);
  return (
    <div role="group" aria-label="Days of the week" className={cn('grid grid-cols-7 gap-1', className)}>
      {days.map((d) => {
        const key = dayKey(d);
        const isSelected = key === selectedKey;
        const today = isToday(d);
        const hasDot = Boolean(hasSessions?.has(key));
        const dayClosed = closedOnDay(closed, key);
        const clinicClosed = hasClinicClosure(dayClosed);
        const fullDate = format(d, undated ? 'EEEE' : 'EEEE, MMMM d, yyyy');
        const label = [fullDate, today && 'today', closedAccessibleText(dayClosed), hasDot && 'has sessions'].filter(Boolean).join(', ');
        return (
          <button
            key={key}
            type="button"
            aria-label={label}
            aria-pressed={isSelected}
            onClick={() => onSelect(d)}
            className={cn(
              'flex min-h-11 flex-col items-center justify-center rounded-lg border px-1 py-1.5 transition-colors duration-(--dur-fast) ease-(--ease-standard)',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              isSelected
                ? cn('border-primary bg-primary text-primary-foreground shadow-xs', today && 'ring-2 ring-primary/30')
                : today
                  ? 'border-primary/50 bg-primary/5 text-primary hover:bg-primary/10'
                  : clinicClosed
                    ? 'border-border bg-closed text-foreground hover:bg-muted'
                    : 'border-border bg-card text-foreground hover:bg-muted',
            )}
          >
            <span className={cn('text-[10px] leading-none font-medium uppercase', isSelected ? 'text-primary-foreground/80' : today ? 'text-primary' : 'text-muted-foreground')}>
              {format(d, undated ? 'EEE' : 'EEEEE')}
            </span>
            {!undated && <span className={cn('mt-1 text-sm leading-none tabular-nums', isSelected || today ? 'font-semibold' : 'font-medium')}>
              {format(d, 'd')}
            </span>}
            <span
              aria-hidden="true"
              className={cn(
                'mt-1 size-1.5 rounded-full',
                hasDot ? (isSelected ? 'bg-primary-foreground' : 'bg-primary') : 'bg-transparent',
              )}
            />
          </button>
        );
      })}
    </div>
  );
}
