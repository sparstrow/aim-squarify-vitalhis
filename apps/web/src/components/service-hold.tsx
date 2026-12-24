import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Loader2, PauseCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { AppointmentBulkDeleteResult, AppointmentBulkResult, ClientDetail, LinkedService, ServicePlans, StatusPreviewResponse } from '@vitalhis/shared';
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

const day = (d: string) => formatDate(`${d}T12:00:00`);
/** The warning on a session whose service is paused, or after it ended. */
export const serviceWarningText = (w: { kind: 'service_held'; until: string | null } | { kind: 'service_ended'; endedOn: string }) =>
  w.kind === 'service_held' ? `Service on hold${w.until ? ` until ${day(w.until)}` : ''}` : `Service ended on ${day(w.endedOn)}`;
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

/** Resume one held service (confirmed with the family). Shared with the notification's button. */
export function useResumeService(clientId: string) {
  const saved = useSaved(clientId);
  return useMutation({
    mutationFn: (serviceId: string) => api<ClientDetail>(`/clients/${clientId}/services/${serviceId}/hold`, { method: 'DELETE' }),
    onSuccess: (next) => saved(next, 'Service resumed'),
    onError: (err) => toast.error(err.message),
  });
}

/** What a paused or ended service says under its name, with the buttons to change it. */
export function ServiceHoldLine({ c, s, canEdit }: { c: ClientDetail; s: LinkedService; canEdit: boolean }) {
  const [dialog, setDialog] = useState<'hold' | 'end' | null>(null);
  const resume = useResumeService(c.id);
  const saved = useSaved(c.id);
  const reopen = useMutation({
    mutationFn: () => api<ClientDetail>(`/clients/${c.id}/services/${s.id}/end`, { method: 'PUT', body: { endedOn: null } }),
    onSuccess: (next) => saved(next, 'Service brought back'),
    onError: (err) => toast.error(err.message),
  });
  const overdue = !!s.hold?.until && s.hold.until < today();
  const btn = 'h-6 px-2 text-xs';
  return (
    <>
      <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
        {s.hold && (
          <span className={overdue ? 'font-medium text-amber-800 dark:text-warning' : 'text-muted-foreground'}>
            <PauseCircle className="mr-1 inline size-3.5 align-text-bottom" aria-hidden="true" />
            <HelpTarget help={CLIENTS_HELP.serviceHold}>{s.hold.until ? `On hold until ${day(s.hold.until)}${overdue ? ' (confirm and resume)' : ''}` : 'On hold'}</HelpTarget>
          </span>
        )}
        {s.endedOn && (
          <span className="text-muted-foreground">
            <CalendarClock className="mr-1 inline size-3.5 align-text-bottom" aria-hidden="true" />
            <HelpTarget help={CLIENTS_HELP.serviceEnded}>Ended on {day(s.endedOn)}</HelpTarget>
          </span>
        )}
        {canEdit && s.hold && (
          <>
            <Button size="sm" variant="outline" className={btn} disabled={resume.isPending} onClick={() => resume.mutate(s.id)}>
              {resume.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Resume
            </Button>
            <Button size="sm" variant="ghost" className={btn} onClick={() => setDialog('hold')}>
              Change date
            </Button>
          </>
        )}
        {canEdit && s.endedOn && (
          <Button size="sm" variant="outline" className={btn} disabled={reopen.isPending} onClick={() => reopen.mutate()}>
            Bring back
          </Button>
        )}
        {canEdit && !s.endedOn && (
          <>
            {!s.hold && (
              <Button size="sm" variant="ghost" className={`${btn} text-muted-foreground`} onClick={() => setDialog('hold')}>
                Pause
              </Button>
            )}
            <Button size="sm" variant="ghost" className={`${btn} text-muted-foreground`} onClick={() => setDialog('end')}>
              End
            </Button>
          </>
        )}
      </span>
      {dialog && <HoldDialog c={c} s={s} mode={dialog} onClose={() => setDialog(null)} onSaved={saved} />}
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
  onClose,
  onSaved,
}: {
  c: ClientDetail;
  s: LinkedService;
  mode: 'hold' | 'end';
  onClose: () => void;
  onSaved: (next: ClientDetail, message: string) => void;
}) {
  const remind = useClinicSettings().data?.resumeReminderDays;
  const id = useId();
  const qc = useQueryClient();
  const hold = mode === 'hold';
  const [value, setValue] = useState(hold ? (s.hold?.until ?? '') : today());
  const [choice, setChoice] = useState<Plan | null>(null);
  const [lateToo, setLateToo] = useState(false);
  // What is still planned in the window this covers (after the last day, or until the return day).
  const fetchPlans = () =>
    hold
      ? api<ServicePlans>(`/clients/${c.id}/services/${s.id}/hold-preview`, { method: 'POST', body: { until: value || null } })
      : api<ServicePlans>(`/clients/${c.id}/services/${s.id}/end-preview`, { method: 'POST', body: { endedOn: value } });
  const preview = useQuery({ queryKey: ['service-plans', c.id, s.id, mode, value], queryFn: fetchPlans, enabled: hold || !!value, staleTime: 0, gcTime: 0 });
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
      const body = hold ? { until: value || null, cleanup } : { endedOn: value, cleanup };
      const next = await api<ClientDetail>(`/clients/${c.id}/services/${s.id}/${hold ? 'hold' : 'end'}`, { method: 'PUT', body });
      let done = 0;
      let failed = 0;
      let left = 0;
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
        }
      }
      return { next, done, failed, left };
    },
    onSuccess: ({ next, done, failed, left }) => {
      onSaved(next, hold ? 'Service paused' : 'Service ended');
      if (plan !== 'keep') void qc.invalidateQueries();
      if (done) toast.success(plan === 'delete' ? `${plural(done, 'booked session', 'booked sessions')} deleted` : `${plural(done, 'session', 'sessions')} cancelled for the client`);
      if (failed) toast.error(`${plural(failed, 'session', 'sessions')} couldn’t be ${plan === 'delete' ? 'deleted' : 'cancelled'}. Do ${failed === 1 ? 'it' : 'them'} from the calendar.`);
      if (left) toast.message(`${plural(left, 'late session', 'late sessions')} left as booked: cancel ${left === 1 ? 'it' : 'them'} from the calendar if needed.`);
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const waiting = preview.isLoading || preview.isError;
  const when = hold ? (value ? `before ${day(value)}` : 'ahead') : `after ${day(value)}`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{hold ? `Pause ${s.name}` : `End ${s.name}`}</DialogTitle>
          <DialogDescription>
            {hold
              ? `Their other services carry on. New drafts leave this service out until you resume it. A reminder is raised ${remind ? `${remind} ${remind === 1 ? 'day' : 'days'} ` : ''}before the return date so you can confirm with the family.`
              : 'Their other services carry on. Sessions after this day are no longer made. It stays listed as “Ended on” so the history is kept.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={id}>{hold ? 'Expected back on (optional)' : 'Last day of this service'}</Label>
          <Input id={id} type="date" min={hold ? today() : undefined} value={value} onChange={(e) => setValue(e.target.value)} className="w-44" />
        </div>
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
                  {plural(p.booked, 'booked session', 'booked sessions')} that haven’t happened yet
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
            disabled={save.isPending || waiting || (!hold && !value)}
            onClick={() => save.mutate()}
          >
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {hold ? (s.hold ? 'Save' : 'Pause') : 'End service'}
            {planned > 0 && plan === 'cancel' && ' and cancel'}
            {planned > 0 && plan === 'delete' && ' and delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
