import { useId, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarPlus, CircleCheck, Loader2, Plus, Sparkles, Trash2, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import {
  PROPOSAL_CHECK_WEEKS,
  PROPOSAL_STATUS_LABELS,
  proposalGoalText,
  proposalSessionInputSchema,
  type AgreedSchedule,
  type ClientProposalResponse,
  type ProposalSession,
  type ScheduleProposal,
  type SlotFinderResult,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { PROPOSAL_HELP } from '@/components/schedule-proposals/help';
import { WEEKDAY_NAMES } from '@/components/schedule/client-availability';
import { agreedScheduleKey } from '@/components/schedule/agreed-schedule';
import { problemText } from '@/pages/slot-finder';
import { api } from '@/lib/api';
import { formatHm } from '@/lib/locations';
import { cn } from '@/lib/utils';

/**
 * Schedule Proposals step 11b, on the client profile: start a proposal, Recommend schedule, and
 * adjust its sessions on a week grid, each one re-checked like the Slot Finder. Needs schedule.plan.
 */

export const proposalKey = (clientId: string) => ['proposal', clientId] as const;
const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOUR_PX = 52;
const TIMES = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
const NONE = '__none__';
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(`${iso}T00:00:00`));

/** Everything in the way for a session, as text. */
export function sessionIssues(s: ProposalSession): string[] {
  return [
    ...(s.staffId ? [] : ['No therapist yet']),
    ...s.problems.map((p) => problemText(p, PROPOSAL_CHECK_WEEKS)),
    ...(s.outsideAvailability ? ['Outside when the client can come'] : []),
    ...(s.clientAway ? ['Client away then'] : []),
    ...(s.clash.client ? ['Overlaps another session in this schedule'] : []),
    ...(s.clash.staff ? ['Therapist has another session in this schedule then'] : []),
  ];
}

export function ProposalTab({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: proposalKey(clientId), queryFn: () => api<ClientProposalResponse>(`/clients/${clientId}/proposal`) });
  const agreed = useQuery({ queryKey: agreedScheduleKey(clientId), queryFn: () => api<AgreedSchedule>(`/clients/${clientId}/agreed-schedule`) });
  const set = (r: ClientProposalResponse) => queryClient.setQueryData(proposalKey(clientId), r);
  const start = useMutation({
    mutationFn: () => api<ClientProposalResponse>(`/clients/${clientId}/proposal`, { method: 'POST', body: {} }),
    onSuccess: (r) => {
      set(r);
      toast.success('Proposal started');
    },
    onError: (err) => toast.error(err.message),
  });

  if (query.isPending) {
    return (
      <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading the proposal">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  const proposal = query.data.proposal;

  return (
    <div className="space-y-4 p-4">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <HelpTarget help={PROPOSAL_HELP.proposal}>Schedule proposal</HelpTarget>
      </h2>
      {!proposal ? (
        <EmptyState
          icon={<CalendarPlus />}
          title="No proposal yet"
          action={
            <Button onClick={() => start.mutate()} disabled={start.isPending}>
              {start.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
              Start a proposal
            </Button>
          }
        >
          Build a weekly schedule to offer the family, from their goals and the times they can come.
        </EmptyState>
      ) : (
        <ProposalBody proposal={proposal} agreed={agreed.data} onChange={set} />
      )}
    </div>
  );
}

function ProposalBody({ proposal, agreed, onChange }: { proposal: ScheduleProposal; agreed: AgreedSchedule | undefined; onChange: (r: ClientProposalResponse) => void }) {
  const [editing, setEditing] = useState<{ session: ProposalSession | null } | null>(null);
  const draftingNow = proposal.version.status === 'drafting';
  const recommend = useMutation({
    mutationFn: () => api<ClientProposalResponse>(`/proposals/${proposal.id}/recommend`, { method: 'POST' }),
    onSuccess: (r) => {
      onChange(r);
      const n = r.proposal?.sessions.length ?? 0;
      toast.success(n ? `Recommended ${n} ${n === 1 ? 'session' : 'sessions'}` : 'Nothing could be placed');
    },
    onError: (err) => toast.error(err.message),
  });
  const issues = proposal.sessions.filter((s) => sessionIssues(s).length).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <HelpTarget help={PROPOSAL_HELP.version}>
            Version {proposal.version.number} · checked over the {PROPOSAL_CHECK_WEEKS} weeks from {dateText(proposal.version.weekOf)}
          </HelpTarget>
          <Badge variant="secondary">{PROPOSAL_STATUS_LABELS[proposal.version.status]}</Badge>
        </p>
        {draftingNow && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditing({ session: null })}>
              <Plus aria-hidden="true" />
              Add session
            </Button>
            <Button
              size="sm"
              disabled={recommend.isPending || !proposal.hasAvailability}
              onClick={() =>
                (!proposal.sessions.length || window.confirm(`Replace the ${proposal.sessions.length} sessions shown with a new recommendation?`)) && recommend.mutate()
              }
            >
              {recommend.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
              Recommend schedule
            </Button>
            <HelpTarget help={PROPOSAL_HELP.recommend}>{null}</HelpTarget>
          </div>
        )}
      </div>
      {!proposal.hasAvailability && (
        <p className="rounded-md border border-warning/40 px-3 py-2 text-sm" role="status">
          Add when the client can come on the Agreed schedule tab first: Recommend places sessions only inside those times.
        </p>
      )}

      <section aria-label="Goals" className="space-y-2">
        <h3 className="text-sm font-medium">
          <HelpTarget help={PROPOSAL_HELP.goals}>Goals</HelpTarget>
        </h3>
        {proposal.goals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No weekly goals that week. Add them on the Agreed schedule tab.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {proposal.goals.map((g) => (
              <li key={g.serviceId} className={cn('rounded-md border px-3 py-1.5 text-sm', !g.met && 'border-warning/50')}>
                <span className="flex items-center gap-1.5">
                  {g.met ? <CircleCheck className="size-4 text-success" aria-hidden="true" /> : <AlertTriangle className="size-4 text-warning" aria-hidden="true" />}
                  <span className="font-medium">{g.serviceName}</span>
                  <span className="tabular-nums">{proposalGoalText(g)}</span>
                </span>
                {g.note && <span className="mt-0.5 block text-xs text-muted-foreground">{g.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="The week" className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium">
            <HelpTarget help={PROPOSAL_HELP.week}>The week</HelpTarget>
          </h3>
          {issues > 0 && (
            <span className="text-xs text-destructive">
              {issues} {issues === 1 ? 'session needs' : 'sessions need'} a look
            </span>
          )}
        </div>
        <WeekGrid proposal={proposal} agreed={agreed} onOpen={(s) => setEditing({ session: s })} />
      </section>

      {editing && (
        <SessionDialog
          proposal={proposal}
          agreed={agreed}
          session={editing.session}
          readOnly={!draftingNow}
          onSaved={onChange}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function WeekGrid({ proposal, agreed, onOpen }: { proposal: ScheduleProposal; agreed: AgreedSchedule | undefined; onOpen: (s: ProposalSession) => void }) {
  const windows = agreed?.availability ?? [];
  const { days, from, to } = useMemo(() => {
    const used = new Set([...windows.map((w) => w.weekday), ...proposal.sessions.map((s) => s.weekday)]);
    const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => d <= 5 || used.has(d));
    // Fit the client's times and the sessions (a working day when there's nothing yet), with an hour around.
    const starts = [...windows.map((w) => toMin(w.start)), ...proposal.sessions.map((s) => toMin(s.start))];
    const ends = [...windows.map((w) => (w.end === '24:00' ? 1440 : toMin(w.end))), ...proposal.sessions.map((s) => toMin(s.end))];
    const from = starts.length ? Math.max(0, Math.floor(Math.min(...starts) / 60) * 60 - 60) : 9 * 60;
    const to = ends.length ? Math.min(1440, Math.ceil(Math.max(...ends) / 60) * 60 + 60) : 17 * 60;
    return { days, from, to };
  }, [windows, proposal.sessions]);
  const y = (m: number) => ((m - from) / 60) * HOUR_PX;
  const height = y(to);
  const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div className="border-b" />
        {days.map((d) => (
          <div key={d} className="border-b border-l px-2 py-1.5 text-center text-xs font-medium">
            {SHORT_DAYS[d - 1]} <span className="font-normal text-muted-foreground">{dateText(addDays(proposal.version.weekOf, d - 1))}</span>
          </div>
        ))}
        <div className="relative" style={{ height }}>
          {hours.slice(0, -1).map((m) => (
            <span key={m} className="absolute right-1.5 -translate-y-1/2 text-[10px] text-muted-foreground tabular-nums" style={{ top: y(m) || 6 }}>
              {formatHm(`${String(m / 60).padStart(2, '0')}:00`)}
            </span>
          ))}
        </div>
        {days.map((d) => {
          const mine = proposal.sessions.filter((s) => s.weekday === d);
          return (
            <div key={d} className="relative border-l" style={{ height }}>
              {hours.slice(1, -1).map((m) => (
                <div key={m} className="absolute inset-x-0 border-t border-dashed border-border/60" style={{ top: y(m) }} aria-hidden="true" />
              ))}
              {windows
                .filter((w) => w.weekday === d)
                .map((w) => (
                  <div
                    key={w.id}
                    className="absolute inset-x-0 bg-primary/8"
                    style={{ top: y(toMin(w.start)), height: y(w.end === '24:00' ? 1440 : toMin(w.end)) - y(toMin(w.start)) }}
                    aria-hidden="true"
                  />
                ))}
              {mine.map((s) => {
                // Side by side when sessions overlap.
                const lane = mine.filter((o) => toMin(o.start) < toMin(s.end) && toMin(s.start) < toMin(o.end));
                const i = lane.indexOf(s);
                const bad = sessionIssues(s);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onOpen(s)}
                    title={bad.join('\n') || undefined}
                    aria-label={`${WEEKDAY_NAMES[d - 1]} ${formatHm(s.start)} to ${formatHm(s.end)}, ${s.serviceName}, ${s.staffName ?? 'no therapist'}${bad.length ? `. ${bad.join('. ')}` : ''}`}
                    className={cn(
                      'absolute overflow-hidden rounded-md border bg-card px-1.5 py-1 text-left text-[11px] leading-tight shadow-xs transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      bad.length ? 'border-destructive/70' : 'border-primary/40',
                    )}
                    style={{ top: y(toMin(s.start)) + 1, height: y(toMin(s.end)) - y(toMin(s.start)) - 2, left: `calc(${(i / lane.length) * 100}% + 2px)`, width: `calc(${100 / lane.length}% - 4px)` }}
                  >
                    <span className="flex items-center justify-between gap-1 font-medium tabular-nums">
                      {formatHm(s.start)}–{formatHm(s.end)}
                      {bad.length > 0 && <AlertTriangle className="size-3 shrink-0 text-destructive" aria-hidden="true" />}
                    </span>
                    <span className="block truncate">{s.serviceName}</span>
                    <span className={cn('block truncate', s.staffName ? 'text-muted-foreground' : 'text-destructive')}>{s.staffName ?? 'No therapist'}</span>
                    {bad.length > 0 ? (
                      <span className="mt-0.5 flex items-center gap-1 text-destructive">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{bad[0]}</span>
                      </span>
                    ) : (
                      s.otherFits > 0 && (
                        <span className="block truncate text-muted-foreground">
                          {s.otherFits} other {s.otherFits === 1 ? 'fit' : 'fits'}
                        </span>
                      )
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SessionDialog({
  proposal,
  agreed,
  session,
  readOnly,
  onSaved,
  onClose,
}: {
  proposal: ScheduleProposal;
  agreed: AgreedSchedule | undefined;
  session: ProposalSession | null;
  readOnly: boolean;
  onSaved: (r: ClientProposalResponse) => void;
  onClose: () => void;
}) {
  const ids = useId();
  const services = agreed?.services ?? proposal.goals.map((g) => ({ id: g.serviceId, name: g.serviceName }));
  const firstGoal = proposal.goals.find((g) => !g.met) ?? proposal.goals[0];
  const [weekday, setWeekday] = useState(session?.weekday ?? 1);
  const [start, setStart] = useState(session?.start ?? '15:00');
  const [end, setEnd] = useState(session?.end ?? '16:00');
  const [serviceId, setServiceId] = useState(session?.serviceId ?? firstGoal?.serviceId ?? services[0]?.id ?? '');
  const [staffId, setStaffId] = useState<string>(session?.staffId ?? NONE);
  const [location, setLocation] = useState(session?.location ?? '');
  const [error, setError] = useState<string | null>(null);

  // Who could take it: the Slot Finder for this slot.
  const valid = !!serviceId && start < end;
  const finder = useQuery({
    queryKey: ['proposal-slot', proposal.id, weekday, start, end, serviceId, location],
    queryFn: () =>
      api<SlotFinderResult>('/slot-finder', {
        method: 'POST',
        body: { date: addDays(proposal.version.weekOf, weekday - 1), weeks: PROPOSAL_CHECK_WEEKS, start, end, serviceId, location: location.trim() || null, clientId: proposal.clientId },
      }),
    enabled: valid && !readOnly,
    staleTime: 30_000,
  });
  const fits = finder.data?.candidates.filter((c) => c.group === 'fits') ?? [];
  const almost = finder.data?.candidates.filter((c) => c.group === 'almost') ?? [];
  const current = session?.staffId && !fits.concat(almost).some((c) => c.staffId === session.staffId) ? session : null;

  const save = useMutation({
    mutationFn: (body: unknown) =>
      api<ClientProposalResponse>(session ? `/proposals/${proposal.id}/sessions/${session.id}` : `/proposals/${proposal.id}/sessions`, { method: session ? 'PUT' : 'POST', body }),
    onSuccess: (r) => {
      onSaved(r);
      toast.success(session ? 'Session changed' : 'Session added');
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api<ClientProposalResponse>(`/proposals/${proposal.id}/sessions/${session!.id}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      onSaved(r);
      toast.success('Session removed');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = proposalSessionInputSchema.safeParse({ weekday, start, end, serviceId, staffId: staffId === NONE ? null : staffId, location });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the session.');
      return;
    }
    setError(null);
    save.mutate(parsed.data);
  };
  const issues = session ? sessionIssues(session) : [];
  const busy = save.isPending || remove.isPending;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{session ? 'Change a session' : 'Add a session'}</DialogTitle>
            <DialogDescription>A weekly session in this proposal. It’s re-checked when you save.</DialogDescription>
          </DialogHeader>
          {issues.length > 0 && (
            <ul className="space-y-0.5 rounded-md border border-destructive/40 px-3 py-2 text-sm" role="status">
              {issues.map((t) => (
                <li key={t} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
                  {t}
                </li>
              ))}
            </ul>
          )}
          <fieldset disabled={readOnly} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-2">
                <Label htmlFor={`${ids}-day`}>Day</Label>
                <Select value={String(weekday)} onValueChange={(v) => setWeekday(Number(v))}>
                  <SelectTrigger id={`${ids}-day`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAY_NAMES.map((n, i) => (
                      <SelectItem key={n} value={String(i + 1)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-start`}>From</Label>
                <Select value={start} onValueChange={setStart}>
                  <SelectTrigger id={`${ids}-start`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {TIMES.map((v) => (
                      <SelectItem key={v} value={v}>
                        {formatHm(v)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor={`${ids}-end`}>To</Label>
                <Select value={end} onValueChange={setEnd}>
                  <SelectTrigger id={`${ids}-end`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="max-h-64">
                    {TIMES.slice(1).map((v) => (
                      <SelectItem key={v} value={v}>
                        {formatHm(v)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-service`}>Service</Label>
              <Select value={serviceId} onValueChange={setServiceId}>
                <SelectTrigger id={`${ids}-service`} className="w-full">
                  <SelectValue placeholder="Pick a service" />
                </SelectTrigger>
                <SelectContent>
                  {services.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <span className="flex items-center gap-2">
                <Label htmlFor={`${ids}-staff`}>Therapist</Label>
                <HelpTarget help={PROPOSAL_HELP.therapist}>{null}</HelpTarget>
                {finder.isFetching && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Checking who can take it" />}
              </span>
              <Select value={staffId} onValueChange={setStaffId}>
                <SelectTrigger id={`${ids}-staff`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>
                    <UserRound aria-hidden="true" />
                    No therapist yet
                  </SelectItem>
                  {current && (
                    <SelectItem value={current.staffId!}>{current.staffName}</SelectItem>
                  )}
                  {fits.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Fits</SelectLabel>
                      {fits.map((c) => (
                        <SelectItem key={c.staffId} value={c.staffId}>
                          {c.name}
                          {c.preferred && <span className="text-xs text-muted-foreground"> · preferred</span>}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {almost.length > 0 && (
                    <SelectGroup>
                      <SelectLabel>Almost fits</SelectLabel>
                      {almost.map((c) => (
                        <SelectItem key={c.staffId} value={c.staffId}>
                          {c.name}
                          <span className="text-xs text-muted-foreground"> · {c.problems[0] ? problemText(c.problems[0], PROPOSAL_CHECK_WEEKS) : ''}</span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
              {finder.isError && <p className="text-xs text-destructive">Couldn’t check who can take it: {finder.error.message}</p>}
              {finder.data && !fits.length && <p className="text-xs text-muted-foreground">No one is free with nothing in the way at this time.</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-location`}>Location (optional)</Label>
              <Input id={`${ids}-location`} value={location} maxLength={120} placeholder="e.g. Main Clinic" onChange={(e) => setLocation(e.target.value)} />
            </div>
          </fieldset>
          {(error ?? save.error?.message) && (
            <p className="text-sm text-destructive" role="alert">
              {error ?? save.error?.message}
            </p>
          )}
          <DialogFooter className="sm:justify-between">
            {session && !readOnly ? (
              <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => remove.mutate()}>
                {remove.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                Remove
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                {readOnly ? 'Close' : 'Cancel'}
              </Button>
              {!readOnly && (
                <Button type="submit" disabled={busy || !valid}>
                  {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                  {session ? 'Save' : 'Add session'}
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
