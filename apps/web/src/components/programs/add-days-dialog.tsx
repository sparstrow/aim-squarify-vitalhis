import { useId, useState, type FormEvent } from 'react';
import { PROGRAM_DAYS_MAX, PROGRAM_MINUTES_MAX, PROGRAM_MINUTES_MIN } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { TimeField } from '@/components/time-field';
import { firstDayOfWeek, toInputDate } from '@/lib/date-ranges';
import { formatMinutesShort, minutesBetween } from './draft';

export function AddDaysDialog({
  open,
  onOpenChange,
  existingDates,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingDates: ReadonlySet<string>;
  onAdd: (days: { date: string; start: string; minutes: number }[]) => void;
}) {
  const ids = useId();
  const [selected, setSelected] = useState<Date[]>([]);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('15:00');

  const minutes = minutesBetween(start, end);
  const newDates = selected
    .map(toInputDate)
    .filter((d) => !existingDates.has(d))
    .sort();
  const remaining = Math.max(0, PROGRAM_DAYS_MAX - existingDates.size);
  const tooMany = newDates.length > remaining;

  const canSubmit = newDates.length > 0 && minutes !== null && !tooMany;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || minutes === null) return;
    onAdd(newDates.map((date) => ({ date, start, minutes })));
    setSelected([]);
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setSelected([]);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add days</DialogTitle>
          <DialogDescription>Pick one or more dates and the start and end time they share. You can adjust any day afterwards.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="flex justify-center rounded-md border p-2">
            <Calendar
              mode="multiple"
              selected={selected}
              onSelect={(dates) => setSelected(dates ?? [])}
              disabled={(d) => existingDates.has(toInputDate(d))}
              weekStartsOn={(firstDayOfWeek() % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${ids}-start`}>Start time</Label>
              <TimeField id={`${ids}-start`} stepMinutes={1} value={start} onChange={setStart} required />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`${ids}-end`}>End time</Label>
              <TimeField id={`${ids}-end`} stepMinutes={1} value={end} onChange={setEnd} required />
            </div>
          </div>

          {minutes !== null ? (
            <p className="text-xs text-muted-foreground tabular-nums">
              {newDates.length > 0
                ? `${newDates.length} ${newDates.length === 1 ? 'day' : 'days'} selected · ${formatMinutesShort(minutes)} each`
                : `Duration: ${formatMinutesShort(minutes)}`}
            </p>
          ) : (
            <p className="text-xs text-destructive" role="alert">
              End time must be after start time ({PROGRAM_MINUTES_MIN} min to {PROGRAM_MINUTES_MAX / 60} h, ending by midnight).
            </p>
          )}

          {tooMany && (
            <p className="text-xs text-destructive" role="alert">
              A program can have at most {PROGRAM_DAYS_MAX} days ({remaining} left).
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              Add {newDates.length || ''} {newDates.length === 1 ? 'day' : 'days'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
