import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { isWarningNote, type AppointmentBulkResult, type ClientDetail, type ResumePreview, type ResumeSession, type ResumeSessionsResult, type ServicePause } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CLIENTS_HELP } from '@/components/clients-help';
import { HelpTarget } from '@/components/help/help-target';
import { agreedScheduleKey } from '@/components/schedule/agreed-schedule';
import { draftWarningText } from '@/components/schedule/draft-week';
import { api } from '@/lib/api';
import { formatDate, formatTimeRange } from '@/lib/format';

const day = (d: string) => formatDate(`${d}T12:00:00`);
const plural = (n: number) => `${n} session${n === 1 ? '' : 's'}`;
export const today = () => new Date().toLocaleDateString('en-CA');
export const addDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** After a hold or end: show the new client and refresh what depends on it. */
export function useSaved(clientId: string) {
  const qc = useQueryClient();
  return (next: ClientDetail, message: string) => {
    qc.setQueryData(['clients', 'detail', next.id], next);
    void qc.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
    void qc.invalidateQueries({ queryKey: agreedScheduleKey(clientId) });
    void qc.invalidateQueries({ queryKey: ['notifications'] });
    toast.success(message);
  };
}

interface Resume {
  on: string;
  /** The sessions to bring back with it, and the status cancelled ones get. */
  bring?: { sessions: ResumeSession[]; status: string | null };
}

/** The first day back of a pause, then the sessions to bring back. The day it starts takes the pause off: it never happened. */
function useResume(clientId: string, serviceId: string, pause: ServicePause, onDone?: () => void) {
  const saved = useSaved(clientId);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ on, bring }: Resume) => {
      const one = `/clients/${clientId}/services/${serviceId}/pauses/${pause.id}`;
      const next = await api<ClientDetail>(`${one}/resume`, { method: 'POST', body: { on } });
      // It's resumed from here: whatever fails next is said, not thrown.
      let back = 0;
      let drafted = 0;
      let failed = 0;
      const make = (bring?.sessions ?? []).filter((s) => s.how === 'make');
      const restore = (bring?.sessions ?? []).filter((s) => s.how === 'restore');
      if (make.length) {
        try {
          const r = await api<ResumeSessionsResult>(`${one}/sessions`, { method: 'POST', body: { sessions: make.map((s) => ({ standingSessionId: s.standingSessionId!, date: s.date })) } });
          back += r.created;
          drafted += r.drafted;
          failed += make.length - r.created - r.drafted;
        } catch {
          failed += make.length;
        }
      }
      if (restore.length && bring?.status) {
        try {
          const r = await api<AppointmentBulkResult>('/appointments/bulk-update', { method: 'POST', body: { ids: restore.map((s) => s.entryId!), changes: { status: bring.status } } });
          back += r.updated + r.unchanged;
          failed += r.failed;
        } catch {
          failed += restore.length;
        }
      }
      return { next, back, drafted, failed };
    },
    onSuccess: ({ next, back, drafted, failed }, { on, bring }) => {
      saved(next, on === pause.from ? 'Pause removed' : on > today() ? `Back on ${day(on)}` : 'Service resumed');
      if (bring?.sessions.length) void qc.invalidateQueries();
      if (back) toast.success(`${plural(back)} back on the schedule`);
      if (drafted) toast.success(`${plural(drafted)} added to the draft`);
      if (failed) toast.error(`${plural(failed)} couldn’t be brought back. Check the client’s Schedule tab and book ${failed === 1 ? 'it' : 'them'} from the calendar.`);
      onDone?.();
    },
    onError: (err) => toast.error(err.message),
  });
}

const issuesOf = (s: ResumeSession) => s.warnings.filter((w) => !isWarningNote(w)).map(draftWarningText);

