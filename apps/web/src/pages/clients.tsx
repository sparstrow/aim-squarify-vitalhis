import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { AlertTriangle, ChevronLeft, ChevronRight, Search, UsersRound, X } from 'lucide-react';
import { CLIENT_PAGE_SIZES, type Client, type ClientsResponse } from '@vitalhis/shared';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ClientDetailsPane, priceGroupsQuery, servicesQuery } from '@/components/client-panel';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

type Status = 'active' | 'archived' | 'all';
type PageSize = (typeof CLIENT_PAGE_SIZES)[number];
const ALL = 'all';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function SessionCell({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <>
      {formatDate(iso)}
      <span className="block text-xs text-muted-foreground">{formatRelative(iso)}</span>
    </>
  );
}

function Services({ services }: { services: Client['services'] }) {
  if (!services.length) return <span className="text-muted-foreground">None yet</span>;
  const shown = services.slice(0, 3);
  return (
    <div className="flex flex-wrap gap-1" title={services.map((s) => s.name).join(', ')}>
      {shown.map((s) => (
        <Badge key={s.id} variant="secondary" className="max-w-48 font-normal">
          <span className="truncate">{s.name}</span>
        </Badge>
      ))}
      {services.length > shown.length && (
        <Badge variant="outline" className="font-normal text-muted-foreground">
          +{services.length - shown.length}
        </Badge>
      )}
    </div>
  );
}

