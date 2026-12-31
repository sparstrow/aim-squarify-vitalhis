import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  availabilityChecks,
  availabilityConflict,
  dayIntervals,
  employmentOn,
  scheduleOn,
  settingMismatch,
  timeOffMinutes,
  WORK_SETTING_LABELS,
  timeOffOn,
  type AvailabilityConflict,
  type AvailabilityTimeOff,
  type CalendarResponse,
  type Employment,
  type CalendarSession,
  type LocalSpan,
  type ScheduleHours,
  type WorkSetting,
} from '@vitalhis/shared';
import { dayKey, sessionEnd } from '@/lib/calendar';
import { useClinicSettings } from '@/lib/clinic-settings';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from './help';
import { timeOffHoursText } from '@/components/staff-profile/time-off';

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
  /** First and last day; days outside are hatched "Not started" / "Left". */
  employment: Employment | null;
  /** Settings they work in (empty = not set): a session in another gets the red outline. */
  settings: WorkSetting[];
}
type ByStaff = Map<string, StaffAvailability>;

const Ctx = createContext<ByStaff | null>(null);

export function AvailabilityProvider({ data, children }: { data: CalendarResponse | undefined; children: ReactNode }) {
  const map = useMemo(() => {
    const m: ByStaff = new Map();
    const get = (id: string) => {
      let e = m.get(id);
      if (!e) m.set(id, (e = { schedules: [], timeOff: [], employment: null, settings: [] }));
      return e;
    };
    for (const a of data?.availability ?? []) get(a.staffId).schedules.push(a);
    for (const t of data?.timeOff ?? []) get(t.staffId).timeOff.push(t);
    for (const e of data?.employment ?? []) get(e.staffId).employment = e;
    for (const w of data?.workSettings ?? []) get(w.staffId).settings = w.settings;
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
  const settings = useClinicSettings().data;
  return av ? availabilityConflict(av.schedules, av.timeOff, spanOf(s), s.location, av.employment, settings && availabilityChecks(settings)) : null;
}

/** The session's setting when its therapist doesn't work in it (Where they work), else null. */
export function useSessionWrongSetting(s: CalendarSession): WorkSetting | null {
  const av = useStaffAvailability(s.staffId);
  return settingMismatch(s.setting, av?.settings);
}

/** "Doesn't do in-home sessions". */
export const wrongSettingText = (setting: WorkSetting) => `Doesn’t do ${WORK_SETTING_LABELS[setting].toLowerCase()} sessions`;

export interface DayStatus {
  /** Whole-day time off. */
  timeOff: AvailabilityTimeOff | null;
  /** Time off for part of the day ("off after 2 PM"), when there's no whole-day time off. */
  partOff: AvailabilityTimeOff[];
  /** Minutes [from, to) they can't work that day; empty when no hours are set. */
  unavailable: [number, number][];
  /** Hours are set but none fall on this day (or they haven't started / have left). */
  dayOff: boolean;
  /** Before their first day or after their last: the whole day is marked. */
  away: 'before_start' | 'after_last_day' | null;
}

/** "Left", "Not started", "Not working": the label of a day they can't work at all. */
export const dayOffText = (status: Pick<DayStatus, 'away'>) =>
  status.away === 'after_last_day' ? 'Left' : status.away === 'before_start' ? 'Not started' : 'Not working';

export function dayStatus(av: StaffAvailability | undefined, day: Date): DayStatus | null {
  if (!av) return null;
  const date = dayKey(day);
  const away = employmentOn(av.employment, date);
  if (away) return { timeOff: null, partOff: [], unavailable: [[0, 24 * 60]], dayOff: true, away };
  const onDay = av.timeOff.filter((t) => t.status !== 'declined' && t.startsOn <= date && date <= t.endsOn);
  const timeOff = timeOffOn(
    onDay.filter((t) => !t.hours.length),
    date,
  );
  const partOff = timeOff ? [] : onDay.filter((t) => t.hours.length).sort((a, b) => a.hours[0]!.start.localeCompare(b.hours[0]!.start));
  const blocks = scheduleOn(av.schedules, date)?.blocks ?? [];
  if (!blocks.length) return timeOff || partOff.length ? { timeOff, partOff, unavailable: [], dayOff: false, away: null } : null;
  const open = dayIntervals(blocks, isoWeekday(day));
  const unavailable: [number, number][] = [];
  let at = 0;
  for (const [a, b] of open) {
    if (a > at) unavailable.push([at, a]);
    at = b;
  }
  if (at < 24 * 60) unavailable.push([at, 24 * 60]);
  return { timeOff, partOff, unavailable, dayOff: open.length === 0, away: null };
}

/**
 * Time off still waiting for approval is amber and dashed, apart from approved time off (solid
 * red): the scheduler can still book those days, after checking with the team.
 */
export const PENDING_OFF_CHIP = 'border border-dashed border-warning/70 bg-warning/10 text-warning';
export const PENDING_OFF_AREA = 'border-dashed border-warning/70 bg-warning/[0.06]';

export const TIME_OFF_TEXT: Record<AvailabilityTimeOff['status'], string> = { approved: 'Time off', pending: 'Time off requested', declined: 'Declined' };

const fmtTime = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: m ? '2-digit' : undefined }).format(new Date(2000, 0, 1, h % 24, m));
};

/** "Off 2:00 PM – end of day" (part-day time off), "Off requested 9:00 AM – 12:00 PM". */
export const partOffText = (t: AvailabilityTimeOff) => `${t.status === 'approved' ? 'Off' : 'Off requested'} ${timeOffHoursText(t) ?? ''}`.trim();

