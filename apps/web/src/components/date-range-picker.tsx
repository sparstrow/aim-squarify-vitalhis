import { useEffect, useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { addDays, firstDayOfWeek, PRESETS, type Preset } from '@/lib/date-ranges';
import { TIGHT } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';

const MAX_DAYS = 366;
const fmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** "Nov 30 – Dec 6, 2026" for an inclusive [from, to]. */
export function formatDayRange(from: Date, to: Date) {
  return from.getTime() === to.getTime() ? fmt.format(from) : fmt.formatRange(from, to);
}

function useWide() {
  const query = '(min-width: 768px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

/**
 * Presets on the left, a two-month range calendar on the right. A preset applies at once;
 * a picked range applies with Apply. `from`/`to` are the current range, `to` exclusive.
 */
export function DateRangePicker(props: {
  id?: string;
  preset: Preset;
  from: Date | null;
  to: Date | null;
  onPreset: (preset: Exclude<Preset, 'custom'>) => void;
  onCustom: (from: Date, toInclusive: Date) => void;
  className?: string;
}) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const current: DateRange | undefined = props.from && props.to ? { from: props.from, to: addDays(props.to, -1) } : undefined;
  const [draft, setDraft] = useState<DateRange | undefined>(current);
  const [month, setMonth] = useState<Date>(current?.from ?? new Date());

  const onOpenChange = (next: boolean) => {
    if (next) {
      setDraft(current);
      setMonth(current?.from ?? new Date());
    }
    setOpen(next);
  };

  const draftDays = draft?.from ? Math.round(((draft.to ?? draft.from).getTime() - draft.from.getTime()) / 86_400_000) + 1 : 0;
  const tooLong = draftDays > MAX_DAYS;
  const thisYear = new Date().getFullYear();

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button id={props.id} title={current?.from && current.to ? formatDayRange(current.from, current.to) : undefined} variant="outline" size="sm" className={cn('h-8 justify-start font-normal max-md:overflow-hidden', props.className)}>
          <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
          {props.preset !== 'custom' && <span className="font-medium max-md:shrink-0">{PRESETS[props.preset]}</span>}
          {current?.from && current.to && (
            <span className={cn('max-md:truncate', props.preset !== 'custom' && ['text-muted-foreground', TIGHT.detail])}>{formatDayRange(current.from, current.to)}</span>
          )}
          <ChevronDown className="ml-auto text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-[calc(100vw-1rem)] p-0">
        <div className="flex flex-col sm:flex-row">
          <nav aria-label="Date range presets" className="flex flex-wrap gap-1 border-b p-2 sm:w-44 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
            {(Object.keys(PRESETS) as Preset[])
              .filter((p): p is Exclude<Preset, 'custom'> => p !== 'custom')
              .map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    props.onPreset(p);
                    setOpen(false);
                  }}
                  className={cn(
                    'rounded-md px-3 py-1.5 pointer-coarse:min-h-9 text-left text-sm text-muted-foreground transition-colors duration-(--dur-fast) hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                    props.preset === p && 'bg-accent font-medium text-accent-foreground',
                  )}
                  aria-pressed={props.preset === p}
                >
                  {PRESETS[p]}
                </button>
              ))}
          </nav>
          <div className="flex flex-col">
            <Calendar
              mode="range"
              showOutsideDays={false}
              numberOfMonths={wide ? 2 : 1}
              captionLayout="dropdown"
              month={month}
              onMonthChange={setMonth}
              startMonth={new Date(2015, 0)}
              endMonth={new Date(thisYear + 1, 11)}
              weekStartsOn={(firstDayOfWeek() % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6}
              selected={draft}
              onSelect={setDraft}
              className="p-3 [--cell-size:--spacing(9)]"
            />
            <div className="flex flex-wrap items-center gap-2 border-t p-3">
              <p className="mr-auto min-w-0 basis-full text-sm text-muted-foreground sm:basis-auto" aria-live="polite">
                {tooLong ? (
                  <span className="text-destructive">Pick a range of a year or less.</span>
                ) : draft?.from ? (
                  formatDayRange(draft.from, draft.to ?? draft.from)
                ) : (
                  'Pick a start and end date.'
                )}
              </p>
              <Button variant="outline" size="sm" onClick={() => setDraft(undefined)} disabled={!draft?.from}>
                Clear
              </Button>
              <Button
                size="sm"
                disabled={!draft?.from || tooLong}
                onClick={() => {
                  props.onCustom(draft!.from!, draft!.to ?? draft!.from!);
                  setOpen(false);
                }}
              >
                Apply
              </Button>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
