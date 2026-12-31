import { useEffect, useId, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarRange, Clock, Loader2, MapPin, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  WORK_SETTINGS,
  WORK_SETTING_LABELS,
  clientAvailabilityScheduleInputSchema,
  clientPlaceKey,
  nextDay,
  rangesOverlap,
  scheduleOn,
  toMinutes,
  type AgreedSchedule,
  type ClientAvailability,
  type ClientAvailabilityPreview,
  type ClientAvailabilityScheduleInput,
  type HoursOutside,
  type Weekday,
  type WorkSetting,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HelpTarget } from '@/components/help/help-target';
import { DayDialog, formatMinutes, ScheduleChip, scheduleRangeText, WeekTimeline } from '@/components/hours/week-hours';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { outsideText, outsideTotal, useSessionsOutside } from '@/components/staff-profile/hours-outside';
import { todayIso } from '@/components/staff-profile/time-off';
import { EmptyState } from '@/components/states';
import { api } from '@/lib/api';
import { locationsQuery } from '@/lib/locations';
import { useCan } from '@/lib/session';

/**
 * When the client can come, shown and entered like a therapist's hours: dated schedules, a card per
 * place, a bar per time, and nothing saved until Save availability. A schedule is all the times that
 * share the same dates. Needs `schedule.plan`.
 */

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

type Place = Pick<ClientAvailability, 'setting' | 'location'>;
type Block = Place & Pick<ClientAvailability, 'weekday' | 'start' | 'end'>;
interface Dates {
  startsOn: string | null;
  endsOn: string | null;
}
interface Schedule extends Dates {
  key: string;
  blocks: Block[];
}
interface Draft extends Dates {
  /** The dates it is saved under; null = a new schedule. */
  replaces: Dates | null;
  blocks: Block[];
  /** Place cards added but without times yet. */
  extra: Place[];
}

const datesKey = (d: Dates) => `${d.startsOn ?? ''}|${d.endsOn ?? ''}`;
const placeText = (p: Place) => (p.setting ? [WORK_SETTING_LABELS[p.setting], p.location].filter(Boolean).join(', ') : (p.location ?? 'Anywhere'));
const shape = (blocks: readonly Block[]) => JSON.stringify(blocks.map((b) => [b.weekday, b.start, b.end, clientPlaceKey(b)].join()).sort());

/** The times, by the dates they share: earliest first, no start before all. */
function schedulesOf(windows: readonly ClientAvailability[]): Schedule[] {
  const out = new Map<string, Schedule>();
  for (const { weekday, start, end, setting, location, startsOn, endsOn } of windows) {
    const key = datesKey({ startsOn, endsOn });
    const s = out.get(key) ?? { key, startsOn, endsOn, blocks: [] };
    s.blocks.push({ weekday, start, end, setting, location });
    out.set(key, s);
  }
  return [...out.values()].sort((a, b) => (a.startsOn ?? '').localeCompare(b.startsOn ?? '') || (a.endsOn ?? '9999').localeCompare(b.endsOn ?? '9999'));
}

/** Minutes a week they can come: a time offered at two places counts once. */
function weekMinutes(blocks: readonly Block[]): number {
  let total = 0;
  for (let d = 1; d <= 7; d++) {
    let upTo = 0;
    for (const b of blocks.filter((x) => x.weekday === d).sort((x, y) => x.start.localeCompare(y.start))) {
      total += Math.max(0, toMinutes(b.end) - Math.max(upTo, toMinutes(b.start)));
      upTo = Math.max(upTo, toMinutes(b.end));
    }
  }
  return total;
}

