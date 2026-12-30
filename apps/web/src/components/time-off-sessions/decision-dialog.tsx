import { useCallback, useId, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { AppointmentDetail, CoverOtherWay, CoverResult, CreateOptions, TimeOffDecisionInput } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Combobox, detailQuery, hhmmOf, type ComboOption } from '@/components/appointment-panel';
import { AvailabilityWarning } from '@/components/calendar/availability-warning';
import { HelpTarget } from '@/components/help/help-target';
import { PlacePicker } from '@/components/locations/place-picker';
import { problemText } from '@/components/slot-finder/problem-text';
import { ErrorState } from '@/components/states';
import { TimeField } from '@/components/time-field';
import { TherapistPicker, pickerTimes } from '@/components/therapist-picker/therapist-picker';
import { api } from '@/lib/api';
import { fromInputDate, toInputDate } from '@/lib/date-ranges';
import { formatDuration, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';
import { TIME_OFF_SESSIONS_HELP } from './help';
import { otherWayNote } from './text';

/** For the middle of a line; names in it keep their capitals. */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const longDate = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

type Action = TimeOffDecisionInput['action'];

/** What happens to one session its therapist is away for or cancelled: covered, moved, or not covered. */
export function TimeOffDecisionDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const detail = useQuery(detailQuery(id));
  const a = detail.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={TIME_OFF_SESSIONS_HELP.decide}>What happens to this session?</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            {a ? `${[a.clientName, a.serviceName].filter(Boolean).join(' · ')}. ${longDate.format(new Date(a.startAt))}, ${formatTimeRange(a.startAt, a.endAt)}. ${a.staffName ?? 'The therapist'} ${a.timeOff?.therapistCancelled ? 'cancelled' : 'is on time off'}.` : 'Loading…'}
          </DialogDescription>
        </DialogHeader>
        {detail.isError ? (
          <ErrorState message={detail.error.message} onRetry={() => void detail.refetch()} />
        ) : !a ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <DecisionForm a={a} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DecisionForm({ a, onClose }: { a: AppointmentDetail; onClose: () => void }) {
  const ids = useId();
  const queryClient = useQueryClient();
  const canBook = useCan('appointments.create');
  const canPlan = useCan('schedule.plan');
  const was = new Date(a.startAt);
  const length = a.endAt ? Date.parse(a.endAt) - was.getTime() : 0;
  const decided = a.timeOff?.state === 'declined' || a.timeOff?.state === 'clinic_cancelled' || a.timeOff?.state === 'cancelled';
  const [action, setAction] = useState<Action>(canBook ? 'cover' : 'declined');
  const [staffId, setStaffId] = useState('');
  /** The same therapy somewhere else that day; null = as it was. */
  const [way, setWay] = useState<CoverOtherWay | null>(null);
  const [date, setDate] = useState(toInputDate(was));
  const [time, setTime] = useState(hhmmOf(was));
  const [place, setPlace] = useState({ location: a.location ?? '', room: a.room ?? '' });
  const [conflict, setConflict] = useState(false);
  const [closed, setClosed] = useState<string | null>(null);
  const [roomBlocked, setRoomBlocked] = useState<string | null>(null);
  const booking = action === 'cover' || action === 'move';
  const day = fromInputDate(date);
  const start = day && /^\d{2}:\d{2}$/.test(time) ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(time.slice(0, 2)), Number(time.slice(3))) : null;
  const end = start ? new Date(start.getTime() + length) : null;
  const sameTime = !!start && start.getTime() === was.getTime();

  const staff = useQuery({ queryKey: ['appointments', 'create-options'], queryFn: () => api<CreateOptions>('/appointments/create-options'), enabled: canBook, staleTime: 5 * 60_000 });
  const awayId = a.timeOff?.staffId ?? null;
  // Who could take it as it is: checked by the Sick-day cover rules.
  const wasOn = toInputDate(was);
  const cover = useQuery({
    queryKey: ['cover', 'day', awayId, wasOn],
    queryFn: () => api<CoverResult>('/cover', { method: 'POST', body: { staffId: awayId, date: wasOn } }),
    enabled: canPlan && canBook && !!awayId && action === 'cover' && sameTime,
    staleTime: 60_000,
  });
  const ways = (sameTime && cover.data?.sessions.find((s) => s.id === a.id)?.otherWays) || [];
  const service = action === 'cover' && way ? way.serviceName : a.serviceName;
  const { options, groups } = useMemo(() => {
    const everyone: ComboOption[] = (staff.data?.staff ?? []).filter((s) => s.workspaceId === a.workspaceId && s.id !== awayId).map((s) => ({ id: s.id, name: s.name }));
    const session = sameTime ? cover.data?.sessions.find((s) => s.id === a.id) : undefined;
    if (!session) return { options: everyone, groups: undefined };
    if (way) {
      const free = new Set(way.candidates.map((c) => c.staffId));
      return {
        options: [] as ComboOption[],
        groups: [
          { heading: 'Free then', options: way.candidates.map((c) => ({ id: c.staffId, name: c.name, note: c.coveredBefore ? 'covered them before' : c.preferred ? 'preferred' : c.seesClient ? 'sees this client' : undefined })) },
          { heading: 'Everyone else', options: everyone.filter((s) => !free.has(s.id)) },
        ].filter((g) => g.options.length),
      };
    }
    // With those only the family's wish for their own therapist rules out: it says so beside the name.
    const found = [...session.candidates, ...session.others.filter((c) => c.group === 'almost')];
    const listed = new Set(found.map((c) => c.staffId));
    const fits = found.filter((c) => c.group === 'fits').map((c) => ({ id: c.staffId, name: c.name, note: c.cancelledThis ? 'cancelled this session' : c.coveredBefore ? 'covered them before' : c.preferred ? 'preferred' : c.seesClient ? 'sees this client' : undefined }));
    const almost = found.filter((c) => c.group === 'almost').map((c) => ({ id: c.staffId, name: c.name, note: [...(c.cancelledThis ? ['cancelled this session'] : []), ...c.problems.map((p) => lowerFirst(problemText(p, 1)))].join(', ') }));
    return {
      options: [] as ComboOption[],
      groups: [
        { heading: 'Free then', options: fits },
        { heading: 'Almost fits', options: almost },
        { heading: 'Everyone else', options: everyone.filter((s) => !listed.has(s.id)) },
      ].filter((g) => g.options.length),
    };
  }, [staff.data, cover.data, sameTime, way, a.id, a.workspaceId, awayId]);

  const save = useMutation({
    mutationFn: () => {
      const when = { start: start?.toISOString() ?? '', location: place.location.trim() || null, room: place.room.trim() || null };
      const body: TimeOffDecisionInput = action === 'cover' ? { action, staffId, ...(way ? { serviceId: way.serviceId } : {}), ...when } : action === 'move' ? { action, ...when } : { action };
      return api<AppointmentDetail>(`/appointments/${a.id}/time-off`, { method: 'POST', body });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(['appointments', 'detail', a.id], saved);
      void queryClient.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === 'appointments' && q.queryKey[1] === 'detail' && q.queryKey[2] === a.id) });
      toast.success(action === 'cover' ? 'Cover booked' : action === 'move' ? 'Session moved' : action === 'declined' ? 'Saved: the family declined cover' : action === 'clinic_cancelled' ? 'Saved: cancelled by the clinic' : 'Back to undecided');
      onClose();
    },
  });

  const blocked = booking && (!start || (action === 'cover' && !staffId) || (action === 'move' && sameTime) || !!closed || !!roomBlocked);
  const choices: { value: Action; label: string; hint: string }[] = [
    ...(canBook
      ? [
          { value: 'cover' as const, label: 'Another therapist covers it', hint: 'At the same time, or another one that suits them.' },
          { value: 'move' as const, label: `Move it to another day with ${a.staffName ?? 'their therapist'}`, hint: 'The family waits for their own therapist.' },
        ]
      : []),
    { value: 'declined', label: 'The family doesn’t want cover', hint: 'The session is cancelled for that day, with no fee.' },
    { value: 'clinic_cancelled', label: 'The clinic cancelled it', hint: 'No new session and no fee. Say why in the session’s notes.' },
    ...(decided ? [{ value: 'undecided' as const, label: 'Not decided yet', hint: 'Takes back what was decided.' }] : []),
  ];
  const { location, room } = place;
  const times = pickerTimes([start], length / 60_000);
  const pickerSlot = times && { ...times, projectId: a.projectId, serviceName: service, location: location.trim() || null, entryId: a.id };
  const onConflict = useCallback((c: boolean) => setConflict(c), []);

  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked && !save.isPending) save.mutate();
      }}
    >
      <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
        <fieldset className="space-y-2">
          <legend className="sr-only">Decision</legend>
          {choices.map((c) => (
            <label key={c.value} className="flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 text-sm has-checked:border-primary has-checked:bg-primary/5">
              <input
                type="radio"
                name={`${ids}-action`}
                className="mt-1 accent-primary"
                checked={action === c.value}
                onChange={() => {
                  setAction(c.value);
                  setConflict(false);
                  setClosed(null);
                  setRoomBlocked(null);
                }}
              />
              <span>
                <span className="block font-medium">{c.label}</span>
                <span className="block text-xs text-muted-foreground">{c.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {booking && (
          <>
            {action === 'cover' && (ways.length > 0 || way) && (
              <div className="space-y-1.5">
                <HelpTarget help={TIME_OFF_SESSIONS_HELP.otherWay}>
                  <Label htmlFor={`${ids}-service`}>Service that day</Label>
                </HelpTarget>
                <Combobox
                  id={`${ids}-service`}
                  value={way?.serviceId ?? ''}
                  options={[{ id: '', name: `${a.serviceName}, as usual` }, ...(way && !ways.some((w) => w.serviceId === way.serviceId) ? [way] : []).concat(ways).map((w) => ({ id: w.serviceId, name: w.serviceName, note: `${w.candidates.length} free` }))]}
                  placeholder={`${a.serviceName}, as usual`}
                  onChange={(v) => {
                    const next = ways.find((w) => w.serviceId === v) ?? null;
                    setWay(next);
                    setStaffId('');
                    setPlace(next ? { location: next.location ?? '', room: '' } : { location: a.location ?? '', room: a.room ?? '' });
                  }}
                />
                {way && <p className="text-xs text-amber-800 dark:text-warning">Ask the family first. {otherWayNote(way)}</p>}
              </div>
            )}
            {action === 'cover' && (
              <div className="space-y-1.5">
                <HelpTarget help={TIME_OFF_SESSIONS_HELP.whoCovers}>
                  <Label htmlFor={`${ids}-staff`}>Who covers</Label>
                </HelpTarget>
                {staff.isError ? (
                  <ErrorState message={staff.error.message} onRetry={() => void staff.refetch()} />
                ) : staff.isPending || cover.isLoading ? (
                  <Skeleton className="h-9 w-full" />
                ) : (
                  <TherapistPicker
                    slot={pickerSlot}
                    value={staffId}
                    about={[a.clientName, service]}
                    canPick={(id) => id !== awayId && !!staff.data?.staff.some((x) => x.id === id && x.workspaceId === a.workspaceId)}
                    watch
                    onPick={setStaffId}
                  >
                    <Combobox id={`${ids}-staff`} value={staffId} options={options} groups={groups} placeholder="Pick a therapist" searchPlaceholder="Search therapists…" onChange={setStaffId} />
                  </TherapistPicker>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-date`}>Day</Label>
                <Input id={`${ids}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${ids}-time`}>Start</Label>
                <TimeField id={`${ids}-time`} stepMinutes={5} value={time} onChange={setTime} required />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {action === 'move' && sameTime ? 'Pick another day or time: they can’t do this one.' : `Lasts ${formatDuration(length / 1000)}, like this one.`}
            </p>
            {(action === 'move' ? !sameTime : !!staffId) && (
              <AvailabilityWarning
                appointmentId={a.id}
                start={start}
                end={end}
                location={location}
                projectId={a.projectId}
                service={service}
                {...(action === 'cover' && way ? { setting: way.setting } : {})}
                staffId={action === 'cover' ? staffId : awayId}
                onConflict={onConflict}
                onClosed={setClosed}
              />
            )}
            <PlacePicker
              idPrefix={ids}
              appointmentId={a.id}
              location={location}
              room={room}
              start={start}
              end={end}
              projectId={a.projectId}
              service={service}
              onChange={(p) => setPlace((x) => ({ ...x, ...p }))}
              onBlocked={setRoomBlocked}
            />
          </>
        )}
        {save.isError && (
          <p role="alert" className="text-sm text-destructive">
            {save.error.message}
          </p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={blocked || save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          {action === 'cover' ? 'Book cover' : action === 'move' ? 'Move session' : 'Save'}
          {booking && conflict && !blocked && ' anyway'}
        </Button>
      </DialogFooter>
    </form>
  );
}
