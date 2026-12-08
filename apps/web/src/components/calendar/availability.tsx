import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  availabilityConflict,
  dayIntervals,
  scheduleOn,
  timeOffOn,
  type AvailabilityConflict,
  type AvailabilityTimeOff,
  type CalendarResponse,
  type CalendarSession,
  type LocalSpan,
  type ScheduleHours,
} from '@vitalhis/shared';
import { dayKey, sessionEnd } from '@/lib/calendar';
import { cn } from '@/lib/utils';

/**
 * When staff can't work, on the calendars: their weekly hours (Availability tab, the schedule in
 * effect that day) and time off come
 * with the calendar data. Hours outside the weekly ones are hatched red, time off is a red band,
 * and a session booked into either gets a red outline. Someone with no hours set is never marked.
 */

export interface StaffAvailability {
  /** Dated schedules of weekly hours; the one covering a day applies. */
  schedules: ScheduleHours[];
  timeOff: AvailabilityTimeOff[];
}
type ByStaff = Map<string, StaffAvailability>;

const Ctx = createContext<ByStaff | null>(null);

export function AvailabilityProvider({ data, children }: { data: CalendarResponse | undefined; children: ReactNode }) {
  const map = useMemo(() => {
    const m: ByStaff = new Map();
    const get = (id: string) => {
      let e = m.get(id);
      if (!e) m.set(id, (e = { schedules: [], timeOff: [] }));
      return e;
    };
    for (const a of data?.availability ?? []) get(a.staffId).schedules.push(a);
    for (const t of data?.timeOff ?? []) get(t.staffId).timeOff.push(t);
    return m;
  }, [data]);
  return <Ctx.Provider value={map}>{children}</Ctx.Provider>;
}

export function useStaffAvailability(staffId: string | null | undefined): StaffAvailability | undefined {
  const m = useContext(Ctx);
  return staffId ? m?.get(staffId) : undefined;
}

const isoWeekday = (d: Date) => d.getDay() || 7;
const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes();

/** A session in local time. A session past midnight ends at the end of its first day. */
export function spanOf(s: CalendarSession): LocalSpan {
  const a = new Date(s.startAt);
  const b = sessionEnd(s);
  return { date: dayKey(a), weekday: isoWeekday(a), startMin: minutesOf(a), endMin: dayKey(b) === dayKey(a) ? minutesOf(b) : 24 * 60 };
}

export function useSessionConflict(s: CalendarSession): AvailabilityConflict | null {
  const av = useStaffAvailability(s.staffId);
  return av ? availabilityConflict(av.schedules, av.timeOff, spanOf(s)) : null;
}

export interface DayStatus {
  timeOff: AvailabilityTimeOff | null;
  /** Minutes [from, to) they can't work that day; empty when no hours are set. */
  unavailable: [number, number][];
  /** Hours are set but none fall on this day. */
  dayOff: boolean;
}

export function dayStatus(av: StaffAvailability | undefined, day: Date): DayStatus | null {
  if (!av) return null;
  const date = dayKey(day);
  const timeOff = timeOffOn(av.timeOff, date);
  const blocks = scheduleOn(av.schedules, date)?.blocks ?? [];
  if (!blocks.length) return timeOff ? { timeOff, unavailable: [], dayOff: false } : null;
  const open = dayIntervals(blocks, isoWeekday(day));
  const unavailable: [number, number][] = [];
  let at = 0;
  for (const [a, b] of open) {
    if (a > at) unavailable.push([at, a]);
    at = b;
  }
  if (at < 24 * 60) unavailable.push([at, 24 * 60]);
  return { timeOff, unavailable, dayOff: open.length === 0 };
}

export const TIME_OFF_TEXT: Record<AvailabilityTimeOff['status'], string> = { approved: 'Time off', pending: 'Time off requested', declined: 'Declined' };

const fmtTime = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: m ? '2-digit' : undefined }).format(new Date(2000, 0, 1, h % 24, m));
};

/** "On time off", "Outside their hours (9 AM–5 PM)", "Not working this day". */
export function conflictText(c: AvailabilityConflict): string {
  if (c.kind === 'time_off') return c.status === 'approved' ? 'On time off' : 'Time off requested for this day';
  if (!c.hours.length) return 'Not working this day';
  return `Outside their hours (${c.hours.map((h) => `${fmtTime(h.start)}–${fmtTime(h.end)}`).join(', ')})`;
}

/**
 * Red hatching for the hours someone can't work, and a red band for time off, laid over one
 * column of the time grid (between `startHour` and `endHour`).
 */
export function UnavailableOverlay({ staffId, day, startHour, endHour, hourHeight }: { staffId: string; day: Date; startHour: number; endHour: number; hourHeight: number }) {
  const status = dayStatus(useStaffAvailability(staffId), day);
  if (!status) return null;
  const lo = startHour * 60;
  const hi = endHour * 60;
  const px = (m: number) => ((m - lo) / 60) * hourHeight;
  if (status.timeOff) {
    const pending = status.timeOff.status === 'pending';
    return (
      <div
        className={cn('pointer-events-none absolute inset-0 border-x-2 bg-unavailable', pending ? 'border-dashed border-destructive/50' : 'border-destructive/60 bg-destructive/10')}
      >
        <span className="mx-auto mt-8 block w-fit rounded-full bg-destructive px-2 py-0.5 text-[10.5px] font-semibold text-white shadow-sm">
          {TIME_OFF_TEXT[status.timeOff.status]}
        </span>
      </div>
    );
  }
  return (
    <>
      {status.unavailable
        .map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)] as const)
        .filter(([a, b]) => a < b)
        .map(([a, b]) => (
          <div key={a} className="pointer-events-none absolute inset-x-0 bg-unavailable" style={{ top: px(a), height: px(b) - px(a) }}>
            {status.dayOff && a === Math.max(0, lo) && (
              <span className="mx-auto mt-8 block w-fit rounded-full border border-destructive/30 bg-background/90 px-2 py-0.5 text-[10.5px] font-medium text-destructive">Not working</span>
            )}
          </div>
        ))}
    </>
  );
}

/** Text for screen readers and tooltips on a day cell / column. */
export function dayStatusText(status: DayStatus | null): string | null {
  if (!status) return null;
  if (status.timeOff) return TIME_OFF_TEXT[status.timeOff.status];
  if (status.dayOff) return 'Not working';
  return null;
}

/** Key for the marks above. */
export function AvailabilityLegend({ className }: { className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)} aria-label="Availability key">
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm border border-destructive/30 bg-unavailable" aria-hidden="true" />
        Unavailable
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm bg-destructive/60" aria-hidden="true" />
        Time off
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm ring-2 ring-destructive" aria-hidden="true" />
        Booked when unavailable
      </li>
    </ul>
  );
}
