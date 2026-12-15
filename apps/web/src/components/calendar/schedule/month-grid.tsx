import { format, isSameMonth } from 'date-fns';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { dayKey, isToday } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { SessionChip } from '@/components/calendar/session-chip';
import { PENDING_OFF_CHIP, TIME_OFF_TEXT, dayOffText, dayStatus, partOffText, useStaffAvailability } from '@/components/calendar/availability';
import { ClientDayLabels, clientDay, type ClientDays } from '@/components/calendar/client-days';

const MAX_CHIPS = 3;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const focusRing = 'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/**
 * Six weeks, Monday first. Each day shows up to three compact sessions and a "+N more" button;
 * the day number and "+N more" open that day in the Day view.
 */
export function MonthGrid({
  days,
  month,
  byDay,
  disciplines,
  onOpen,
  onOpenDay,
  selectedId,
  staffId,
  client,
}: {
  days: Date[];
  /** Any date in the month being shown; days outside it are dimmed. */
  month: Date;
  byDay: Map<string, CalendarSession[]>;
  disciplines: CalendarResponse['disciplines'];
  onOpen: (id: string) => void;
  onOpenDay: (d: Date) => void;
  selectedId?: string | null;
  /** One person's month (staff profile): mark their time off and days they don't work. */
  staffId?: string;
  /** One client's month (client profile): mark the days they've left and their time off. */
  client?: ClientDays;
}) {
  const av = useStaffAvailability(staffId);
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-lg border bg-card">
      <div className="flex h-full min-h-[34rem] min-w-[42rem] flex-col">
        <div className="grid shrink-0 grid-cols-7 border-b bg-muted/40">
          {WEEKDAYS.map((w) => (
            <div key={w} className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
              {w}
            </div>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
          {days.map((d) => {
            const list = byDay.get(dayKey(d)) ?? [];
            const more = list.length - MAX_CHIPS;
            const inMonth = isSameMonth(d, month);
            const label = format(d, 'EEEE, MMM d');
            const status = dayStatus(av, d);
            const off = status?.timeOff;
            const clientStatus = clientDay(client, d);
            return (
              <div
                key={dayKey(d)}
                className={cn(
                  'flex min-h-0 min-w-0 flex-col gap-0.5 overflow-hidden border-r border-b p-1 [&:nth-child(7n)]:border-r-0',
                  !inMonth && 'bg-muted/30',
                  (off?.status === 'approved' || status?.dayOff || clientStatus?.allDay) && 'bg-unavailable',
                  off?.status === 'pending' && 'bg-warning/[0.06]',
                  off?.status === 'approved' && 'bg-destructive/10',
                )}
              >
                <button
                  type="button"
                  onClick={() => onOpenDay(d)}
                  aria-label={`${label}, open day`}
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center self-start rounded-full text-xs font-medium tabular-nums transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:bg-muted',
                    focusRing,
                    !inMonth && 'text-muted-foreground/60',
                    isToday(d) && 'bg-primary text-primary-foreground hover:bg-primary/90',
                  )}
                >
                  {format(d, 'd')}
                </button>
                {off ? (
                  <span className={cn('truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', off.status === 'approved' ? 'bg-destructive text-white' : PENDING_OFF_CHIP)}>
                    {TIME_OFF_TEXT[off.status]}
                  </span>
                ) : (
                  status?.dayOff && <span className="px-1 text-[10.5px] font-medium text-destructive/80">{dayOffText(status)}</span>
                )}
                <ClientDayLabels status={clientStatus} />
                {status?.partOff.map((t) => (
                  <span
                    key={`${t.hours[0]?.start}-${t.status}`}
                    className={cn('truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', t.status === 'approved' ? 'bg-destructive/15 text-destructive' : PENDING_OFF_CHIP)}
                  >
                    {partOffText(t)}
                  </span>
                ))}
                {list.slice(0, MAX_CHIPS).map((s) => (
                  <SessionChip key={s.id} session={s} disciplines={disciplines} fields={['time', 'client']} compact onOpen={onOpen} selected={s.id === selectedId} />
                ))}
                {more > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenDay(d)}
                    aria-label={`${more} more sessions on ${label}`}
                    className={cn('self-start rounded px-1 text-[11px] font-medium text-muted-foreground hover:text-foreground', focusRing)}
                  >
                    +{more} more
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