/** The client's price group; a warning when their Clockify rates point to another. */
function PriceGroupCell({ client }: { client: Client }) {
  const g = client.priceGroup;
  const other = client.suggestedPriceGroup && client.suggestedPriceGroup.id !== g?.id ? client.suggestedPriceGroup : null;
  return (
    <span className="flex items-center gap-1.5">
      {g ? (
        <Badge variant={g.kind === 'custom' ? 'outline' : 'secondary'} className="font-normal">
          {g.name}
        </Badge>
      ) : (
        <span className="text-muted-foreground">Not assigned</span>
      )}
      {g && other && (
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" aria-label={`Clockify rates match ${other.name}`} />
          </TooltipTrigger>
          <TooltipContent>Clockify rates match {other.name}</TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

function Pagination(props: { page: number; pageSize: PageSize; total: number; onPage: (p: number) => void; onPageSize: (s: PageSize) => void }) {
  const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
  const first = props.total === 0 ? 0 : (props.page - 1) * props.pageSize + 1;
  const last = Math.min(props.page * props.pageSize, props.total);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2 text-sm">
      <p className="mr-auto text-muted-foreground tabular-nums" aria-live="polite">
        {first.toLocaleString()}–{last.toLocaleString()} of {props.total.toLocaleString()} {props.total === 1 ? 'client' : 'clients'}
      </p>
      <div className="flex items-center gap-2">
        <Label htmlFor="clients-page-size" className="font-normal">
          Rows per page:
        </Label>
        <Select value={String(props.pageSize)} onValueChange={(v) => props.onPageSize(Number(v) as PageSize)}>
          <SelectTrigger id="clients-page-size" size="sm" className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLIENT_PAGE_SIZES.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground tabular-nums">
          Page {props.page} of {pages}
        </span>
        <Button variant="ghost" size="icon" className="size-8" onClick={() => props.onPage(props.page - 1)} disabled={props.page <= 1} aria-label="Previous page">
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" className="size-8" onClick={() => props.onPage(props.page + 1)} disabled={props.page >= pages} aria-label="Next page">
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

export function ClientsPage() {
  const allowed = useCan('clients.read');
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput.trim(), 300);
  const [status, setStatus] = useState<Status>('active');
  const [service, setService] = useState<string>(ALL);
  // Set from the URL when coming from the Services page (a group id, 'none' or 'review').
  const linkedGroup = (useSearch({ strict: false }) as { priceGroup?: string }).priceGroup;
  const [priceGroup, setPriceGroup] = useState<string>(linkedGroup ?? ALL);
  useEffect(() => setPriceGroup(linkedGroup ?? ALL), [linkedGroup]);
  const [pageSize, setPageSize] = useState<PageSize>(100);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  const services = useQuery({ ...servicesQuery, enabled: allowed });
  const groups = useQuery({ ...priceGroupsQuery, enabled: allowed });
  const filterKey = JSON.stringify([search, status, service, priceGroup, pageSize]);
  useEffect(() => setPage(1), [filterKey]);
  useEffect(() => {
    tableRef.current?.querySelector('[data-slot=table-container]')?.scrollTo({ top: 0 });
  }, [page, filterKey]);

  const query = useQuery({
    queryKey: ['clients', filterKey, page],
    enabled: allowed,
    queryFn: () =>
      api<ClientsResponse>('/clients/query', {
        method: 'POST',
        body: {
          ...(search ? { search } : {}),
          status,
          ...(service !== ALL ? { service } : {}),
          ...(priceGroup !== ALL ? { priceGroup } : {}),
          page,
          pageSize,
        },
      }),
    placeholderData: keepPreviousData,
  });

  if (!allowed) return <NoAccess />;

  const rows = query.data?.clients ?? [];
  const total = query.data?.total ?? 0;
  const filtered = !!search || service !== ALL || priceGroup !== ALL || status !== 'active';
  const clearFilters = () => {
    setSearchInput('');
    setStatus('active');
    setService(ALL);
    setPriceGroup(ALL);
  };
  const columns = [
    undefined,
    'hidden w-40 @[34rem]/table:table-cell',
    'hidden @[46rem]/table:table-cell',
    'hidden w-36 @[58rem]/table:table-cell',
    'hidden w-36 @[58rem]/table:table-cell',
  ];

  return (
    <>
      <PageHeader title="Clients" description="Clients are added and renamed in Clockify and synced here. Services taken are kept here for scheduling." />

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="clients-status">Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as Status)}>
              <SelectTrigger id="clients-status" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="archived">Archived</SelectItem>
                <SelectItem value="all">All</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="clients-service">Service</Label>
            <Select value={service} onValueChange={setService} disabled={!services.data}>
              <SelectTrigger id="clients-service" className="w-56">
                <SelectValue placeholder={services.isError ? 'Couldn’t load services' : 'Loading…'} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All services</SelectItem>
                <SelectItem value="none">No services picked</SelectItem>
                <SelectSeparator />
                {services.data?.services
                  .filter((s) => s.active)
                  .map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="clients-price-group">Price group</Label>
            <Select value={priceGroup} onValueChange={setPriceGroup} disabled={!groups.data}>
              <SelectTrigger id="clients-price-group" className="w-48">
                <SelectValue placeholder={groups.isError ? 'Couldn’t load groups' : 'Loading…'} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All price groups</SelectItem>
                <SelectItem value="review">Needs review</SelectItem>
                <SelectItem value="none">Not assigned</SelectItem>
                <SelectSeparator />
                {groups.data?.priceGroups.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
            <Label htmlFor="clients-search" className="sr-only">
              Search clients
            </Label>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id="clients-search"
              type="search"
              placeholder="Search clients"
              className="pl-8"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>

        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !query.isPending && total === 0 ? (
          filtered ? (
            <EmptyState
              icon={<UsersRound />}
              title="No clients found"
              action={
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  <X aria-hidden="true" /> Clear filters
                </Button>
              }
            >
              Nothing matches these filters.
            </EmptyState>
          ) : (
            <EmptyState icon={<UsersRound />} title="No clients yet">
              Clients come from projects in Clockify. Add one there; it appears here after the next sync.
            </EmptyState>
          )
        ) : (
          <div className="flex min-h-80 flex-1 gap-3 [contain:size]">
            <Card ref={tableRef} className="@container/table min-w-0 flex-1 gap-0 overflow-hidden py-0">
              <Table containerClassName={cn('min-h-0 flex-1 overflow-auto transition-opacity duration-(--dur-fast)', query.isPlaceholderData && 'opacity-60')}>
                <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Client</TableHead>
                    <TableHead className="hidden w-40 @[34rem]/table:table-cell">Price group</TableHead>
                    <TableHead className="hidden @[46rem]/table:table-cell">Services</TableHead>
                    <TableHead className="hidden w-36 @[58rem]/table:table-cell">Last session</TableHead>
                    <TableHead className="hidden w-36 @[58rem]/table:table-cell">Next session</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.isPending
                    ? Array.from({ length: 12 }, (_, i) => (
                        <TableRow key={i}>
                          {columns.map((className, j) => (
                            <TableCell key={j} className={className}>
                              <Skeleton className="h-4 w-full max-w-40" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    : rows.map((c) => (
                        <TableRow
                          key={c.id}
                          tabIndex={0}
                          aria-label={`Open ${c.name}`}
                          data-state={c.id === openId ? 'selected' : undefined}
                          className="cursor-pointer focus-visible:bg-muted/50 focus-visible:outline-none"
                          onClick={() => setOpenId(c.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setOpenId(c.id);
                            }
                          }}
                        >
                          <TableCell className="max-w-64 font-medium">
                            <span className="flex items-center gap-2">
                              <span className="truncate" title={c.name}>
                                {c.name}
                              </span>
                              {c.archived && (
                                <Badge variant="outline" className="font-normal text-muted-foreground">
                                  Archived
                                </Badge>
                              )}
                            </span>
                            <span className="block truncate text-xs font-normal text-muted-foreground @[46rem]/table:hidden">
                              {c.services.length ? c.services.map((s) => s.name).join(', ') : 'No services yet'}
                            </span>
                          </TableCell>
                          <TableCell className="hidden @[34rem]/table:table-cell">
                            <PriceGroupCell client={c} />
                          </TableCell>
                          <TableCell className="hidden @[46rem]/table:table-cell">
                            <Services services={c.services} />
                          </TableCell>
                          <TableCell className="hidden whitespace-nowrap @[58rem]/table:table-cell">
                            <SessionCell iso={c.lastSessionAt} empty="None yet" />
                          </TableCell>
                          <TableCell className="hidden whitespace-nowrap @[58rem]/table:table-cell">
                            <SessionCell iso={c.nextSessionAt} empty="None booked" />
                          </TableCell>
                        </TableRow>
                      ))}
                </TableBody>
              </Table>
              <Pagination page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} />
            </Card>
            {openId && <ClientDetailsPane key={openId} id={openId} onClose={() => setOpenId(null)} />}
          </div>
        )}
      </div>
    </>
  );
}
