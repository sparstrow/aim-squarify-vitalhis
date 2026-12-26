import { useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { CheckCircle2, Scale } from 'lucide-react';
import { AMOUNT_PROBLEM_LABELS, AMOUNT_PROBLEMS, type AmountDifference, type AmountProblem, type AmountsCheck, type AmountWeek, type AmountWeekDetail } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AMOUNTS_CHECK_HELP as HELP } from '@/components/amounts-check-help';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile } from '@/components/open-profile-button';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { OverviewWithAppointment } from '@/components/upcoming-warnings';
import { Money } from '@/lib/amounts';
import { api } from '@/lib/api';
import { formatDate, formatDuration, formatTime } from '@/lib/format';
import { useCanAll } from '@/lib/session';
import { cn } from '@/lib/utils';

/** Listed per reason before "Show all". */
const FIRST_SHOWN = 10;

/** What usually fixes it. */
const WHAT_TO_DO: Record<AmountProblem, string> = {
  no_group: 'Pick a price group on the client’s Billing tab.',
  no_rate: 'The client’s price group, or their custom rates, has no price for this service. Add it in Clockify, or check that the client is on the right price group.',
  no_service: 'Edit the session and pick the service.',
  fee_unclear: 'This cancellation fee stands for services with different prices. Add the service the client takes to their profile.',
  late_full: 'Clockify charges the full price because the session is still on its normal service. Change it to the cancellation fee service, or make it non-billable if it was a free one.',
  clockify_none: 'The session is billable but has no amount in Clockify. Check that the service has a price on the client’s project there.',
  rate: 'The price in Clockify isn’t the price here. Check that the client is on the right price group, or fix the price in Clockify.',
};

const day = (d: string) => format(parseISO(d), 'MMM d');
const weekLabel = (w: Pick<AmountWeek, 'from' | 'to'>) => `${day(w.from)} – ${day(w.to)}`;

/** Amounts check (/amounts-check, billing.read with all sessions): our own amounts next to Clockify's. */
export function AmountsCheckPage() {
  const allowed = useCanAll(['billing.read', 'appointments.read']);
  const { week } = useSearch({ from: '/app/amounts-check' });
  const navigate = useNavigate();
  const [openId, setOpenId] = useState<string | null>(null);
  // Under "appointments", so both are read again whenever a session changes.
  const q = useQuery({ queryKey: ['appointments', 'amounts-check'], queryFn: () => api<AmountsCheck>('/amounts-check'), enabled: allowed });
  if (!allowed) return <NoAccess />;

  const weeks = q.data?.weeks ?? [];
  // Last week unless one was picked: this week isn't over yet.
  const picked = weeks.find((w) => w.from === week) ?? weeks[1];

  return (
    <>
      <PageHeader title="Amounts check" help={HELP.page} description="What VitalHIS works out for each session, next to Clockify’s amounts." />
      {q.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : q.isError ? (
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
      ) : weeks.every((w) => w.sessions + w.waiting === 0) ? (
        <EmptyState icon={<Scale />} title="No sessions to compare yet">
          Sessions from the last weeks show here after the first sync with Clockify.
        </EmptyState>
      ) : (
        <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
          <WeeksCard
            data={q.data}
            picked={picked?.from ?? null}
            onPick={(from) => {
              setOpenId(null);
              void navigate({ to: '/amounts-check', search: { week: from }, replace: true });
            }}
          />
          {picked && <DifferencesCard key={picked.from} monday={picked.from} latePercent={q.data.latePercent} openId={openId} onOpen={setOpenId} />}
        </OverviewWithAppointment>
      )}
    </>
  );
}

