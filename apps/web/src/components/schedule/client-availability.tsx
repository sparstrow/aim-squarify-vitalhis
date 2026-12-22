import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  WORK_SETTINGS,
  WORK_SETTING_LABELS,
  clientAvailabilityInputSchema,
  type AgreedSchedule,
  type ClientAvailability,
  type WorkSetting,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';
import { formatHm, locationsQuery } from '@/lib/locations';
import { useCan } from '@/lib/session';

/**
 * Scheduling plan step 11a, on the agreed schedule: when the client can come (weekly windows). The
 * therapists the family prefers are set per service on the services table. Needs `schedule.plan`.
 */

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00`));
const ANY = '__any__';

/** "Mon 3:00 PM – 6:00 PM · Clinic, Main Clinic · until Jun 30, 2027". */
export function windowText(w: ClientAvailability): { when: string; detail: string } {
  const when = `${WEEKDAY_NAMES[w.weekday - 1]} ${formatHm(w.start)} – ${w.end === '24:00' ? 'end of day' : formatHm(w.end)}`;
  const where = w.setting ? [WORK_SETTING_LABELS[w.setting], w.location].filter(Boolean).join(', ') : w.location ?? 'Anywhere';
  const dates = w.startsOn && w.endsOn ? `${dateText(w.startsOn)} – ${dateText(w.endsOn)}` : w.startsOn ? `from ${dateText(w.startsOn)}` : w.endsOn ? `until ${dateText(w.endsOn)}` : '';
  return { when, detail: [where, dates].filter(Boolean).join(' · ') };
}

function useRefresh(onSaved: (next: AgreedSchedule) => void) {
  const queryClient = useQueryClient();
  return (next: AgreedSchedule) => {
    onSaved(next);
    // Draft warnings read it too.
    void queryClient.invalidateQueries({ queryKey: ['draft-week'] });
  };
}

export function ClientAvailabilitySection({ clientId, schedule, onSaved }: { clientId: string; schedule: AgreedSchedule; onSaved: (next: AgreedSchedule) => void }) {
  const [editing, setEditing] = useState<{ entry: ClientAvailability | null } | null>(null);
  const headingId = useId();
  const refresh = useRefresh(onSaved);
  const remove = useMutation({
    mutationFn: (w: ClientAvailability) => api<AgreedSchedule>(`/clients/${clientId}/availability/${w.id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Time removed');
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <CalendarClock className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.clientAvailability}>Client availability</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" className="h-7" data-fill="availability" onClick={() => setEditing({ entry: null })}>
          <Plus aria-hidden="true" />
          Add
        </Button>
      </div>
      {schedule.availability.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not set yet. Add the weekly times the family says the client can come. Until then, no session is checked against them.</p>
      ) : (
        <ul className="space-y-2">
          {schedule.availability.map((w) => {
            const t = windowText(w);
            return (
              <li key={w.id} className="flex items-start justify-between gap-3 rounded-md border px-3 py-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{t.when}</p>
                  <p className="text-xs text-muted-foreground">{t.detail}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Change this time" onClick={() => setEditing({ entry: w })}>
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 text-muted-foreground"
                    aria-label="Remove this time"
                    disabled={remove.isPending && remove.variables?.id === w.id}
                    onClick={() => remove.mutate(w)}
                  >
                    {remove.isPending && remove.variables?.id === w.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <WindowDialog clientId={clientId} entry={editing.entry} onSaved={refresh} onClose={() => setEditing(null)} />}
    </section>
  );
}

function WindowDialog({ clientId, entry, onSaved, onClose }: { clientId: string; entry: ClientAvailability | null; onSaved: (next: AgreedSchedule) => void; onClose: () => void }) {
  const ids = useId();
  const canLocations = useCan('locations.read');
  const locations = useQuery({ ...locationsQuery, enabled: canLocations, staleTime: 5 * 60_000 });
  const [weekday, setWeekday] = useState(entry?.weekday ?? 1);
  const [start, setStart] = useState(entry?.start ?? '15:00');
  const [end, setEnd] = useState(entry?.end ?? '18:00');
  const [setting, setSetting] = useState<WorkSetting | typeof ANY>(entry?.setting ?? ANY);
  const [location, setLocation] = useState(entry?.location ?? '');
  const [startsOn, setStartsOn] = useState(entry?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(entry?.endsOn ?? '');
  const [error, setError] = useState<string | null>(null);

  const startBlank = !start;
  const endBlank = !end;
  const startOffStep = offStep(start, 15);
  const endOffStep = offStep(end, 15);
  const rangeBad = !startBlank && !endBlank && !startOffStep && !endOffStep && start >= end;
  const timeError = startOffStep || endOffStep
    ? 'Use times on a 15-minute step.'
    : startBlank || endBlank
      ? 'Enter both a start and end time.'
      : rangeBad
        ? 'The end must be after the start.'
        : null;

  const save = useMutation({
    mutationFn: (body: unknown) =>
      api<AgreedSchedule>(entry ? `/clients/${clientId}/availability/${entry.id}` : `/clients/${clientId}/availability`, { method: entry ? 'PUT' : 'POST', body }),
    onSuccess: (next) => {
      onSaved(next);
      toast.success(entry ? 'Time changed' : 'Time added');
      onClose();
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (timeError) return;
    const parsed = clientAvailabilityInputSchema.safeParse({
      weekday,
      start,
      end,
      setting: setting === ANY ? null : setting,
      location: location.trim() || null,
      startsOn: startsOn || null,
      endsOn: endsOn || null,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the times and dates.');
      return;
    }
    setError(null);
    save.mutate(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{entry ? 'Change a time they can come' : 'Add a time they can come'}</DialogTitle>
            <DialogDescription>A weekly time the family says works, and where.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`${ids}-day`}>Day</Label>
            <Select value={String(weekday)} onValueChange={(v) => setWeekday(Number(v))}>
              <SelectTrigger id={`${ids}-day`} className="w-full">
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
          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <Label htmlFor={`${ids}-start`}>From</Label>
                <TimeField
                  id={`${ids}-start`}
                  stepMinutes={15}
                  value={start}
                  aria-invalid={startBlank || rangeBad || undefined}
                  aria-describedby={timeError ? `${ids}-time-error` : undefined}
                  onChange={(v) => {
                    setStart(v);
                    setError(null);
                  }}
                />
              </div>
              <div className="min-w-0 space-y-2">
                <Label htmlFor={`${ids}-end`}>To</Label>
                <EndTimeField
                  id={`${ids}-end`}
                  stepMinutes={15}
                  start={start}
                  value={end}
                  aria-invalid={endBlank || rangeBad || undefined}
                  aria-describedby={timeError ? `${ids}-time-error` : undefined}
                  onChange={(v) => {
                    setEnd(v);
                    setError(null);
                  }}
                />
              </div>
            </div>
            {timeError && (
              <p id={`${ids}-time-error`} role="alert" className="text-xs text-destructive">
                {timeError}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
            <div className="min-w-0 space-y-2">
              <HelpTarget help={SCHEDULE_HELP.availabilitySetting}>
                <Label htmlFor={`${ids}-setting`}>Where</Label>
              </HelpTarget>
              <Select value={setting} onValueChange={(v) => setSetting(v as WorkSetting | typeof ANY)}>
                <SelectTrigger id={`${ids}-setting`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any</SelectItem>
                  {WORK_SETTINGS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {WORK_SETTING_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-location`}>Location (optional)</Label>
              <Input id={`${ids}-location`} value={location} maxLength={120} list={`${ids}-locations`} placeholder="e.g. Main Clinic" onChange={(e) => setLocation(e.target.value)} />
              <datalist id={`${ids}-locations`}>
                {locations.data?.locations.map((l) => (
                  <option key={l.id} value={l.clockifyValue}>
                    {l.name}
                  </option>
                ))}
              </datalist>
            </div>
          </div>
          <div className="space-y-2">
            <HelpTarget help={SCHEDULE_HELP.availabilityDates}>
              <span className="text-sm font-medium">Dates (optional)</span>
            </HelpTarget>
            <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
              <div className="space-y-1">
                <Label htmlFor={`${ids}-from`} className="text-xs font-normal text-muted-foreground">
                  From
                </Label>
                <Input id={`${ids}-from`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${ids}-to`} className="text-xs font-normal text-muted-foreground">
                  Until
                </Label>
                <Input id={`${ids}-to`} type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} />
              </div>
            </div>
          </div>
          {(error ?? save.error?.message) && (
            <p className="text-sm text-destructive" role="alert">
              {error ?? save.error?.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending || !!timeError}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {entry ? 'Save' : 'Add time'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
