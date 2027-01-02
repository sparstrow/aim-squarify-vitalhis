import { useMemo, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CalendarX2, ChartColumn, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { CANCELLATION_KINDS, THERAPIES, THERAPY_LABELS, type Cancellations, type CancelledSession, type FreeCancellationClient, type Therapy, type TimeOffState } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AppointmentDetailsPane, AppointmentEditSheet } from '@/components/appointment-panel';
import { CancellationCharts, DECIDED, Dot, FreeStrip, KIND_COLORS, KIND_LABELS, monthLabel, sumOf, type KindFilter } from '@/components/cancellations/charts';
import { CANCELLATIONS_HELP as HELP } from '@/components/cancellations/help';
import { CancellationHistoryPane } from '@/components/cancellations/history-pane';
import { OutcomeBadge, sessionWhen } from '@/components/cancellations/outcome';
import { StatusTabs } from '@/components/data-table/status-tabs';
import { TIGHT, ToolRow } from '@/components/data-table/tool-row';
import { HelpTarget } from '@/components/help/help-target';
import { PhoneMore } from '@/components/phone-more';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { useStoredSwitch } from '@/lib/stored-switch';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

const ALL = 'all';
const nextMonth = (m: string, by: 1 | -1) => {
  const at = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}`;
};

/** Cancellations (/cancellations, appointments.read): cancelled and missed sessions by kind, and who has a free one left. */
export function CancellationsPage() {
  const allowed = useCan('appointments.read');
  const phone = usePhone();
  const params = useSearch({ from: '/app/cancellations' });
  const navigate = useNavigate();
  const [therapy, setTherapy] = useState<Therapy | typeof ALL>(ALL);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<string>(ALL);
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [wideCharts, setWideCharts] = useStoredSwitch('vitalhis.cancellations.charts', true);
  const [phoneCharts, setPhoneCharts] = useState(false);

  const query = new URLSearchParams({ ...(params.month ? { month: params.month } : {}), ...(therapy === ALL ? {} : { therapy }) }).toString();
  const q = useQuery({
    // Under "appointments", so it's read again whenever a session changes.
    queryKey: ['appointments', 'cancellations', params.month ?? 'now', therapy],
    queryFn: () => api<Cancellations>(`/cancellations${query ? `?${query}` : ''}`),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const data = q.data;
  const kind: KindFilter = params.kind ?? (data?.rules.freePerMonth === 0 ? ALL : 'free');
  const free = kind === 'free';
  const needle = search.trim().toLowerCase();

  const sessions = useMemo(() => (data?.sessions ?? []).filter((s) => kind === ALL || s.kind === kind), [data, kind]);
  const listed = useMemo(
    () => sessions.filter((s) => (tab === ALL || s.timeOff?.state === tab) && (!needle || [s.clientName, s.staffName].some((n) => n?.toLowerCase().includes(needle)))),
    [sessions, tab, needle],
  );
  const clients = useMemo(
    () => (data?.clients ?? []).filter((c) => (tab === ALL || (tab === 'left' ? c.left > 0 : tab === 'used' ? c.used > 0 : !!c.billed)) && (!needle || c.name.toLowerCase().includes(needle))),
    [data, tab, needle],
  );
  if (!allowed) return <NoAccess />;

  const go = (to: { month?: string; kind?: KindFilter }) => {
    setTab(ALL);
    void navigate({ to: '/cancellations', search: { month: to.month ?? params.month, kind: to.kind ?? params.kind }, replace: true });
  };
  const showClient = (c: { id: string; name: string }) => {
    setSessionId(null);
    setClient(c);
  };
  const charts = phone ? phoneCharts : wideCharts;
  const leftWord = data && data.month < data.thisMonth ? 'Not used' : 'Available';
  const month = data && data.months.find((m) => m.month === data.month);
  const kinds: KindFilter[] = [ALL, ...CANCELLATION_KINDS.filter((k) => k !== 'other' || k === kind || data?.months.some((m) => m.counts.other))];
  const tabs = free
    ? [
        { id: ALL, label: 'All', count: data?.clients.length },
        { id: 'left', label: leftWord, count: data?.clients.filter((c) => c.left > 0).length },
        { id: 'used', label: 'Used', count: data?.clients.filter((c) => c.used > 0).length },
        ...(month?.billed === undefined ? [] : [{ id: 'charged', label: 'Charged', count: data?.clients.filter((c) => c.billed).length }]),
      ]
    : kind === 'therapist'
      ? [{ id: ALL, label: 'All', count: sessions.length }, ...(Object.keys(DECIDED) as TimeOffState[]).map((s) => ({ id: s as string, label: DECIDED[s].label, count: sessions.filter((x) => x.timeOff?.state === s).length })).filter((t) => t.count > 0 || t.id === tab)]
      : [];
  // With the tools; on a phone just above the list.
  const filterTabs = tabs.length > 0 && <StatusTabs className="shrink-0 max-md:self-start" items={tabs} value={tab} onChange={setTab} label={free ? 'Filter clients' : 'Filter by decision'} />;

  return (
    <>
      <ToolRow>
        <PageHeader inToolbar title="Cancellations" help={HELP.page} />
        <div className="flex items-center max-md:w-full max-md:justify-between">
          <Button variant="ghost" size="icon" className="size-8" aria-label="Previous month" disabled={!data} onClick={() => go({ month: nextMonth(data!.month, -1) })}>
            <ChevronLeft />
          </Button>
          <h2 className="min-w-32 text-center text-sm font-medium whitespace-nowrap" aria-live="polite">
            {data ? monthLabel(data.month) : 'Loading…'}
          </h2>
          <Button variant="ghost" size="icon" className="size-8" aria-label="Next month" disabled={!data || data.month >= data.lastMonth} onClick={() => go({ month: nextMonth(data!.month, 1) })}>
            <ChevronRight />
          </Button>
        </div>
        <div className="flex items-center gap-1 max-md:w-full">
          <Select value={kind} onValueChange={(v) => go({ kind: v as KindFilter })}>
            <SelectTrigger size="sm" aria-label="Kind of cancellation" className="font-medium max-md:flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {kinds.map((k) => (
                <SelectItem key={k} value={k}>
                  {k === ALL ? 'All cancellations' : KIND_LABELS[k]} {month && <span className="text-muted-foreground tabular-nums">({sumOf(month.counts, k)})</span>}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <HelpTarget help={HELP.kind} current={kind}>
            <span className="sr-only">Kind of cancellation</span>
          </HelpTarget>
        </div>
        {!phone && filterTabs}
        <Button variant="outline" size="sm" className="gap-1.5 text-xs md:order-last md:ml-auto" aria-pressed={charts} title={charts ? 'Hide charts' : 'Show charts'} onClick={() => (phone ? setPhoneCharts(!charts) : setWideCharts(!charts))}>
          <ChartColumn className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className={TIGHT.label}>{charts ? 'Hide charts' : 'Show charts'}</span>
        </Button>
        <PhoneMore label="Search and filter">
          <div className={cn('relative min-w-0 max-md:flex-1 md:w-44 md:min-w-32', TIGHT.search)}>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input type="search" aria-label={free ? 'Search clients' : 'Search clients and therapists'} placeholder={free ? 'Client' : 'Client or therapist'} className="h-8 pl-8 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />
          </div>
          <Select value={therapy} onValueChange={(v) => setTherapy(v as Therapy | typeof ALL)}>
            <SelectTrigger size="sm" aria-label="Service" className="text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All services</SelectItem>
              {THERAPIES.map((t) => (
                <SelectItem key={t} value={t}>
                  {THERAPY_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </PhoneMore>
      </ToolRow>

      {q.isPending ? (
        <div className="space-y-3" role="status" aria-label="Loading cancellations">
          <Skeleton className="h-36" />
          <Skeleton className="h-72" />
        </div>
      ) : q.isError || !data ? (
        <ErrorState message={q.error?.message ?? 'Try again.'} onRetry={() => void q.refetch()} />
      ) : (
        <div className={cn('flex min-h-0 flex-1 flex-col gap-3 transition-opacity duration-(--dur-fast)', q.isPlaceholderData && 'opacity-60')}>
          {(phone || wideCharts) && (
            <CancellationCharts data={data} sessions={sessions} kind={kind} leftWord={leftWord} open={charts} onMonth={(m) => go({ month: m })} onPerson={(p, who) => (who === 'client' ? showClient(p) : setSearch(p.name))} />
          )}
          {phone && filterTabs}
          {/* From `md` up the list takes the height that's left and scrolls by itself. */}
          <div className="flex min-w-0 flex-1 items-stretch gap-4 md:min-h-72 md:[contain:size]">
            <div className="flex min-w-0 flex-1 flex-col">
              {free && data.rules.freePerMonth === 0 ? (
                <EmptyState icon={<CalendarX2 />} title="No free cancellations">
                  Clients get none per month. That’s set in Settings → Cancellations.
                </EmptyState>
              ) : (free ? clients : listed).length === 0 ? (
                <EmptyState icon={<CalendarX2 />} title={needle || tab !== ALL ? 'Nothing matches' : free ? 'No sessions this month' : 'Nothing cancelled this month'}>
                  {needle || tab !== ALL ? 'Try another name or filter.' : 'Pick another month or kind.'}
                </EmptyState>
              ) : free ? (
                <FreeList clients={clients} data={data} leftWord={leftWord} openId={client?.id ?? null} onOpen={showClient} phone={phone} />
              ) : (
                <SessionList sessions={listed} openId={sessionId} onClient={showClient} onSession={setSessionId} phone={phone} />
              )}
            </div>
            {sessionId ? (
              <AppointmentDetailsPane key={sessionId} id={sessionId} onClose={() => setSessionId(null)} onEdit={() => setEditingId(sessionId)} onOpen={setSessionId} />
            ) : (
              client && <CancellationHistoryPane key={client.id} client={client} month={data.month} onClose={() => setClient(null)} onOpen={setSessionId} />
            )}
          </div>
          {/* A therapist change replaces the session: its old details are gone, so the pane closes. */}
          <AppointmentEditSheet id={editingId} open={!!editingId} onClose={() => setEditingId(null)} onReplaced={(oldId) => oldId === sessionId && setSessionId(null)} />
        </div>
      )}
    </>
  );
}

const FRAME = 'min-h-0 flex-1 overflow-auto rounded-lg border';
const HEAD = 'sticky top-0 z-10 bg-muted shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0';
const NAME = 'rounded-sm text-left font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
const CARD = 'flex w-full items-center gap-3 px-1 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset';

function FreeBadge({ client: c, leftWord }: { client: FreeCancellationClient; leftWord: string }) {
  const some = c.left > 0;
  return (
    <Badge variant="outline" className={cn('shrink-0 border-transparent font-medium', some && leftWord === 'Available' ? 'bg-sky-500/15 text-sky-800 dark:text-sky-300' : 'bg-muted text-muted-foreground')}>
      {some && c.used > 0 ? `${c.left} left` : some ? leftWord : 'Used'}
    </Badge>
  );
}

type SortKey = 'name' | 'usedAt' | 'total';
const totalUsed = (c: FreeCancellationClient) => c.history.reduce((n, h) => n + (h?.used ?? 0), 0);

function FreeList({ clients, data, leftWord, openId, onOpen, phone }: { clients: FreeCancellationClient[]; data: Cancellations; leftWord: string; openId: string | null; onOpen: (c: { id: string; name: string }) => void; phone: boolean }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false });
  const billing = data.months.some((m) => m.billed !== undefined);
  const sorted = useMemo(() => {
    const value = (c: FreeCancellationClient) => (sort.key === 'total' ? totalUsed(c) : Date.parse(c.usedAt.at(-1) ?? '') || 0);
    const list = [...clients];
    if (sort.key === 'name') return sort.desc ? list.reverse() : list;
    return list.sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
  }, [clients, sort]);

  if (phone)
    return (
      <ul className="divide-y border-t">
        {sorted.map((c) => (
          <li key={c.id}>
            <button type="button" className={CARD} onClick={() => onOpen(c)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {c.usedAt.length ? [sessionWhen(c.usedAt.at(-1)!), c.billed ? `${c.billed} charged` : null].filter(Boolean).join(', ') : c.serviceNames.join(', ')}
                </span>
              </span>
              <span className="flex flex-col items-end gap-1">
                <FreeBadge client={c} leftWord={leftWord} />
                <FreeStrip client={c} months={data.months} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    );

  const head = (key: SortKey, label: string) => {
    const on = sort.key === key;
    const Arrow = sort.desc ? ArrowDown : ArrowUp;
    return (
      <button type="button" className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => setSort({ key, desc: on ? !sort.desc : key !== 'name' })}>
        {label}
        {on && <Arrow className="size-3" aria-hidden="true" />}
      </button>
    );
  };
  const order = (key: SortKey) => (sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined);
  return (
    <Table containerClassName={FRAME}>
      <TableHeader className={HEAD}>
        <TableRow>
          <TableHead aria-sort={order('name')}>{head('name', 'Client')}</TableHead>
          <TableHead className="max-xl:hidden">Services</TableHead>
          <TableHead>{leftWord === 'Available' && data.month === data.thisMonth ? 'This month' : monthLabel(data.month)}</TableHead>
          <TableHead aria-sort={order('usedAt')}>{head('usedAt', 'Used on')}</TableHead>
          {billing && (
            <TableHead>
              <HelpTarget help={HELP.charged}>Charged</HelpTarget>
            </TableHead>
          )}
          <TableHead>
            <HelpTarget help={HELP.history}>12 months</HelpTarget>
          </TableHead>
          <TableHead aria-sort={order('total')}>{head('total', 'Total')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((c) => (
          <TableRow key={c.id} className={cn('cursor-pointer', c.id === openId && 'bg-primary/5')} onClick={() => onOpen(c)}>
            <TableCell>
              <button type="button" className={NAME}>{c.name}</button>
            </TableCell>
            <TableCell className="max-w-64 truncate text-muted-foreground max-xl:hidden" title={c.serviceNames.join(', ')}>{c.serviceNames.join(', ')}</TableCell>
            <TableCell><FreeBadge client={c} leftWord={leftWord} /></TableCell>
            <TableCell className="whitespace-nowrap tabular-nums">{c.usedAt.length ? sessionWhen(c.usedAt.at(-1)!) : '—'}{c.usedAt.length > 1 && <span className="text-muted-foreground"> +{c.usedAt.length - 1}</span>}</TableCell>
            {billing && <TableCell className="tabular-nums">{c.billed || '—'}</TableCell>}
            <TableCell><FreeStrip client={c} months={data.months} /></TableCell>
            <TableCell className="tabular-nums">{totalUsed(c)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function SessionList({ sessions, openId, onClient, onSession, phone }: { sessions: CancelledSession[]; openId: string | null; onClient: (c: { id: string; name: string }) => void; onSession: (id: string) => void; phone: boolean }) {
  const kindOf = (s: CancelledSession) => (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Dot color={KIND_COLORS[s.kind]} />
      {KIND_LABELS[s.kind]}
    </span>
  );
  if (phone)
    return (
      <ul className="divide-y border-t">
        {sessions.map((s) => (
          <li key={s.id}>
            <button type="button" className={CARD} onClick={() => onSession(s.id)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{s.clientName}</span>
                <span className="block text-xs text-muted-foreground">{sessionWhen(s.startAt)}</span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  {kindOf(s)}
                  {s.staffName}
                </span>
              </span>
              <OutcomeBadge session={s} />
            </button>
          </li>
        ))}
      </ul>
    );
  return (
    <Table containerClassName={FRAME}>
      <TableHeader className={HEAD}>
        <TableRow>
          <TableHead>Session</TableHead>
          <TableHead>Client</TableHead>
          <TableHead className="max-xl:hidden">Service</TableHead>
          <TableHead>Therapist</TableHead>
          <TableHead>Kind</TableHead>
          <TableHead>
            <HelpTarget help={HELP.decided}>What happened</HelpTarget>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sessions.map((s) => (
          <TableRow key={s.id} className={cn('cursor-pointer', s.id === openId && 'bg-primary/5')} onClick={() => onSession(s.id)}>
            <TableCell>
              <button type="button" className={cn(NAME, 'font-normal whitespace-nowrap tabular-nums')}>{sessionWhen(s.startAt)}</button>
            </TableCell>
            <TableCell>
              <button
                type="button"
                className={NAME}
                onClick={(e) => {
                  e.stopPropagation();
                  onClient({ id: s.clientId, name: s.clientName });
                }}
              >
                {s.clientName}
              </button>
            </TableCell>
            <TableCell className="max-w-56 truncate text-muted-foreground max-xl:hidden">{s.serviceName ?? '—'}</TableCell>
            <TableCell>{s.staffName ?? '—'}</TableCell>
            <TableCell>{kindOf(s)}</TableCell>
            <TableCell><OutcomeBadge session={s} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
