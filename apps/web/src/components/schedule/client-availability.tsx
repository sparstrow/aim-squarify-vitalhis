import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Heart, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  PREFERRED_NOTE_MAX,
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
import { EmptyState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';
import { formatHm, locationsQuery } from '@/lib/locations';
import { useCan } from '@/lib/session';

/**
 * Scheduling plan step 11a, on the agreed schedule: when the client can come (weekly windows) and
 * the therapists the family prefers. Needs `schedule.plan`.
 */

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00`));
/** Quarter-hour times; 24:00 = end of day. */
const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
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
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <CalendarClock className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.clientAvailability}>When they can come</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" className="h-7" onClick={() => setEditing({ entry: null })}>
          <Plus aria-hidden="true" />
          Add
        </Button>
      </div>
      {schedule.availability.length === 0 ? (
        <EmptyState icon={<CalendarClock />} title="Not set yet">
          Add the weekly times the family says the client can come. Until then, no session is checked against them.
        </EmptyState>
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
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor={`${ids}-start`}>From</Label>
              <Select value={start} onValueChange={setStart}>
                <SelectTrigger id={`${ids}-start`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {TIMES.map((v) => (
                    <SelectItem key={v} value={v}>
                      {formatHm(v)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-end`}>To</Label>
              <Select value={end} onValueChange={setEnd}>
                <SelectTrigger id={`${ids}-end`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {[...TIMES.slice(1), '24:00'].map((v) => (
                    <SelectItem key={v} value={v}>
                      {v === '24:00' ? 'End of day' : formatHm(v)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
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
            <div className="grid grid-cols-2 gap-3">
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
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {entry ? 'Save' : 'Add time'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PreferredStaffSection({ clientId, schedule, onSaved }: { clientId: string; schedule: AgreedSchedule; onSaved: (next: AgreedSchedule) => void }) {
  const headingId = useId();
  const ids = useId();
  const refresh = useRefresh(onSaved);
  const [adding, setAdding] = useState(false);
  const [staffId, setStaffId] = useState('');
  const [note, setNote] = useState('');
  const name = (id: string) => schedule.staff.find((s) => s.id === id)?.name ?? 'Former staff';
  const choices = schedule.staff.filter((s) => s.offersClientService && !schedule.preferred.some((p) => p.staffId === s.id) && !schedule.excludedStaffIds.includes(s.id) && s.bookingStatus !== 'not_bookable');

  const add = useMutation({
    mutationFn: () => api<AgreedSchedule>(`/clients/${clientId}/preferred-staff`, { method: 'POST', body: { staffId, note: note.trim() || null } }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Preferred therapist added');
      setAdding(false);
      setStaffId('');
      setNote('');
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<AgreedSchedule>(`/clients/${clientId}/preferred-staff/${id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Preferred therapist removed');
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <Heart className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.preferredStaff}>Preferred therapists</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" className="h-7" onClick={() => setAdding(true)} disabled={!choices.length}>
          <Plus aria-hidden="true" />
          Add
        </Button>
      </div>
      {schedule.preferred.length === 0 ? (
        <p className="text-sm text-muted-foreground">None. Add someone the family asked for, or the child already knows.</p>
      ) : (
        <ul className="space-y-2">
          {schedule.preferred.map((p) => (
            <li key={p.staffId} className="flex items-start justify-between gap-3 rounded-md border px-3 py-2">
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">{name(p.staffId)}</p>
                {p.note && <p className="text-xs text-muted-foreground">{p.note}</p>}
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground"
                aria-label={`Remove ${name(p.staffId)} from preferred`}
                disabled={remove.isPending && remove.variables === p.staffId}
                onClick={() => remove.mutate(p.staffId)}
              >
                {remove.isPending && remove.variables === p.staffId ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <Dialog open onOpenChange={(o) => !o && !add.isPending && setAdding(false)}>
          <DialogContent className="sm:max-w-md">
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (staffId) add.mutate();
              }}
            >
              <DialogHeader>
                <DialogTitle>Add a preferred therapist</DialogTitle>
                <DialogDescription>Recommend schedule tries them first.</DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-staff`}>Therapist</Label>
                <Select value={staffId} onValueChange={setStaffId}>
                  <SelectTrigger id={`${ids}-staff`} className="w-full">
                    <SelectValue placeholder="Pick a therapist" />
                  </SelectTrigger>
                  <SelectContent>
                    {choices.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-note`}>Note (optional)</Label>
                <Input id={`${ids}-note`} value={note} maxLength={PREFERRED_NOTE_MAX} placeholder="e.g. Family asked for her" onChange={(e) => setNote(e.target.value)} />
                <p className="text-xs text-muted-foreground">For the team. Never clinical details.</p>
              </div>
              {add.error && (
                <p className="text-sm text-destructive" role="alert">
                  {add.error.message}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={add.isPending} onClick={() => setAdding(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!staffId || add.isPending}>
                  {add.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                  Add
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
