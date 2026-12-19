import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { CalendarCheck2, Inbox, Link2Off, Loader2, Plus, Sun, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { TIME_OFF_DECIDED_DAYS, TIME_OFF_LABELS, type MyTimeOff, type TimeOffRequest, type TimeOffRequests, type TimeOffSummary } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { SectionTabs } from '@/components/section-tabs';
import { BackToWaitingButton, BookedSessionsBadge, DecisionButtons, TimeOffDialog, TimeOffStatusBadge, invalidateTimeOff, rangeText, todayIso } from '@/components/staff-profile/time-off';
import { HelpTarget } from '@/components/help/help-target';
import { STAFF_HELP } from '@/components/staff-profile/help';
import { HoursRequestsCard, MyHoursCard, ShortNoticeBadge } from '@/components/hours/hours';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';

/**
 * Time off (/time-off). Split into two tabs (?tab=team|mine) for people with both permissions:
 * "Team requests" (time_off.approve: Requests + New hours) and "My time off" (time_off.request:
 * My time off + My hours). People with only one permission see just those cards with no tab bar.
 */

export const TIME_OFF_TABS = ['team', 'mine'] as const;
type TimeOffTab = (typeof TIME_OFF_TABS)[number];

export const timeOffSummaryQuery = {
  queryKey: ['time-off', 'summary'],
  queryFn: () => api<TimeOffSummary>('/time-off/requests/summary'),
  refetchInterval: 120_000,
};

const decidedFmt = (iso: string) => format(new Date(iso), 'MMM d');

export function TimeOffPage() {
  const canRequest = useCan('time_off.request');
  const canApprove = useCan('time_off.approve');
  const search = useSearch({ from: '/app/time-off' });
  const navigate = useNavigate();
  const both = canApprove && canRequest;
  const summary = useQuery({ ...timeOffSummaryQuery, enabled: both });

  if (!canRequest && !canApprove) return <NoAccess />;

  const defaultTab: TimeOffTab = canApprove ? 'team' : 'mine';
  const tab: TimeOffTab =
    search.tab === 'team' && canApprove ? 'team' : search.tab === 'mine' && canRequest ? 'mine' : defaultTab;
  const setTab = (next: TimeOffTab) => void navigate({ to: '/time-off', search: { tab: next }, replace: true });

  const pending = summary.data?.pending ?? 0;
  const tabs: { id: TimeOffTab; label: string; count?: number; attention?: boolean }[] = [
    { id: 'team', label: 'Team requests', count: pending || undefined, attention: true },
    { id: 'mine', label: 'My time off' },
  ];

  const cards =
    tab === 'team' ? (
      <>
        <Requests />
        <HoursRequestsCard />
      </>
    ) : (
      <>
        <Mine />
        <MyHoursCard />
      </>
    );

  return (
    <>
      <PageHeader
        title="Time off"
        help={STAFF_HELP.timeOffPage}
        description={
          both
            ? 'Review time off and new hours from the team, and ask for your own.'
            : canApprove
              ? 'Time off and new hours from therapists, waiting for a decision. Approved ones show on the calendars.'
              : 'Ask for time off or send new hours. The scheduling team approves them, then they count.'
        }
      />
      {both ? (
        <>
          <div className="max-w-5xl min-w-0 max-md:sticky max-md:top-0 max-md:z-10 max-md:-mx-1 max-md:bg-background max-md:px-1 max-md:pt-1">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <SectionTabs tabs={tabs} active={tab} onChange={setTab} label="Time off sections" idPrefix="time-off-tab" />
              </div>
              <HelpTarget
                help={tab === 'team' ? STAFF_HELP.teamRequestsTab : STAFF_HELP.myTimeOffTab}
                label={tab === 'team' ? 'Team requests' : 'My time off'}
              >
                {null}
              </HelpTarget>
            </div>
          </div>
          <div
            role="tabpanel"
            id={`time-off-tab-${tab}`}
            aria-labelledby={`time-off-tab-btn-${tab}`}
            className="grid max-w-5xl min-w-0 gap-4 animate-in fade-in-0 duration-(--dur-base) ease-(--ease-decelerate)"
            key={tab}
          >
            {cards}
          </div>
        </>
      ) : (
        <div className="grid max-w-5xl min-w-0 gap-4">{cards}</div>
      )}
    </>
  );
}

function ListSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label={label}>
      {Array.from({ length: 3 }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
    </div>
  );
}

// ─── The scheduling team ───

function Requests() {
  const query = useQuery({ queryKey: ['time-off', 'requests'], queryFn: () => api<TimeOffRequests>('/time-off/requests') });
  return (
    <Card className="gap-3 max-md:*:data-[slot=card-content]:px-4 max-md:*:data-[slot=card-header]:px-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Inbox className="size-4 text-muted-foreground" aria-hidden="true" />
          <HelpTarget help={STAFF_HELP.requests}>Requests</HelpTarget>
          {!!query.data?.pending.length && (
            <Badge variant="secondary" className="bg-primary/10 text-primary tabular-nums">
              {query.data.pending.length} waiting
            </Badge>
          )}
        </CardTitle>
        <CardDescription>Approve to put it on the calendars. The therapist sees the decision on this page.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !query.data ? (
          <ListSkeleton label="Loading requests" />
        ) : (
          <>
            {query.data.pending.length === 0 ? (
              <EmptyState icon={<CalendarCheck2 />} title="All caught up">
                No time off requests are waiting.
              </EmptyState>
            ) : (
              <ul className="divide-y rounded-lg border">
                {query.data.pending.map((r) => (
                  <RequestRow key={r.id} r={r} action={<DecisionButtons entry={r} label={`${r.staff.name}, ${TIME_OFF_LABELS[r.kind]} from ${r.startsOn}`} />} />
                ))}
              </ul>
            )}
            {query.data.decided.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  <HelpTarget help={STAFF_HELP.decided}>Decided in the last {TIME_OFF_DECIDED_DAYS} days</HelpTarget>
                </h3>
                <ul className="divide-y rounded-lg border">
                  {query.data.decided.map((r) => (
                    <RequestRow
                      key={r.id}
                      r={r}
                      action={
                        <span className="flex flex-wrap items-center justify-end gap-1 max-md:justify-between">
                          <span className="text-xs text-muted-foreground">
                            {r.status === 'approved' ? 'Approved' : 'Declined'}
                            {r.decidedBy && ` by ${r.decidedBy}`}
                            {r.decidedAt && `, ${decidedFmt(r.decidedAt)}`}
                          </span>
                          <BackToWaitingButton entry={r} label={`${r.staff.name}, ${TIME_OFF_LABELS[r.kind]} from ${r.startsOn}`} />
                        </span>
                      }
                    />
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function RequestRow({ r, action }: { r: TimeOffRequest; action: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5 max-md:flex-col max-md:items-stretch">
      <div className="min-w-0 flex-1 max-md:w-full">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <Link to="/staff/$staffId" params={{ staffId: r.staff.id }} search={{ tab: 'timeoff' }} className="font-medium hover:underline">
            {r.staff.name}
          </Link>
          <span className="text-muted-foreground">·</span>
          <span>{TIME_OFF_LABELS[r.kind]}</span>
          {r.status === 'declined' && <TimeOffStatusBadge status="declined" />}
          <ShortNoticeBadge noticeDays={r.noticeDays} status={r.status} />
          <BookedSessionsBadge t={r} />
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">{rangeText(r)}</p>
        {r.note && (
          <p className="mt-0.5 truncate text-xs text-muted-foreground" title={r.note}>
            “{r.note}”
          </p>
        )}
      </div>
      {action}
    </li>
  );
}

// ─── One's own ───

function Mine() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['time-off', 'mine'], queryFn: () => api<MyTimeOff>('/time-off/mine') });
  const [asking, setAsking] = useState(false);
  const [staffId, setStaffId] = useState<string | null>(null);
  const withdraw = useMutation({
    mutationFn: (id: string) => api<void>(`/time-off/mine/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      await invalidateTimeOff(queryClient);
      toast.success('Request withdrawn');
    },
    onError: (err) => toast.error(err.message),
  });

  const data = query.data;
  const linked = data?.staff ?? [];
  const today = todayIso();
  const current = (data?.timeOff ?? []).filter((t) => t.endsOn >= today || t.status === 'pending');
  const past = (data?.timeOff ?? []).filter((t) => !(t.endsOn >= today || t.status === 'pending'));
  const chosen = staffId ?? linked[0]?.id ?? null;

  const askButton = linked.length > 0 && (
    <Button size="sm" onClick={() => setAsking(true)}>
      <Plus aria-hidden="true" />
      Request time off
    </Button>
  );

  return (
    <Card className="gap-3 max-md:*:data-[slot=card-content]:px-4 max-md:*:data-[slot=card-header]:px-4">
      <CardHeader className="flex flex-row items-start justify-between gap-3 max-md:flex-col">
        <div className="min-w-0 space-y-1.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sun className="size-4 text-muted-foreground" aria-hidden="true" />
            <HelpTarget help={STAFF_HELP.myTimeOff}>My time off</HelpTarget>
          </CardTitle>
          <CardDescription>Requests wait for the scheduling team. You can withdraw one until it’s decided.</CardDescription>
        </div>
        {askButton}
      </CardHeader>
      <CardContent>
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !data ? (
          <ListSkeleton label="Loading your time off" />
        ) : linked.length === 0 ? (
          <EmptyState icon={<Link2Off />} title="Your account isn’t linked to Clockify yet">
            Ask a clinic owner or admin to link your account to your name on the Staff page. Then you can request time off here.
          </EmptyState>
        ) : data.timeOff.length === 0 ? (
          <EmptyState icon={<Sun />} title="No time off yet" action={askButton}>
            Ask for vacation, sick days and other days away.
          </EmptyState>
        ) : (
          <div className="space-y-4">
            <MineList title="Now and upcoming" entries={current} empty="Nothing planned." multi={linked.length > 1} onWithdraw={(id) => withdraw.mutate(id)} withdrawing={withdraw.isPending ? withdraw.variables : undefined} />
            {past.length > 0 && <MineList title="Past" entries={past} multi={linked.length > 1} />}
          </div>
        )}
      </CardContent>
      {asking && chosen && (
        <TimeOffDialog
          entry={null}
          title="Request time off"
          description="Days away from work, first and last day included. The scheduling team approves it."
          submitLabel="Send request"
          save={(body) => api<TimeOffRequest>('/time-off/mine', { method: 'POST', body: { ...body, staffId: chosen } })}
          savedMessage="Request sent to the scheduling team"
          onClose={() => setAsking(false)}
        >
          {linked.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="timeoff-staff">
                <HelpTarget help={STAFF_HELP.requestFor}>For</HelpTarget>
              </Label>
              <Select value={chosen} onValueChange={setStaffId}>
                <SelectTrigger id="timeoff-staff" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {linked.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </TimeOffDialog>
      )}
    </Card>
  );
}

function MineList({
  title,
  entries,
  empty,
  multi,
  onWithdraw,
  withdrawing,
}: {
  title: string;
  entries: TimeOffRequest[];
  empty?: string;
  multi: boolean;
  onWithdraw?: (id: string) => void;
  withdrawing?: string;
}) {
  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {entries.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 max-md:flex-col max-md:items-stretch">
              <div className="min-w-0 flex-1 max-md:w-full">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {TIME_OFF_LABELS[t.kind]}
                  {multi && <span className="font-normal text-muted-foreground">· {t.staff.name}</span>}
                  {t.status === 'approved' ? (
                    <Badge variant="outline" className="border-success/40 bg-success/10 px-1.5 py-0 text-[10px] font-medium text-success">
                      Approved
                    </Badge>
                  ) : (
                    <TimeOffStatusBadge status={t.status} />
                  )}
                  <BookedSessionsBadge t={t} />
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">{rangeText(t)}</p>
                {t.status !== 'pending' && t.decidedBy && t.decidedBy !== t.createdBy && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t.status === 'approved' ? 'Approved' : 'Declined'} by {t.decidedBy}
                  </p>
                )}
              </div>
              {t.status === 'pending' && onWithdraw && (
                <Button size="sm" variant="ghost" onClick={() => onWithdraw(t.id)} disabled={withdrawing === t.id}>
                  {withdrawing === t.id ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}
                  Withdraw
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
