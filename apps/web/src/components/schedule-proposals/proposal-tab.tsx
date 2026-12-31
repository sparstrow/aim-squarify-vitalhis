import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarPlus,
  CircleCheck,
  Copy,
  History,
  Loader2,
  MessageSquareReply,
  Plus,
  Printer,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  UserRound,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PROPOSAL_REPLY_NOTE_MAX,
  PROPOSAL_STATUS_LABELS,
  PROPOSAL_SUMMARY_COLUMNS,
  PROPOSAL_SUMMARY_NOTE,
  PROPOSAL_SUMMARY_TITLE,
  isAssistantService,
  proposalGoalText,
  proposalSessionInputSchema,
  proposalSummaryHtml,
  proposalSummaryRows,
  proposalSummaryText,
  type AgreedSchedule,
  type ClientProposalResponse,
  type ProposalAccepted,
  type ProposalHeld,
  type ProposalProposeCheck,
  type ProposalSession,
  type ProposalSpot,
  type ProposalSpotCheck,
  type ScheduleProposal,
  type SlotFinderResult,
  DYAD_TEXT,
  SLOT_HARD_PROBLEMS,
  type RepeatWeeks,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Combobox } from '@/components/appointment-panel';
import { RepeatsSelect } from '@/components/schedule/repeats-field';
import { DaysToSort, daysText, TherapistPicker, type PickerSlot } from '@/components/therapist-picker/therapist-picker';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { PROPOSAL_HELP } from '@/components/schedule-proposals/help';
import { sameSpot, useWeekDrag, type Spot, type WeekDrag } from '@/components/schedule-proposals/week-drag';
import { WEEKDAY_NAMES } from '@/components/schedule/client-availability';
import { agreedScheduleKey } from '@/components/schedule/agreed-schedule';
import { problemText } from '@/components/slot-finder/problem-text';
import { EndTimeField, TimeField, offStep } from '@/components/time-field';
import { api } from '@/lib/api';
import { formatHm } from '@/lib/locations';
import { usePhone } from '@/lib/use-media';
import { usualOf } from '@/lib/usual-location';
import { useClinicSettings } from '@/lib/clinic-settings';
import { cn, copyRich } from '@/lib/utils';

/**
 * Schedule Proposals step 11b, on the client profile: start a proposal, Recommend schedule, and
 * adjust its sessions on a week grid, each one re-checked like the Slot Finder. Needs schedule.plan.
 */

export const proposalKey = (clientId: string) => ['proposal', clientId] as const;
const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOUR_PX = 52;
const NONE = '__none__';
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dateFmtShort = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});
const dateText = (iso: string) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(`${iso}T00:00:00`));

/** Weeks a schedule is checked over (clinic setting); 0 until it's loaded. */
const useCheckWeeks = () => useClinicSettings().data?.proposalCheckWeeks ?? 0;

/** A weekly session of theirs that starts after the weeks checked. */
const laterSession = (s: ProposalSession) => {
  const w = s.inTheWay.find((x) => x.kind === 'recurring');
  return w ? [`Therapist has another recurring session from ${dateText(w.date)}`] : [];
};
/** Free every week except single days. Null when there is nothing to sort out. */
export const sortText = (s: ProposalSession) => (s.weekly === 'sort' && s.sortDays.length ? `Except ${daysText(s.sortDays)}` : null);

/** The session as the therapist picker asks about it: every week from its first day on or after `from`. */
const weeklySlot = (proposal: ScheduleProposal, s: ProposalSession, weeks: number, from: string): PickerSlot => {
  const wd = new Date(`${from}T00:00:00Z`).getUTCDay() || 7;
  const first = addDays(from, (s.weekday - wd + 7) % 7);
  return { dates: Array.from({ length: Math.max(1, Math.ceil(weeks / s.everyWeeks)) }, (_, i) => addDays(first, 7 * s.everyWeeks * i)), start: s.start, end: s.end, clientId: proposal.clientId, serviceId: s.serviceId, location: s.location, weekly: true, everyWeeks: s.everyWeeks };
};

/** Everything in the way for a session, as text. */
export function sessionIssues(s: ProposalSession, checkWeeks: number): string[] {
  return [
    ...(s.cantDo ? ['The family can’t do this one'] : []),
    ...(s.staffId ? [] : ['No therapist yet']),
    // Only single days: said apart, as something to sort out.
    ...(s.weekly === 'sort' ? [] : s.problems.map((p) => problemText(p, checkWeeks))),
    ...(s.weekly === 'busy' && !s.problems.some((p) => p.kind === 'booked') ? laterSession(s) : []),
    ...(s.outsideAvailability ? ['Outside when the client can come'] : []),
    ...(s.clientAway ? ['Client away then'] : []),
    ...(s.clash.client ? ['Overlaps another session in this schedule'] : []),
    ...(s.clash.staff ? ['Therapist has another session in this schedule then'] : []),
  ];
}

