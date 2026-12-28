import type { ClientAway } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { dayKey } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { CALENDAR_HELP } from './help';

/**
 * A client's days on the calendars: "Left" on the days after their last day, "Away" on their time
 * off (all day, or between two times). Used by the Client view and a client profile's Schedule.
 */
export interface ClientDays {
  /** YYYY-MM-DD; the days after it show "Left". */
  lastDay: string | null;
  /** Their time off in the range shown. */
  away: ClientAway[];
}

export interface ClientDayStatus {
  left: boolean;
  away: ClientAway[];
  /** Left, or away for the whole day: the day is hatched. */
  allDay: boolean;
}

export function clientDay(client: ClientDays | undefined, day: Date): ClientDayStatus | null {
  if (!client) return null;
  const date = dayKey(day);
  const left = !!client.lastDay && date > client.lastDay;
  // Nothing else to say about a day after they've left.
  const away = left ? [] : client.away.filter((t) => t.startsOn <= date && date <= t.endsOn);
  if (!left && !away.length) return null;
  return { left, away, allDay: left || away.some((t) => !t.start) };
}

const clock = (hhmm: string) => {
  if (hhmm === '24:00') return 'end of day';
  const [h, m] = hhmm.split(':').map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, m));
};

/** "Away", or "Away 1:00 PM – 3:00 PM". */
export const awayText = (t: ClientAway) => (t.start && t.end ? `Away ${clock(t.start)} – ${clock(t.end)}` : 'Away');

const AWAY_CHIP = 'border border-dashed border-muted-foreground/40 text-muted-foreground';

/** The labels in a day cell (week matrix, month grid). */
export function ClientDayLabels({ status }: { status: ClientDayStatus | null }) {
  if (!status) return null;
  if (status.left) return <span className="block px-1 text-[10.5px] font-medium text-destructive/80">Left</span>;
  return status.away.map((t) => (
    <span key={`${t.startsOn}-${t.start}`} className={cn('block shrink-0 truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', AWAY_CHIP)}>
      {awayText(t)}
    </span>
  ));
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Hatching over one day column of the time grid, from `startHour` to `endHour`. */
export function ClientDayOverlay({ client, day, startHour, endHour, hourHeight }: { client: ClientDays; day: Date; startHour: number; endHour: number; hourHeight: number }) {
  const status = clientDay(client, day);
  if (!status) return null;
  const lo = startHour * 60;
  const hi = endHour * 60;
  const px = (m: number) => ((m - lo) / 60) * hourHeight;
  // The column header says "Left" or "Away".
  if (status.allDay) return <div className="pointer-events-none absolute inset-0 bg-unavailable" />;
  return status.away.map((t) => {
    const a = Math.max(minutes(t.start!), lo);
    const b = Math.min(minutes(t.end!), hi);
    if (a >= b) return null;
    return (
      <div key={`${t.startsOn}-${t.start}`} className="pointer-events-none absolute inset-x-0 border-y border-dashed border-muted-foreground/40 bg-unavailable" style={{ top: px(a), height: px(b) - px(a) }}>
        <span className={cn('mx-auto mt-1 block w-fit max-w-[calc(100%-8px)] truncate rounded-full bg-background/90 px-2 py-0.5 text-[10.5px] font-medium', AWAY_CHIP)}>{awayText(t)}</span>
      </div>
    );
  });
}

/** Key for the marks above. */
export function ClientDaysLegend({ className }: { className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)} aria-label="Client days key">
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm border border-destructive/30 bg-unavailable" aria-hidden="true" />
        <HelpTarget help={CALENDAR_HELP.clientLeft}>Left</HelpTarget>
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm border border-dashed border-muted-foreground/60 bg-unavailable" aria-hidden="true" />
        <HelpTarget help={CALENDAR_HELP.clientAway}>Client away</HelpTarget>
      </li>
    </ul>
  );
}
