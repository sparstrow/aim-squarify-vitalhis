import { useId } from 'react';
import { mondayOfWeek, REPEAT_LABELS, REPEAT_WEEKS, repeatDates, type RepeatWeeks, type Repeats } from '@vitalhis/shared';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const DATES_SHOWN = 4;
const long = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const short = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const at = (iso: string) => new Date(`${iso}T00:00:00`);

/** "Jan 6, Jan 20, Feb 3": the next dates of something that repeats. */
export const datesList = (dates: readonly string[]) => dates.map((d) => short.format(at(d))).join(', ');

/** Every week, or every 2 weeks. */
export function RepeatsSelect({ id, value, onChange, disabled }: { id: string; value: RepeatWeeks; onChange: (v: RepeatWeeks) => void; disabled?: boolean }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(v === '2' ? 2 : 1)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {REPEAT_WEEKS.map((n) => (
          <SelectItem key={n} value={String(n)}>
            {REPEAT_LABELS[n]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** How often a recurring session comes and, every 2 weeks, on which of the two next dates it starts. */
export function RepeatsField({
  value,
  weekday,
  from,
  until,
  onChange,
}: {
  value: Repeats;
  weekday: number;
  /** The first day it can fall on from now (YYYY-MM-DD); null while the date is blank. */
  from: string | null;
  until: string | null;
  onChange: (v: Repeats) => void;
}) {
  const id = useId();
  const two = value.everyWeeks === 2;
  const choices = from ? repeatDates({ everyWeeks: 1, anchorWeek: null }, weekday, from, 2) : [];
  const dates = from && two ? repeatDates(value, weekday, from, DATES_SHOWN, until) : [];
  const first = from && two ? repeatDates(value, weekday, from, 1)[0]! : null;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <div className="min-w-0 space-y-2">
          <HelpTarget help={SCHEDULE_HELP.repeats} label="Repeats">
            <Label htmlFor={`${id}-repeats`}>Repeats</Label>
          </HelpTarget>
          <RepeatsSelect id={`${id}-repeats`} value={value.everyWeeks} onChange={(everyWeeks) => onChange({ everyWeeks, anchorWeek: everyWeeks === 2 && choices[0] ? mondayOfWeek(choices[0]) : null })} />
        </div>
        {two && first && (
          <div className="min-w-0 space-y-2">
            <HelpTarget help={SCHEDULE_HELP.firstSession} label="First session">
              <Label htmlFor={`${id}-first`}>First session</Label>
            </HelpTarget>
            <Select value={first} onValueChange={(d) => onChange({ everyWeeks: 2, anchorWeek: mondayOfWeek(d) })}>
              <SelectTrigger id={`${id}-first`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((d) => (
                  <SelectItem key={d} value={d}>
                    {long.format(at(d))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {two && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {dates.length ? `Next dates: ${datesList(dates)}` : 'No date before it ends.'}
        </p>
      )}
    </div>
  );
}
