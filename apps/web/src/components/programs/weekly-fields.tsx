import { useId } from 'react';
import { PROGRAM_MINUTES_MAX, PROGRAM_MINUTES_MIN, WEEKDAY_NAMES, type NamedOption } from '@vitalhis/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { TimeField } from '@/components/time-field';
import { minutesBetween } from './draft';
import { PROGRAMS_HELP } from './help';
import { OptionalCombobox } from './pickers';

export interface WeeklyValues {
  weekday: number;
  start: string;
  end: string;
  startsOn: string;
  /** '' = no last date. */
  endsOn: string;
  leadStaffId: string | null;
}

/** What is still wrong with the pattern, in words, or null. */
export function weeklyIssue(v: WeeklyValues): string | null {
  if (minutesBetween(v.start, v.end) === null) return `The end time must be after the start time (${PROGRAM_MINUTES_MIN} minutes to ${PROGRAM_MINUTES_MAX / 60} hours).`;
  if (!v.startsOn) return 'Pick when the group starts.';
  if (v.endsOn && v.endsOn < v.startsOn) return 'The last date must be on or after the first.';
  if (!v.leadStaffId) return 'Pick the therapist who leads the group.';
  return null;
}

/** What the server takes; only for values without an issue. */
export const weeklyInput = (v: WeeklyValues) => ({
  weekday: v.weekday,
  start: v.start,
  minutes: minutesBetween(v.start, v.end)!,
  startsOn: v.startsOn,
  endsOn: v.endsOn || null,
  leadStaffId: v.leadStaffId!,
});

/** Day, time, lead therapist, and first and last date of a group that repeats every week. */
export function WeeklyFields({ value, staff, leadName, onChange }: { value: WeeklyValues; staff: readonly NamedOption[]; leadName?: string | null; onChange: (patch: Partial<WeeklyValues>) => void }) {
  const id = useId();
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-day`}>Every</Label>
          <Select value={String(value.weekday)} onValueChange={(v) => onChange({ weekday: Number(v) })}>
            <SelectTrigger id={`${id}-day`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WEEKDAY_NAMES.map((n, i) => (
                <SelectItem key={n} value={String(i + 1)}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-start`}>Start time</Label>
          <TimeField id={`${id}-start`} stepMinutes={1} value={value.start} onChange={(start) => onChange({ start })} required />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-end`}>End time</Label>
          <TimeField id={`${id}-end`} stepMinutes={1} value={value.end} onChange={(end) => onChange({ end })} required />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-lead`}>
          <HelpTarget help={PROGRAMS_HELP.lead}>Lead therapist</HelpTarget>
        </Label>
        <OptionalCombobox
          id={`${id}-lead`}
          value={value.leadStaffId}
          fallbackName={leadName}
          options={staff}
          placeholder="Pick a therapist"
          searchPlaceholder="Search therapists…"
          onChange={(leadStaffId) => onChange({ leadStaffId })}
        />
      </div>

      <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-from`}>Starts on or after</Label>
          <Input id={`${id}-from`} type="date" value={value.startsOn} onChange={(e) => onChange({ startsOn: e.target.value })} required />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${id}-until`}>
            <HelpTarget help={PROGRAMS_HELP.lastDate}>Last date (optional)</HelpTarget>
          </Label>
          <Input id={`${id}-until`} type="date" value={value.endsOn} min={value.startsOn} onChange={(e) => onChange({ endsOn: e.target.value })} />
        </div>
      </div>
    </div>
  );
}
