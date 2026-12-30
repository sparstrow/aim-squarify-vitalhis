import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Loader2, PauseCircle } from 'lucide-react';
import { toast } from 'sonner';
import { showCancellations } from '@/components/free-cancellation';
import { pausesAhead, type AppointmentBulkDeleteResult, type AppointmentBulkResult, type CancellationResult, type ClientDetail, type LinkedService, type ServicePause, type ServicePlans, type StatusPreviewResponse } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CLIENTS_HELP } from '@/components/clients-help';
import { HelpTarget } from '@/components/help/help-target';
import { agreedScheduleKey } from '@/components/schedule/agreed-schedule';
import { api } from '@/lib/api';
import { useClinicSettings } from '@/lib/clinic-settings';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const day = (d: string) => formatDate(`${d}T12:00:00`);
/** The warning on a session whose service is paused, or after it ended. */
export const serviceWarningText = (w: { kind: 'service_held'; until: string | null; from?: string } | { kind: 'service_ended'; endedOn: string }) =>
  w.kind === 'service_held' ? `Service on hold${w.from ? ` from ${day(w.from)}` : ''}${w.until ? ` until ${day(w.until)}` : ''}` : `Service ended on ${day(w.endedOn)}`;
const today = () => new Date().toLocaleDateString('en-CA');

/** After a hold or end: show the new client and refresh what depends on it. */
function useSaved(clientId: string) {
  const qc = useQueryClient();
  return (next: ClientDetail, message: string) => {
    qc.setQueryData(['clients', 'detail', next.id], next);
    void qc.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
    void qc.invalidateQueries({ queryKey: agreedScheduleKey(clientId) });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    toast.success(message);
  };
}

const addDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The first day back of a pause. The day it starts takes the pause off: it never happened. */
function useResume(clientId: string, serviceId: string, pause: ServicePause, onDone?: () => void) {
  const saved = useSaved(clientId);
  return useMutation({
    mutationFn: (on: string) => api<ClientDetail>(`/clients/${clientId}/services/${serviceId}/pauses/${pause.id}/resume`, { method: 'POST', body: { on } }),
    onSuccess: (next, on) => {
      saved(next, on === pause.from ? 'Pause removed' : on > today() ? `Back on ${day(on)}` : 'Service resumed');
      onDone?.();
    },
    onError: (err) => toast.error(err.message),
  });
}