export function ClientAvailabilitySection({ clientId, schedule, onSaved }: { clientId: string; schedule: AgreedSchedule; onSaved: (next: AgreedSchedule) => void }) {
  const queryClient = useQueryClient();
  const today = todayIso();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<{ place: Place; weekday: Weekday } | null>(null);
  const [adding, setAdding] = useState(false);
  const [datesFor, setDatesFor] = useState<'new' | 'selected' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const outside = useSessionsOutside('the client', today, 'clientTimes');

  const schedules = schedulesOf(schedule.availability);
  const selected = schedules.find((s) => s.key === selectedKey) ?? scheduleOn(schedules, today) ?? schedules.find((s) => (s.startsOn ?? '') > today) ?? schedules.at(-1);
  const isNew = !!draft && !draft.replaces && schedules.length > 0;
  const current: Draft = draft ?? {
    replaces: selected ? { startsOn: selected.startsOn, endsOn: selected.endsOn } : null,
    startsOn: selected?.startsOn ?? null,
    endsOn: selected?.endsOn ?? null,
    blocks: selected?.blocks ?? [],
    extra: [],
  };
  const dirty = !!draft && (isNew || shape(draft.blocks) !== shape(selected?.blocks ?? []));

  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  /** Looks up the sessions it would leave outside first, and asks when there are any: null when they'd rather go back. */
  const save = useMutation({
    mutationFn: async ({ body }: { body: ClientAvailabilityScheduleInput; message: string }) => {
      const url = `/clients/${clientId}/availability/schedule`;
      const preview = await api<ClientAvailabilityPreview>(`${url}?preview=true`, { method: 'PUT', body });
      if (outsideTotal(preview) > 0 && !(await outside.ask(preview))) return null;
      return api<AgreedSchedule & { outside: HoursOutside }>(url, { method: 'PUT', body });
    },
    onSuccess: (result, { body, message }) => {
      if (!result) return;
      const { outside: left, ...next } = result;
      onSaved(next);
      for (const queryKey of [['appointments'], ['standing-sessions'], ['draft-week'], ['staff-availability']]) void queryClient.invalidateQueries({ queryKey });
      setSelectedKey(body.windows.length ? datesKey(body) : null);
      setDraft(null);
      setDatesFor(null);
      setDeleting(false);
      toast.success(message, outsideTotal(left) > 0 ? { description: `${outsideText(left)} outside the new times: marked with a warning.` } : undefined);
    },
    onError: (err) => toast.error(err.message),
  });
  const send = (body: ClientAvailabilityScheduleInput, message: string) => {
    const check = clientAvailabilityScheduleInputSchema.safeParse(body);
    if (check.success) save.mutate({ body, message });
    else toast.error(check.error.issues[0]?.message ?? 'Check the times.');
  };

  const update = (fn: (d: Draft) => Partial<Draft>) => setDraft({ ...current, ...fn(current) });
  const places = [...new Map([...current.blocks, ...current.extra].map((p) => [clientPlaceKey(p), { setting: p.setting, location: p.location }])).entries()].sort(([a], [b]) => a.localeCompare(b));
  const total = weekMinutes(current.blocks);
  const alongside = schedules.filter((s) => s.key !== (current.replaces ? datesKey(current.replaces) : null) && rangesOverlap(s, current));

  return (
    <section className="space-y-4" aria-label="Client availability">
      {(schedules.length > 0 || isNew) && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Schedules">
          <HelpTarget help={SCHEDULE_HELP.clientSchedules}>
            <span className="text-xs font-medium text-muted-foreground">Schedules</span>
          </HelpTarget>
          {schedules.map((s) => (
            <ScheduleChip
              key={s.key}
              schedule={s}
              on={!isNew && s.key === selected?.key}
              current={scheduleOn([s], today) !== undefined}
              past={s.endsOn !== null && s.endsOn < today}
              disabled={dirty && (isNew || s.key !== selected?.key)}
              onClick={() => {
                setSelectedKey(s.key);
                setDraft(null);
              }}
            />
          ))}
          {isNew && (
            <ScheduleChip schedule={current} on current={false} past={false} disabled={false} onClick={() => undefined}>
              <span className="text-[10.5px] text-muted-foreground">Not saved</span>
            </ScheduleChip>
          )}
          <Button variant="ghost" size="sm" className="h-7 text-xs" data-fill={places.length > 0 ? 'availability' : undefined} onClick={() => setDatesFor('new')} disabled={dirty}>
            <Plus aria-hidden="true" />
            New schedule
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock className="size-4 shrink-0" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.clientAvailability} label="client availability">
            <span>
              Can come <strong className="text-foreground">{formatMinutes(total)}</strong> a week
              {places.length > 1 && ` across ${places.length} places`}
            </span>
          </HelpTarget>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {dirty ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setDraft(null)} disabled={save.isPending}>
                Discard
              </Button>
              <Button
                size="sm"
                disabled={save.isPending || (isNew && !current.blocks.length)}
                onClick={() => send({ replaces: current.replaces, startsOn: current.startsOn, endsOn: current.endsOn, windows: current.blocks }, 'Availability saved')}
              >
                {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Save availability
              </Button>
            </>
          ) : (
            selected && (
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
            )
          )}
          {places.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setAdding(true)} disabled={save.isPending}>
              <Plus aria-hidden="true" />
              Add place
            </Button>
          )}
        </div>
      </div>

      {alongside.length > 0 && (
        <p className="rounded-md border px-3 py-2 text-sm text-muted-foreground" role="status">
          Shares days with {alongside.map(scheduleRangeText).join(' and ')}. On those days, the times of both count.
        </p>
      )}

      {places.length === 0 ? (
        <EmptyState
          icon={<CalendarClock />}
          title={isNew ? 'No times in this schedule' : 'No availability set'}
          action={
            <Button size="sm" data-fill="availability" onClick={() => setAdding(true)}>
              <Plus aria-hidden="true" />
              Add times
            </Button>
          }
        >
          Add the weekly times the family says the client can come. Until then, no session is checked against them.
        </EmptyState>
      ) : (
        places.map(([key, place]) => {
          const blocks = current.blocks.filter((b) => clientPlaceKey(b) === key);
          return (
            <Card key={key} className="gap-3 py-4">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 px-4">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <MapPin className="size-4 text-muted-foreground" aria-hidden="true" />
                  <HelpTarget help={SCHEDULE_HELP.clientPlaceCard} label={placeText(place)}>
                    {placeText(place)}
                  </HelpTarget>
                </CardTitle>
                <div className="flex items-center gap-1">
                  <span className="mr-2 text-xs text-muted-foreground tabular-nums">{formatMinutes(weekMinutes(blocks))} / week</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Remove ${placeText(place)}`}
                    title="Remove this place"
                    onClick={() => update((d) => ({ blocks: d.blocks.filter((b) => clientPlaceKey(b) !== key), extra: d.extra.filter((p) => clientPlaceKey(p) !== key) }))}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="px-4">
                <WeekTimeline blocks={blocks} canEdit onDay={(weekday) => setEditing({ place, weekday })} />
              </CardContent>
            </Card>
          );
        })
      )}

      {editing && (
        <DayDialog
          key={`${clientPlaceKey(editing.place)}:${editing.weekday}`}
          place={placeText(editing.place)}
          weekday={editing.weekday}
          initial={current.blocks.filter((b) => b.weekday === editing.weekday && clientPlaceKey(b) === clientPlaceKey(editing.place))}
          description="When they can come on the days picked below. Leave it empty for a day they can’t."
          starter={{ start: '15:00', end: '18:00' }}
          endOfDay
          onClose={() => setEditing(null)}
          onApply={(days, ranges) => {
            const key = clientPlaceKey(editing.place);
            update((d) => ({
              blocks: [
                ...d.blocks.filter((b) => !(clientPlaceKey(b) === key && days.includes(b.weekday as Weekday))),
                ...days.flatMap((weekday) => ranges.map((r) => ({ ...editing.place, weekday, ...r }))),
              ],
              // Its card stays when its last time goes, so another can be added.
              extra: d.extra.some((p) => clientPlaceKey(p) === key) ? d.extra : [...d.extra, editing.place],
            }));
            setEditing(null);
          }}
        />
      )}
      {adding && (
        <AddPlaceDialog
          used={places.map(([key]) => key)}
          onClose={() => setAdding(false)}
          onAdd={(place) => {
            update((d) => ({ extra: [...d.extra, place] }));
            setAdding(false);
            setEditing({ place, weekday: 1 });
          }}
        />
      )}
      {datesFor && (
        <DatesDialog
          dates={datesFor === 'selected' ? selected : undefined}
          others={schedules.filter((s) => datesFor === 'new' || s.key !== selected?.key)}
          copyFrom={datesFor === 'new' ? selected : undefined}
          pending={save.isPending}
          onClose={() => setDatesFor(null)}
          onSubmit={(dates, copy) => {
            if (datesFor === 'selected' && selected) {
              send({ replaces: { startsOn: selected.startsOn, endsOn: selected.endsOn }, ...dates, windows: selected.blocks }, 'Dates saved');
              return;
            }
            // Its times come next, so it's saved with them.
            setDraft({ replaces: null, ...dates, blocks: copy ? (selected?.blocks ?? []) : [], extra: [] });
            setDatesFor(null);
          }}
        />
      )}
      {outside.dialog}
      {deleting && selected && (
        <Dialog open onOpenChange={(o) => !o && !save.isPending && setDeleting(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete this schedule?</DialogTitle>
              <DialogDescription>
                {scheduleRangeText(selected)}: its {formatMinutes(weekMinutes(selected.blocks))} a week go too. {schedules.length === 1 && 'With no times left, sessions aren’t checked against them.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleting(false)} disabled={save.isPending}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={save.isPending}
                onClick={() => send({ replaces: { startsOn: selected.startsOn, endsOn: selected.endsOn }, startsOn: selected.startsOn, endsOn: selected.endsOn, windows: [] }, 'Schedule deleted')}
              >
                {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Delete schedule
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

/** The dates of a schedule, or of a new one. */
function DatesDialog({
  dates,
  others,
  copyFrom,
  pending,
  onClose,
  onSubmit,
}: {
  dates: Dates | undefined;
  others: readonly Schedule[];
  copyFrom: Schedule | undefined;
  pending: boolean;
  onClose: () => void;
  onSubmit: (dates: Dates, copy: boolean) => void;
}) {
  const ids = useId();
  const latestEnd = others.map((o) => o.endsOn).filter((d): d is string => !!d).sort().at(-1);
  const [startsOn, setStartsOn] = useState(dates ? (dates.startsOn ?? '') : latestEnd ? nextDay(latestEnd) : '');
  const [endsOn, setEndsOn] = useState(dates?.endsOn ?? '');
  const [copy, setCopy] = useState(!!copyFrom);
  const range = { startsOn: startsOn || null, endsOn: endsOn || null };
  const reversed = !!startsOn && !!endsOn && endsOn < startsOn;
  const clash = others.find((o) => rangesOverlap(o, range));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!reversed && !clash) onSubmit(range, copy);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              <HelpTarget help={SCHEDULE_HELP.availabilityDates}>{dates ? 'Schedule dates' : 'New schedule'}</HelpTarget>
            </DialogTitle>
            <DialogDescription>
              {dates ? 'The days these times apply to. Leave a date empty for no limit.' : 'Times for another stretch, like the next school term. Leave a date empty for no limit.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${ids}-from`}>Starts on</Label>
              <Input id={`${ids}-from`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor={`${ids}-to`}>Ends on</Label>
              <Input id={`${ids}-to`} type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} aria-invalid={reversed} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {reversed ? (
              <span className="text-destructive">The end date can’t be before the start.</span>
            ) : clash ? (
              <span className="text-destructive">Overlaps another schedule ({scheduleRangeText(clash)}). Change one of them so the dates don’t overlap.</span>
            ) : (
              scheduleRangeText(range)
            )}
          </p>
          {copyFrom && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={copy} onCheckedChange={(v) => setCopy(v === true)} />
              Start with the times of {scheduleRangeText(copyFrom)}
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || reversed || !!clash}>
              {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {dates ? 'Save dates' : 'Add schedule'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ANY = '__any__';

function AddPlaceDialog({ used, onClose, onAdd }: { used: readonly string[]; onClose: () => void; onAdd: (place: Place) => void }) {
  const ids = useId();
  const locations = useQuery({ ...locationsQuery, enabled: useCan('locations.read'), staleTime: 5 * 60_000 });
  const [setting, setSetting] = useState<WorkSetting | typeof ANY>(used.includes('|') ? 'clinic' : ANY);
  const [location, setLocation] = useState('');
  const place: Place = { setting: setting === ANY ? null : setting, location: location.trim() || null };
  const taken = used.includes(clientPlaceKey(place));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!taken) onAdd(place);
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a place</DialogTitle>
            <DialogDescription>Where the family wants sessions at these times.</DialogDescription>
          </DialogHeader>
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
          {taken && (
            <p className="text-sm text-destructive" role="alert">
              This place already has a card.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={taken}>
              Add and set times
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
