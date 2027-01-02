import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { cancelsSessions, type TimeOffPlanSession, type TimeOffSessionsPlan, type TimeOffSessionsQuery, type TimeOffSessionsResult } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { api } from '@/lib/api';
import { useClinicSettings } from '@/lib/clinic-settings';
import { formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { TIME_OFF_SESSIONS_HELP } from './help';
import { outcomeText } from './text';

/**
 * Saving, changing or removing a therapist's time off: first shows the sessions it touches and asks
 * what to do with them, then saves it and marks (or puts back) the ticked ones. The server checks
 * each one again. With nothing to ask, or no permission to edit sessions, it just saves.
 */

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface TimeOffChange {
  query: TimeOffSessionsQuery;
  /** The button that does it, e.g. "Approve". */
  verb: string;
  /** Saves the time off itself. Rejects when it can't (and says so). */
  save: () => Promise<unknown>;
  /** The time off is removed or not approved any more: sessions go back to normal. */
  removing?: boolean;
}

export function useTimeOffChange() {
  const canEdit = useCan('appointments.edit');
  const [ask, setAsk] = useState<{ change: TimeOffChange; plan: TimeOffSessionsPlan } | null>(null);
  const check = useMutation({
    mutationFn: async (change: TimeOffChange) => {
      const plan = canEdit ? await api<TimeOffSessionsPlan>('/time-off-sessions/preview', { method: 'POST', body: change.query }) : null;
      if (plan && (plan.mark.length || plan.restore.length)) return setAsk({ change, plan });
      await change.save().catch(() => undefined); // The caller says what went wrong.
    },
    onError: () => toast.error('Couldn’t check the sessions booked then, so nothing was saved. Try again.'),
  });
  return {
    start: (change: TimeOffChange) => check.mutate(change),
    checking: check.isPending,
    dialog: ask ? <TimeOffSessionsDialog change={ask.change} plan={ask.plan} onClose={() => setAsk(null)} /> : null,
  };
}

function TimeOffSessionsDialog({ change, plan, onClose }: { change: TimeOffChange; plan: TimeOffSessionsPlan; onClose: () => void }) {
  const queryClient = useQueryClient();
  const settings = useClinicSettings().data;
  const usual = cancelsSessions(change.query.to?.kind) ? settings?.nameRules.therapistCancelStatuses[0] : settings?.nameRules.therapistOffStatus;
  const statusName = plan.status ?? usual ?? 'Therapist time off';
  const [mark, setMark] = useState(() => new Set(plan.status ? plan.mark.map((s) => s.id) : []));
  // Somebody else has it: putting it back needs a second step, so not by default.
  const [restore, setRestore] = useState(() => new Set(plan.restore.filter((s) => s.timeOff?.state !== 'covered' && s.timeOff?.state !== 'moved').map((s) => s.id)));
  const save = useMutation({
    mutationFn: async () => {
      await change.save();
      if (!mark.size && !restore.size) return null;
      return api<TimeOffSessionsResult>('/time-off-sessions/apply', { method: 'POST', body: { staffId: change.query.staffId, mark: [...mark], restore: [...restore] } });
    },
    onSuccess: (r) => {
      if (r?.marked) toast.success(`${plural(r.marked, 'session')} marked as ${statusName}`);
      if (r?.restored) toast.success(`${plural(r.restored, 'session')} back to normal`);
      if (r?.failed) toast.error(`${plural(r.failed, 'session')} couldn’t be changed. ${r.errors.map((e) => e.message).join(' ')}`, { duration: 10_000 });
    },
    onError: (err) => toast.error(err.message),
    onSettled: () => {
      void queryClient.invalidateQueries();
      onClose();
    },
  });
  const doing = [mark.size && `mark ${mark.size}`, restore.size && `put ${restore.size} back`].filter(Boolean).join(' and ');
  const covered = plan.restore.some((s) => restore.has(s.id) && (s.timeOff?.state === 'covered' || s.timeOff?.state === 'moved'));

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{plan.mark.length ? `${plural(plan.mark.length, 'session')} booked during this time off` : `${plural(plan.restore.length, 'session')} marked as time off`}</DialogTitle>
          <DialogDescription>
            {plan.mark.length
              ? 'They stay on the calendar until you decide who covers each one. Nothing is saved until you confirm.'
              : 'The therapist won’t be away then any more. Nothing is saved until you confirm.'}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1">
          {plan.mark.length > 0 &&
            (plan.status ? (
              <List title={`Mark as “${statusName}”`} help={TIME_OFF_SESSIONS_HELP.affected} sessions={plan.mark} picked={mark} onPick={setMark} soonHours={settings?.statusBilling.noticeHours ?? 24} />
            ) : (
              <>
                <p role="alert" className="flex gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-warning" aria-hidden="true" />
                  <span>These can’t be marked yet: Clockify’s Session Status field has no option “{statusName}”. Add it there first, or save the time off now and sort the sessions out one by one.</span>
                </p>
                <List title="Booked then" help={TIME_OFF_SESSIONS_HELP.affected} sessions={plan.mark} soonHours={settings?.statusBilling.noticeHours ?? 24} />
              </>
            ))}
          {plan.restore.length > 0 && <List title="Put back to normal" help={TIME_OFF_SESSIONS_HELP.restore} sessions={plan.restore} picked={restore} onPick={setRestore} />}
          {covered && (
            <p role="status" className="flex gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-warning" aria-hidden="true" />
              You ticked a session that is covered or moved already. The other session stays booked: cancel it after this.
            </p>
          )}
          {plan.drafts > 0 && (
            <p className="text-sm text-muted-foreground">
              {plural(plan.drafts, 'session')} in a draft week {plan.drafts === 1 ? 'isn’t' : 'aren’t'} in Clockify yet.{' '}
              {settings?.markTimeOffSessions ? 'They’re marked when the week is published.' : 'Marking them on publishing is switched off in Settings.'}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} variant={change.removing ? 'destructive' : 'default'}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {change.verb}
            {doing && ` and ${doing}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function List({
  title,
  help,
  sessions,
  picked,
  onPick,
  soonHours,
}: {
  title: string;
  help: HelpEntry;
  sessions: TimeOffPlanSession[];
  /** Left out: a plain list. */
  picked?: Set<string>;
  onPick?: (next: Set<string>) => void;
  /** Call out sessions starting within this many hours. */
  soonHours?: number;
}) {
  const now = Date.now();
  const set = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    onPick!(next);
  };
  const note = (s: TimeOffPlanSession): ReactNode => {
    if (s.timeOff) return outcomeText(s.timeOff, s.startAt);
    const start = Date.parse(s.startAt);
    if (start < now) return 'Already happened';
    return soonHours && start < now + soonHours * 3_600_000 ? <span className="text-amber-800 dark:text-warning">Starts within {soonHours} hours</span> : null;
  };
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">
        <HelpTarget help={help}>{title}</HelpTarget>
      </h3>
      <ul className="divide-y rounded-md border">
        {sessions.map((s) => {
          const extra = note(s);
          const row = (
            <span className="min-w-0 flex-1">
              <span className="block tabular-nums">
                {dayFmt.format(new Date(s.startAt))}, {formatTimeRange(s.startAt, s.endAt)}
              </span>
              <span className="block truncate text-xs text-muted-foreground">{[s.clientName, s.serviceName].filter(Boolean).join(' · ')}</span>
              {extra && <span className="block text-xs text-muted-foreground">{extra}</span>}
            </span>
          );
          return (
            <li key={s.id}>
              {picked ? (
                <label className={cn('flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-muted/50')}>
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