/** Resume a paused service: the first day back, confirmed with the family, and the sessions to bring back. Shared with the notification's button. */
export function ResumeDialog({ clientId, service, pause, remove = false, onClose }: { clientId: string; service: { id: string; name: string }; pause: ServicePause; /** The pause isn't happening after all: its first day is the day back. */ remove?: boolean; onClose: () => void }) {
  const id = useId();
  const planned = pause.resumedOn ?? pause.until;
  const earliest = pause.from > today() ? addDay(pause.from) : today();
  const [on, setOn] = useState(remove ? pause.from : planned && planned > earliest ? planned : earliest);
  // Only what somebody changed: the rest follows the default below.
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const resume = useResume(clientId, service.id, pause, onClose);
  const badDate = !on || on < pause.from;
  const preview = useQuery({
    queryKey: ['resume-preview', clientId, service.id, pause.id, on],
    queryFn: () => api<ResumePreview>(`/clients/${clientId}/services/${service.id}/pauses/${pause.id}/resume-preview`, { method: 'POST', body: { on } }),
    enabled: !badDate && !resume.isPending && !resume.isSuccess,
    staleTime: 0,
    gcTime: 0,
  });
  const p = preview.data;
  const can = (s: ResumeSession) => !!p && !s.blocked && (s.how === 'make' ? p.canMake : p.canRestore);
  const ticked = (s: ResumeSession) => can(s) && (picked.get(s.key) ?? (s.because === 'pause' && !issuesOf(s).length));
  const list = p?.sessions ?? [];
  const chosen = list.filter(ticked);
  const able = list.filter(can);
  const all = able.length > 0 && chosen.length === able.length;
  return (
    <Dialog open onOpenChange={(open) => !open && !resume.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{remove ? `Remove the pause of ${service.name}` : `Resume ${service.name}`}</DialogTitle>
          <DialogDescription>
            {remove
              ? `The pause from ${day(pause.from)} isn’t happening after all, so it’s taken off and isn’t kept in the history.`
              : `Paused from ${day(pause.from)}. Confirm with the family first. Sessions can be booked again from this day, and the pause stays in the history.`}
          </DialogDescription>
        </DialogHeader>
        {!remove && <div className="space-y-1.5">
          <Label htmlFor={id}>First day back</Label>
          <Input id={id} type="date" min={pause.from} value={on} disabled={resume.isPending} onChange={(e) => setOn(e.target.value)} className="w-44" />
          {on === pause.from && <p className="text-xs text-muted-foreground">That’s the day the pause starts, so the pause is removed.</p>}
        </div>}
        {!badDate && preview.isLoading && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Looking for missing sessions…
          </p>
        )}
        {preview.isError && (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t look for missing sessions.{' '}
            <button type="button" className="underline" onClick={() => void preview.refetch()}>
              Try again
            </button>
            , or resume without them.
          </p>
        )}
        {p && !list.length && (
          <p className="text-sm text-muted-foreground">
            {p.through ? `No recurring session is missing up to ${day(p.through)}, the last week with a schedule.` : 'No week from this day on has a schedule yet.'} Later weeks get theirs when they’re made.
          </p>
        )}
        {p && list.length > 0 && (
          <fieldset className="min-w-0 space-y-2" disabled={resume.isPending}>
            <legend className="flex w-full items-center justify-between gap-2 text-sm font-medium">
              <HelpTarget help={CLIENTS_HELP.resumeSessions}>Bring these sessions back?</HelpTarget>
              {able.length > 1 && (
                <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setPicked(new Map(able.map((s) => [s.key, !all])))}>
                  {all ? 'Clear all' : 'Select all'}
                </Button>
              )}
            </legend>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
              {list.map((s) => {
                const issues = issuesOf(s);
                return (
                  <li key={s.key}>
                    <label className="flex items-start gap-2.5 px-3 py-2 text-sm has-disabled:text-muted-foreground">
                      <Checkbox className="mt-0.5" checked={ticked(s)} disabled={!can(s) || resume.isPending} onCheckedChange={(v) => setPicked(new Map(picked).set(s.key, v === true))} />
                      <span className="min-w-0 flex-1">
                        <span className="block tabular-nums">
                          {day(s.date)} · {formatTimeRange(s.startAt, s.endAt)}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {[s.staffName, s.location, s.how === 'restore' ? 'cancelled now' : s.toDraft ? 'goes in the draft' : null].filter(Boolean).join(' · ')}
                        </span>
                        {s.because === 'unsure' && <span className="block text-xs text-amber-800 dark:text-warning">{s.how === 'restore' ? 'Cancelled' : 'Removed'} during the pause, maybe for another reason</span>}
                        {issues.map((text) => (
                          <span key={text} className="block text-xs text-amber-800 dark:text-warning">
                            {text}
                          </span>
                        ))}
                        {s.blocked && <span className="block text-xs text-destructive">Can’t be booked as it is</span>}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {p.through && <p className="text-xs text-muted-foreground">Up to {day(p.through)}, the last week with a schedule. Later weeks get theirs when they’re made.</p>}
            {list.some((s) => s.how === 'make') && !p.canMake && <p className="text-xs text-muted-foreground">Making sessions needs the rights to plan and publish schedules. Ask someone who has them.</p>}
            {list.some((s) => s.how === 'restore') && !p.canRestore && <p className="text-xs text-muted-foreground">Cancelled sessions can’t be put back from here. Change their status from the calendar, or ask someone who can.</p>}
          </fieldset>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={resume.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={badDate || preview.isLoading || resume.isPending} onClick={() => resume.mutate({ on, bring: p && { sessions: chosen, status: p.restoreStatus } })}>
            {resume.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {remove ? 'Remove pause' : on > today() ? 'Save' : 'Resume'}
            {chosen.length > 0 && ` and bring back ${chosen.length}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
