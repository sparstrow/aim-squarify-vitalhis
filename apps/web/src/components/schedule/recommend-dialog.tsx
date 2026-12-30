import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, CircleSlash, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  minutesText,
  RECOMMEND_STRATEGY_LABELS,
  RECOMMEND_STRATEGY_TEXT,
  type DraftPerson,
  type DraftPlace,
  type DraftWarning,
  type DraftWeek,
  type GoalGap,
  type Recommendation,
  type RecommendedChange,
  type RecommendNote,
  type RecommendOption,
  type RecommendStrategy,
  type Unsolved,
  type UnsolvedReason,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { draftWarningText } from '@/components/schedule/draft-week';
import { ErrorState } from '@/components/states';
import { api } from '@/lib/api';
import { clockLabel } from '@/lib/format';
import { someNames } from '@/lib/names';
import { cn } from '@/lib/utils';

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const day = (date: string) => dayFmt.format(new Date(`${date}T00:00:00`));
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const NOTE_TEXT: Record<RecommendNote, string> = {
  recurring: 'As agreed in the recurring session',
  preferred: 'Preferred therapist',
  sees_client: 'Has seen this client',
  new_to_client: 'New to this client',
  under_hours: 'Under their weekly hours',
  tell_family: 'Tell the family first',
};
const REASON_TEXT: Record<UnsolvedReason, string> = {
  no_client_times: 'No one else fits at this time. Add when the client can come, on their Availability tab, to look at other times.',
  nobody_free: 'No therapist who fits is free in the times the client can come.',
  only_them: 'Only certain therapists may see this client, and none of them is free.',
  time_off_pending: 'The time off isn’t approved yet. Decide it first, on Time off.',
  other_location: 'It isn’t where the client usually has this service. The place isn’t changed by itself: move the session, or change the service’s location on the client.',
  grouping: 'The time itself works, so it isn’t changed for siblings or therapy days alone. Review it and fix it by hand if needed.',
  two_at_once: 'The client has two therapists at once, and neither is an assistant or supervision. Check if that’s on purpose.',
  recurring_first: 'This is an agreed recurring session, so it stays. The other session has to move, and there’s no place for it.',
  late_notice: 'The family told you too late to cancel it for them. Decide if it’s a late cancellation, after it’s published.',
  nothing_to_join: 'It goes with another session of the client, and none this week has room for it with a therapist who is free.',
  group_account: 'Booked under a group program account. Change it in the program.',
  past: 'It has already started.',
};
const goalGapText = (g: GoalGap) => `${g.booked} of ${g.target} ${g.unit === 'hours' ? 'h' : 'sessions'} this week`;
const whyText = (c: { why: DraftWarning[]; goal: GoalGap | null }) => (c.goal ? goalGapText(c.goal) : c.why.map(draftWarningText).join(' · '));
const placeText = (p: DraftPlace) => `${day(p.date)}, ${clockLabel(p.start)}`;

/**
 * Auto scheduling: up to three ways to fix this week's draft. Every change shows what it was, what it
 * becomes and why, before anything is saved.
 */