/** Resume a paused service: the first day back, confirmed with the family. Shared with the notification's button. */
export function ResumeDialog({ clientId, service, pause, onClose }: { clientId: string; service: { id: string; name: string }; pause: ServicePause; onClose: () => void }) {
  const id = useId();
  const planned = pause.resumedOn ?? pause.until;
  const earliest = pause.from > today() ? addDay(pause.from) : today();
  const [on, setOn] = useState(planned && planned > earliest ? planned : earliest);
  const resume = useResume(clientId, service.id, pause, onClose);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Resume {service.name}</DialogTitle>
          <DialogDescription>Paused from {day(pause.from)}. Confirm with the family first. Sessions are made again from this day, and the pause stays in the history.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={id}>First day back</Label>
          <Input id={id} type="date" min={pause.from} value={on} onChange={(e) => setOn(e.target.value)} className="w-44" />
          {on === pause.from && <p className="text-xs text-muted-foreground">That’s the day the pause starts, so the pause is removed.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!on || on < pause.from || resume.isPending} onClick={() => resume.mutate(on)}>
            {resume.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {on > today() ? 'Save' : 'Resume'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const btn = 'h-6 px-2 text-xs';

/** One pause that isn't over: its dates, with the buttons to change it. */
function PauseLine({ c, s, pause, canEdit, onChange }: { c: ClientDetail; s: LinkedService; pause: ServicePause; canEdit: boolean; onChange: () => void }) {
  const [resuming, setResuming] = useState(false);
  const remove = useResume(c.id, s.id, pause);
  const ahead = pause.from > today();
  const overdue = !pause.resumedOn && !!pause.until && pause.until < today();
  const text = `On hold from ${day(pause.from)}${pause.resumedOn ? `, back on ${day(pause.resumedOn)}` : pause.until ? ` until ${day(pause.until)}${overdue ? ' (confirm and resume)' : ''}` : ''}`;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className={cn('flex items-start gap-1', overdue ? 'font-medium text-amber-800 dark:text-warning' : 'text-muted-foreground')}>
        <PauseCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <HelpTarget help={CLIENTS_HELP.serviceHold}>{text}</HelpTarget>
      </span>
      {canEdit && (
        <>
          <Button size="sm" variant="outline" className={btn} onClick={() => setResuming(true)}>
            {ahead || pause.resumedOn ? 'Set first day back' : 'Resume'}
          </Button>
          <Button size="sm" variant="ghost" className={btn} onClick={onChange}>
            Change dates
          </Button>
          {ahead && (
            <Button size="sm" variant="ghost" className={btn} disabled={remove.isPending} onClick={() => remove.mutate(pause.from)}>
              {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Remove pause
            </Button>
          )}
        </>
      )}
      {resuming && <ResumeDialog clientId={c.id} service={s} pause={pause} onClose={() => setResuming(false)} />}
    </span>
  );
}

/** The pop-up that's open for a service: ending it, or a pause (null = a new one). */
export type HoldAction = { mode: 'end' } | { mode: 'hold'; pause: ServicePause | null };

/** What a service's menu offers now: a new pause only when no other is still open, nothing once it has ended. */
export function holdChoices(s: LinkedService): { label: string; action: HoldAction }[] {
  if (s.endedOn) return [];
  const ahead = pausesAhead(s.pauses, today());
  return [
    ...(ahead.some((p) => !p.resumedOn) ? [] : [{ label: ahead.length ? 'Pause again' : 'Pause', action: { mode: 'hold', pause: null } as const }]),
    { label: 'End', action: { mode: 'end' } },
  ];
}

/** What a paused or ended service says under its name, with the buttons to change it and the pauses before. Pause and End are in the service's menu, which opens `dialog`. */
export function ServiceHoldLine({ c, s, canEdit, dialog, onDialog: setDialog }: { c: ClientDetail; s: LinkedService; canEdit: boolean; dialog: HoldAction | null; onDialog: (dialog: HoldAction | null) => void }) {
  const saved = useSaved(c.id);
  const reopen = useMutation({
    mutationFn: () => api<ClientDetail>(`/clients/${c.id}/services/${s.id}/end`, { method: 'PUT', body: { endedOn: null } }),
    onSuccess: (next) => saved(next, 'Service brought back'),
    onError: (err) => toast.error(err.message),
  });
  const ahead = pausesAhead(s.pauses, today());
  const past = s.pauses.filter((p) => !ahead.includes(p)).reverse();
  return (
    <>
      <div className="flex flex-col gap-1 text-xs empty:hidden">
        {ahead.map((p) => (
          <PauseLine key={p.id} c={c} s={s} pause={p} canEdit={canEdit} onChange={() => setDialog({ mode: 'hold', pause: p })} />
        ))}
        {s.endedOn && (
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">
              <CalendarClock className="mr-1 inline size-3.5 align-text-bottom" aria-hidden="true" />
              <HelpTarget help={CLIENTS_HELP.serviceEnded}>Ended on {day(s.endedOn)}</HelpTarget>
            </span>
            {canEdit && (
              <Button size="sm" variant="outline" className={btn} disabled={reopen.isPending} onClick={() => reopen.mutate()}>
                Bring back
              </Button>
            )}
          </span>
        )}
        {past.length > 0 && (
          <details className="text-muted-foreground">
            <summary className="w-fit cursor-pointer rounded px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              {plural(past.length, 'earlier pause', 'earlier pauses')}
            </summary>
            <ul className="mt-1 space-y-0.5 pl-4">
              {past.map((p) => (
                <li key={p.id}>
                  On hold from {day(p.from)}, {p.serviceEnded ? `until the service stopped on ${day(p.resumedOn!)}` : `back on ${day(p.resumedOn!)}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {dialog && <HoldDialog c={c} s={s} mode={dialog.mode} pause={dialog.mode === 'hold' ? dialog.pause : null} onClose={() => setDialog(null)} onSaved={saved} />}
    </>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** What to do with the sessions still planned in the window. */
type Plan = 'cancel' | 'delete' | 'keep';

function HoldDialog({
  c,
  s,
  mode,
  pause,
  onClose,
  onSaved,
}: {
  c: ClientDetail;
  s: LinkedService;
  mode: 'hold' | 'end';
  /** The pause whose dates change; null = a new one. */
  pause: ServicePause | null;
  onClose: () => void;
  onSaved: (next: ClientDetail, message: string) => void;
}) {
  const remind = useClinicSettings().data?.resumeReminderDays;
  const id = useId();
  const qc = useQueryClient();
  const hold = mode === 'hold';
  // A second pause comes after the one that already has a first day back.
  const lastBack = hold && !pause ? pausesAhead(s.pauses, today()).reduce((max, p) => (p.resumedOn && p.resumedOn > max ? p.resumedOn : max), today()) : today();
  const [from, setFrom] = useState(pause?.from ?? lastBack);
  const [value, setValue] = useState(hold ? (pause?.resumedOn ?? pause?.until ?? '') : today());
  const minBack = from && from >= today() ? addDay(from) : today();
  const badDates = hold && (!from || (!!value && value < minBack));
  const [choice, setChoice] = useState<Plan | null>(null);
  const [lateToo, setLateToo] = useState(false);
  // What is still planned in the window this covers (after the last day, or until the return day).
  const fetchPlans = () =>
    hold
      ? api<ServicePlans>(`/clients/${c.id}/services/${s.id}/hold-preview`, { method: 'POST', body: { from, until: value || null } })
      : api<ServicePlans>(`/clients/${c.id}/services/${s.id}/end-preview`, { method: 'POST', body: { endedOn: value } });
  const preview = useQuery({ queryKey: ['service-plans', c.id, s.id, mode, from, value], queryFn: fetchPlans, enabled: hold ? !badDates : !!value, staleTime: 0, gcTime: 0 });
  const p = preview.data;
  const planned = p ? p.standing + p.drafts + p.booked : 0;
  const canCancel = !!p?.canCancelBooked;
  const canAct = !!p && (p.canPlan || p.canDeleteBooked || p.canCancelBooked);
  // Cancelling is the way to cancel on a client's behalf; deleting is the fallback.
  const plan: Plan = choice ?? (canCancel ? 'cancel' : p?.canDeleteBooked ? 'delete' : p?.canPlan ? 'delete' : 'keep');
  // With the cancellation policy on, what the late ones will cost.
  const late = useQuery({
    queryKey: ['service-plans-late', c.id, s.id, p?.lateIds.join(',')],
    queryFn: () => api<StatusPreviewResponse>('/appointments/status-preview', { method: 'POST', body: { ids: p!.lateIds, status: p!.statuses.late } }),
    enabled: plan === 'cancel' && !!p?.lateIds.length,
    staleTime: 0,
  });
  const fees = late.data?.enabled ? late.data.sessions.filter((x) => x.outcome === 'fee').length : 0;
  const frees = late.data?.enabled ? late.data.sessions.filter((x) => x.outcome === 'free').length : 0;

  const save = useMutation({
    mutationFn: async () => {
      // Check the notice again now: a session that was 25 hours away a minute ago may be late.
      const fresh = planned ? await fetchPlans() : p;
      const cleanup = plan !== 'keep' && !!fresh?.canPlan;
      const one = `/clients/${c.id}/services/${s.id}`;
      const next = hold
        ? await api<ClientDetail>(`${one}/pauses${pause ? `/${pause.id}` : ''}`, { method: pause ? 'PUT' : 'POST', body: { from, until: value || null, cleanup } })
        : await api<ClientDetail>(`${one}/end`, { method: 'PUT', body: { endedOn: value, cleanup } });
      let done = 0;
      let failed = 0;
      let left = 0;
      const cancellations: CancellationResult[] = [];
      if (fresh && plan === 'delete' && fresh.bookedIds.length) {
        const res = await api<AppointmentBulkDeleteResult>('/appointments/bulk-delete', { method: 'POST', body: { ids: fresh.bookedIds } });
        done = res.deleted;
        failed = res.failed;
      } else if (fresh && plan === 'cancel' && fresh.bookedIds.length) {
        const lateSet = new Set(fresh.lateIds);
        const onTime = fresh.bookedIds.filter((x) => !lateSet.has(x));
        const lateIds = lateToo ? fresh.lateIds : [];
        left = fresh.lateIds.length - lateIds.length;
        for (const [ids, status] of [[onTime, fresh.statuses.onTime], [lateIds, fresh.statuses.late]] as const) {
          if (!ids.length) continue;
          const res = await api<AppointmentBulkResult>('/appointments/bulk-update', { method: 'POST', body: { ids, changes: { status } } });
          done += res.updated;
          failed += res.failed;
          cancellations.push(...(res.cancellations ?? []));
        }
      }
      return { next, done, failed, left, cancellations };
    },
    onSuccess: ({ next, done, failed, left, cancellations }) => {
      onSaved(next, hold ? (pause ? 'Pause changed' : from > today() ? `Service paused from ${day(from)}` : 'Service paused') : 'Service ended');
      if (plan !== 'keep') void qc.invalidateQueries();
      if (done) toast.success(plan === 'delete' ? `${plural(done, 'booked session', 'booked sessions')} deleted` : `${plural(done, 'session', 'sessions')} cancelled for the client`);
      if (failed) toast.error(`${plural(failed, 'session', 'sessions')} couldn’t be ${plan === 'delete' ? 'deleted' : 'cancelled'}. Do ${failed === 1 ? 'it' : 'them'} from the calendar.`);
      if (left) toast.message(`${plural(left, 'late session', 'late sessions')} left as booked: cancel ${left === 1 ? 'it' : 'them'} from the calendar if needed.`);
      showCancellations(cancellations, () => c.name);
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const waiting = preview.isLoading || preview.isError;
  const start = from > today() ? from : null;
  const when = !hold ? `after ${day(value)}` : start ? `from ${day(start)}${value ? `, before ${day(value)}` : ' on'}` : value ? `before ${day(value)}` : 'ahead';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{hold ? (pause ? `Change the pause of ${s.name}` : `Pause ${s.name}`) : `End ${s.name}`}</DialogTitle>
          <DialogDescription>
            {hold
              ? `Sessions before the first day stay, and their other services carry on. New drafts leave this service out from then until you resume it. A reminder is raised ${remind ? `${remind} ${remind === 1 ? 'day' : 'days'} ` : ''}before the return date so you can confirm with the family.`
              : 'Their other services carry on. Sessions after this day are no longer made. It stays listed as “Ended on” so the history is kept.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-4">
          {hold && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-from`}>
                <HelpTarget help={CLIENTS_HELP.pauseFrom}>On hold from</HelpTarget>
              </Label>
              <Input id={`${id}-from`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={id}>{hold ? <HelpTarget help={CLIENTS_HELP.pauseUntil}>Expected back on (optional)</HelpTarget> : 'Last day of this service'}</Label>
            <Input id={id} type="date" min={hold ? minBack : undefined} value={value} onChange={(e) => setValue(e.target.value)} className="w-44" />
          </div>
        </div>
        {hold && !!from && badDates && <p className="text-sm text-destructive">Pick a return date after the pause starts, and not in the past.</p>}
        {preview.isError && <p className="text-sm text-destructive">Couldn’t check what is still planned. Try again.</p>}
        {p && planned > 0 && (
          <div role="alert" className="space-y-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              Sessions are still planned {when}
            </p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {p.booked > 0 && (
                <li>
                  {plural(p.booked, 'booked session that hasn’t', 'booked sessions that haven’t')} happened yet
                  {p.bookedLate > 0 && ` (${p.bookedLate} within ${p.noticeHours} hours)`}
                </li>
              )}
              {p.drafts > 0 && <li>{plural(p.drafts, 'session', 'sessions')} in drafts that aren’t published</li>}
              {p.standing > 0 && (
                <li>
                  {plural(p.standing, 'recurring session', 'recurring sessions')} {p.standing === 1 ? 'carries' : 'carry'} on (ended on {day(value)} if you cancel or delete)
                </li>
              )}
            </ul>
            {canAct && (
              <fieldset className="space-y-1.5">
                <legend className="mb-1">What should happen to them?</legend>
                {([
                  ['cancel', 'Cancel them for the client', canCancel && p.booked > 0],
                  ['delete', 'Delete them', p.canDeleteBooked || p.drafts + p.standing > 0],
                  ['keep', 'Keep them for now', true],
                ] as const)
                  .filter(([, , shown]) => shown)
                  .map(([v, label]) => (
                    <label key={v} className="flex items-center gap-2">
                      <input type="radio" name={`${id}-plan`} checked={plan === v} onChange={() => setChoice(v)} className="accent-primary" />
                      {label}
                    </label>
                  ))}
              </fieldset>
            )}
            {plan === 'cancel' && p.booked > 0 && (
              <div className="space-y-1.5 rounded border bg-background/60 p-2 text-xs text-muted-foreground">
                <p>
                  {plural(p.booked - p.bookedLate, 'session', 'sessions')} with {p.noticeHours}+ hours’ notice: saved as “{p.statuses.onTime}”.
                </p>
                {p.bookedLate > 0 && (
                  <>
                    <p className="font-medium text-foreground">
                      {plural(p.bookedLate, 'session starts', 'sessions start')} within {p.noticeHours} hours: that’s a late cancellation, saved as “{p.statuses.late}”.
                      {late.data?.enabled && (fees || frees) ? ` Under the cancellation policy ${[fees && `${fees} will be billed a fee`, frees && `${frees} covered as free`].filter(Boolean).join(', ')}.` : ''}
                    </p>
                    <label className="flex items-center gap-2 text-foreground">
                      <Checkbox checked={lateToo} onCheckedChange={(v) => setLateToo(v === true)} />
                      Cancel the late ones too, as late cancellations
                    </label>
                    {!lateToo && <p>Otherwise they stay booked. Cancel them from the calendar if the client agrees.</p>}
                  </>
                )}
              </div>
            )}
            {p.booked > 0 && !p.canDeleteBooked && !canCancel && <p className="text-xs text-muted-foreground">You can’t cancel or delete booked sessions. Ask someone who can, or do it from the calendar.</p>}
            {(p.drafts > 0 || p.standing > 0) && !p.canPlan && <p className="text-xs text-muted-foreground">Drafts and recurring sessions need schedule access.</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={planned > 0 && plan === 'delete' ? 'destructive' : 'default'}
            disabled={save.isPending || waiting || badDates || (!hold && !value)}
            onClick={() => save.mutate()}
          >
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {hold ? (pause ? 'Save' : 'Pause') : 'End service'}
            {planned > 0 && plan === 'cancel' && ' and cancel'}
            {planned > 0 && plan === 'delete' && ' and delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
