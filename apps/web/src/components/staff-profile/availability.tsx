import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarRange, Clock, Loader2, MapPin, Plus, Star, Trash2, X, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import {
  availabilityMinutes,
  availabilityScheduleInputSchema,
  nextDay,
  rangesOverlap,
  scheduleOn,
  toMinutes,
  multiLocationDays,
  travelBlockGaps,
  WEEKDAY_LABELS,
  WEEKDAYS,
  type Availability,
  type AvailabilitySaved,
  type AvailabilityBlock,
  type AvailabilitySchedule,
  type AvailabilityScheduleInput,
  type HoursPreview,
  type StaffMember,
  type Weekday,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { EmptyState, ErrorState } from '@/components/states';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { WaitingHours } from '@/components/hours/hours';
import { HOURS_HELP } from '@/components/hours/help';
import { cn } from '@/lib/utils';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from './help';
import { outsideText, outsideTotal, useSessionsOutside } from './hours-outside';
import { todayIso } from './time-off';
import { useClinicSettings } from '@/lib/clinic-settings';
import { formatHm } from '@/lib/locations';

/**
 * Availability tab of a staff profile: the weekly hours someone can work, one card per location
 * (or "Any location"), grouped into dated schedules (this term, next term). Not their sessions:
 * those are on the Schedule tab. Editing a schedule's hours is a draft: click a day to change its
 * hours, then Save. Changing it needs staff.edit.
 */

export const availabilityQuery = (staffId: string) => ({
  queryKey: ['staff', 'availability', staffId],
  queryFn: () => api<Availability>(`/staff/${staffId}/availability`),
});

/** "39h", "7h 30m". */
export const formatMinutes = (m: number) => (m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

/** Location key for maps: '' stands for "any location" (null). */
const keyOf = (l: string | null) => l ?? '';
const fromKey = (k: string) => (k === '' ? null : k);
const labelOf = (l: string | null) => l ?? 'Any location';

interface Draft {
  blocks: AvailabilityBlock[];
  primaryLocation: string | null;
  /** Location cards added but without hours yet. */
  extra: (string | null)[];
}

const sortBlocks = (b: AvailabilityBlock[]) =>
  [...b].sort((x, y) => (x.location ?? '').localeCompare(y.location ?? '') || x.weekday - y.weekday || toMinutes(x.start) - toMinutes(y.start));

const fmtDay = (iso: string, year = true) => format(new Date(`${iso}T00:00:00`), year ? 'MMM d, yyyy' : 'MMM d');

/** "Sep 9 – Dec 31, 2026", "From Jan 1, 2027", "Until Dec 31, 2026", "Ongoing". */
export function scheduleRangeText(s: { startsOn: string | null; endsOn: string | null }): string {
  if (s.startsOn && s.endsOn) return `${fmtDay(s.startsOn, s.startsOn.slice(0, 4) !== s.endsOn.slice(0, 4))} – ${fmtDay(s.endsOn)}`;
  if (s.startsOn) return `From ${fmtDay(s.startsOn)}`;
  if (s.endsOn) return `Until ${fmtDay(s.endsOn)}`;
  return 'Ongoing';
}

/** The schedule in effect today, if any. */
export const currentSchedule = (av: Availability | undefined) => (av ? scheduleOn(av.schedules, todayIso()) : undefined);

export function AvailabilityTab({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const canDecide = useCan('time_off.approve');
  const query = useQuery(availabilityQuery(member.id));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<{ location: string | null; weekday: Weekday } | null>(null);
  const [adding, setAdding] = useState(false);
  /** The dates dialog: a new schedule, or the dates of the selected one. */
  const [datesFor, setDatesFor] = useState<'new' | 'selected' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const today = todayIso();
  const outside = useSessionsOutside(member.name, today, 'hours');

  const saved = query.data;
  const selected: AvailabilitySchedule | undefined = saved
    ? (saved.schedules.find((s) => s.id === selectedId) ?? scheduleOn(saved.schedules, today) ?? saved.schedules.find((s) => (s.startsOn ?? '') > today) ?? saved.schedules.at(-1))
    : undefined;
  const current: Draft | null = draft ?? (saved ? { blocks: selected?.blocks ?? [], primaryLocation: saved.primaryLocation, extra: [] } : null);
  const dirty =
    !!draft && !!saved && (JSON.stringify(sortBlocks(draft.blocks)) !== JSON.stringify(sortBlocks(selected?.blocks ?? [])) || draft.primaryLocation !== saved.primaryLocation);

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  const onSaved = (result: Availability | AvailabilitySaved, message: string, select?: string | null) => {
    const { outside: left, ...next } = { outside: undefined, ...result };
    queryClient.setQueryData(availabilityQuery(member.id).queryKey, next);
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['staff'], exact: true });
    void queryClient.invalidateQueries({ queryKey: ['staff', 'member', member.id] });
    // Their sessions' warnings follow the hours, here and on each client's standing sessions.
    for (const queryKey of [['appointments'], ['standing-sessions'], ['agreed-schedule'], ['draft-week'], ['staff-availability']]) void queryClient.invalidateQueries({ queryKey });
    if (select !== undefined) setSelectedId(select);
    setDraft(null);
    if (left && outsideTotal(left) > 0) toast.success(message, { description: `${outsideText(left)} outside the new hours: marked with a warning.` });
    else toast.success(message);
  };

  /**
   * Create (no id) or replace one schedule. First looks up the sessions it would leave outside the
   * hours and asks when there are any: null when they'd rather go back. The save counts them again.
   */
  const saveSchedule = async (id: string | null, body: AvailabilityScheduleInput) => {
    const url = `/staff/${member.id}/availability/schedules${id ? `/${id}` : ''}`;
    const method = id ? 'PUT' : 'POST';
    const preview = await api<HoursPreview>(`${url}?preview=true`, { method, body });
    if (outsideTotal(preview) > 0 && !(await outside.ask(preview))) return null;
    return api<AvailabilitySaved>(url, { method, body });
  };

  const save = useMutation({
    mutationFn: (body: AvailabilityScheduleInput) => saveSchedule(selected?.id ?? null, body),
    onSuccess: (next) => next && onSaved(next, 'Availability saved', selected?.id ?? next.schedules[0]?.id ?? null),
    onError: (err) => toast.error(err.message),
  });

  const prefer = useMutation({
    mutationFn: (oneLocationPerDay: boolean) => api<Availability>(`/staff/${member.id}/availability/preference`, { method: 'PUT', body: { oneLocationPerDay } }),
    onSuccess: (next) => {
      queryClient.setQueryData(availabilityQuery(member.id).queryKey, next);
      void queryClient.invalidateQueries({ queryKey: ['calendar'] });
      toast.success(next.oneLocationPerDay ? 'Set to one location per day' : 'Can work at more than one location a day');
    },
    onError: (err) => toast.error(err.message),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api<Availability>(`/staff/${member.id}/availability/schedules/${id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      setDeleting(false);
      onSaved(next, 'Schedule deleted', null);
    },
    onError: (err) => toast.error(err.message),
  });

  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  if (!saved || !current) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading availability">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  /** The primary (or preferred) location stays while they have hours there, or hours at any location. */
  const update = (fn: (d: Draft) => Draft) => {
    const next = fn(current);
    const p = next.primaryLocation;
    const kept = p === null || next.blocks.some((b) => b.location === null || b.location === p) || elsewhere.has(p) || elsewhere.has(null);
    setDraft(kept ? next : { ...next, primaryLocation: null });
  };
  const locations = [...new Set([...current.blocks.map((b) => keyOf(b.location)), ...current.extra.map(keyOf)])]
    .map(fromKey)
    .sort((a, b) => (a === current.primaryLocation ? -1 : b === current.primaryLocation ? 1 : a === null ? -1 : b === null ? 1 : a.localeCompare(b)));
  const named = locations.filter((l): l is string => l !== null);
  const total = availabilityMinutes(current.blocks);
  /** Locations with hours in the other schedules (the primary may stay one of those). */
  const elsewhere = new Set(saved.schedules.filter((s) => s.id !== selected?.id).flatMap((s) => s.blocks.map((b) => b.location)));

  const onSave = () => {
    const body: AvailabilityScheduleInput = {
      label: selected?.label ?? null,
      startsOn: selected?.startsOn ?? null,
      endsOn: selected?.endsOn ?? null,
      blocks: sortBlocks(current.blocks),
      primaryLocation: current.primaryLocation,
    };
    const check = availabilityScheduleInputSchema.safeParse(body);
    if (!check.success) {
      toast.error(check.error.issues[0]?.message ?? 'Check the hours.');
      return;
    }
    save.mutate(body);
  };

  const removeLocation = (loc: string | null) =>
    update((d) => ({
      ...d,
      blocks: d.blocks.filter((b) => b.location !== loc),
      extra: d.extra.filter((x) => x !== loc),
    }));

  return (
    <div className="space-y-4">
      <WaitingHours requests={saved.requests} canDecide={canDecide} />
      {saved.schedules.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Schedules">
          <HelpTarget help={STAFF_HELP.schedules}>
            <span className="text-xs font-medium text-muted-foreground">Schedules</span>
          </HelpTarget>
          {saved.schedules.map((s) => {
            const on = s.id === selected?.id;
            const isCurrent = scheduleOn([s], today) !== undefined;
            const past = s.endsOn !== null && s.endsOn < today;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                disabled={dirty && !on}
                title={dirty && !on ? 'Save or discard your changes first' : undefined}
                onClick={() => {
                  setSelectedId(s.id);
                  setDraft(null);
                }}
                className={cn(
                  'flex max-w-full items-center gap-2 rounded-full border px-3 py-1 text-left text-xs transition-colors pointer-coarse:min-h-9 duration-(--dur-fast) disabled:opacity-50',
                  on ? 'border-primary bg-primary/10 text-foreground' : 'bg-background hover:bg-accent',
                  past && !on && 'text-muted-foreground',
                )}
              >
                {s.label && <span className="font-semibold">{s.label}</span>}
                <span className={cn(s.label && 'text-muted-foreground')}>{scheduleRangeText(s)}</span>
                {isCurrent && (
                  <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[9px] font-bold tracking-wide text-primary">
                    CURRENT
                  </Badge>
                )}
                {past && <span className="text-[10.5px] text-muted-foreground">Ended</span>}
                {s.lockedUntil && s.lockedUntil >= today && <Lock className="size-3 text-muted-foreground" aria-label={`Locked until ${s.lockedUntil}`} />}
              </button>
            );
          })}
          {canEdit && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" data-fill={locations.length > 0 ? 'hours' : undefined} onClick={() => setDatesFor('new')} disabled={dirty}>
              <Plus aria-hidden="true" />
              New schedule
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="size-4" aria-hidden="true" />
          <span>
            <strong className="text-foreground">{formatMinutes(total)}</strong> a week
            {named.length > 1 && ` across ${named.length} locations`}
            {selected && saved.schedules.length > 1 && ` · ${selected.label ?? scheduleRangeText(selected)}`}. When {member.name} can work; their sessions are on the
            Schedule tab.
          </span>
        </p>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {dirty ? (
              <>
                <Button variant="outline" size="sm" onClick={() => setDraft(null)} disabled={save.isPending}>
                  Discard
                </Button>
                <Button size="sm" onClick={onSave} disabled={save.isPending}>
                  {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                  Save availability
                </Button>
              </>
            ) : (
              <>
                {selected && (
                  <>
                    <Button variant="ghost" size="sm" onClick={() => setDatesFor('selected')}>
                      <CalendarRange aria-hidden="true" />
                      Edit dates
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setDeleting(true)}>
                      <Trash2 aria-hidden="true" />
                      Delete schedule
                    </Button>
                  </>
                )}
                {locations.length > 0 && (
                  <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                    <Plus aria-hidden="true" />
                    Add location
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <TravelNote blocks={current.blocks} oneLocation={saved.oneLocationPerDay} canEdit={canEdit} pending={prefer.isPending} onChange={(v) => prefer.mutate(v)} />
      {locations.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title={selected ? 'No hours in this schedule' : 'No availability set'}
          action={
            canEdit && (
              <Button size="sm" data-fill="hours" onClick={() => setAdding(true)}>
                <Plus aria-hidden="true" />
                Add hours
              </Button>
            )
          }
        >
          {canEdit
            ? 'Add the weekly hours this person can work, for each location they work at.'
            : selected
              ? 'No hours were added for these dates.'
              : 'Nobody has added the hours this person can work yet.'}
        </EmptyState>
      ) : (
        locations.map((loc) => {
          const blocks = current.blocks.filter((b) => b.location === loc);
          const primary = loc !== null && loc === current.primaryLocation;
          return (
            <Card key={keyOf(loc)} className="gap-3 py-4">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-4">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
                  <HelpTarget help={loc === null ? STAFF_HELP.anyLocation : STAFF_HELP.hoursCard} label={labelOf(loc)}>
                    {labelOf(loc)}
                  </HelpTarget>
                  {primary && named.length > 1 && (
                    <HelpTarget help={STAFF_HELP.primaryLocation} label="primary location">
                      <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-[9px] font-bold tracking-wide text-primary">
                        PRIMARY
                      </Badge>
                    </HelpTarget>
                  )}
                </CardTitle>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-2 text-xs text-muted-foreground tabular-nums">{formatMinutes(availabilityMinutes(blocks))} / week</span>
                  {canEdit && loc !== null && !primary && named.length > 1 && blocks.length > 0 && (
                    <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => update((d) => ({ ...d, primaryLocation: loc }))}>
                      <Star aria-hidden="true" />
                      Make primary
                    </Button>
                  )}
                  {canEdit && (
                    <Button variant="ghost" size="icon" className="size-7" onClick={() => removeLocation(loc)} aria-label={`Remove ${labelOf(loc)}`} title="Remove this location">
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 px-4">
                {loc === null && blocks.length > 0 && (
                  <PreferredLocation
                    known={saved.knownLocations}
                    value={current.primaryLocation}
                    canEdit={canEdit}
                    onChange={(primaryLocation) => update((d) => ({ ...d, primaryLocation }))}
                  />
                )}
                <WeekTimeline blocks={blocks} canEdit={canEdit} onDay={(weekday) => setEditing({ location: loc, weekday })} />
              </CardContent>
            </Card>
          );
        })
      )}

      {editing && (
        <DayDialog
          key={`${keyOf(editing.location)}:${editing.weekday}`}
          location={editing.location}
          weekday={editing.weekday}
          blocks={current.blocks}
          onClose={() => setEditing(null)}
          onApply={(days, ranges) => {
            update((d) => ({
              ...d,
              blocks: [
                ...d.blocks.filter((b) => !(b.location === editing.location && days.includes(b.weekday as Weekday))),
                ...days.flatMap((weekday) => ranges.map((r) => ({ location: editing.location, weekday, ...r }))),
              ],
              // A first named location becomes primary, unless they also work anywhere: then it's a choice.
              primaryLocation: d.primaryLocation ?? (editing.location !== null && ranges.length && !d.blocks.some((b) => b.location === null) ? editing.location : null),
            }));
            setEditing(null);
          }}
        />
      )}
      {adding && (
        <AddLocationDialog
          known={saved.knownLocations}
          used={locations}
          onClose={() => setAdding(false)}
          onAdd={(loc) => {
            update((d) => ({ ...d, extra: [...d.extra, loc] }));
            setAdding(false);
            setEditing({ location: loc, weekday: 1 });
          }}
        />
      )}
      {datesFor && (
        <ScheduleDialog
          schedule={datesFor === 'selected' ? selected : undefined}
          others={saved.schedules.filter((s) => datesFor === 'new' || s.id !== selected?.id)}
          copyFrom={datesFor === 'new' ? selected : undefined}
          onClose={() => setDatesFor(null)}
          save={async (d, copy) => {
            const base = datesFor === 'selected' ? selected : copy ? selected : undefined;
            const next = await saveSchedule(datesFor === 'selected' ? selected!.id : null, {
              ...d,
              blocks: base?.blocks ?? [],
              primaryLocation: saved.primaryLocation,
            });
            if (!next) return false;
            const made = datesFor === 'new' ? next.schedules.find((s) => !saved.schedules.some((o) => o.id === s.id)) : selected;
            onSaved(next, datesFor === 'new' ? 'Schedule added' : 'Dates saved', made?.id ?? null);
            setDatesFor(null);
            return true;
          }}
        />
      )}
      {outside.dialog}
      {deleting && selected && (
        <Dialog open onOpenChange={(o) => !o && !remove.isPending && setDeleting(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete this schedule?</DialogTitle>
              <DialogDescription>
                {selected.label ? `${selected.label}, ` : ''}
                {scheduleRangeText(selected)}: its {formatMinutes(availabilityMinutes(selected.blocks))} a week of hours go too. Days it covered won’t be marked on the calendars.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleting(false)} disabled={remove.isPending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => remove.mutate(selected.id)} disabled={remove.isPending}>
                {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Delete schedule
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// ─── A schedule's label and dates ───

function ScheduleDialog({
  schedule,
  others,
  copyFrom,
  onClose,
  save,
}: {
  /** Editing this one's dates; undefined adds a new schedule. */
  schedule: AvailabilitySchedule | undefined;
  /** The person's other schedules, to warn about overlapping dates. */
  others: AvailabilitySchedule[];
  /** Offered as "Copy hours from …" for a new schedule. */
  copyFrom: AvailabilitySchedule | undefined;
  onClose: () => void;
  /** False when nothing was saved: they went back to change it. */
  save: (d: { label: string | null; startsOn: string | null; endsOn: string | null; lockedUntil: string | null }, copy: boolean) => Promise<boolean>;
}) {
  const latestEnd = others.map((o) => o.endsOn).filter((d): d is string => !!d).sort().at(-1);
  const [label, setLabel] = useState(schedule?.label ?? '');
  const [startsOn, setStartsOn] = useState(schedule ? (schedule.startsOn ?? '') : latestEnd ? nextDay(latestEnd) : '');
  const [endsOn, setEndsOn] = useState(schedule?.endsOn ?? '');
  const [lockedUntil, setLockedUntil] = useState(schedule?.lockedUntil ?? '');
  const [copy, setCopy] = useState(!!copyFrom?.blocks.length);
  const [pending, setPending] = useState(false);
  const range = { startsOn: startsOn || null, endsOn: endsOn || null };
  const reversed = !!startsOn && !!endsOn && endsOn < startsOn;
  const clash = others.find((o) => rangesOverlap(o, range));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reversed || clash) return;
    setPending(true);
    try {
      if (!(await save({ label: label.trim() || null, ...range, lockedUntil: lockedUntil || null }, copy))) setPending(false);
    } catch (err) {
      toast.error((err as Error).message);
      setPending(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              <HelpTarget help={STAFF_HELP.scheduleDates}>{schedule ? 'Schedule dates' : 'New schedule'}</HelpTarget>
            </DialogTitle>
            <DialogDescription>
              {schedule
                ? 'The days these hours apply to. Leave a date empty for no limit.'
                : 'Hours for another stretch of time, like the next term. Leave a date empty for no limit.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="schedule-label">Name (optional)</Label>
            <Input id="schedule-label" maxLength={60} placeholder="e.g. Winter 2027" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="schedule-from">Starts on</Label>
              <Input id="schedule-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="schedule-to">Ends on</Label>
              <Input id="schedule-to" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} aria-invalid={reversed} />
            </div>
          </div>
          <div className="space-y-2">
            <HelpTarget help={HOURS_HELP.lockedUntil}>
              <Label htmlFor="schedule-lock">Locked until (optional)</Label>
            </HelpTarget>
            <Input id="schedule-lock" type="date" value={lockedUntil} onChange={(e) => setLockedUntil(e.target.value)} className="w-48" />
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {reversed ? (
              <span className="text-destructive">The end date can’t be before the start.</span>
            ) : clash ? (
              <span className="text-destructive">
                Overlaps {clash.label ?? 'another schedule'} ({scheduleRangeText(clash)}). Change one of them so the dates don’t overlap.
              </span>
            ) : (
              scheduleRangeText(range)
            )}
          </p>
          {copyFrom && copyFrom.blocks.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={copy} onCheckedChange={(v) => setCopy(v === true)} />
              Start with the hours of {copyFrom.label ?? scheduleRangeText(copyFrom)}
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || reversed || !!clash}>
              {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {schedule ? 'Save dates' : 'Add schedule'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Preferred location, for hours at any location ───

const NO_PREFERENCE = '__none__';

/** Works at any location, but prefers one: booking fills it in. Sessions elsewhere are still fine. */
function PreferredLocation({ known, value, canEdit, onChange }: { known: string[]; value: string | null; canEdit: boolean; onChange: (v: string | null) => void }) {
  if (!canEdit && !value) return null;
  const options = value && !known.includes(value) ? [value, ...known] : known;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <HelpTarget help={STAFF_HELP.preferredLocation}>
        <Label htmlFor="preferred-location">Prefers</Label>
      </HelpTarget>
      {canEdit ? (
        <Select value={value ?? NO_PREFERENCE} onValueChange={(v) => onChange(v === NO_PREFERENCE ? null : v)}>
          <SelectTrigger id="preferred-location" size="sm" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PREFERENCE}>No preference</SelectItem>
            {options.map((o) => (
              <SelectItem key={o} value={o}>
                {o}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <span id="preferred-location">{value}</span>
      )}
    </div>
  );
}

// ─── Timeline: one track per weekday, bars where they can work ───

/**
 * Whether this person works at one location a day or can move between locations (needing the
 * clinic's travel time between them), and a note on hours that don't fit that. Viewers see it only
 * when it's on, or when hours name two or more locations.
 */
function TravelNote({ blocks, oneLocation, canEdit, pending, onChange }: { blocks: AvailabilityBlock[]; oneLocation: boolean; canEdit: boolean; pending: boolean; onChange: (v: boolean) => void }) {
  const needed = useClinicSettings().data?.travelGapMinutes ?? 0;
  const places = new Set(blocks.flatMap((b) => (b.location ? [b.location.trim().toLowerCase()] : [])));
  if (!canEdit && !oneLocation && places.size < 2) return null;
  const several = multiLocationDays(blocks);
  const tight = oneLocation ? [] : travelBlockGaps(blocks, needed);
  const warn = oneLocation ? several.length > 0 : tight.length > 0;
  return (
    <div className={cn('rounded-md border px-3 py-2 text-sm', warn && 'border-warning/40')} role="status">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MapPin className={cn('size-4 shrink-0', warn ? 'text-warning' : 'text-muted-foreground')} aria-hidden="true" />
            <HelpTarget help={STAFF_HELP.oneLocationPerDay}>
              <Label htmlFor="one-location-per-day">One location per day</Label>
            </HelpTarget>
          </div>
          <p className="text-muted-foreground">
            {oneLocation
              ? 'Prefers one location a day: a session at another location the same day is flagged.'
              : needed > 0
                ? `Can work at more than one location a day, with ${needed} min to travel between them.`
                : 'Can work at more than one location a day.'}
          </p>
          {warn && oneLocation && (
            <p className="mt-1">
              Hours name two locations on {several.map((d) => WEEKDAY_LABELS[d]).join(', ')}: check which one they work that day.
            </p>
          )}
          {tight.length > 0 && (
            <>
              <p className="mt-1">Hours at two locations closer than that, so a session at the start of the second is flagged:</p>
              <ul className="list-disc pl-5">
                {tight.map((t) => (
                  <li key={`${t.weekday}-${t.to}`}>
                    {WEEKDAY_LABELS[t.weekday]}: {t.gap === 0 ? 'back to back' : `${t.gap} min`} at {formatHm(t.from)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <Switch id="one-location-per-day" checked={oneLocation} disabled={!canEdit || pending} onCheckedChange={onChange} />
      </div>
    </div>
  );
}

function WeekTimeline({ blocks, canEdit, onDay }: { blocks: AvailabilityBlock[]; canEdit: boolean; onDay: (d: Weekday) => void }) {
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

type Range = { start: string; end: string };

/** "09:00" → "9:00 AM", "24:00" → "12:00 AM". */
const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h % 24, m));
};

function DayDialog({
  location,
  weekday,
  blocks,
  onClose,
  onApply,
}: {
  location: string | null;
  weekday: Weekday;
  blocks: AvailabilityBlock[];
  onClose: () => void;
  onApply: (days: Weekday[], ranges: Range[]) => void;
}) {
  const [ranges, setRanges] = useState<Range[]>(() =>
    blocks
      .filter((b) => b.location === location && b.weekday === weekday)
      .sort((a, b) => toMinutes(a.start) - toMinutes(b.start))
      .map(({ start, end }) => ({ start, end })),
  );
  const [days, setDays] = useState<Weekday[]>([weekday]);

  const setRange = (i: number, patch: Partial<Range>) => setRanges((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const sorted = [...ranges].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  const error = (() => {
    for (const r of sorted) if (offStep(r.start, 15) || offStep(r.end, 15)) return 'Use times on a 15-minute step.';
    for (const r of sorted) if (!/^\d\d:(00|15|30|45)$/.test(r.start) || !/^\d\d:(00|15|30|45)$/.test(r.end)) return 'Enter both a start and end time.';
    for (const r of sorted) if (toMinutes(r.start) >= toMinutes(r.end)) return 'Each start must be before its end.';
    for (let i = 1; i < sorted.length; i++) if (toMinutes(sorted[i]!.start) < toMinutes(sorted[i - 1]!.end)) return 'These hours overlap.';
    // Other locations on the same days: one person can't be in two places.
    for (const d of days)
      for (const b of blocks)
        if (b.weekday === d && b.location !== location && sorted.some((r) => toMinutes(r.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(r.end)))
          return `${WEEKDAY_LABELS[d]} overlaps hours at ${labelOf(b.location)} (${b.start}–${b.end}).`;
    return null;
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
            {picked.length ? daysText : WEEKDAY_LABELS[weekday]} · {labelOf(location)}
          </DialogTitle>
          <DialogDescription>The hours they can work on the days picked below. Leave it empty for a day off.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {ranges.length === 0 && <p className="text-sm text-muted-foreground">Off this day.</p>}
          {ranges.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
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
              {r.end === '24:00' ? (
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
            onClick={() => setRanges((x) => [...x, x.length ? { start: x[x.length - 1]!.end < '20:00' ? x[x.length - 1]!.end : '17:00', end: '21:00' } : { start: '09:00', end: '17:00' }])}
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

// ─── Add a location card ───

const ANY = '__any__';

function AddLocationDialog({ known, used, onClose, onAdd }: { known: string[]; used: (string | null)[]; onClose: () => void; onAdd: (loc: string | null) => void }) {
  const options = [...(used.includes(null) ? [] : [ANY]), ...known.filter((k) => !used.includes(k))];
  const [value, setValue] = useState(options[0] ?? '');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={STAFF_HELP.addLocation}>Add a location</HelpTarget>
          </DialogTitle>
          <DialogDescription>Locations come from the location field on Clockify sessions. “Any location” is for hours not tied to one.</DialogDescription>
        </DialogHeader>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every known location already has a card.</p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="avail-location">Location</Label>
            <Select value={value} onValueChange={setValue}>
              <SelectTrigger id="avail-location" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((o) => (
                  <SelectItem key={o} value={o}>
                    {o === ANY ? 'Any location' : o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onAdd(value === ANY ? null : value)} disabled={!options.length}>
            Add and set hours
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
