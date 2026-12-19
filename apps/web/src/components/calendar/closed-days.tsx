import { CalendarOff } from 'lucide-react';
import { toMinutes, type ClosedDay } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { dayKey } from '@/lib/calendar';
import { formatHm } from '@/lib/locations';
import { cn } from '@/lib/utils';
import { CALENDAR_HELP } from './help';

/**
 * Clinic and location closures (Settings → Holidays) on the calendars.
 * Whole-clinic closures show in the day header and shade the day (or closed hours in time grids).
 * A single location's closure shows "Name · Location" in the header without shading.
 */

export function closedOnDay(closed: readonly ClosedDay[] | undefined, day: Date | string): ClosedDay[] {
  if (!closed?.length) return [];
  const key = typeof day === 'string' ? day : dayKey(day);
  return closed
    .filter((c) => c.date === key)
    .sort((a, b) => {
      if ((a.location === null) !== (b.location === null)) return a.location === null ? -1 : 1;
      if ((a.start === null) !== (b.start === null)) return a.start === null ? -1 : 1;
      return (a.start ?? '').localeCompare(b.start ?? '') || (a.locationName ?? '').localeCompare(b.locationName ?? '');
    });
}

/** The whole clinic is closed all day: the day is shaded. A part-day closure only shades its hours, in time grids. */
export const hasClinicClosure = (closed: readonly ClosedDay[] | undefined): boolean =>
  !!closed?.some((c) => c.location === null && c.start === null);

/** "from 1 PM" or "9 AM to 12 PM", or null for all day. */
export function closedHoursShort(c: ClosedDay): string | null {
  if (!c.start || !c.end) return null;
  if (c.end === '24:00') return `from ${formatHm(c.start)}`;
  return `${formatHm(c.start)} to ${formatHm(c.end)}`;
}

/** Short label for day headers: "Christmas Day", "Christmas Eve · from 1 PM", "Maintenance · Brampton". */
export function closedLabel(c: ClosedDay): string {
  const place = c.location === null ? null : (c.locationName ?? c.location);
  const hours = closedHoursShort(c);
  return [c.name, place, hours].filter(Boolean).join(' · ');
}

/** Full tooltip and accessible description, including hours. */
export function closedTitle(c: ClosedDay): string {
  const place = c.location === null ? 'Whole clinic' : (c.locationName ?? c.location);
  const hours = c.start && c.end
    ? c.end === '24:00'
      ? `closed from ${formatHm(c.start)}`
      : `closed ${formatHm(c.start)} to ${formatHm(c.end)}`
    : 'closed all day';
  return `${c.name} (${place}, ${hours})`;
}

/** Accessible summary of a day's closures for aria-label, or null when open. */
export function closedAccessibleText(closed: readonly ClosedDay[] | undefined): string | null {
  if (!closed?.length) return null;
  return closed.map((c) => (c.location === null ? `Clinic closed: ${closedLabel(c)}` : `Closed: ${closedLabel(c)}`)).join('; ');
}

/** Truncated holiday labels for day headers and month cells, with full text and hours in title. */
export function ClosedDayBadges({
  closed,
  align = 'start',
  className,
}: {
  closed: readonly ClosedDay[];
  align?: 'start' | 'center';
  className?: string;
}) {
  if (!closed.length) return null;
  return (
    <span className={cn('mt-0.5 flex max-w-full flex-col gap-0.5', align === 'center' && 'items-center', className)}>
      {closed.map((c, i) => {
        const label = closedLabel(c);
        return (
          <span
            key={`${c.date}-${c.location ?? 'all'}-${c.start ?? 'all'}-${i}`}
            title={closedTitle(c)}
            className={cn(
              'block max-w-full truncate rounded px-1.5 py-0.5 text-[10.5px] leading-tight font-medium',
              c.location === null
                ? 'bg-muted-foreground/15 text-foreground/85'
                : 'border border-border bg-background/80 text-muted-foreground',
            )}
          >
            {label}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Quiet shading over a time column for whole-clinic closures: full column for all-day closures,
 * or only the closed hours for part-day closures. Location-only closures get no shading.
 */
export function ClosedDayOverlay({
  closed,
  startHour,
  endHour,
  hourHeight,
}: {
  closed: readonly ClosedDay[] | undefined;
  startHour: number;
  endHour: number;
  hourHeight: number;
}) {
  const clinic = (closed ?? []).filter((c) => c.location === null);
  if (!clinic.length) return null;
  if (clinic.some((c) => c.start === null || c.end === null)) {
    return <div className="pointer-events-none absolute inset-0 bg-closed" aria-hidden="true" />;
  }
  const lo = startHour * 60;
  const hi = endHour * 60;
  const px = (m: number) => ((m - lo) / 60) * hourHeight;
  return (
    <>
      {clinic.map((c, i) => {
        const a = Math.max(toMinutes(c.start!), lo);
        const b = Math.min(toMinutes(c.end!), hi);
        if (a >= b) return null;
        return (
          <div
            key={`${c.start}-${c.end}-${i}`}
            className="pointer-events-none absolute inset-x-0 border-y border-dashed border-muted-foreground/40 bg-closed"
            style={{ top: px(a), height: px(b) - px(a) }}
            aria-hidden="true"
          />
        );
      })}
    </>
  );
}

/** Calm day-level banner when columns are therapists (Day view) or on phone week views. */
export function ClosedDayBanner({ closed, className }: { closed: readonly ClosedDay[]; className?: string }) {
  if (!closed.length) return null;
  const clinic = hasClinicClosure(closed);
  return (
    <div
      role="status"
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-1.5 text-xs',
        clinic ? 'bg-closed text-foreground' : 'bg-muted/40 text-muted-foreground',
        className,
      )}
    >
      <CalendarOff className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 break-words">
        {closed.map((c, i) => (
          <span key={`${c.date}-${c.location ?? 'all'}-${c.start ?? 'all'}-${i}`} title={closedTitle(c)}>
            {i > 0 && ' · '}
            <span className="font-medium text-foreground">{c.location === null ? `Clinic closed: ${closedLabel(c)}` : closedLabel(c)}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

/** Key swatch for clinic closures. */
export function ClosedDaysLegend({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <span className="size-2.5 rounded-sm border border-border bg-closed" aria-hidden="true" />
      <HelpTarget help={CALENDAR_HELP.closed}>Clinic closed</HelpTarget>
    </span>
  );
}