export function RecommendDialog({ weekStart, week, person, onApplied, onClose }: { weekStart: string; /** "week of Jan 4, 2027" */ week: string; person?: DraftPerson; onApplied: (next: DraftWeek) => void; onClose: () => void }) {
  const queryClient = useQueryClient();
  const key = ['recommend', weekStart, person?.kind, person?.id];
  // Always worked out afresh: hours, time off and other drafts change while nobody is looking.
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<Recommendation>(`/schedule/weeks/${weekStart}/recommend`, { method: 'POST', body: person ? { person } : {} }),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const [picked, setPicked] = useState<RecommendStrategy | null>(null);
  const options = q.data?.options ?? [];
  const option = options.find((o) => o.strategy === picked) ?? options[0];
  const apply = useMutation({
    mutationFn: (o: RecommendOption) => api<DraftWeek>(`/schedule/weeks/${weekStart}/recommend/apply`, { method: 'POST', body: { strategy: o.strategy, signature: o.signature, ...(person ? { person } : {}) } }),
    onSuccess: (next, o) => {
      onApplied(next);
      toast.success(`${count(o.changes.length, 'change', 'changes')} made to the draft. Undo recommendation puts it back.`);
      onClose();
    },
    // The schedule moved on while the options were open: work them out again and say so.
    onError: () => void queryClient.invalidateQueries({ queryKey: key }),
  });
  const who = person ? (person.kind === 'client' ? 'this client' : 'this therapist') : 'the whole clinic';

  return (
    <Dialog open onOpenChange={(o) => !o && !apply.isPending && onClose()}>
      <DialogContent className="flex max-h-[88dvh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SCHEDULE_HELP.recommend}>Recommend</HelpTarget>
          </DialogTitle>
          <DialogDescription>
            For {who}, {week}. Recurring sessions first, then sessions with a problem and clients short of their weekly goal. Nothing goes to Clockify.
          </DialogDescription>
        </DialogHeader>
        {apply.isError && (
          <p className="text-sm text-destructive" role="alert">
            {apply.error.message}
          </p>
        )}
        {q.isPending || q.isRefetching ? (
          <div className="space-y-2" role="status" aria-label="Looking for options">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Looking for options…
            </p>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : q.isError ? (
          <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
        ) : !option ? (
          <NothingToChange data={q.data} />
        ) : (
          <>
            <div role="radiogroup" aria-label="Options" className="grid gap-2 sm:grid-cols-3">
              {options.map((o) => (
                <label
                  key={o.strategy}
                  className={cn(
                    'cursor-pointer rounded-md border px-3 py-2 text-sm transition-colors duration-(--dur-fast) has-focus-visible:ring-2 has-focus-visible:ring-ring',
                    o === option ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                  )}
                >
                  <input type="radio" name="recommend-option" className="sr-only" checked={o === option} onChange={() => setPicked(o.strategy)} />
                  <span className="block font-medium">{RECOMMEND_STRATEGY_LABELS[o.strategy]}</span>
                  <span className="block text-xs text-muted-foreground">{RECOMMEND_STRATEGY_TEXT[o.strategy]}</span>
                  <span className="mt-1 block text-xs tabular-nums">
                    Solves {o.solved} of {q.data.problems} · {count(o.changes.length, 'change', 'changes')} · {count(o.families, 'family', 'families')}
                  </span>
                </label>
              ))}
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
              <ul className="divide-y rounded-md border">
                {option.changes.map((c, i) => (
                  <ChangeRow key={c.sessionId ?? `add-${i}`} change={c} />
                ))}
              </ul>
              {option.unsolved.length > 0 && <UnsolvedList list={option.unsolved} />}
            </div>
            <DialogFooter>
              <Button variant="outline" disabled={apply.isPending} onClick={onClose}>
                Cancel
              </Button>
              <Button disabled={apply.isPending} onClick={() => apply.mutate(option)}>
                {apply.isPending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
                Use this option
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NothingToChange({ data }: { data: Recommendation }) {
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
      <p className="flex items-start gap-2 py-2 text-sm text-muted-foreground">
        {data.problems === 0 ? (
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
        ) : (
          <CircleSlash className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        )}
        {data.problems === 0 ? 'Nothing to fix: every recurring session is there, no session has a problem, and every weekly goal is met.' : 'There is something to check, but no change that would solve it.'}
      </p>
      {data.unsolved.length > 0 && <UnsolvedList list={data.unsolved} />}
    </div>
  );
}

function ChangeRow({ change: c }: { change: RecommendedChange }) {
  const { before, after } = c;
  const staff = !before || !after || before.staffId !== after.staffId;
  const time = !before || !after || before.date !== after.date || before.start !== after.start;
  const room = before && after && (before.room !== after.room || before.location !== after.location);
  return (
    <li className="space-y-1 px-3 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{c.clientName}</span>
        <span className="text-xs text-muted-foreground">{[c.serviceName, minutesText((after ?? before)!.minutes)].join(' · ')}</span>
        {c.kind !== 'change' && (
          <Badge variant="outline" className={cn('font-normal', c.kind === 'add' ? 'border-emerald-600/50 text-emerald-700 dark:text-emerald-400' : 'border-destructive/50 text-destructive')}>
            {c.kind === 'remove' ? 'Left out' : c.standingSessionId ? 'Recurring session' : 'New session'}
          </Badge>
        )}
      </p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
        {before && (
          <span className={cn('text-muted-foreground', !after && 'line-through')}>
            {placeText(before)} · {before.staffName}
          </span>
        )}
        {before && after && <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-label="becomes" />}
        {after && (
          <span>
            <span className={cn(time && 'font-medium text-primary')}>{placeText(after)}</span> · <span className={cn(staff && 'font-medium text-primary')}>{after.staffName}</span>
            {room && <span className="font-medium text-primary"> · {after.room ?? 'no room'}</span>}
          </span>
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {whyText(c)}
        {c.notes.map((n, i) => (
          <span key={n} className={cn(n === 'tell_family' && 'font-medium text-warning')}>
            {(i > 0 || whyText(c)) && ' · '}
            {NOTE_TEXT[n]}
          </span>
        ))}
      </p>
    </li>
  );
}

function UnsolvedList({ list }: { list: Unsolved[] }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <HelpTarget help={SCHEDULE_HELP.recommendLeft}>Still to check</HelpTarget>
        <Badge variant="secondary" className="px-1.5 tabular-nums">
          {list.length}
        </Badge>
      </h3>
      <ul className="divide-y rounded-md border">
        {list.map((u, i) => (
          <li key={u.sessionId ?? `goal-${i}`} className="px-3 py-2 text-sm">
            <p className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium">{u.clientName}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{[u.serviceName, u.place && `${placeText(u.place)} · ${u.place.staffName}`].filter(Boolean).join(' · ')}</span>
            </p>
            <p className="text-xs text-destructive">{whyText(u)}</p>
            <p className="text-xs text-muted-foreground">{REASON_TEXT[u.reason]}</p>
            {u.offers?.map((o) => (
              <p key={o.serviceName} className="text-xs">
                Ask the family about {[o.serviceName, o.location].filter(Boolean).join(' at ')} at that time: {someNames(o.staff)} {o.staff.length === 1 ? 'is' : 'are'} free.
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