/** "After their last day (Dec 17)", "On time off", "On time off 2:00 PM – end of day", "Outside their hours (9 AM–5 PM)", "Not working this day", "Works at Brampton then". */
export function conflictText(c: AvailabilityConflict): string {
  if (c.kind === 'not_employed') {
    const d = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(`${c.date}T00:00:00`));
    return c.when === 'after_last_day' ? `After their last day (${d})` : `Before they start (${d})`;
  }
  if (c.kind === 'time_off') {
    const hours = timeOffHoursText(c);
    if (hours) return c.status === 'approved' ? `On time off ${hours}` : `Time off requested ${hours}`;
    return c.status === 'approved' ? 'On time off' : 'Time off requested for this day';
  }
  if (c.kind === 'wrong_location') return `Works at ${c.locations.join(' or ')} then`;
  if (!c.hours.length) return 'Not working this day';
  return `Outside their hours (${c.hours.map((h) => `${fmtTime(h.start)}–${fmtTime(h.end)}`).join(', ')})`;
}

/**
 * Red hatching for the hours someone can't work, and a red band for time off, laid over one
 * column of the time grid (between `startHour` and `endHour`).
 */
export function UnavailableOverlay({ staffId, day, startHour, endHour, hourHeight }: { staffId: string; day: Date; startHour: number; endHour: number; hourHeight: number }) {
  const status = dayStatus(useStaffAvailability(staffId), day);
  return status && <DayStatusOverlay status={status} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />;
}

/** The same marks for a day whose status is already worked out. */
export function DayStatusOverlay({ status, startHour, endHour, hourHeight }: { status: DayStatus; startHour: number; endHour: number; hourHeight: number }) {
  const lo = startHour * 60;
  const hi = endHour * 60;
  const px = (m: number) => ((m - lo) / 60) * hourHeight;
  if (status.timeOff) {
    const pending = status.timeOff.status === 'pending';
    return (
      <div
        className={cn('pointer-events-none absolute inset-0 border-x-2', pending ? PENDING_OFF_AREA : 'border-destructive/60 bg-unavailable bg-destructive/10')}
      >
        <span className={cn('mx-auto mt-8 block w-fit rounded-full px-2 py-0.5 text-[10.5px] font-semibold shadow-sm', pending ? `${PENDING_OFF_CHIP} bg-background/90` : 'bg-destructive text-white')}>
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
              <span className="mx-auto mt-8 block w-fit rounded-full border border-current/30 bg-background/90 px-2 py-0.5 text-[10.5px] font-medium text-[var(--unavailable,var(--destructive))]">
                {dayOffText(status)}
              </span>
            )}
          </div>
        ))}
      {status.partOff.flatMap((t) =>
        timeOffMinutes(t).map(([from, to], i) => {
          const a = Math.max(from, lo);
          const b = Math.min(to, hi);
          if (a >= b) return null;
          const pending = t.status === 'pending';
          const h = t.hours[i]!;
          return (
            <div
              key={`${h.start}-${h.end}-${t.status}`}
              className={cn(
                'pointer-events-none absolute inset-x-0 border-y-2',
                pending ? PENDING_OFF_AREA : 'border-destructive/60 bg-unavailable bg-destructive/10',
              )}
              style={{ top: px(a), height: px(b) - px(a) }}
            >
              <span
                className={cn(
                  'mx-auto mt-1 block w-fit max-w-[calc(100%-8px)] truncate rounded-full px-2 py-0.5 text-[10.5px] font-semibold shadow-sm',
                  pending ? `${PENDING_OFF_CHIP} bg-background/90` : 'bg-destructive text-white',
                )}
              >
                {partOffText({ ...t, hours: [h] })}
              </span>
            </div>
          );
        }),
      )}
    </>
  );
}

/** Text for screen readers and tooltips on a day cell / column. */
export function dayStatusText(status: DayStatus | null): string | null {
  if (!status) return null;
  if (status.timeOff) return TIME_OFF_TEXT[status.timeOff.status];
  if (status.partOff.length) return status.partOff.map(partOffText).join(', ');
  if (status.dayOff) return dayOffText(status);
  return null;
}

/** Key for the marks above; with `only`, just the ones that data has (one person's calendar). */
export function AvailabilityLegend({ className, only }: { className?: string; only?: Pick<CalendarResponse, 'availability' | 'timeOff'> }) {
  const hours = !only || only.availability.length > 0;
  const off = (status: 'approved' | 'pending') => !only || only.timeOff.some((t) => t.status === status);
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)} aria-label="Availability key">
      {hours && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border border-[color-mix(in_oklab,var(--unavailable,var(--destructive))_30%,transparent)] bg-unavailable" aria-hidden="true" />
          <HelpTarget help={only ? CALENDAR_HELP.myHours : CALENDAR_HELP.unavailable}>{only ? 'Not working' : 'Unavailable'}</HelpTarget>
        </li>
      )}
      {off('approved') && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-destructive/60" aria-hidden="true" />
          <HelpTarget help={only ? CALENDAR_HELP.myTimeOff : CALENDAR_HELP.timeOff}>Time off</HelpTarget>
        </li>
      )}
      {off('pending') && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm border border-dashed border-warning bg-warning/15" aria-hidden="true" />
          <HelpTarget help={only ? CALENDAR_HELP.myTimeOff : CALENDAR_HELP.timeOffRequested}>Time off requested</HelpTarget>
        </li>
      )}
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-sm ring-2 ring-destructive" aria-hidden="true" />
        <HelpTarget help={only ? CALENDAR_HELP.myBookedUnavailable : CALENDAR_HELP.bookedUnavailable}>Booked when unavailable</HelpTarget>
      </li>
    </ul>
  );
}