/** For a proposal the family never got: it leaves the list, with no trace but the audit log. */
function DeleteProposal({ id, onDeleted, disabled }: { id: string; onDeleted: (r: ClientProposalResponse) => void; disabled?: boolean }) {
  const queryClient = useQueryClient();
  const del = useMutation({
    mutationFn: () => api<ClientProposalResponse>(`/proposals/${id}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      onDeleted(r);
      void queryClient.invalidateQueries({ queryKey: ['schedule-proposals'] });
      toast.success('Proposal deleted');
    },
    onError: (err) => toast.error(err.message),
  });
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-destructive"
      disabled={disabled || del.isPending}
      onClick={() => window.confirm('Delete this proposal? It was never marked as proposed, so it leaves the list. You can’t undo this.') && del.mutate()}
    >
      {del.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
      Delete
    </Button>
  );
}

/** Services in the schedule with no location yet: it's picked on the service, never here. */
const withoutLocation = (sessions: readonly ProposalSession[]) => [...new Set(sessions.filter((s) => s.needsLocation).map((s) => s.serviceName))];

function NoLocationNote({ services, onServices }: { services: string[]; onServices: () => void }) {
  if (!services.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-warning/50 px-3 py-2 text-sm" role="status">
      <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1">No location yet for {services.join(', ')}.</span>
      <Button type="button" variant="outline" size="sm" onClick={onServices}>
        Pick it on Goals and Services
      </Button>
    </div>
  );
}

export function ProposalTab({ clientId, onServices }: { clientId: string; /** Opens the client's Goals and Services. */ onServices: () => void }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: proposalKey(clientId),
    queryFn: () => api<ClientProposalResponse>(`/clients/${clientId}/proposal`),
  });
  const agreed = useQuery({
    queryKey: agreedScheduleKey(clientId),
    queryFn: () => api<AgreedSchedule>(`/clients/${clientId}/agreed-schedule`),
  });
  const set = (r: ClientProposalResponse) => queryClient.setQueryData(proposalKey(clientId), r);
  const start = useMutation({
    mutationFn: () =>
      api<ClientProposalResponse>(`/clients/${clientId}/proposal`, {
        method: 'POST',
        body: {},
      }),
    onSuccess: (r) => {
      set(r);
      toast.success('Proposal started');
    },
    onError: (err) => toast.error(err.message),
  });

  if (query.isPending) {
    return (
      <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading the proposal">
        <Skeleton className="h-8 w-64 max-w-full" />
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
      {!proposal && query.data.last?.status === 'accepted' ? (
        <AcceptedState last={query.data.last} onStart={() => start.mutate()} starting={start.isPending} />
      ) : !proposal ? (
        <EmptyState
          icon={<CalendarPlus />}
          title={query.data.last ? `Last proposal ${PROPOSAL_STATUS_LABELS[query.data.last.status].toLowerCase()}` : 'No proposal yet'}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={() => start.mutate()} disabled={start.isPending}>
                {start.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                Start a proposal
              </Button>
              {query.data.last?.canDelete && (
                <span className="flex items-center gap-1">
                  <DeleteProposal id={query.data.last.id} onDeleted={set} disabled={start.isPending} />
                  <HelpTarget help={PROPOSAL_HELP.remove}>{null}</HelpTarget>
                </span>
              )}
            </div>
          }
        >
          Build a weekly schedule to offer the family, from their goals and the times they can come.
        </EmptyState>
      ) : (
        <ProposalBody proposal={proposal} agreed={agreed.data} onChange={set} onServices={onServices} />
      )}
    </div>
  );
}

function ProposalBody({
  proposal,
  agreed,
  onChange,
  onServices,
}: {
  proposal: ScheduleProposal;
  agreed: AgreedSchedule | undefined;
  onChange: (r: ClientProposalResponse) => void;
  onServices: () => void;
}) {
  const checkWeeks = useCheckWeeks();
  const [editing, setEditing] = useState<{
    session: ProposalSession | null;
  } | null>(null);
  const draftingNow = proposal.version.status === 'drafting';
  const recommend = useMutation({
    mutationFn: () =>
      api<ClientProposalResponse>(`/proposals/${proposal.id}/recommend`, {
        method: 'POST',
      }),
    onSuccess: (r) => {
      onChange(r);
      const n = r.proposal?.sessions.length ?? 0;
      const days = r.proposal?.sessions.filter((s) => sortText(s)).length ?? 0;
      toast.success(n ? `Recommended ${n} ${n === 1 ? 'session' : 'sessions'}${days ? `, ${days} with a day to sort out` : ''}` : 'Nothing could be placed');
    },
    onError: (err) => toast.error(err.message),
  });
  const issues = proposal.sessions.filter((s) => sessionIssues(s, checkWeeks).length).length;
  const toSort = proposal.sessions.filter((s) => sortText(s));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <HelpTarget help={PROPOSAL_HELP.version}>
            Version {proposal.version.number} · checked over {checkWeeks === 1 ? 'the week' : `the ${checkWeeks} weeks`} from {dateText(proposal.version.weekOf)}
          </HelpTarget>
          <Badge variant="secondary">{PROPOSAL_STATUS_LABELS[proposal.version.status]}</Badge>
        </p>
        {draftingNow && (
          <div className="flex flex-wrap items-center gap-2 max-md:w-full">
            <Button variant="outline" size="sm" className="max-md:flex-1" onClick={() => setEditing({ session: null })}>
              <Plus aria-hidden="true" />
              Add session
            </Button>
            <Button
              size="sm"
              className="max-md:flex-1"
              disabled={recommend.isPending || !proposal.hasAvailability}
              onClick={() =>
                (!proposal.sessions.length || window.confirm(`Replace the ${proposal.sessions.length} sessions shown with a new recommendation?`)) &&
                recommend.mutate()
              }
            >
              {recommend.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
              Recommend schedule
            </Button>
            <HelpTarget help={PROPOSAL_HELP.recommend}>{null}</HelpTarget>
          </div>
        )}
      </div>
      <ProposalActions proposal={proposal} onChange={onChange} onServices={onServices} />
      <NoLocationNote services={withoutLocation(proposal.sessions)} onServices={onServices} />
      {!proposal.hasAvailability && (
        <p className="rounded-md border border-warning/40 px-3 py-2 text-sm" role="status">
          Add when the client can come on the Availability tab first: Recommend places sessions only inside those times.
        </p>
      )}

      <section aria-label="Goals" className="space-y-2">
        <h3 className="text-sm font-medium">
          <HelpTarget help={PROPOSAL_HELP.goals}>Goals</HelpTarget>
        </h3>
        {proposal.goals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No goals that week. Add them on the Goals and Services tab.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {proposal.goals.map((g) => (
              <li key={g.goalId} className={cn('max-w-full rounded-md border px-3 py-1.5 text-sm', !g.met && 'border-warning/50')}>
                <span className="flex items-center gap-1.5">
                  {g.met ? (
                    <CircleCheck className="size-4 text-success" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
                  )}
                  <span className="font-medium">{g.name}</span>
                  <span className="tabular-nums">{proposalGoalText(g)}</span>
                </span>
                {g.note && <span className="mt-0.5 block text-xs text-muted-foreground">{g.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="The week" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">
            <HelpTarget help={PROPOSAL_HELP.week}>The week</HelpTarget>
          </h3>
          {issues > 0 && (
            <span className="text-xs text-destructive">
              {issues} {issues === 1 ? 'session needs' : 'sessions need'} a look
            </span>
          )}
        </div>
        <WeekSchedule proposal={proposal} agreed={agreed} onOpen={(s) => setEditing({ session: s })} onChange={onChange} />
      </section>

      {toSort.length > 0 && (
        <section aria-label="Days to sort out" className="space-y-2">
          <h3 className="text-sm font-medium">
            <HelpTarget help={PROPOSAL_HELP.sortDays}>Days to sort out ({toSort.length})</HelpTarget>
          </h3>
          <ul className="divide-y rounded-lg border border-warning/50">
            {toSort.map((s) => (
              <li key={s.id} className="space-y-1 px-3 py-2.5">
                <p className="text-xs text-muted-foreground tabular-nums">
                  {WEEKDAY_NAMES[s.weekday - 1]} {formatHm(s.start)}–{formatHm(s.end)} · {s.serviceName}
                </p>
                <DaysToSort name={s.staffName!} days={s.sortDays} sessions={s.inTheWay} problems={s.problems} slot={weeklySlot(proposal, s, checkWeeks, proposal.version.weekOf)} notAgreed />
              </li>
            ))}
          </ul>
        </section>
      )}

      {proposal.history.length > 0 && <VersionHistory proposal={proposal} />}

      {editing && (
        <SessionDialog
          proposal={proposal}
          agreed={agreed}
          session={proposal.sessions.find((s) => s.id === editing.session?.id) ?? editing.session}
          readOnly={!draftingNow}
          onSaved={onChange}
          onServices={onServices}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function WeekSchedule({ proposal, agreed, onOpen, onChange }: { proposal: ScheduleProposal; agreed: AgreedSchedule | undefined; onOpen: (s: ProposalSession) => void; onChange: (r: ClientProposalResponse) => void }) {
  const phone = usePhone();
  return phone ? <WeekList proposal={proposal} agreed={agreed} onOpen={onOpen} /> : <WeekGrid proposal={proposal} agreed={agreed} onOpen={onOpen} onChange={onChange} />;
}

/** Phone view of the proposal week: days and sessions as a vertical list, with no sideways scroll. */
function WeekList({ proposal, agreed, onOpen }: { proposal: ScheduleProposal; agreed: AgreedSchedule | undefined; onOpen: (s: ProposalSession) => void }) {
  const checkWeeks = useCheckWeeks();
  const windows = agreed?.availability ?? [];
  const days = [1, 2, 3, 4, 5, 6, 7].filter(
    (d) => proposal.sessions.some((s) => s.weekday === d) || windows.some((w) => w.weekday === d),
  );
  if (!days.length) {
    return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No sessions in this proposal yet.</p>;
  }
  return (
    <div className="divide-y rounded-lg border">
      {days.map((d) => {
        const mine = proposal.sessions.filter((s) => s.weekday === d).sort((a, b) => toMin(a.start) - toMin(b.start));
        const dayWindows = windows.filter((w) => w.weekday === d).sort((a, b) => toMin(a.start) - toMin(b.start));
        return (
          <div key={d} className="p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <p className="text-xs font-semibold">
                {WEEKDAY_NAMES[d - 1]} <span className="font-normal text-muted-foreground">{dateText(addDays(proposal.version.weekOf, d - 1))}</span>
              </p>
              {dayWindows.length > 0 && (
                <p className="text-[11px] text-muted-foreground tabular-nums">
                  Available {dayWindows.map((w) => `${formatHm(w.start)}–${w.end === '24:00' ? 'end of day' : formatHm(w.end)}`).join(', ')}
                </p>
              )}
            </div>
            {mine.length === 0 ? (
              <p className="mt-1.5 text-xs text-muted-foreground">No sessions</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {mine.map((s) => {
                  const bad = sessionIssues(s, checkWeeks);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => onOpen(s)}
                        aria-label={`${WEEKDAY_NAMES[d - 1]} ${formatHm(s.start)} to ${formatHm(s.end)}, ${s.serviceName}, ${s.staffName ?? 'no therapist'}${s.everyWeeks === 2 ? ', every 2 weeks' : ''}${[...bad, sortText(s)].filter(Boolean).map((x) => `. ${x}`).join('')}`}
                        className={cn(
                          'w-full rounded-md border bg-card px-3 py-2 text-left text-sm transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          bad.length ? 'border-destructive/70' : sortText(s) ? 'border-warning' : 'border-primary/40',
                        )}
                      >
                        <span className="flex flex-wrap items-center justify-between gap-2 font-medium">
                          <span className="tabular-nums">
                            {formatHm(s.start)}–{formatHm(s.end)}
                          </span>
                          {s.everyWeeks === 2 && <Badge variant="secondary">Every 2 weeks</Badge>}
                          {s.dyad && <Badge variant="secondary">Dyad</Badge>}
                        </span>
                        <span className="mt-0.5 block">
                          {s.serviceName}{' '}
                          <span className={s.staffName ? 'text-muted-foreground' : 'text-destructive'}>
                            · {s.staffName ?? 'No therapist'}
                          </span>
                        </span>
                        {bad.length > 0 ? (
                          <span className="mt-1 space-y-0.5">
                            {bad.map((issue) => (
                              <span key={issue} className="flex items-start gap-1 text-xs text-destructive">
                                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                                <span>{issue}</span>
                              </span>
                            ))}
                          </span>
                        ) : sortText(s) ? (
                          <span className="mt-1 block text-xs text-warning">{sortText(s)}</span>
                        ) : (
                          s.otherFits > 0 && (
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {s.otherFits} other {s.otherFits === 1 ? 'fit' : 'fits'}
                            </span>
                          )
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const spotOf = (s: ProposalSession, spot: Spot): ProposalSpot => ({ weekday: spot.weekday, start: hm(spot.start), end: hm(spot.start + toMin(s.end) - toMin(s.start)) });
const spotText = (p: ProposalSpot) => `${WEEKDAY_NAMES[p.weekday - 1]} ${formatHm(p.start)}–${formatHm(p.end)}`;
/** What's in the way because of where it is: not that a therapist still has to be picked. */
const spotIssues = (s: ProposalSession, checkWeeks: number) => (s.staffId ? sessionIssues(s, checkWeeks) : sessionIssues({ ...s, staffId: s.id }, checkWeeks));

/** Checks a session at another spot with the server, and moves it there. */
function useMoveSession(proposal: ScheduleProposal, onChange: (r: ClientProposalResponse) => void) {
  const queryClient = useQueryClient();
  // What the other sessions are now is part of the answer.
  const others = proposal.sessions.map((s) => `${s.id}${s.weekday}${s.start}${s.end}${s.staffId}${s.serviceId}`).join();
  const check = (s: ProposalSession | undefined, spot: Spot | null) => {
    const at = s && spot ? spotOf(s, spot) : null;
    return {
      queryKey: ['proposal-spot', proposal.id, others, s?.id, at],
      queryFn: () => api<ProposalSpotCheck>(`/proposals/${proposal.id}/sessions/${s!.id}/check`, { method: 'POST', body: at }),
      staleTime: 30_000,
    };
  };
  const move = useMutation({
    mutationFn: ({ session: s, to }: { session: ProposalSession; to: ProposalSpot; back?: boolean }) =>
      api<ClientProposalResponse>(`/proposals/${proposal.id}/sessions/${s.id}`, {
        method: 'PUT',
        body: { ...to, everyWeeks: s.everyWeeks, serviceId: s.serviceId, staffId: s.staffId },
      }),
    onSuccess: (r, { session, to, back }) => {
      onChange(r);
      if (back) return void toast.success(`Back to ${spotText(to)}`);
      const was = { weekday: session.weekday, start: session.start, end: session.end };
      toast.success(`Moved to ${spotText(to)}`, { action: { label: 'Undo', onClick: () => move.mutate({ session, to: was, back: true }) } });
    },
    onError: (err) => toast.error(err.message),
  });
  return { check, move, ask: (s: ProposalSession, spot: Spot) => queryClient.fetchQuery(check(s, spot)) };
}

/** Beside the pointer while a session is dragged: where it would go, and what's in the way there. */
function DragChecks({ drag, result, failed, checkWeeks }: { drag: WeekDrag; result: ProposalSession | undefined; failed: boolean; checkWeeks: number }) {
  const issues = result ? spotIssues(result, checkWeeks) : [];
  const sort = result ? sortText(result) : null;
  const left = drag.x > window.innerWidth - 300;
  const above = drag.y > window.innerHeight - 200;
  return createPortal(
    <div
      role="status"
      className={cn('pointer-events-none fixed z-50 w-64 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md', issues.length ? 'border-destructive/60' : sort ? 'border-warning/60' : result && 'border-success/60')}
      style={{ ...(left ? { right: window.innerWidth - drag.x + 16 } : { left: drag.x + 16 }), ...(above ? { bottom: window.innerHeight - drag.y + 16 } : { top: drag.y + 16 }) }}
    >
      <p className="font-medium tabular-nums">{spotText(spotOf(drag.session, drag.spot))}</p>
      {failed ? (
        <p className="text-muted-foreground">Couldn’t check this time</p>
      ) : !result ? (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          Checking
        </p>
      ) : (
        <ul className="mt-0.5 space-y-0.5">
          {issues.map((t) => (
            <li key={t} className="flex items-start gap-1.5 text-destructive">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              {t}
            </li>
          ))}
          {sort && <li className="text-warning">{sort}</li>}
          {!issues.length && !sort && (
            <li className="flex items-center gap-1.5 text-success">
              <CircleCheck className="size-3" aria-hidden="true" />
              Nothing in the way
            </li>
          )}
        </ul>
      )}
    </div>,
    document.body,
  );
}

function WeekGrid({ proposal, agreed, onOpen, onChange }: { proposal: ScheduleProposal; agreed: AgreedSchedule | undefined; onOpen: (s: ProposalSession) => void; onChange: (r: ClientProposalResponse) => void }) {
  const checkWeeks = useCheckWeeks();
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

  const { check, move, ask } = useMoveSession(proposal, onChange);
  /** Let go somewhere else: being checked, or waiting for an answer about what's in the way. */
  const [dropped, setDropped] = useState<{ session: ProposalSession; spot: Spot; issues: string[] | null } | null>(null);
  const canDrag = proposal.version.status === 'drafting' && !dropped && !move.isPending;
  const save = (session: ProposalSession, spot: Spot) => move.mutate({ session, to: spotOf(session, spot) }, { onSettled: () => setDropped(null) });
  const drop = async (session: ProposalSession, spot: Spot) => {
    setDropped({ session, spot, issues: null });
    try {
      const { session: there } = await ask(session, spot);
      const issues = [...spotIssues(there, checkWeeks), sortText(there)].filter((x) => x !== null);
      if (issues.length) setDropped({ session, spot, issues });
      else save(session, spot);
    } catch (err) {
      setDropped(null);
      toast.error(`Not moved: ${(err as Error).message}`);
    }
  };
  const { drag, gridRef, onPointerDown, wasDragged } = useWeekDrag({ enabled: canDrag, from, to, hourPx: HOUR_PX, onDrop: (s, spot) => void drop(s, spot) });
  // Only a spot it's held over for a moment is asked about.
  const [asked, setAsked] = useState<Spot | null>(null);
  const over = drag?.spot ?? null;
  useEffect(() => {
    if (!over) return setAsked(null);
    const t = window.setTimeout(() => setAsked(over), 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over?.weekday, over?.start]);
  const spotCheck = useQuery({ ...check(drag?.session, asked), enabled: !!drag && !!asked && checkWeeks > 0, retry: false });
  const settled = !!over && !!asked && sameSpot(over, asked);
  const there = settled ? spotCheck.data?.session : undefined;
  const ghost = drag ?? dropped;
  const ghostBad = drag ? !!there && spotIssues(there, checkWeeks).length > 0 : !!dropped?.issues;

  return (
    <div className="overflow-x-auto rounded-lg border">
      <div
        ref={gridRef}
        className={cn('grid min-w-[640px]', drag && 'cursor-grabbing select-none')}
        style={{
          gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(0, 1fr))`,
        }}
      >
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
            <div key={d} data-day={d} className="relative border-l" style={{ height }}>
              {hours.slice(1, -1).map((m) => (
                <div key={m} className="absolute inset-x-0 border-t border-dashed border-border/60" style={{ top: y(m) }} aria-hidden="true" />
              ))}
              {windows
                .filter((w) => w.weekday === d)
                .map((w) => (
                  <div
                    key={w.id}
                    className="absolute inset-x-0 bg-primary/8"
                    style={{
                      top: y(toMin(w.start)),
                      height: y(w.end === '24:00' ? 1440 : toMin(w.end)) - y(toMin(w.start)),
                    }}
                    aria-hidden="true"
                  />
                ))}
              {mine.map((s) => {
                // Side by side when sessions overlap.
                const lane = mine.filter((o) => toMin(o.start) < toMin(s.end) && toMin(s.start) < toMin(o.end));
                const i = lane.indexOf(s);
                const bad = sessionIssues(s, checkWeeks);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => !wasDragged() && onOpen(s)}
                    onPointerDown={(e) => onPointerDown(e, s)}
                    onDragStart={(e) => e.preventDefault()}
                    title={drag ? undefined : [...bad, sortText(s)].filter(Boolean).join('\n') || undefined}
                    aria-label={`${WEEKDAY_NAMES[d - 1]} ${formatHm(s.start)} to ${formatHm(s.end)}, ${s.serviceName}, ${s.staffName ?? 'no therapist'}${s.everyWeeks === 2 ? ', every 2 weeks' : ''}${[...bad, sortText(s)].filter(Boolean).map((x) => `. ${x}`).join('')}`}
                    className={cn(
                      'absolute overflow-hidden rounded-md border bg-card px-1.5 py-1 text-left text-[11px] leading-tight shadow-xs transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      bad.length ? 'border-destructive/70' : sortText(s) ? 'border-warning' : 'border-primary/40',
                      canDrag && 'cursor-grab touch-manipulation select-none [-webkit-touch-callout:none]',
                      drag && 'cursor-grabbing',
                      ghost?.session.id === s.id && 'opacity-40',
                    )}
                    style={{
                      top: y(toMin(s.start)) + 1,
                      height: y(toMin(s.end)) - y(toMin(s.start)) - 2,
                      left: `calc(${(i / lane.length) * 100}% + 2px)`,
                      width: `calc(${100 / lane.length}% - 4px)`,
                    }}
                  >
                    <span className="flex items-center justify-between gap-1 font-medium tabular-nums">
                      {formatHm(s.start)}–{formatHm(s.end)}
                      {bad.length > 0 && <AlertTriangle className="size-3 shrink-0 text-destructive" aria-hidden="true" />}
                    </span>
                    <span className="block truncate">{s.serviceName}</span>
                    <span className={cn('block truncate', s.staffName ? 'text-muted-foreground' : 'text-destructive')}>{s.staffName ?? 'No therapist'}</span>
                    {s.everyWeeks === 2 && <span className="block truncate text-muted-foreground">Every 2 weeks</span>}
                    {s.dyad && <span className="block truncate text-muted-foreground">Dyad</span>}
                    {bad.length > 0 ? (
                      <span className="mt-0.5 flex items-center gap-1 text-destructive">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{bad[0]}</span>
                      </span>
                    ) : sortText(s) ? (
                      <span className="block truncate text-warning">{sortText(s)}</span>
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
              {ghost?.spot.weekday === d && (
                <div
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-x-0.5 z-10 overflow-hidden rounded-md border-2 bg-card px-1.5 py-1 text-[11px] leading-tight shadow-md',
                    ghostBad ? 'border-destructive' : 'border-primary',
                  )}
                  style={{ top: y(ghost.spot.start) + 1, height: y(toMin(ghost.session.end)) - y(toMin(ghost.session.start)) - 2 }}
                >
                  <span className="block font-medium tabular-nums">
                    {formatHm(spotOf(ghost.session, ghost.spot).start)}–{formatHm(spotOf(ghost.session, ghost.spot).end)}
                  </span>
                  <span className="block truncate">{ghost.session.serviceName}</span>
                  <span className="block truncate text-muted-foreground">{ghost.session.staffName ?? 'No therapist'}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {drag && <DragChecks drag={drag} result={there} failed={settled && spotCheck.isError} checkWeeks={checkWeeks} />}
      {dropped?.issues && (
        <Dialog open onOpenChange={(o) => !o && !move.isPending && setDropped(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Move it to {spotText(spotOf(dropped.session, dropped.spot))}?</DialogTitle>
              <DialogDescription>
                {dropped.session.serviceName} with {dropped.session.staffName ?? 'no therapist yet'}. In the way there:
              </DialogDescription>
            </DialogHeader>
            <ul className="space-y-1 rounded-md border border-warning/50 px-3 py-2 text-sm">
              {dropped.issues.map((t) => (
                <li key={t} className="flex items-start gap-1.5">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                  {t}
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button variant="outline" disabled={move.isPending} onClick={() => setDropped(null)}>
                Put it back
              </Button>
              <Button disabled={move.isPending} onClick={() => save(dropped.session, dropped.spot)}>
                {move.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
                Move it anyway
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function SessionDialog({
  proposal,
  agreed,
  session,
  readOnly,
  onSaved,
  onServices,
  onClose,
}: {
  proposal: ScheduleProposal;
  agreed: AgreedSchedule | undefined;
  session: ProposalSession | null;
  readOnly: boolean;
  onServices: () => void;
  onSaved: (r: ClientProposalResponse) => void;
  onClose: () => void;
}) {
  const checkWeeks = useCheckWeeks();
  const ids = useId();
  const services = agreed?.services ?? proposal.goals.flatMap((g) => g.services);
  const firstGoal = proposal.goals.find((g) => !g.met) ?? proposal.goals[0];
  const [weekday, setWeekday] = useState(session?.weekday ?? 1);
  const [everyWeeks, setEveryWeeks] = useState<RepeatWeeks>(session?.everyWeeks ?? 1);
  const [start, setStart] = useState(session?.start ?? '15:00');
  const [end, setEnd] = useState(session?.end ?? '16:00');
  const [serviceId, setServiceId] = useState(session?.serviceId ?? firstGoal?.services.find((s) => services.some((x) => x.id === s.id))?.id ?? services[0]?.id ?? '');
  const [staffId, setStaffId] = useState<string>(session?.staffId ?? NONE);
  // Where the client has the service: read here, changed only on the service.
  const usual = usualOf(agreed, serviceId);
  const own = session && session.serviceId === serviceId ? session : null;
  const location = usual ? usual.value : usual === null ? null : (own?.location ?? null);
  const nameRules = useClinicSettings().data?.nameRules;
  const assistant = !!nameRules && isAssistantService(services.find((s) => s.id === serviceId)?.name, nameRules);
  const needsLocation = !!agreed && !!nameRules && !!serviceId && usual === undefined && !assistant;
  const [error, setError] = useState<string | null>(null);

  const startBlank = !start;
  const endBlank = !end;
  const startOffStep = offStep(start, 15);
  const endOffStep = offStep(end, 15);
  const rangeBad = !startBlank && !endBlank && !startOffStep && !endOffStep && start >= end;
  const timeError = startOffStep || endOffStep
    ? 'Use times on a 15-minute step.'
    : startBlank || endBlank
      ? 'Enter both a start and end time.'
      : rangeBad
        ? 'The end must be after the start.'
        : null;

  // Who could take it: the Slot Finder for this slot.
  const valid = !!serviceId && !timeError;
  const finder = useQuery({
    queryKey: ['proposal-slot', proposal.id, checkWeeks, weekday, start, end, serviceId, location],
    queryFn: () =>
      api<SlotFinderResult>('/slot-finder', {
        method: 'POST',
        body: {
          date: addDays(proposal.version.weekOf, weekday - 1),
          weeks: checkWeeks,
          start,
          end,
          serviceId,
          location,
          clientId: proposal.clientId,
        },
      }),
    enabled: valid && !readOnly && checkWeeks > 0,
    staleTime: 30_000,
  });
  const fits = finder.data?.candidates.filter((c) => c.group === 'fits') ?? [];
  const almost = finder.data?.candidates.filter((c) => c.group === 'almost') ?? [];
  // Somebody who isn't in those two lists: who has it now, or who was chosen with the button beside them.
  const listed = (id: string) => fits.concat(almost).some((c) => c.staffId === id);
  const others = [
    ...(session?.staffId && !listed(session.staffId) ? [{ id: session.staffId, name: session.staffName ?? '' }] : []),
    ...(finder.data?.candidates ?? []).filter((c) => c.staffId === staffId && c.staffId !== session?.staffId && !listed(c.staffId)).map((c) => ({ id: c.staffId, name: c.name })),
  ];
  const firstDay = addDays(proposal.version.weekOf, weekday - 1);
  const pickerSlot =
    valid && checkWeeks > 0
      ? { dates: Array.from({ length: Math.ceil(checkWeeks / everyWeeks) }, (_, i) => addDays(firstDay, 7 * everyWeeks * i)), start, end, clientId: proposal.clientId, serviceId, location, weekly: true, everyWeeks }
      : null;
  const changed = !session || staffId !== (session.staffId ?? NONE) || weekday !== session.weekday || everyWeeks !== session.everyWeeks || start !== session.start || end !== session.end;

  const save = useMutation({
    mutationFn: (body: unknown) =>
      api<ClientProposalResponse>(session ? `/proposals/${proposal.id}/sessions/${session.id}` : `/proposals/${proposal.id}/sessions`, {
        method: session ? 'PUT' : 'POST',
        body,
      }),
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
    if (timeError) return;
    const parsed = proposalSessionInputSchema.safeParse({
      weekday,
      everyWeeks,
      start,
      end,
      serviceId,
      staffId: staffId === NONE ? null : staffId,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the session.');
      return;
    }
    setError(null);
    save.mutate(parsed.data);
  };
  const issues = session ? sessionIssues(session, checkWeeks) : [];
  const busy = save.isPending || remove.isPending;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{session ? 'Change a session' : 'Add a session'}</DialogTitle>
            <DialogDescription>It’s re-checked when you save.</DialogDescription>
          </DialogHeader>
          {session?.dyad && <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{DYAD_TEXT}</p>}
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
          {session && !changed && sortText(session) && (
            <div className="rounded-md border border-warning/50 px-3 py-2">
              <DaysToSort name={session.staffName!} days={session.sortDays} sessions={session.inTheWay} problems={session.problems} slot={weeklySlot(proposal, session, checkWeeks, proposal.version.weekOf)} notAgreed />
            </div>
          )}
          <fieldset disabled={readOnly} className="space-y-4">
            <div className="grid grid-cols-3 gap-3 max-md:grid-cols-2">
              <div className="min-w-0 space-y-2 max-md:col-span-2">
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
                {end === '24:00' ? (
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
                ) : (
                  <TimeField
                    id={`${ids}-end`}
                    stepMinutes={15}
                    value={end}
                    aria-invalid={endBlank || rangeBad || undefined}
                    aria-describedby={timeError ? `${ids}-time-error` : undefined}
                    onChange={(v) => {
                      setEnd(v);
                      setError(null);
                    }}
                  />
                )}
              </div>
            </div>
            {timeError && (
              <p id={`${ids}-time-error`} role="alert" className="-mt-2 text-xs text-destructive">
                {timeError}
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor={`${ids}-repeats`}>Repeats</Label>
              <RepeatsSelect id={`${ids}-repeats`} value={everyWeeks} onChange={setEveryWeeks} />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${ids}-service`}>Service</Label>
              <Combobox id={`${ids}-service`} value={serviceId} options={services} placeholder="Pick a service" searchPlaceholder="Search services…" onChange={setServiceId} />
            </div>
            <div className="space-y-2">
              <span className="flex items-center gap-2">
                <Label htmlFor={`${ids}-staff`}>Therapist</Label>
                <HelpTarget help={PROPOSAL_HELP.therapist}>{null}</HelpTarget>
                {finder.isFetching && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Checking who can take it" />}
              </span>
              <TherapistPicker
                slot={pickerSlot}
                value={staffId === NONE ? '' : staffId}
                about={[services.find((s) => s.id === serviceId)?.name]}
                canPick={(id) => !!finder.data?.candidates.some((c) => c.staffId === id && !c.problems.some((p) => SLOT_HARD_PROBLEMS.includes(p.kind) && !p.dates.length))}
                watch={changed}
                notAgreed
                disabled={readOnly}
                onPick={setStaffId}
              >
                <Combobox
                  id={`${ids}-staff`}
                  value={staffId}
                  options={[
                    { id: NONE, name: 'No therapist yet', icon: <UserRound className="text-muted-foreground" aria-hidden="true" /> },
                    ...others,
                  ]}
                  groups={[
                    { heading: 'Fits', options: fits.map((c) => ({ id: c.staffId, name: c.name, note: c.preferred ? 'preferred' : undefined })) },
                    {
                      heading: 'Almost fits',
                      options: almost.map((c) => ({ id: c.staffId, name: c.name, note: c.problems[0] ? problemText(c.problems[0], checkWeeks, c.dyadWith) : undefined })),
                    },
                  ]}
                  placeholder="No therapist yet"
                  searchPlaceholder="Search therapists…"
                  onChange={setStaffId}
                />
              </TherapistPicker>
              {finder.isError && <p className="text-xs text-destructive">Couldn’t check who can take it: {finder.error.message}</p>}
              {finder.data && !fits.length && <p className="text-xs text-muted-foreground">No one is free with nothing in the way at this time.</p>}
            </div>
            <div className="space-y-2">
              <span className="flex items-center gap-2 text-sm font-medium">
                Location
                <HelpTarget help={PROPOSAL_HELP.location}>{null}</HelpTarget>
              </span>
              {!needsLocation && <p className="text-sm">{!agreed || !nameRules ? '…' : assistant ? 'Same as the session it goes with' : (usual?.name ?? 'No fixed location')}</p>}
            </div>
          </fieldset>
          {needsLocation && <NoLocationNote services={services.filter((s) => s.id === serviceId).map((s) => s.name)} onServices={onServices} />}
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
              <span className="max-sm:hidden" />
            )}
            <div className="flex gap-2 max-sm:w-full [&>button]:max-sm:flex-1">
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

const dayLeft = (iso: string) => {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.max(0, Math.round((new Date(`${iso}T00:00:00`).getTime() - today) / 86_400_000));
};

/** The schedule for the family, as the table that Copy and Print give. */
function SummaryTable({ sessions }: { sessions: ProposalSession[] }) {
  return (
    <div className="overflow-x-auto rounded-md border bg-background text-sm max-sm:text-xs">
      <table className="w-full text-left">
        <caption className="px-3 py-2 text-left font-medium">{PROPOSAL_SUMMARY_TITLE}</caption>
        <thead className="border-y bg-muted/50 text-muted-foreground">
          <tr>
            {PROPOSAL_SUMMARY_COLUMNS.map((c) => (
              <th key={c} scope="col" className="px-3 py-2 font-medium max-sm:px-1.5">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {proposalSummaryRows(sessions).map((row, i) => (
            <tr key={i}>
              {row.map((cell, c) => (
                <td key={c} className="px-3 py-2 align-top max-sm:px-1.5">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t px-3 py-2 text-xs text-muted-foreground">{PROPOSAL_SUMMARY_NOTE}</p>
    </div>
  );
}

/** Asked when a schedule being proposed has a therapist at a time held for another client. */
function HeldDialog({ proposal, held, busy, onAnyway, onClose }: { proposal: ScheduleProposal; held: ProposalHeld[]; busy: boolean; onAnyway: () => void; onClose: () => void }) {
  const sessions = proposal.sessions.filter((s) => held.some((h) => h.sessionId === s.id)).sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start));
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Already proposed to another client</DialogTitle>
          <DialogDescription>
            {sessions.length === 1 ? 'This therapist’s time is' : 'These therapists’ times are'} on hold while another family decides. If both say yes, the therapist is double-booked.
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50dvh] divide-y overflow-y-auto rounded-md border border-warning/50 text-sm">
          {sessions.map((s) => (
            <li key={s.id} className="px-3 py-2">
              <p className="flex items-start gap-1.5 font-medium">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                {spotText(s)}, {s.staffName}
              </p>
              {held
                .filter((h) => h.sessionId === s.id)
                .map((h) => (
                  <p key={`${h.clientId}${h.start}`} className="pl-5 text-muted-foreground">
                    On hold for {h.clientName}, {formatHm(h.start)}–{formatHm(h.end)}, until {dateText(h.holdUntil)}
                  </p>
                ))}
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Go back
          </Button>
          <Button disabled={busy} onClick={onAnyway}>
            {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
            Propose anyway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What can happen next, by status: propose, record the reply, make a new version, withdraw. */
function ProposalActions({ proposal, onChange, onServices }: { proposal: ScheduleProposal; onChange: (r: ClientProposalResponse) => void; onServices: () => void }) {
  const [replying, setReplying] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const queryClient = useQueryClient();
  const status = proposal.status;
  /** Its times that are on hold for another client: asked about before it's proposed. */
  const [held, setHeld] = useState<ProposalHeld[] | null>(null);
  const act = useMutation({
    mutationFn: async (what: 'propose' | 'propose-anyway' | 'versions' | 'withdraw') => {
      if (what === 'propose') {
        const found = (await api<ProposalProposeCheck>(`/proposals/${proposal.id}/propose-check`, { method: 'POST' })).held;
        if (found.length) return { found };
      }
      return api<ClientProposalResponse>(`/proposals/${proposal.id}/${what === 'propose-anyway' ? 'propose' : what}`, {
        method: 'POST',
        ...(what === 'propose-anyway' ? { body: { anyway: true } } : {}),
      });
    },
    onSuccess: (r, what) => {
      if ('found' in r) return setHeld(r.found);
      setHeld(null);
      onChange(r);
      void queryClient.invalidateQueries({ queryKey: ['schedule-proposals'] });
      toast.success(
        what === 'propose' || what === 'propose-anyway' ? 'Marked as proposed' : what === 'versions' ? `Version ${r.proposal?.version.number ?? ''} started` : 'Proposal withdrawn',
      );
    },
    onError: (err) => toast.error(err.message),
  });
  const missing = proposal.sessions.filter((s) => !s.staffId).length;
  const lastReply = proposal.history[0];
  const copy = async () => {
    if (await copyRich(proposalSummaryHtml(proposal.sessions), proposalSummaryText(proposal.sessions))) toast.success('Table copied. Paste it into your email.');
    else toast.error('Couldn’t copy. Select the table and copy it instead.');
  };
  const print = () => {
    const w = window.open('', '_blank', 'width=640,height=720');
    if (!w) return toast.error('Allow pop-ups to print.');
    w.document.title = PROPOSAL_SUMMARY_TITLE;
    // Every name in it is escaped where the table is made.
    w.document.body.innerHTML = proposalSummaryHtml(proposal.sessions);
    w.document.body.style.padding = '24px';
    w.print();
  };
  const withdraw = proposal.canDelete ? (
    <span className="flex items-center gap-1">
      <DeleteProposal id={proposal.id} onDeleted={onChange} disabled={act.isPending} />
      <HelpTarget help={PROPOSAL_HELP.remove}>{null}</HelpTarget>
    </span>
  ) : (
    <Button
      variant="ghost"
      size="sm"
      disabled={act.isPending}
      onClick={() => window.confirm('Withdraw this proposal? It ends here and its holds are released.') && act.mutate('withdraw')}
    >
      <Undo2 aria-hidden="true" />
      Withdraw
    </Button>
  );

  if (status === 'drafting') {
    return (
      <div className="space-y-2">
        {lastReply?.status === 'changes_requested' && (
          <div className="rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 text-sm">
            <p className="font-medium">Asked for in version {lastReply.number}</p>
            {lastReply.replyNote && <p className="whitespace-pre-wrap text-muted-foreground">“{lastReply.replyNote}”</p>}
            {proposal.sessions.some((s) => s.cantDo) && (
              <p className="text-muted-foreground">Sessions they couldn’t do are marked in red until you change them.</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 max-md:flex-col max-md:items-stretch">
          <p className="mr-auto text-sm text-muted-foreground">
            {!proposal.sessions.length
              ? 'Add sessions, then mark it as proposed once you’ve offered it to the family.'
              : missing
                ? `Pick a therapist for ${missing === 1 ? 'the session' : `${missing} sessions`} without one before proposing.`
                : 'Ready? Mark it as proposed when you offer it to the family: it freezes this version and holds the times.'}
          </p>
          <div className="contents max-md:flex max-md:flex-wrap max-md:gap-2 [&>button]:max-md:flex-1">
            {withdraw}
            <Button size="sm" disabled={act.isPending || !proposal.sessions.length || missing > 0} onClick={() => act.mutate('propose')}>
              {act.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}
              Mark as proposed
            </Button>
          </div>
        </div>
        {held && <HeldDialog proposal={proposal} held={held} busy={act.isPending} onAnyway={() => act.mutate('propose-anyway')} onClose={() => setHeld(null)} />}
      </div>
    );
  }
  if (status === 'proposed') {
    return (
      <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
        <div className="flex flex-wrap items-center gap-2 max-md:flex-col max-md:items-stretch">
          <p className="mr-auto text-sm">
            <HelpTarget help={PROPOSAL_HELP.hold}>
              {proposal.holdUntil ? (
                <>
                  Waiting for the family. Times on hold until <span className="font-medium">{dateText(proposal.holdUntil)}</span> ({dayLeft(proposal.holdUntil)}{' '}
                  days left).
                </>
              ) : (
                'Waiting for the family.'
              )}
            </HelpTarget>
          </p>
          <div className="contents max-md:flex max-md:flex-wrap max-md:gap-2">
            {withdraw}
            <Button size="sm" variant="outline" className="max-md:flex-1" onClick={() => setReplying(true)}>
              <MessageSquareReply aria-hidden="true" />
              Record the reply
            </Button>
            <Button size="sm" className="max-md:flex-1" onClick={() => setAccepting(true)}>
              <CircleCheck aria-hidden="true" />
              Accept
            </Button>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <HelpTarget help={PROPOSAL_HELP.summary}>
              <span className="text-sm font-medium">Summary to send</span>
            </HelpTarget>
            <div className="flex gap-1.5">
              <Button variant="outline" size="sm" onClick={() => void copy()}>
                <Copy aria-hidden="true" />
                Copy
              </Button>
              <Button variant="outline" size="sm" onClick={print}>
                <Printer aria-hidden="true" />
                Print
              </Button>
            </div>
          </div>
          <SummaryTable sessions={proposal.sessions} />
        </div>
        {replying && <ReplyDialog proposal={proposal} onSaved={onChange} onClose={() => setReplying(false)} />}
        {accepting && <AcceptDialog proposal={proposal} onServices={onServices} onClose={() => setAccepting(false)} />}
      </div>
    );
  }
  if (status === 'changes_requested') {
    return (
      <div className="flex flex-wrap items-start gap-2 rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 max-md:flex-col max-md:items-stretch">
        <div className="mr-auto min-w-0 space-y-0.5 text-sm">
          <p className="font-medium">The family asked for changes</p>
          {proposal.version.status === 'changes_requested' && proposal.sessions.some((s) => s.cantDo) && (
            <p className="text-muted-foreground">Sessions they can’t do are marked in red.</p>
          )}
          {proposal.version.replyNote && <p className="whitespace-pre-wrap text-muted-foreground">“{proposal.version.replyNote}”</p>}
        </div>
        <div className="contents max-md:flex max-md:flex-wrap max-md:gap-2 [&>button]:max-md:flex-1">
          {withdraw}
          <Button size="sm" disabled={act.isPending} onClick={() => act.mutate('versions')}>
            {act.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
            Make version {proposal.version.number + 1}
          </Button>
        </div>
      </div>
    );
  }
  return null;
}

/** Recording what the family said: changes requested (note, sessions they can't do) or declined. */
function ReplyDialog({ proposal, onSaved, onClose }: { proposal: ScheduleProposal; onSaved: (r: ClientProposalResponse) => void; onClose: () => void }) {
  const formId = useId();
  const [reply, setReply] = useState<'changes_requested' | 'declined'>('changes_requested');
  const [note, setNote] = useState('');
  const [cantDo, setCantDo] = useState<Set<string>>(new Set());
  const save = useMutation({
    mutationFn: () =>
      api<ClientProposalResponse>(`/proposals/${proposal.id}/reply`, {
        method: 'POST',
        body: {
          reply,
          note: note.trim() || null,
          cantDo: reply === 'changes_requested' ? [...cantDo] : [],
        },
      }),
    onSuccess: (r) => {
      onSaved(r);
      toast.success(reply === 'declined' ? 'Recorded: declined' : 'Recorded: changes requested');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const sessions = [...proposal.sessions].sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record the reply</DialogTitle>
          <DialogDescription>What did the family say about version {proposal.version.number}?</DialogDescription>
        </DialogHeader>
        <form id={formId} onSubmit={submit} className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="mb-1 flex items-center gap-1 text-sm font-medium">
              Reply <HelpTarget help={PROPOSAL_HELP.reply}>{null}</HelpTarget>
            </legend>
            {(
              [
                ['changes_requested', 'Changes requested', 'They’d like something different. You’ll make a new version.'],
                ['declined', 'Declined', 'They don’t want this schedule. The proposal ends.'],
              ] as const
            ).map(([value, label, hint]) => (
              <label
                key={value}
                className={cn('flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2', reply === value && 'border-primary bg-primary/5')}
              >
                <input type="radio" name="reply" value={value} checked={reply === value} onChange={() => setReply(value)} className="mt-1 accent-primary" />
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {reply === 'changes_requested' && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">Sessions they can’t do</legend>
              <ul className="max-h-48 divide-y overflow-y-auto rounded-md border">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm max-md:items-start">
                      <Checkbox
                        className="max-md:mt-0.5"
                        checked={cantDo.has(s.id)}
                        onCheckedChange={(v) =>
                          setCantDo((prev) => {
                            const next = new Set(prev);
                            if (v) next.add(s.id);
                            else next.delete(s.id);
                            return next;
                          })
                        }
                      />
                      <span className="contents max-md:flex max-md:min-w-0 max-md:flex-1 max-md:flex-col">
                        <span className="shrink-0 tabular-nums">
                          {SHORT_DAYS[s.weekday - 1]} {formatHm(s.start)}–{formatHm(s.end)}
                        </span>
                        <span className="min-w-0 truncate text-muted-foreground">
                          {s.serviceName} · {s.staffName ?? 'No therapist'}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${formId}-note`}>What they said</Label>
            <Textarea
              id={`${formId}-note`}
              value={note}
              maxLength={PROPOSAL_REPLY_NOTE_MAX}
              rows={3}
              placeholder={reply === 'declined' ? 'Optional' : 'For example: Wednesdays don’t work; later on Fridays.'}
              onChange={(e) => setNote(e.target.value)}
            />
            <p className="text-right text-xs text-muted-foreground tabular-nums">
              {note.length}/{PROPOSAL_REPLY_NOTE_MAX}
            </p>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save reply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Earlier versions, read-only, each with the family's reply. */
function VersionHistory({ proposal }: { proposal: ScheduleProposal }) {
  return (
    <section aria-label="Earlier versions" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium">
        <History className="size-4 text-muted-foreground" aria-hidden="true" />
        <HelpTarget help={PROPOSAL_HELP.history}>Earlier versions</HelpTarget>
      </h3>
      <ul className="space-y-2">
        {proposal.history.map((v) => (
          <li key={v.number}>
            <details className="group rounded-lg border px-3 py-2">
              <summary className="flex flex-wrap cursor-pointer list-none items-center gap-2 text-sm pointer-coarse:min-h-9">
                <span className="font-medium">Version {v.number}</span>
                <Badge variant="outline">{PROPOSAL_STATUS_LABELS[v.status]}</Badge>
                <span className="text-xs text-muted-foreground">
                  {v.proposedAt && `proposed ${dateFmtShort.format(new Date(v.proposedAt))}`}
                  {v.replyAt && ` · reply ${dateFmtShort.format(new Date(v.replyAt))}`}
                </span>
              </summary>
              <div className="mt-2 space-y-2 text-sm">
                {v.replyNote && <p className="whitespace-pre-wrap text-muted-foreground">“{v.replyNote}”</p>}
                <ul className="space-y-0.5">
                  {v.sessions.map((s, i) => (
                    <li key={i} className={cn('tabular-nums', s.cantDo && 'text-destructive')}>
                      {SHORT_DAYS[s.weekday - 1]} {formatHm(s.start)}–{formatHm(s.end)} · {s.serviceName} · {s.staffName ?? 'No therapist'}
                      {s.cantDo && ' · can’t do'}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** After acceptance: the schedule is now the client's standing sessions. */
function AcceptedState({
  last,
  onStart,
  starting,
}: {
  last: NonNullable<ClientProposalResponse['last']>;
  onStart: () => void;
  starting: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-success/40 bg-success/5 px-4 py-3">
      <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
      <div className="mr-auto min-w-0 text-sm">
        <p className="font-medium">Version {last.version} accepted</p>
        <p className="text-muted-foreground">
          Its sessions are recurring sessions{last.startDate ? ` from ${dateText(last.startDate)}` : ''}: see the Recurring sessions tab. Weekly drafts include them from then on.
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={onStart} disabled={starting}>
        <Plus aria-hidden="true" />
        Start a new proposal
      </Button>
    </div>
  );
}

/** Accept: pick the start date, see every check again for it, then make the standing sessions. */
function AcceptDialog({ proposal, onServices, onClose }: { proposal: ScheduleProposal; onServices: () => void; onClose: () => void }) {
  const checkWeeks = useCheckWeeks();
  const queryClient = useQueryClient();
  const formId = useId();
  const today = todayIso();
  const [startDate, setStartDate] = useState(proposal.version.weekOf >= today ? proposal.version.weekOf : nextMondayIso(today));
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(startDate) && startDate >= today;
  const check = useQuery({
    queryKey: ['proposal-accept-check', proposal.id, startDate],
    queryFn: () => api<ClientProposalResponse>(`/proposals/${proposal.id}/accept-check`, { method: 'POST', body: { startDate } }),
    enabled: valid,
    staleTime: 0,
    gcTime: 0,
  });
  const accept = useMutation({
    mutationFn: () => api<ProposalAccepted>(`/proposals/${proposal.id}/accept`, { method: 'POST', body: { startDate } }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: proposalKey(proposal.clientId) });
      void queryClient.invalidateQueries({ queryKey: agreedScheduleKey(proposal.clientId) });
      void queryClient.invalidateQueries({ queryKey: ['clients'] });
      void queryClient.invalidateQueries({ queryKey: ['schedule-proposals'] });
      toast.success(`Accepted: ${r.standingSessions} standing ${r.standingSessions === 1 ? 'session' : 'sessions'} from ${dateText(r.startDate)}`);
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  const sessions = [...(check.data?.proposal?.sessions ?? [])].sort((a, b) => a.weekday - b.weekday || toMin(a.start) - toMin(b.start));
  const bad = sessions.filter((s) => sessionIssues(s, checkWeeks).length).length;
  const toSort = sessions.filter((s) => sortText(s)).length;
  const noLocation = withoutLocation(sessions);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const why = [
      ...(noLocation.length ? [`No location yet for ${noLocation.join(', ')}. Pick it on Goals and Services first, so the recurring sessions get it.`] : []),
      ...(bad ? [`${bad} ${bad === 1 ? 'session no longer fits' : 'sessions no longer fit'}. You can change recurring sessions afterwards.`] : []),
      ...(toSort ? [`${toSort} ${toSort === 1 ? 'session has a day' : 'sessions have days'} to sort out. If it stays as it is, its therapist is double-booked or away then.`] : []),
    ];
    if (why.length && !window.confirm([...why, 'Accept anyway?'].join('\n\n'))) return;
    accept.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Accept version {proposal.version.number}</DialogTitle>
          <DialogDescription>Its sessions become the client’s recurring sessions from the start date. Nothing goes to Clockify now.</DialogDescription>
        </DialogHeader>
        <form id={formId} onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${formId}-start`} className="flex items-center gap-1">
              Start date <HelpTarget help={PROPOSAL_HELP.startDate}>{null}</HelpTarget>
            </Label>
            <Input id={`${formId}-start`} type="date" min={today} value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-44 max-md:w-full" aria-invalid={!valid} />
            {!valid && <p className="text-xs text-destructive">Pick a date from today on.</p>}
          </div>
          <NoLocationNote services={noLocation} onServices={onServices} />
          <section aria-label="Checks from the start date" className="space-y-1.5">
            <p className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-sm font-medium">
              <HelpTarget help={PROPOSAL_HELP.acceptCheck}>Checked again from {valid ? dateText(startDate) : 'the start date'}</HelpTarget>
              {check.data && (
                <span className={cn('text-xs font-normal', bad ? 'text-destructive' : toSort ? 'text-warning' : 'text-success')}>
                  {[bad && `${bad} no longer ${bad === 1 ? 'fits' : 'fit'}`, toSort && `${toSort} with a day to sort out`].filter(Boolean).join(' · ') || 'Everything still fits'}
                </span>
              )}
            </p>
            {check.isFetching && !check.data ? (
              <div className="space-y-1.5" aria-busy="true" aria-label="Checking">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : check.isError ? (
              <ErrorState message={check.error.message} onRetry={() => void check.refetch()} />
            ) : (
              <ul className="max-h-[50dvh] divide-y overflow-y-auto rounded-md border">
                {sessions.map((s) => {
                  const issues = sessionIssues(s, checkWeeks);
                  return (
                    <li key={s.id} className="flex items-start gap-2 px-3 py-2 text-sm">
                      {issues.length ? (
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
                      ) : sortText(s) ? (
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                      ) : (
                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="block tabular-nums">
                          {SHORT_DAYS[s.weekday - 1]} {formatHm(s.start)}–{formatHm(s.end)} · {s.serviceName} · {s.staffName ?? 'No therapist'}
                        </span>
                        {issues.length > 0 && <span className="block text-xs text-destructive">{issues.join(' · ')}</span>}
                        {s.dyad && <span className="block text-xs text-muted-foreground">{DYAD_TEXT}</span>}
                        {sortText(s) && (
                          <div className="mt-1">
                            <DaysToSort name={s.staffName!} days={s.sortDays} sessions={s.inTheWay} problems={s.problems} slot={weeklySlot(proposal, s, checkWeeks, startDate)} />
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={!valid || accept.isPending || !check.data}>
            {accept.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Accept and make recurring sessions
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function nextMondayIso(from: string) {
  const d = new Date(`${from}T00:00:00`);
  return addDays(from, ((8 - d.getDay()) % 7) || 7);
}
