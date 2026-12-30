import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { showCancellations } from '@/components/free-cancellation';
import type { AppointmentBulkResult, CancellationResult, ClientOffPlan, ClientOffSession, ClientTimeOff, StatusPreviewResponse } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';
import { useClinicSettings } from '@/lib/clinic-settings';
import { formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';

/**
 * Adding, changing or removing a client's time off: first lists the sessions booked then and asks what
 * to do, then saves it and cancels (or puts back) the ticked ones. Ones with enough notice start
 * ticked; late ones may cost the family a fee, so a person ticks those. With nothing booked, it saves.
 */

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface ClientOffChange {
  timeOffId?: string;
  /** The days as they'll be; null: it's removed. */
  to: Pick<ClientTimeOff, 'startsOn' | 'endsOn' | 'start' | 'end'> | null;
  /** The button that does it, e.g. "Add time off". */
  verb: string;
  /** Saves the time off itself. Rejects when it can't. */
  save: () => Promise<unknown>;
}

export function useClientOffChange(clientId: string) {
  const canEdit = useCan('appointments.edit');
  const [ask, setAsk] = useState<{ change: ClientOffChange; plan: ClientOffPlan } | null>(null);
  const look = ({ timeOffId, to }: ClientOffChange) => api<ClientOffPlan>(`/clients/${clientId}/time-off/preview`, { method: 'POST', body: { ...(timeOffId ? { timeOffId } : {}), to } });
  const check = useMutation({
    mutationFn: async (change: ClientOffChange) => {
      const plan = await look(change);
      if (plan.onTime.length || plan.late.length || plan.restore.length) return setAsk({ change, plan });
      await change.save();
    },
    onError: (err) => toast.error(err.message),
  });
  return {
    start: (change: ClientOffChange) => check.mutate(change),
    checking: check.isPending,
    asking: !!ask,
    dialog: ask && <ClientOffDialog {...ask} canEdit={canEdit} again={() => look(ask.change)} onClose={() => setAsk(null)} />,
  };
}

function ClientOffDialog({ change, plan, canEdit, again, onClose }: { change: ClientOffChange; plan: ClientOffPlan; canEdit: boolean; again: () => Promise<ClientOffPlan>; onClose: () => void }) {
  const queryClient = useQueryClient();
  const keeps = useClinicSettings().data?.markClientAwaySessions;
  const [cancel, setCancel] = useState(() => new Set(canEdit ? plan.onTime.map((s) => s.id) : []));
  const [restore, setRestore] = useState(() => new Set(canEdit ? plan.restore.map((s) => s.id) : []));
  // With the cancellation policy on, what the late ones cost. Asked only once one is ticked.
  const lateIds = plan.late.filter((s) => cancel.has(s.id)).map((s) => s.id);
  const cost = useMutation({ mutationFn: (ids: string[]) => api<StatusPreviewResponse>('/appointments/status-preview', { method: 'POST', body: { ids, status: plan.statuses.late } }) });
  const pickLate = (next: Set<string>) => {
    setCancel(next);
    const ids = plan.late.filter((s) => next.has(s.id)).map((s) => s.id);
    if (ids.length) cost.mutate(ids);
  };
  const outcomes = lateIds.length && cost.data?.enabled ? cost.data.sessions.map((s) => s.outcome) : [];
  const fees = outcomes.filter((o) => o === 'fee').length;
  const free = outcomes.filter((o) => o === 'free').length;

  const save = useMutation({
    mutationFn: async () => {
      // Time passed since the list was made: a session may be late by now, or gone.
      const fresh = cancel.size || restore.size ? await again() : plan;
      const isLate = new Set(plan.late.map((s) => s.id));
      const nowLate = fresh.late.filter((s) => cancel.has(s.id) && !isLate.has(s.id)).length;
      await change.save();
      const out = { cancelled: 0, restored: 0, failed: 0, nowLate, cancellations: [] as CancellationResult[] };
      const set = async (sessions: ClientOffSession[], status: string) => {
        if (!sessions.length) return 0;
        const r = await api<AppointmentBulkResult>('/appointments/bulk-update', { method: 'POST', body: { ids: sessions.map((s) => s.id), changes: { status } } });
        out.failed += r.failed;
        out.cancellations.push(...(r.cancellations ?? []));
        return r.updated;
      };
      out.cancelled += await set(fresh.onTime.filter((s) => cancel.has(s.id)), plan.statuses.onTime);
      // One that became late while this was open wasn't ticked as late: it's left for a person.
      out.cancelled += await set(fresh.late.filter((s) => cancel.has(s.id) && isLate.has(s.id)), plan.statuses.late);
      out.restored = await set(fresh.restore.filter((s) => restore.has(s.id)), plan.statuses.normal);
      return out;
    },
    onSuccess: (r) => {
      if (r.cancelled) toast.success(`${plural(r.cancelled, 'session')} cancelled for the client`);
      if (r.restored) toast.success(`${plural(r.restored, 'session')} back to normal`);
      if (r.nowLate) toast.warning(`${plural(r.nowLate, 'session')} left as booked: ${r.nowLate === 1 ? 'it’s' : 'they’re'} within ${plan.noticeHours} hours now. Decide in the calendar.`, { duration: 10_000 });
      if (r.failed) toast.error(`${plural(r.failed, 'session')} couldn’t be changed. Do ${r.failed === 1 ? 'it' : 'them'} from the calendar.`, { duration: 10_000 });
      showCancellations(r.cancellations, (id) => plan.late.find((s) => s.id === id)?.serviceName);
      onClose();
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => void queryClient.invalidateQueries(),
  });
  const booked = plan.onTime.length + plan.late.length;
  const doing = [cancel.size && `cancel ${cancel.size}`, restore.size && `put ${restore.size} back`].filter(Boolean).join(' and ');

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{booked ? `${plural(booked, 'session')} booked while they’re away` : `${plural(plan.restore.length, 'session')} cancelled for this time off`}</DialogTitle>
          <DialogDescription>
            {booked ? 'Tick the ones to cancel for the client. They stay on the calendar, shown as cancelled.' : 'The client won’t be away then any more. Tick the ones that go ahead after all.'} Nothing is saved until you confirm.
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          {plan.onTime.length > 0 && (
            <List title={`With ${plan.noticeHours} hours’ notice or more`} help={SCHEDULE_HELP.clientOffOnTime} sessions={plan.onTime} picked={canEdit ? cancel : undefined} onPick={setCancel}>
              Saved as “{plan.statuses.onTime}”.
            </List>
          )}
          {plan.late.length > 0 && (
            <List title={`Within ${plan.noticeHours} hours`} help={SCHEDULE_HELP.clientOffLate} sessions={plan.late} picked={canEdit ? cancel : undefined} onPick={pickLate}>
              A late cancellation: ticked ones are saved as “{plan.statuses.late}”.
              {(fees > 0 || free > 0) && (
                <span className="font-medium text-foreground"> Under the cancellation policy {[fees && `${fees} will be billed a fee`, free && `${free} covered as free`].filter(Boolean).join(', ')}.</span>
              )}
            </List>
          )}
          {plan.restore.length > 0 && <List title="Put back to normal" help={SCHEDULE_HELP.clientOffRestore} sessions={plan.restore} picked={canEdit ? restore : undefined} onPick={setRestore} />}
          {!canEdit && <p className="text-sm text-muted-foreground">You can’t change booked sessions. Save the time off, and ask someone who can.</p>}
          {plan.drafts > 0 && (
            <p className="text-sm text-muted-foreground">
              {plural(plan.drafts, 'session')} in a draft week {plan.drafts === 1 ? 'isn’t' : 'aren’t'} in Clockify yet. {keeps ? 'Publishing the week saves them as cancelled when there’s enough notice.' : 'Remove them there if they aren’t going ahead.'}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Back
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {change.verb}
            {doing && ` and ${doing}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function List({ title, help, sessions, picked, onPick, children }: { title: string; help: HelpEntry; sessions: ClientOffSession[]; /** Left out: a plain list. */ picked?: Set<string>; onPick: (next: Set<string>) => void; children?: ReactNode }) {
  const set = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    onPick(next);
  };
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">
        <HelpTarget help={help}>{title}</HelpTarget>
      </h3>
      {children && <p className="text-xs text-muted-foreground">{children}</p>}
      <ul className="divide-y rounded-md border">
        {sessions.map((s) => {
          const row = (
            <span className="min-w-0 flex-1">
              <span className="block tabular-nums">
                {dayFmt.format(new Date(s.startAt))}, {formatTimeRange(s.startAt, s.endAt)}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{[s.serviceName, s.staffName].filter(Boolean).join(' · ')}</span>
            </span>
          );
          return (
            <li key={s.id}>
              {picked ? (
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-muted/50">
                  <Checkbox className="mt-0.5" checked={picked.has(s.id)} onCheckedChange={(v) => set(s.id, v === true)} />
                  {row}
                </label>
              ) : (
                <div className="px-3 py-2 text-sm">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
