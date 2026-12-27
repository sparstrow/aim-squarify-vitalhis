import { format, isSameMonth } from 'date-fns';
import type { CalendarResponse, CalendarSession, ClosedDay } from '@vitalhis/shared';
import { dayKey, isToday, toneFor } from '@/lib/calendar';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';
import { SessionChip } from '@/components/calendar/session-chip';
import { PENDING_OFF_CHIP, TIME_OFF_TEXT, dayOffText, dayStatus, partOffText, useStaffAvailability } from '@/components/calendar/availability';
import { dropTarget } from '@/components/calendar/session-edit';
import { ClientDayLabels, clientDay, type ClientDays } from '@/components/calendar/client-days';
import { closedAccessibleText, ClosedDayBadges, closedLabel, closedOnDay, hasClinicClosure } from '@/components/calendar/closed-days';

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
  closed,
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
  /** Clinic or location closures in the shown range. */
  closed?: readonly ClosedDay[];
}) {
  const av = useStaffAvailability(staffId);
  const phone = usePhone();

  if (phone) {
    return (
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="grid grid-cols-7 border-b bg-muted/40">
          {WEEKDAYS.map((w) => (
            <div key={w} className="py-1.5 text-center text-[11px] font-medium text-muted-foreground">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((d) => {
            const list = byDay.get(dayKey(d)) ?? [];
            const inMonth = isSameMonth(d, month);
            const label = format(d, 'EEEE, MMM d');
            const status = dayStatus(av, d);
            const off = status?.timeOff;
            const clientStatus = clientDay(client, d);
            const dayClosed = closedOnDay(closed, d);
            const clinicClosed = hasClinicClosure(dayClosed);
            const closedText = closedAccessibleText(dayClosed);
            const dots =
              list.length <= 3
                ? list.map((s) => toneFor(disciplines, s.disciplineId).dot)
                : [...new Set(list.map((s) => s.disciplineId))].slice(0, 3).map((id) => toneFor(disciplines, id).dot);
            const countText = list.length ? `, ${list.length} ${list.length === 1 ? 'session' : 'sessions'}` : '';
            const statusNote = [
              closedText,
              off
                ? TIME_OFF_TEXT[off.status]
                : status?.dayOff
                  ? dayOffText(status)
                  : clientStatus
                    ? clientStatus.left
                      ? 'Left'
                      : 'Away'
                    : null,
            ]
              .filter(Boolean)
              .map((s) => `, ${s}`)
              .join('');
            return (
              <button
                key={dayKey(d)}
                type="button"
                onClick={() => onOpenDay(d)}
                aria-label={`${label}${countText}${statusNote}, open day`}
                className={cn(
                  'flex min-h-14 min-w-0 flex-col items-center justify-start gap-1 border-r border-b px-0.5 py-1.5 text-center transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:bg-muted/50 [&:nth-child(7n)]:border-r-0 [&:nth-last-child(-n+7)]:border-b-0',
                  focusRing,
                  !inMonth && 'bg-muted/30',
                  clinicClosed && 'bg-closed',
                  (off?.status === 'approved' || status?.dayOff || clientStatus?.allDay) && 'bg-unavailable',
                  off?.status === 'pending' && 'bg-warning/[0.06]',
                  off?.status === 'approved' && 'bg-destructive/10',
                )}
              >
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums',
                    !inMonth && 'text-muted-foreground/60',
                    isToday(d) && 'bg-primary text-primary-foreground',
                  )}
                >
                  {format(d, 'd')}
                </span>
                {list.length > 0 ? (
                  <span className="flex flex-col items-center gap-0.5" aria-hidden="true">
                    <span className="flex items-center justify-center gap-0.5">
                      {dots.map((dot, i) => (
                        <span key={i} className={cn('size-1.5 rounded-full', dot)} />
                      ))}
                    </span>
                    {list.length > 3 && (
                      <span className="text-[10px] leading-none font-medium text-muted-foreground tabular-nums">{list.length}</span>
                    )}
                  </span>
                ) : dayClosed.length > 0 ? (
                  <span className="max-w-full truncate rounded px-1 text-[9px] leading-tight font-medium text-foreground/80">
                    {closedLabel(dayClosed[0]!)}
                  </span>
                ) : off ? (
                  <span className={cn('max-w-full truncate rounded px-1 text-[9px] leading-tight font-semibold', off.status === 'approved' ? 'bg-destructive text-white' : PENDING_OFF_CHIP)}>
                    {off.status === 'approved' ? 'Off' : 'Req'}
                  </span>
                ) : status?.dayOff ? (
                  <span className="max-w-full truncate text-[9px] leading-tight font-medium text-[var(--unavailable,var(--destructive))] opacity-80">{dayOffText(status)}</span>
                ) : clientStatus ? (
                  <span className={cn('max-w-full truncate text-[9px] leading-tight font-medium', clientStatus.left ? 'text-destructive/80' : 'text-muted-foreground')}>
                    {clientStatus.left ? 'Left' : 'Away'}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div data-drag-scroll className="min-h-0 flex-1 overflow-auto rounded-lg border bg-card">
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
            // An unsaved change comes first, so "+N more" never hides it.
            const list = [...(byDay.get(dayKey(d)) ?? [])].sort((a, b) => Number(b.unsaved === 'new') - Number(a.unsaved === 'new'));
            const inMonth = isSameMonth(d, month);
            const label = format(d, 'EEEE, MMM d');
            const status = dayStatus(av, d);
            const off = status?.timeOff;
            const clientStatus = clientDay(client, d);
            const dayClosed = closedOnDay(closed, d);
            const clinicClosed = hasClinicClosure(dayClosed);
            // A holiday or day-off label and the "+N more" line each take a card's place, so the cards keep their height.
            const room = MAX_CHIPS - (dayClosed.length > 0 || off || status?.dayOff ? 1 : 0);
            const shown = list.length > room ? room - 1 : room;
            const more = list.length - shown;
            return (
              <div
                key={dayKey(d)}
                {...dropTarget(d)}
                className={cn(
                  'flex min-h-0 min-w-0 flex-col gap-0.5 overflow-hidden border-r border-b p-1 [&:nth-child(7n)]:border-r-0',
                  !inMonth && 'bg-muted/30',
                  clinicClosed && 'bg-closed',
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
                <ClosedDayBadges closed={dayClosed} className="mt-0" />
                {off ? (
                  <span className={cn('truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold', off.status === 'approved' ? 'bg-destructive text-white' : PENDING_OFF_CHIP)}>
                    {TIME_OFF_TEXT[off.status]}
                  </span>
                ) : (
                  status?.dayOff && <span className="px-1 text-[10.5px] font-medium text-[var(--unavailable,var(--destructive))] opacity-80">{dayOffText(status)}</span>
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
                {list.slice(0, shown).map((s) => (
                  <SessionChip key={s.id} session={s} disciplines={disciplines} fields={client ? ['time', 'staff'] : ['time', 'client']} compact className="py-0.5" onOpen={onOpen} selected={s.id === selectedId} />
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
