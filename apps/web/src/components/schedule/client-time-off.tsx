import { useId, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Loader2, Pencil, Plane, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  CLIENT_AWAY_REASONS,
  CLIENT_AWAY_REASON_LABELS,
  CLIENT_TIME_OFF_NOTE_MAX,
  clientTimeOffInputSchema,
  type AgreedSchedule,
  type ClientAwayReason,
  type ClientTimeOff,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { HelpTarget } from '@/components/help/help-target';
import { useClientOffChange } from '@/components/schedule/client-off-sessions';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';

/**
 * Client time off (scheduling plan, "Client time off"): days, or part of one day, the client is away.
 * Recurring sessions that fall in it go on the schedule as cancelled by them; goals show "Away"; booking
 * and draft checks warn. Saving it asks what to do with sessions already booked (client-off-sessions.tsx). Part of the agreed schedule (needs `schedule.plan`).
 */

const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${iso}T00:00:00`));
const timeText = (hhmm: string) => {
  if (hhmm === '24:00') return 'end of day';
  const [h, m] = hhmm.split(':').map(Number);
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, m));
};

/** "Wed, Mar 3, 2027", "Mar 3 – Mar 5, 2027 …", "Mon, Mar 1 · 1:00 PM – end of day". */
export function clientAwayText(t: Pick<ClientTimeOff, 'startsOn' | 'endsOn' | 'start' | 'end'>): string {
  const days = t.startsOn === t.endsOn ? dateText(t.startsOn) : `${dateText(t.startsOn)} – ${dateText(t.endsOn)}`;
  return t.start && t.end ? `${days} · ${timeText(t.start)} – ${timeText(t.end)}` : days;
}

type Editing = { entry: ClientTimeOff | null } | null;

export function ClientTimeOffSection({ clientId, schedule, onSaved }: { clientId: string; schedule: AgreedSchedule; onSaved: (next: AgreedSchedule) => void }) {
  const [editing, setEditing] = useState<Editing>(null);
  /** The one being removed, for its spinner. */
  const [going, setGoing] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const headingId = useId();
  const refresh = (next: AgreedSchedule) => {
    onSaved(next);
    // The Client view's "Away" and the drafts' warnings read it too.
    void queryClient.invalidateQueries({ queryKey: ['calendar'] });
    void queryClient.invalidateQueries({ queryKey: ['draft-week'] });
  };
  const remove = useMutation({
    mutationFn: (t: ClientTimeOff) => api<AgreedSchedule>(`/clients/${clientId}/time-off/${t.id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      refresh(next);
      toast.success('Time off removed');
    },
  });
  const removing = useClientOffChange(clientId);

  return (
    <section className="space-y-3" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="flex items-center gap-2 text-sm font-medium">
          <Plane className="size-4 text-primary" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.clientTimeOff}>Time off</HelpTarget>
        </h3>
        <Button variant="outline" size="sm" className="h-7" onClick={() => setEditing({ entry: null })}>
          <Plus aria-hidden="true" />
          Add
        </Button>
      </div>
      {schedule.timeOff.length === 0 ? (
        <p className="text-sm text-muted-foreground">None coming up. Add the days the family says they’re away, so those sessions show as cancelled.</p>
      ) : (
        <ul className="space-y-2">
          {schedule.timeOff.map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-3 rounded-md border px-3 py-2">
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">{clientAwayText(t)}</p>
                <p className="text-xs text-muted-foreground">
                  {CLIENT_AWAY_REASON_LABELS[t.reason]}
                  {t.note && ` · ${t.note}`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button variant="ghost" size="icon" className="size-7" aria-label="Change this time off" onClick={() => setEditing({ entry: t })}>
                  <Pencil aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground"
                  aria-label="Remove this time off"
                  disabled={removing.checking || remove.isPending}
                  onClick={() => {
                    setGoing(t.id);
                    removing.start({ timeOffId: t.id, to: null, verb: 'Remove time off', save: () => remove.mutateAsync(t) });
                  }}
                >
                  {(removing.checking || remove.isPending) && going === t.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {removing.dialog}
      {editing && <TimeOffDialog clientId={clientId} entry={editing.entry} onSaved={refresh} onClose={() => setEditing(null)} />}
    </section>
  );
}

function TimeOffDialog({ clientId, entry, onSaved, onClose }: { clientId: string; entry: ClientTimeOff | null; onSaved: (next: AgreedSchedule) => void; onClose: () => void }) {
  const ids = useId();
  const todayIso = format(new Date(), 'yyyy-MM-dd');
  const [startsOn, setStartsOn] = useState(entry?.startsOn ?? todayIso);
  const [endsOn, setEndsOn] = useState(entry?.endsOn ?? todayIso);
  const [partDay, setPartDay] = useState(!!entry?.start);
  const [start, setStart] = useState(entry?.start ?? '13:00');
  const [end, setEnd] = useState(entry?.end ?? '24:00');
  const [reason, setReason] = useState<ClientAwayReason>(entry?.reason ?? 'vacation');
  const [note, setNote] = useState(entry?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const oneDay = startsOn === endsOn;
  const withTimes = partDay && oneDay;
  const startBlank = withTimes && !start;
  const endBlank = withTimes && !end;
  const startOffStep = withTimes && offStep(start, 15);
  const endOffStep = withTimes && offStep(end, 15);
  const rangeBad = withTimes && !startBlank && !endBlank && !startOffStep && !endOffStep && start >= end;
  const timeError = startOffStep || endOffStep
    ? 'Use times on a 15-minute step.'
    : startBlank || endBlank
      ? 'Enter both a start and end time.'
      : rangeBad
        ? 'The end must be after the start.'
        : null;

  const save = useMutation({
    mutationFn: (body: unknown) =>
      api<AgreedSchedule>(entry ? `/clients/${clientId}/time-off/${entry.id}` : `/clients/${clientId}/time-off`, { method: entry ? 'PUT' : 'POST', body }),
    onSuccess: (next) => {
      onSaved(next);
      toast.success(entry ? 'Time off changed' : 'Time off added');
      onClose();
    },
  });

  const booked = useClientOffChange(clientId);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (timeError) return;
    const parsed = clientTimeOffInputSchema.safeParse({
      startsOn,
      endsOn,
      start: partDay && oneDay ? start : null,
      end: partDay && oneDay ? end : null,
      reason,
      note,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the dates and times.');
      return;
    }
    setError(null);
    const { startsOn: from, endsOn: to, start: a, end: b } = parsed.data;
    booked.start({ timeOffId: entry?.id, to: { startsOn: from, endsOn: to, start: a, end: b }, verb: entry ? 'Save' : 'Add time off', save: () => save.mutateAsync(parsed.data) });
  };
  if (booked.asking) return booked.dialog;

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{entry ? 'Change time off' : 'Add time off'}</DialogTitle>
            <DialogDescription>Days the family says the client is away. If sessions are booked then, you’re asked what to do with them.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
            <div className="space-y-2">
              <Label htmlFor={`${ids}-from`}>First day</Label>
              <Input
                id={`${ids}-from`}
                type="date"
                value={startsOn}
                onChange={(e) => {
                  setStartsOn(e.target.value);
                  if (e.target.value > endsOn) setEndsOn(e.target.value);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-to`}>Last day</Label>
              <Input id={`${ids}-to`} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Switch id={`${ids}-part`} checked={partDay && oneDay} disabled={!oneDay} onCheckedChange={setPartDay} />
              <HelpTarget help={SCHEDULE_HELP.clientPartDay}>
                <Label htmlFor={`${ids}-part`} className="font-normal">
                  Part of the day
                </Label>
              </HelpTarget>
            </div>
            {!oneDay && <p className="text-xs text-muted-foreground">Part of a day only goes with a single day.</p>}
            {partDay && oneDay && (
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
            )}
          </div>
          <div className="space-y-2">
            <HelpTarget help={SCHEDULE_HELP.clientAwayReason}>
              <Label htmlFor={`${ids}-reason`}>Reason</Label>
            </HelpTarget>
            <Select value={reason} onValueChange={(v) => setReason(v as ClientAwayReason)}>
              <SelectTrigger id={`${ids}-reason`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLIENT_AWAY_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {CLIENT_AWAY_REASON_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${ids}-note`}>Note (optional)</Label>
            <Input id={`${ids}-note`} value={note} maxLength={CLIENT_TIME_OFF_NOTE_MAX} placeholder="e.g. Family trip" onChange={(e) => setNote(e.target.value)} />
            <p className="text-xs text-muted-foreground">For the team. Never clinical details.</p>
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
            <Button type="submit" disabled={booked.checking || !!timeError}>
              {booked.checking && <Loader2 className="animate-spin" aria-hidden="true" />}
              {entry ? 'Save' : 'Add time off'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
