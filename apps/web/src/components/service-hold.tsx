import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, Loader2, PauseCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { AppointmentBulkDeleteResult, ClientDetail, LinkedService, ServiceEndPreview } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CLIENTS_HELP } from '@/components/clients-help';
import { HelpTarget } from '@/components/help/help-target';
import { agreedScheduleKey } from '@/components/schedule/agreed-schedule';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';

const day = (d: string) => formatDate(`${d}T12:00:00`);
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
  const id = useId();
  const qc = useQueryClient();
  const [value, setValue] = useState(mode === 'hold' ? (s.hold?.until ?? '') : today());
  const hold = mode === 'hold';
  // Ending: what is still planned after the last day, so it can be cleared in the same step.
  const preview = useQuery({
    queryKey: ['service-end-preview', c.id, s.id, value],
    queryFn: () => api<ServiceEndPreview>(`/clients/${c.id}/services/${s.id}/end-preview`, { method: 'POST', body: { endedOn: value } }),
    enabled: !hold && !!value,
    staleTime: 0,
    gcTime: 0,
  });
  const p = preview.data;
  const planned = p ? p.standing + p.drafts + p.booked : 0;
  const save = useMutation({
    mutationFn: async (deleteThem: boolean) => {
      if (hold) return { next: await api<ClientDetail>(`/clients/${c.id}/services/${s.id}/hold`, { method: 'PUT', body: { until: value || null } }), failed: 0, deleted: 0 };
      const next = await api<ClientDetail>(`/clients/${c.id}/services/${s.id}/end`, { method: 'PUT', body: { endedOn: value, cleanup: deleteThem && !!p?.canPlan } });
      // Booked sessions are in Clockify: they go through the normal delete, which audits each one.
      if (deleteThem && p?.bookedIds.length) {
        const res = await api<AppointmentBulkDeleteResult>('/appointments/bulk-delete', { method: 'POST', body: { ids: p.bookedIds } });
        return { next, failed: res.failed, deleted: res.deleted };
      }
      return { next, failed: 0, deleted: 0 };
    },
    onSuccess: ({ next, failed, deleted }, deleteThem) => {
      onSaved(next, hold ? 'Service paused' : 'Service ended');
      if (deleteThem) void qc.invalidateQueries();
      if (failed) toast.error(`${plural(failed, 'booked session', 'booked sessions')} couldn’t be deleted. Delete ${failed === 1 ? 'it' : 'them'} from the calendar.`);
      else if (deleted) toast.success(`${plural(deleted, 'booked session', 'booked sessions')} deleted`);
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const waiting = !hold && (preview.isLoading || preview.isError);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{hold ? `Pause ${s.name}` : `End ${s.name}`}</DialogTitle>
          <DialogDescription>
            {hold
              ? 'Their other services carry on. New drafts leave this service out until you resume it. A reminder is raised a week before the return date so you can confirm with the family.'
              : 'Their other services carry on. Sessions after this day are no longer made. It stays listed as “Ended on” so the history is kept.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={id}>{hold ? 'Expected back on (optional)' : 'Last day of this service'}</Label>
          <Input id={id} type="date" min={hold ? today() : undefined} value={value} onChange={(e) => setValue(e.target.value)} className="w-44" />
        </div>
        {!hold && preview.isError && <p className="text-sm text-destructive">Couldn’t check what is still planned. Try again.</p>}
        {!hold && p && planned > 0 && (
          <div role="alert" className="space-y-1.5 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-warning">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              Sessions are still planned after {day(value)}
            </p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {p.booked > 0 && <li>{plural(p.booked, 'booked session', 'booked sessions')} that haven’t happened yet</li>}
              {p.drafts > 0 && <li>{plural(p.drafts, 'session', 'sessions')} in drafts that aren’t published</li>}
              {p.standing > 0 && <li>{plural(p.standing, 'standing session', 'standing sessions')} that carry on (they’ll be ended on {day(value)})</li>}
            </ul>
            <p>Can these be deleted?</p>
            {p.booked > 0 && !p.canDeleteBooked && <p className="text-xs text-muted-foreground">You can’t delete booked sessions. Ask someone who can, or delete them from the calendar.</p>}
            {(p.drafts > 0 || p.standing > 0) && !p.canPlan && <p className="text-xs text-muted-foreground">Drafts and standing sessions need schedule access.</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {!hold && p && planned > 0 && (p.canPlan || p.canDeleteBooked) ? (
            <>
              <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate(false)}>
                End, keep them
              </Button>
              <Button variant="destructive" disabled={save.isPending} onClick={() => save.mutate(true)}>
                {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                End and delete them
              </Button>
            </>
          ) : (
            <Button disabled={save.isPending || waiting || (!hold && !value)} onClick={() => save.mutate(false)}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {hold ? (s.hold ? 'Save' : 'Pause') : 'End service'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
