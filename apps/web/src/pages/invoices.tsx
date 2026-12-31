import { useState, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, format, parseISO, startOfWeek } from 'date-fns';
import { ChevronLeft, ChevronRight, Link2, MoreHorizontal, Receipt, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import {
  INVOICE_PROBLEM_LABELS,
  INVOICE_STATUS_LABELS,
  isAcceptable,
  isReviewReason,
  LEFT_OFF_LABELS,
  LEFT_OFF_REASONS,
  REVIEW_REASONS,
  type Invoice,
  type InvoiceList,
  type InvoiceProblem,
  type InvoiceWeek,
  type ProposedInvoice,
  type SquareWeek,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { INVOICES_HELP as HELP } from '@/components/invoices/help';
import { hoursLabel, InvoiceLines, InvoiceRow } from '@/components/invoices/invoice-row';
import { LinkCustomersDialog } from '@/components/invoices/link-customers';
import { OpenClientProfile } from '@/components/open-profile-button';
import { SectionTabs } from '@/components/section-tabs';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { OverviewWithAppointment } from '@/components/upcoming-warnings';
import { Money } from '@/lib/amounts';
import { api } from '@/lib/api';
import { formatDate, formatDuration, formatRelative, formatTime } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import { refreshInvoices } from '@/components/invoices/refresh';

const keyOf = (p: { clientId: string; kind: string; group: string | null }) => `${p.clientId}|${p.kind}|${p.group ?? ''}`;
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const lastWeek = () => iso(addDays(startOfWeek(new Date(), { weekStartsOn: 1 }), -7));
const weekLabel = (monday: string) => `${format(parseISO(monday), 'MMM d')} – ${format(addDays(parseISO(monday), 6), 'MMM d, yyyy')}`;
const sum = (list: readonly { totalCents: number }[]) => list.reduce((n, p) => n + p.totalCents, 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** On a phone, a card's buttons go under its title instead of squeezing it. */
const HEADER = 'max-sm:flex max-sm:flex-col max-sm:items-start';
const FIXABLE = 'border-destructive/40 font-normal text-destructive';
const AMBER = 'border-warning/40 bg-warning/10 font-normal text-warning';

/** Client invoices (/invoices, invoices.read): the weekly billing run, and what is still unpaid. */
export function InvoicesPage() {
  const allowed = useCan('invoices.read');
  const { week = lastWeek(), view = 'week' } = useSearch({ from: '/app/invoices' });
  const navigate = useNavigate();
  if (!allowed) return <NoAccess />;
  return (
    <>
      <PageHeader title="Invoices" help={HELP.page} />
      <SectionTabs
        label="Invoices"
        idPrefix="invoices-tab"
        active={view}
        tabs={[
          { id: 'week', label: 'Week' },
          { id: 'unpaid', label: 'Drafts and unpaid' },
        ]}
        onChange={(v) => void navigate({ to: '/invoices', search: { week, view: v }, replace: true })}
      />
      <div role="tabpanel" id={`invoices-tab-${view}`} aria-labelledby={`invoices-tab-btn-${view}`} className="space-y-6">
        {view === 'week' ? <WeekView key={week} week={week} onWeek={(w) => void navigate({ to: '/invoices', search: { week: w }, replace: true })} /> : <UnpaidView />}
      </div>
    </>
  );
}

// ─── One week ───

function WeekView({ week, onWeek }: { week: string; onWeek: (w: string) => void }) {
  const qc = useQueryClient();
  const canPrepare = useCan('invoices.prepare');
  // Under "appointments", so the week is worked out again whenever a session changes.
  const q = useQuery({ queryKey: ['appointments', 'invoices', week], queryFn: () => api<InvoiceWeek>(`/invoices/weeks/${week}`) });
  const canOpen = useCan('appointments.read');
  const [openId, setOpenId] = useState<string | null>(null);
  const open = canOpen ? { id: openId, onOpen: setOpenId } : null;
  const [linking, setLinking] = useState(false);
  const [found, setFound] = useState<SquareWeek['found'] | null>(null);
  const check = useMutation({
    mutationFn: () => api<SquareWeek>('/invoices/check', { method: 'POST', body: { week } }),
    onSuccess: async (r) => {
      setFound(r.found);
      await refreshInvoices(qc);
      toast.success(r.found.length ? `Up to date. ${plural(r.found.length, 'invoice')} already in Square from another app.` : 'Up to date with Square');
    },
    onError: (err) => toast.error(err.message),
  });
  const d = q.data;
  const move = (days: number) => onWeek(iso(addDays(parseISO(week), days)));
  const unlinked = new Set(d?.proposed.filter((p) => p.problems.includes('no_customer')).map((p) => p.clientId)).size;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Previous week" onClick={() => move(-7)}>
            <ChevronLeft />
          </Button>
          <span className="min-w-44 text-center text-sm font-medium tabular-nums">{weekLabel(week)}</span>
          <Button variant="outline" size="icon" aria-label="Next week" onClick={() => move(7)}>
            <ChevronRight />
          </Button>
        </div>
        {week !== lastWeek() && (
          <Button variant="ghost" size="sm" onClick={() => onWeek(lastWeek())}>
            Last week
          </Button>
        )}
        {d?.square && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {d.square === 'sandbox' && (
              <Badge variant="outline" className={AMBER}>
                Square test account
              </Badge>
            )}
            {canPrepare && (
              <Button variant="outline" size="sm" onClick={() => setLinking(true)}>
                <Link2 /> Link clients{unlinked > 0 && ` (${unlinked})`}
              </Button>
            )}
            <Button variant="outline" size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
              <RefreshCw className={cn(check.isPending && 'animate-spin')} /> {check.isPending ? 'Reading Square…' : 'Update from Square'}
            </Button>
          </div>
        )}
      </div>
      {q.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : q.isError ? (
        <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
      ) : (
        <>
          {!d!.square && (
            <Alert>
              <AlertTitle>Square isn’t connected yet</AlertTitle>
              <AlertDescription>You can look at the invoices here. To make them, whoever runs the server has to add the Square keys.</AlertDescription>
            </Alert>
          )}
          <OverviewWithAppointment openId={openId} onClose={() => setOpenId(null)}>
          <ReviewCard list={d!.leftOff.filter((l) => isReviewReason(l.reason))} open={open} />
          {d!.invoices.length > 0 && <MadeCard invoices={d!.invoices} help={HELP.made} title="Made in VitalHIS" />}
          {d!.proposed.length === 0 && d!.invoices.length === 0 ? (
            <EmptyState icon={<Receipt />} title="Nothing to invoice this week">
              There are no finished billable sessions. If you expected some, check the week, or sync from Clockify on Appointments.
            </EmptyState>
          ) : (
            <>
              <ProposedCard week={week} kind="sessions" list={d!.proposed.filter((p) => p.kind === 'sessions')} found={found} connected={!!d!.square} open={open} />
              <ProposedCard week={week} kind="late_fees" list={d!.proposed.filter((p) => p.kind === 'late_fees')} found={found} connected={!!d!.square} open={open} />
            </>
          )}
          <LeftOffCard week={d!} open={open} />
          </OverviewWithAppointment>
        </>
      )}
      {linking && <LinkCustomersDialog week={week} onClose={() => setLinking(false)} />}
    </>
  );
}

function ProblemBadge({ problem }: { problem: InvoiceProblem }) {
  return (
    <Badge variant="outline" className={isAcceptable(problem) ? AMBER : FIXABLE}>
      {INVOICE_PROBLEM_LABELS[problem]}
    </Badge>
  );
}

function ProposedCard({ week, kind, list, found, connected, open }: { week: string; kind: ProposedInvoice['kind']; list: ProposedInvoice[]; found: SquareWeek['found'] | null; connected: boolean; open: OpenSession }) {
  const qc = useQueryClient();
  const canPrepare = useCan('invoices.prepare');
  const fees = kind === 'late_fees';
  // What the person changed; the rest follows the default.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const elsewhere = (p: ProposedInvoice) => found?.find((f) => keyOf(f) === keyOf(p));
  const blocked = (p: ProposedInvoice) => p.problems.some((x) => !isAcceptable(x)) || !!elsewhere(p);
  // A fee, or something to check, is never ticked for them.
  const isTicked = (p: ProposedInvoice) => !blocked(p) && (ticked[keyOf(p)] ?? (!fees && p.problems.length === 0));
  const picked = list.filter(isTicked);
  const toCheck = list.filter((p) => p.problems.length > 0).length;
  const never = useMutation({
    mutationFn: (clientId: string) => api(`/invoices/clients/${clientId}`, { method: 'PUT', body: { invoiced: false } }),
    onSuccess: () => refreshInvoices(qc),
    onError: (err) => toast.error(err.message),
  });

  async function make() {
    setConfirming(false);
    const failed: Record<string, string> = {};
    // One at a time, so a problem with one never stops the others and Square isn't flooded.
    for (const [i, p] of picked.entries()) {
      setProgress({ done: i, of: picked.length });
      try {
        await api<Invoice>('/invoices', { method: 'POST', body: { week, clientId: p.clientId, kind: p.kind, group: p.group ?? '', expectedCents: p.totalCents, accept: p.problems } });
      } catch (err) {
        failed[keyOf(p)] = err instanceof Error ? err.message : 'It couldn’t be made.';
      }
    }
    setProgress(null);
    setErrors(failed);
    await refreshInvoices(qc);
    const made = picked.length - Object.keys(failed).length;
    if (made) toast.success(`${plural(made, 'draft')} made in Square`);
    if (made < picked.length) toast.error(`${plural(picked.length - made, 'invoice')} couldn’t be made. The reason is under each one.`);
  }

  if (list.length === 0) return null;
  return (
    <Card className="gap-3">
      <CardHeader className={HEADER}>
        <CardTitle className="text-base">
          <HelpTarget help={fees ? HELP.lateFees : HELP.toInvoice}>{fees ? 'Late cancellations and no-shows' : 'Ready to invoice'}</HelpTarget>
        </CardTitle>
        {!fees && (
          <CardDescription>
            {plural(list.length, 'invoice')}, {hoursLabel(list.reduce((n, p) => n + p.hours, 0))}, <Money cents={sum(list)} currency={list[0]!.currency} />.{' '}
            {toCheck > 0 && <HelpTarget help={HELP.problems}>{toCheck} to check</HelpTarget>}
          </CardDescription>
        )}
        {canPrepare && connected && (
          <CardAction>
            <Button disabled={picked.length === 0 || !!progress} onClick={() => setConfirming(true)}>
              {progress ? `Making ${progress.done + 1} of ${progress.of}…` : picked.length ? `Make ${plural(picked.length, 'draft')}` : 'Make drafts'}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-md border">
          {list.map((p) => {
            const other = elsewhere(p);
            return (
              <InvoiceRow
                key={keyOf(p)}
                name={p.clientName}
                detail={fees ? plural(p.sessions.length, 'session') : [p.group, plural(p.sessions.length, 'session'), hoursLabel(p.hours)].filter(Boolean).join(' · ')}
                amount={p.totalCents}
                currency={p.currency}
                error={errors[keyOf(p)]}
                check={canPrepare && connected ? { checked: isTicked(p), disabled: blocked(p) || !!progress, label: `Invoice for ${p.clientName}, ${fees ? 'late cancellations' : p.group}`, onChange: (v) => setTicked({ ...ticked, [keyOf(p)]: v }) } : undefined}
                badges={
                  p.problems.length > 0 || other ? (
                    <>
                      {p.problems.map((x) => (
                        <ProblemBadge key={x} problem={x} />
                      ))}
                      {other && (
                        <Badge variant="outline" className={other.totalCents === p.totalCents ? 'font-normal' : AMBER}>
                          In Square{other.number ? ` #${other.number}` : ''}: <Money cents={other.totalCents} currency={p.currency} />
                          {other.totalCents === p.totalCents ? ', same amount' : ', different amount'}
                        </Badge>
                      )}
                    </>
                  ) : undefined
                }
                actions={
                  <>
                    <OpenClientProfile clientId={p.clientId} name={p.clientName} className="size-8" />
                    {canPrepare && (
                      <RowMenu label={`More for ${p.clientName}`}>
                        <DropdownMenuItem onSelect={() => never.mutate(p.clientId)}>Never invoice this client</DropdownMenuItem>
                      </RowMenu>
                    )}
                  </>
                }
              >
                <InvoiceLines title={p.title} lines={p.lines} currency={p.currency} fees={fees} />
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {p.sessions.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <SessionLink id={s.id} open={open}>
                        {[`${formatDate(s.startAt)}, ${formatTime(s.startAt)}`, s.serviceName ?? 'No service', s.staffName, s.billedSeconds === s.durationSeconds ? formatDuration(s.durationSeconds) : `${formatDuration(s.durationSeconds)}, billed ${formatDuration(s.billedSeconds)}`].filter(Boolean).join(' · ')}
                      </SessionLink>
                      {s.problems.map((x) => (
                        <ProblemBadge key={x} problem={x} />
                      ))}
                    </li>
                  ))}
                </ul>
              </InvoiceRow>
            );
          })}
        </ul>
        {found && list.some(elsewhere) && (
          <p className="mt-2 text-xs text-muted-foreground">
            <HelpTarget help={HELP.inSquare}>Some of these are already in Square, made outside VitalHIS.</HelpTarget>
          </p>
        )}
      </CardContent>
      {confirming && (
        <Dialog open onOpenChange={(o) => !o && setConfirming(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Make {plural(picked.length, 'draft')} in Square?</DialogTitle>
              <DialogDescription>
                {plural(picked.length, 'invoice')} for <Money cents={sum(picked)} currency={picked[0]?.currency ?? null} />. Nobody is emailed: you can check the drafts first, then send them from here.
              </DialogDescription>
            </DialogHeader>
            <AcceptedList list={picked} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                Not now
              </Button>
              <Button onClick={() => void make()}>Make {plural(picked.length, 'draft')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/** What someone accepts by going on. */
function AcceptedList({ list }: { list: ProposedInvoice[] }) {
  const odd = list.filter((p) => p.problems.length > 0);
  if (!odd.length) return null;
  return (
    <Alert>
      <AlertTitle>You ticked {plural(odd.length, 'invoice')} with something to check</AlertTitle>
      <AlertDescription>
        <ul className="max-h-40 overflow-y-auto">
          {odd.map((p) => (
            <li key={keyOf(p)}>
              {p.clientName}: {p.problems.map((x) => INVOICE_PROBLEM_LABELS[x].toLowerCase()).join(', ')}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8" aria-label={label}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Opens a session's details beside the page; null for someone who can't see sessions. */
type OpenSession = { id: string | null; onOpen: (id: string) => void } | null;
type LeftOff = InvoiceWeek['leftOff'][number];

function SessionLink({ id, open, children }: { id: string; open: OpenSession; children: ReactNode }) {
  if (!open) return <span>{children}</span>;
  return (
    <button type="button" onClick={() => open.onOpen(id)} aria-current={id === open.id || undefined} className={cn('rounded-sm text-left underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', id === open.id && 'text-primary')}>
      {children}
    </button>
  );
}

/** Sessions someone has to decide about first: they're on no invoice until then. */
function ReviewCard({ list, open }: { list: LeftOff[]; open: OpenSession }) {
  if (list.length === 0) return null;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">
          <HelpTarget help={HELP.review}>Review first</HelpTarget>
        </CardTitle>
        <CardDescription>{plural(list.length, 'session')} on no invoice until you decide.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {REVIEW_REASONS.map((reason) => ({ reason, of: list.filter((l) => l.reason === reason) }))
          .filter((g) => g.of.length > 0)
          .map((g) => (
            <section key={g.reason} className="space-y-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                {LEFT_OFF_LABELS[g.reason]}
                <Badge variant="secondary" className="px-1.5 tabular-nums">
                  {g.of.length}
                </Badge>
              </h3>
              <ul className="divide-y rounded-md border">
                {g.of.map((s) => (
                  <li key={s.id} className={cn('flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2', s.id === open?.id && 'bg-primary/5')}>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{s.clientName}</span>
                      <span className="block text-xs text-muted-foreground">{sessionText(s)}</span>
                      {g.reason !== 'unconfirmed' && <span className="block text-xs text-warning">{whyReview(s)}</span>}
                    </span>
                    {open && (
                      <Button variant="outline" size="sm" className="ml-auto" aria-label={`Open the session of ${s.clientName}, ${formatDate(s.startAt)}`} onClick={() => open.onOpen(s.id)}>
                        Open
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </CardContent>
    </Card>
  );
}

const sessionText = (s: LeftOff) => [`${formatDate(s.startAt)}, ${formatTime(s.startAt)}`, s.serviceName ?? 'No service', s.staffName, formatDuration(s.durationSeconds)].filter(Boolean).join(' · ');
const whyReview = (s: LeftOff) =>
  s.reason === 'unknown_status' ? `Status: ${s.status}` : s.tag ? `Status “${s.status}”, tag “${s.tag}”` : `Status “${s.status}”, on a cancellation fee service`;

function LeftOffCard({ week, open }: { week: InvoiceWeek; open: OpenSession }) {
  const qc = useQueryClient();
  const canPrepare = useCan('invoices.prepare');
  const again = useMutation({
    mutationFn: (clientId: string) => api(`/invoices/clients/${clientId}`, { method: 'PUT', body: { invoiced: true } }),
    onSuccess: () => refreshInvoices(qc),
    onError: (err) => toast.error(err.message),
  });
  const rest = week.leftOff.filter((l) => !isReviewReason(l.reason));
  if (rest.length === 0 && week.notInvoiced.length === 0) return null;
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-base">
          <HelpTarget help={HELP.leftOff}>Not on an invoice</HelpTarget>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {LEFT_OFF_REASONS.map((reason) => ({ reason, list: rest.filter((l) => l.reason === reason) }))
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <details key={g.reason} className="rounded-md border px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium">
                {LEFT_OFF_LABELS[g.reason]} <span className="font-normal text-muted-foreground tabular-nums">({g.list.length})</span>
              </summary>
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                {g.list.map((s) => (
                  <li key={s.id}>
                    <SessionLink id={s.id} open={open}>
                      {[s.clientName ?? 'No client', sessionText(s), s.reason === 'tag' ? s.tag : s.status].filter(Boolean).join(' · ')}
                    </SessionLink>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        {week.notInvoiced.length > 0 && (
          <div className="rounded-md border px-3 py-2 text-sm">
            <p className="font-medium">
              <HelpTarget help={HELP.notInvoiced}>Clients that are never invoiced</HelpTarget>
            </p>
            <ul className="mt-1 divide-y">
              {week.notInvoiced.map((c) => (
                <li key={c.clientId} className="flex items-center justify-between gap-2 py-1">
                  {c.clientName}
                  {canPrepare && (
                    <Button variant="ghost" size="sm" disabled={again.isPending} onClick={() => again.mutate(c.clientId)}>
                      Invoice again
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Invoices in Square ───

function UnpaidView() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['invoices', 'open'], queryFn: () => api<InvoiceList>('/invoices') });
  const check = useMutation({
    mutationFn: () => api('/invoices/check', { method: 'POST', body: {} }),
    onSuccess: async () => {
      await refreshInvoices(qc);
      toast.success('Up to date with Square');
    },
    onError: (err) => toast.error(err.message),
  });
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />;
  const list = q.data.invoices;
  if (list.length === 0)
    return (
      <EmptyState icon={<Receipt />} title="Nothing waiting">
        Every invoice made in VitalHIS is paid, refunded or cancelled.
      </EmptyState>
    );
  return (
    <>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
          <RefreshCw className={cn(check.isPending && 'animate-spin')} /> {check.isPending ? 'Reading Square…' : 'Update from Square'}
        </Button>
      </div>
      <MadeCard invoices={list} title="Drafts and unpaid" help={HELP.unpaid} weeks />
    </>
  );
}

function StatusBadge({ invoice: i }: { invoice: Invoice }) {
  if (i.overdue)
    return (
      <Badge variant="outline" className={FIXABLE}>
        Overdue
      </Badge>
    );
  const paid = i.status === 'paid';
  return (
    <Badge variant="outline" className={cn('font-normal', paid && 'border-transparent bg-emerald-600/10 text-emerald-700 dark:text-emerald-400', (i.status === 'creating' || i.status === 'part_paid') && AMBER, i.status === 'cancelled' && 'text-muted-foreground')}>
      {INVOICE_STATUS_LABELS[i.status]}
    </Badge>
  );
}

function MadeCard({ invoices, title, help, weeks = false }: { invoices: Invoice[]; title: string; help: (typeof HELP)[keyof typeof HELP]; weeks?: boolean }) {
  const qc = useQueryClient();
  const canSend = useCan('invoices.send');
  const canPrepare = useCan('invoices.prepare');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState<Invoice | null>(null);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const drafts = invoices.filter((i) => i.status === 'draft');
  const picked = drafts.filter((i) => ticked.has(i.id));
  const live = invoices.filter((i) => i.status !== 'cancelled');
  const refresh = () => refreshInvoices(qc);
  const act = useMutation({
    mutationFn: ({ id, what }: { id: string; what: 'retry' | 'cancel' }) => api<Invoice>(`/invoices/${id}/${what}`, { method: 'POST', body: {} }),
    onSuccess: (_r, { what }) => toast.success(what === 'cancel' ? 'Invoice cancelled. Its sessions can be invoiced again.' : 'Draft made in Square'),
    onError: (err) => toast.error(err.message),
    onSettled: async () => {
      setCancelling(null);
      await refresh();
    },
  });

  async function sendAll() {
    setSending(false);
    const failed: Record<string, string> = {};
    for (const [n, i] of picked.entries()) {
      setProgress({ done: n, of: picked.length });
      try {
        await api<Invoice>(`/invoices/${i.id}/send`, { method: 'POST', body: { acceptChanges: i.changedSessions > 0 } });
      } catch (err) {
        failed[i.id] = err instanceof Error ? err.message : 'It couldn’t be sent.';
      }
    }
    setProgress(null);
    setErrors(failed);
    setTicked(new Set(Object.keys(failed)));
    await refresh();
    const sent = picked.length - Object.keys(failed).length;
    if (sent) toast.success(`${plural(sent, 'invoice')} sent`);
    if (sent < picked.length) toast.error(`${plural(picked.length - sent, 'invoice')} couldn’t be sent. The reason is under each one.`);
  }

  const changed = picked.filter((i) => i.changedSessions > 0);
  return (
    <Card className="gap-3">
      <CardHeader className={HEADER}>
        <CardTitle className="text-base">
          <HelpTarget help={help}>{title}</HelpTarget>
        </CardTitle>
        <CardDescription>
          {plural(live.length, 'invoice')}, <Money cents={sum(live)} currency={invoices[0]!.currency} />. Paid: <Money cents={live.reduce((n, i) => n + i.paidCents, 0)} currency={invoices[0]!.currency} />.
        </CardDescription>
        {canSend && drafts.length > 0 && (
          <CardAction className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={!!progress} onClick={() => setTicked(picked.length === drafts.length ? new Set() : new Set(drafts.map((i) => i.id)))}>
              {picked.length === drafts.length ? 'Untick all' : 'Tick all drafts'}
            </Button>
            <Button size="sm" disabled={picked.length === 0 || !!progress} onClick={() => setSending(true)}>
              <Send /> {progress ? `Sending ${progress.done + 1} of ${progress.of}…` : picked.length ? `Send ${picked.length}` : 'Send'}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-md border">
          {invoices.map((i) => (
            <InvoiceRow
              key={i.id}
              name={i.clientName}
              detail={[i.number && `#${i.number}`, i.kind === 'late_fees' ? 'Late cancellation fees' : `${i.group} · ${hoursLabel(i.hours)}`, weeks && `week of ${format(parseISO(i.week), 'MMM d')}`, `due ${format(parseISO(i.dueDate), 'MMM d')}`].filter(Boolean).join(' · ')}
              amount={i.totalCents}
              currency={i.currency}
              error={errors[i.id]}
              check={canSend && drafts.length > 0 ? { checked: ticked.has(i.id) && i.status === 'draft', disabled: i.status !== 'draft' || !!progress, label: `Send the invoice for ${i.clientName}`, onChange: (v) => setTicked(new Set(v ? [...ticked, i.id] : [...ticked].filter((x) => x !== i.id))) } : undefined}
              badges={
                <>
                  <StatusBadge invoice={i} />
                  {i.changedSessions > 0 && i.status !== 'cancelled' && (
                    <Badge variant="outline" className={AMBER}>
                      {plural(i.changedSessions, 'session')} changed
                    </Badge>
                  )}
                </>
              }
              actions={
                canPrepare && ['creating', 'draft', 'sent'].includes(i.status) ? (
                  <RowMenu label={`More for the invoice of ${i.clientName}`}>
                    {i.status === 'creating' && <DropdownMenuItem onSelect={() => act.mutate({ id: i.id, what: 'retry' })}>Try again</DropdownMenuItem>}
                    <DropdownMenuItem onSelect={() => setCancelling(i)}>Cancel this invoice</DropdownMenuItem>
                  </RowMenu>
                ) : undefined
              }
            >
              <InvoiceLines title={i.title} lines={i.lines} currency={i.currency} fees={i.kind === 'late_fees'} />
              {i.changedSessions > 0 && i.status !== 'cancelled' && (
                <p className="text-xs text-muted-foreground">
                  <HelpTarget help={HELP.changed}>A session was changed after this invoice was made.</HelpTarget>
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {i.sentAt ? `Sent ${formatDate(i.sentAt)}. ` : ''}
                {i.checkedAt ? `Last read from Square ${formatRelative(i.checkedAt)}.` : 'Square hasn’t confirmed this invoice.'}
              </p>
            </InvoiceRow>
          ))}
        </ul>
      </CardContent>
      {sending && (
        <Dialog open onOpenChange={(o) => !o && setSending(false)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Send {plural(picked.length, 'invoice')}?</DialogTitle>
              <DialogDescription>
                Square emails them to the families now, <Money cents={sum(picked)} currency={picked[0]?.currency ?? null} /> in total. An email can’t be taken back.
              </DialogDescription>
            </DialogHeader>
            {changed.length > 0 && (
              <Alert>
                <AlertTitle>{plural(changed.length, 'invoice')} may be out of date</AlertTitle>
                <AlertDescription>A session was changed after the draft was made: {changed.map((i) => i.clientName).join(', ')}. To bill the new hours, cancel the draft and make it again.</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setSending(false)}>
                Not now
              </Button>
              <Button onClick={() => void sendAll()}>Send {plural(picked.length, 'invoice')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {cancelling && (
        <Dialog open onOpenChange={(o) => !o && setCancelling(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Cancel this invoice?</DialogTitle>
              <DialogDescription>
                {cancelling.clientName}, <Money cents={cancelling.totalCents} currency={cancelling.currency} />.{' '}
                {cancelling.status === 'sent' ? 'The family already received it. Square cancels it, so it can’t be paid any more.' : 'The draft is deleted in Square. The family never saw it.'} Its sessions can then be invoiced again.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCancelling(null)}>
                Keep it
              </Button>
              <Button variant="destructive" disabled={act.isPending} onClick={() => act.mutate({ id: cancelling.id, what: 'cancel' })}>
                {act.isPending ? 'Cancelling…' : 'Cancel invoice'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}
