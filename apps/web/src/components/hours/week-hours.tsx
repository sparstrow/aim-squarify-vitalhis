import { useState, type ReactNode } from 'react';
import { format } from 'date-fns';
import { Plus, X } from 'lucide-react';
import { toMinutes, WEEKDAY_LABELS, WEEKDAYS, type Weekday } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';
import { cn } from '@/lib/utils';

/** Weekly hours in dated schedules, as a therapist's hours and the times a client can come are both shown and entered. */

/** "39h", "7h 30m". */
export const formatMinutes = (m: number) => (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

const fmtDay = (iso: string, year = true) => format(new Date(`${iso}T00:00:00`), year ? 'MMM d, yyyy' : 'MMM d');

/** "Sep 9 – Dec 31, 2026", "From Jan 1, 2027", "Until Dec 31, 2026", "Ongoing". */
export function scheduleRangeText(s: { startsOn: string | null; endsOn: string | null }): string {
  if (s.startsOn && s.endsOn) return `${fmtDay(s.startsOn, s.startsOn.slice(0, 4) !== s.endsOn.slice(0, 4))} – ${fmtDay(s.endsOn)}`;
  if (s.startsOn) return `From ${fmtDay(s.startsOn)}`;
  if (s.endsOn) return `Until ${fmtDay(s.endsOn)}`;
  return 'Ongoing';
}

/** One schedule to pick: its name and dates. */
export function ScheduleChip({
  schedule: s,
  on,
  current,
  past,
  disabled,
  onClick,
  children,
}: {
  schedule: { label?: string | null; startsOn: string | null; endsOn: string | null };
  on: boolean;
  current: boolean;
  past: boolean;
  disabled: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      title={disabled ? 'Save or discard your changes first' : undefined}
      onClick={onClick}
      className={cn(
        'flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-left text-xs transition-colors pointer-coarse:min-h-9 duration-(--dur-fast) disabled:opacity-50',
        on ? 'border-primary bg-primary/10 text-foreground' : 'bg-background hover:bg-accent',
        past && !on && 'text-muted-foreground',
      )}
    >
      {s.label && <span className="font-semibold">{s.label}</span>}
      <span className={cn(s.label && 'text-muted-foreground')}>{scheduleRangeText(s)}</span>
      {current && (
        <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[9px] font-bold tracking-wide text-primary">
          CURRENT
        </Badge>
      )}
      {past && <span className="text-[10.5px] text-muted-foreground">Ended</span>}
      {children}
    </button>
  );
}

export interface DayHours {
  weekday: number;
  start: string;
  end: string;
}

/** One track per weekday, bars where they can work or come. Click a day to change it. */
export function WeekTimeline({ blocks, canEdit, onDay }: { blocks: readonly DayHours[]; canEdit: boolean; onDay: (d: Weekday) => void }) {
  // 06:00–21:00, widened to fit any block.
  const startH = Math.min(6, ...blocks.map((b) => Math.floor(toMinutes(b.start) / 60)));
  const endH = Math.max(21, ...blocks.map((b) => Math.ceil(toMinutes(b.end) / 60)));
  const span = (endH - startH) * 60;
  const marks = Array.from({ length: Math.floor((endH - startH) / 3) + 1 }, (_, i) => startH + i * 3);
  const pct = (m: number) => ((m - startH * 60) / span) * 100;

  return (
    <div className="space-y-1.5">
      <div className="relative ml-14 h-4 text-[10.5px] text-muted-foreground tabular-nums" aria-hidden="true">
        {marks.map((h) => (
          <span key={h} className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full" style={{ left: `${pct(h * 60)}%` }}>
            {String(h).padStart(2, '0')}:00
          </span>
        ))}
      </div>
      {WEEKDAYS.map((d) => {
        const day = blocks.filter((b) => b.weekday === d).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
        const text = day.length ? day.map((b) => `${b.start}–${b.end}`).join(', ') : 'Off';
        const track = (
          <>
            <span
              className="absolute inset-0 rounded-md bg-muted/70"
              style={{ backgroundImage: `repeating-linear-gradient(90deg, transparent 0, transparent calc(${100 / (endH - startH)}% - 1px), var(--border) calc(${100 / (endH - startH)}% - 1px), var(--border) ${100 / (endH - startH)}%)` }}
              aria-hidden="true"
            />
            {day.map((b) => (
              <span
                key={b.start}
                className="absolute inset-y-0.5 flex min-w-9 items-center justify-center overflow-hidden rounded-md bg-primary text-[10.5px] font-semibold whitespace-nowrap text-primary-foreground tabular-nums shadow-xs"
                style={{ left: `${pct(toMinutes(b.start))}%`, width: `${Math.max(2, ((toMinutes(b.end) - toMinutes(b.start)) / span) * 100)}%` }}
              >
                <span className="truncate px-1.5">
                  {b.start}–{b.end}
                </span>
              </span>
            ))}
            {!day.length && (
              <span className="absolute inset-0 flex items-center justify-center text-[11px] text-muted-foreground">{canEdit ? 'Off · click to add' : 'Off'}</span>
            )}
          </>
        );
        return (
          <div key={d} className="flex items-center gap-2">
            <span className="w-12 shrink-0 text-xs text-muted-foreground">{WEEKDAY_LABELS[d]}</span>
            {canEdit ? (
              <button
                type="button"
                onClick={() => onDay(d)}
                aria-label={`${WEEKDAY_LABELS[d]}: ${text}. Change hours`}
                className="relative h-7 min-w-0 flex-1 rounded-md border pointer-coarse:h-9 border-transparent transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {track}
              </button>
            ) : (
              <div className="relative h-7 flex-1" role="img" aria-label={`${WEEKDAY_LABELS[d]}: ${text}`}>
                {track}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Edit one day (and copy it to others) ───

export type Range = { start: string; end: string };

/** "09:00" → "9:00 AM", "24:00" → "12:00 AM". */
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h % 24, m));
};

/** The hours of one day at one place, and the days that get the same. `clash` says what else is wrong with them. */
export function DayDialog({
  place,
  weekday,
  initial,
  clash,
  description = 'The hours they can work on the days picked below. Leave it empty for a day off.',
  starter = { start: '09:00', end: '17:00' },
  endOfDay = false,
  onClose,
  onApply,
}: {
  place: string;
  weekday: Weekday;
  initial: readonly Range[];
  clash?: (days: readonly Weekday[], ranges: readonly Range[]) => string | null;
  description?: string;
  /** What the first Add hours fills in. */
  starter?: Range;
  /** Offer "Until end of day" on every row. */
  endOfDay?: boolean;
  onClose: () => void;
  onApply: (days: Weekday[], ranges: Range[]) => void;
}) {
  const [ranges, setRanges] = useState<Range[]>(() => [...initial].sort((a, b) => toMinutes(a.start) - toMinutes(b.start)).map(({ start, end }) => ({ start, end })));
  const [days, setDays] = useState<Weekday[]>([weekday]);

  const setRange = (i: number, patch: Partial<Range>) => setRanges((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const sorted = [...ranges].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  const error = (() => {
    for (const r of sorted) if (offStep(r.start, 15) || offStep(r.end, 15)) return 'Use times on a 15-minute step.';
    for (const r of sorted) if (!/^\d\d:(00|15|30|45)$/.test(r.start) || !/^\d\d:(00|15|30|45)$/.test(r.end)) return 'Enter both a start and end time.';
    for (const r of sorted) if (toMinutes(r.start) >= toMinutes(r.end)) return 'Each start must be before its end.';
    for (let i = 1; i < sorted.length; i++) if (toMinutes(sorted[i]!.start) < toMinutes(sorted[i - 1]!.end)) return 'These hours overlap.';
    return clash?.(days, sorted) ?? null;
  })();
  // The day you opened can be unselected too: the hours then go to the other days only, and it keeps its own.
  const toggleDay = (d: Weekday) => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]));
  const onlyThisDay = days.length === 1 && days[0] === weekday;
  /** The picked days in week order: "Sat", "Mon, Thu", "Mon–Fri". */
  const picked = [...days].sort((a, b) => a - b);
  const daysText = picked.length === 5 && picked.every((d, i) => d === i + 1) ? 'Mon–Fri' : picked.map((d) => WEEKDAY_LABELS[d]).join(', ');
  const hoursText = error ? '' : sorted.length ? sorted.map((r) => `${clock(r.start)}–${clock(r.end)}`).join(', ') : 'Off';

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {picked.length ? daysText : WEEKDAY_LABELS[weekday]} · {place}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {ranges.length === 0 && <p className="text-sm text-muted-foreground">Off this day.</p>}
          {ranges.map((r, i) => (
            <div key={i} className={cn('flex gap-2', endOfDay ? 'items-start *:[span]:pt-2' : 'items-center')}>
              <Label htmlFor={`avail-start-${i}`} className="sr-only">
                From
              </Label>
              <TimeField
                id={`avail-start-${i}`}
                stepMinutes={15}
                value={r.start}
                onChange={(start) => setRange(i, { start })}
                className="w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1"
                aria-describedby={error ? 'avail-day-error' : undefined}
              />
              <span className="text-muted-foreground">–</span>
              <Label htmlFor={`avail-end-${i}`} className="sr-only">
                To
              </Label>
              {endOfDay || r.end === '24:00' ? (
                <EndTimeField
                  id={`avail-end-${i}`}
                  stepMinutes={15}
                  start={r.start}
                  value={r.end}
                  onChange={(end) => setRange(i, { end })}
                  className="min-w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1"
                  aria-describedby={error ? 'avail-day-error' : undefined}
                />
              ) : (
                <TimeField
                  id={`avail-end-${i}`}
                  stepMinutes={15}
                  value={r.end}
                  onChange={(end) => setRange(i, { end })}
                  className="w-32 max-md:w-auto max-md:min-w-0 max-md:flex-1"
                  aria-describedby={error ? 'avail-day-error' : undefined}
                />
              )}
              <Button variant="ghost" size="icon" onClick={() => setRanges((x) => x.filter((_, j) => j !== i))} aria-label="Remove these hours">
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRanges((x) => [...x, x.length ? { start: x[x.length - 1]!.end < '20:00' ? x[x.length - 1]!.end : '17:00', end: '21:00' } : starter])}
          >
            <Plus aria-hidden="true" />
            Add hours
          </Button>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">
            <HelpTarget help={STAFF_HELP.sameHoursOn}>Same hours on</HelpTarget>
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days.includes(d)}
                onClick={() => toggleDay(d)}
                className={cn(
                  'h-8 min-w-11 rounded-md border px-2 text-xs pointer-coarse:h-9 font-medium transition-colors duration-(--dur-fast) ease-(--ease-standard) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  days.includes(d) ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted',
                )}
              >
                {WEEKDAY_LABELS[d]}
              </button>
            ))}
          </div>
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setDays([weekday, ...([1, 2, 3, 4, 5] as Weekday[]).filter((d) => d !== weekday)])}>
            Weekdays
          </Button>
        </fieldset>
        {error ? (
          <p id="avail-day-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : days.length === 0 ? (
          <p className="text-sm text-muted-foreground">Pick at least one day.</p>
        ) : (
          <p className="text-sm" aria-live="polite">
            <span className="font-medium">{daysText}:</span> {hoursText}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onApply(days, sorted)} disabled={!!error || days.length === 0}>
            {onlyThisDay ? 'Apply' : days.length === 1 ? `Apply to ${WEEKDAY_LABELS[days[0]!]}` : `Apply to ${days.length} days`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
