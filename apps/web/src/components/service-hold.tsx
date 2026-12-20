import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Loader2, PauseCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { ClientDetail, LinkedService } from '@vitalhis/shared';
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
  const [value, setValue] = useState(mode === 'hold' ? (s.hold?.until ?? '') : today());
  const hold = mode === 'hold';
  const save = useMutation({
    mutationFn: () =>
      hold
        ? api<ClientDetail>(`/clients/${c.id}/services/${s.id}/hold`, { method: 'PUT', body: { until: value || null } })
        : api<ClientDetail>(`/clients/${c.id}/services/${s.id}/end`, { method: 'PUT', body: { endedOn: value } }),
    onSuccess: (next) => {
      onSaved(next, hold ? 'Service paused' : 'Service ended');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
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
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending || (!hold && !value)} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {hold ? (s.hold ? 'Save' : 'Pause') : 'End service'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