function WeeksCard({ data, picked, onPick }: { data: AmountsCheck; picked: string | null; onPick: (from: string) => void }) {
  const { weeks, currency, matchingWeeks } = data;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">
          <HelpTarget help={HELP.weeks}>Week by week</HelpTarget>
        </CardTitle>
        <CardDescription>
          <HelpTarget help={HELP.matching}>
            {matchingWeeks === 0 ? 'No matching weeks in a row yet.' : `${matchingWeeks} matching ${matchingWeeks === 1 ? 'week' : 'weeks'} in a row.`}
          </HelpTarget>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Week</TableHead>
              <TableHead className="text-right max-sm:hidden">Sessions</TableHead>
              <TableHead className="text-right">
                <HelpTarget help={HELP.clockify}>Clockify</HelpTarget>
              </TableHead>
              <TableHead className="text-right">
                <HelpTarget help={HELP.vitalhis}>VitalHIS</HelpTarget>
              </TableHead>
              <TableHead className="max-sm:hidden">
                <HelpTarget help={HELP.toCheck}>To check</HelpTarget>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {weeks.map((w, i) => (
              <TableRow key={w.from} onClick={() => onPick(w.from)} aria-current={w.from === picked || undefined} className={cn('cursor-pointer', w.from === picked && 'bg-primary/5')}>
                <TableCell>
                  <button type="button" className="rounded-sm text-left font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                    {weekLabel(w)}
                  </button>
                  {i === 0 && <span className="block text-xs text-muted-foreground">This week</span>}
                  <span className="mt-1 block sm:hidden">
                    <WeekStatus week={w} />
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums max-sm:hidden">{w.sessions.toLocaleString()}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <Money cents={w.clockifyCents} currency={currency} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Money cents={w.vitalhisCents} currency={currency} />
                </TableCell>
                <TableCell className="max-sm:hidden">
                  <WeekStatus week={w} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function WeekStatus({ week: w }: { week: AmountWeek }) {
  if (w.sessions + w.waiting === 0) return <span className="text-xs text-muted-foreground">No sessions</span>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {w.differences > 0 ? (
        <Badge variant="outline" className="border-warning/40 bg-warning/10 font-normal text-warning tabular-nums">
          {w.differences.toLocaleString()} to check
        </Badge>
      ) : (
        w.sessions > 0 && (
          <Badge variant="outline" className="border-transparent bg-emerald-600/10 font-normal text-emerald-700 dark:text-emerald-400">
            All match
          </Badge>
        )
      )}
      {w.waiting > 0 && <span className="text-xs text-muted-foreground tabular-nums">{w.waiting.toLocaleString()} waiting</span>}
    </span>
  );
}

function DifferencesCard({ monday, latePercent, openId, onOpen }: { monday: string; latePercent: number; openId: string | null; onOpen: (id: string) => void }) {
  const q = useQuery({ queryKey: ['appointments', 'amounts-check', monday], queryFn: () => api<AmountWeekDetail>(`/amounts-check/weeks/${monday}`) });
  const byProblem = AMOUNT_PROBLEMS.map((problem) => ({ problem, list: q.data?.differences.filter((d) => d.problem === problem) ?? [] })).filter((g) => g.list.length > 0);
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">
          <HelpTarget help={HELP.differences}>Sessions that differ</HelpTarget>
        </CardTitle>
        {q.data && <CardDescription>{weekLabel(q.data.week)}. Late cancellations cost {latePercent}% of the normal price here.</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-5">
        {q.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : q.isError ? (
          <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
        ) : byProblem.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {q.data.week.sessions > 0 && <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
            {q.data.week.sessions > 0 ? 'Every amount matches Clockify.' : 'No sessions to compare this week.'}
          </p>
        ) : (
          byProblem.map((g) => <ProblemGroup key={g.problem} {...g} openId={openId} onOpen={onOpen} />)
        )}
      </CardContent>
    </Card>
  );
}

function ProblemGroup({ problem, list, openId, onOpen }: { problem: AmountProblem; list: AmountDifference[]; openId: string | null; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, FIRST_SHOWN);
  return (
    <section className="space-y-2">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-medium">
          {AMOUNT_PROBLEM_LABELS[problem]}
          <Badge variant="secondary" className="px-1.5 tabular-nums">
            {list.length}
          </Badge>
        </h3>
        <p className="text-xs text-muted-foreground">{WHAT_TO_DO[problem]}</p>
      </div>
      <ul className="divide-y rounded-md border">
        {shown.map((d) => (
          <li key={d.id} className={cn('flex items-center gap-1 pr-2 transition-colors duration-(--dur-fast)', d.id === openId && 'bg-primary/5')}>
            <button
              type="button"
              onClick={() => onOpen(d.id)}
              aria-current={d.id === openId || undefined}
              className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-left hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium">{d.clientName ?? 'No client'}</span>
                <span className="block text-xs text-muted-foreground">
                  {[`${formatDate(d.startAt)}, ${formatTime(d.startAt)}`, formatDuration(d.durationSeconds), d.serviceName ?? 'No service', d.staffName, d.priceGroup].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="ml-auto flex shrink-0 gap-5 text-right text-sm tabular-nums">
                <Side label="Clockify" cents={d.clockifyCents} rate={d.clockifyRateCents} currency={d.currency} />
                <Side label="VitalHIS" cents={d.vitalhisCents} rate={d.vitalhisRateCents} currency={d.currency} />
              </span>
            </button>
            {d.clientId && <OpenClientProfile clientId={d.clientId} name={d.clientName ?? 'client'} className="size-8" />}
          </li>
        ))}
      </ul>
      {list.length > FIRST_SHOWN && (
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </Button>
      )}
    </section>
  );
}

function Side({ label, cents, rate, currency }: { label: string; cents: number | null; rate: number | null; currency: string | null }) {
  return (
    <span className="block">
      <span className="block text-[11px] text-muted-foreground">{label}</span>
      <span className="block font-medium">{cents === null ? 'No price' : <Money cents={cents} currency={currency} />}</span>
      {rate !== null && (
        <span className="block text-[11px] text-muted-foreground">
          <Money cents={rate} currency={currency} /> / h
        </span>
      )}
    </span>
  );
}
