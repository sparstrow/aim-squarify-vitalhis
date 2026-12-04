import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarX2, ChevronLeft, ChevronRight, CloudOff, Loader2, Pencil, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { PAGE_SIZES, type Appointment, type AppointmentFilterOptions, type AppointmentsResponse, type FilterOption, type SyncStatus } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AppointmentDetailsPane, AppointmentEditSheet } from '@/components/appointment-panel';
import { BulkDeleteDialog } from '@/components/bulk-delete-dialog';
import { BulkEditPanel } from '@/components/bulk-edit-panel';
import { DateRangePicker } from '@/components/date-range-picker';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { addDays, fromInputDate, PRESETS, presetRange, toInputDate, type Preset } from '@/lib/date-ranges';
import { cn } from '@/lib/utils';
import { daysApart, formatDate, formatDuration, formatHours, formatMoney, formatRelative, formatTime, formatTimeRange } from '@/lib/format';
import { useCan } from '@/lib/session';

// ─── Filter state (persisted; search text deliberately is not: it can be a client's name) ───

const FILTERS_KEY = 'vitalhis.appointments.filters';
const NOT_SET = '__not_set__';
interface Filters {
  preset: Preset;
  customFrom: string;
  customTo: string;
  location: string; // 'all', NOT_SET, or a name
  room: string; // same
  pageSize: (typeof PAGE_SIZES)[number];
}

function loadFilters(): Filters {
  const today = new Date();
  const fallback: Filters = { preset: 'this-week', customFrom: toInputDate(addDays(today, -6)), customTo: toInputDate(today), location: 'all', room: 'all', pageSize: 100 };
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null') as Partial<Filters> | null;
    if (!saved || !(saved.preset && saved.preset in PRESETS)) return fallback;
    const f = { ...fallback, ...saved };
    if (!PAGE_SIZES.includes(f.pageSize)) f.pageSize = 100;
    return f;
  } catch {
    return fallback;
  }
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** The [from, to) range to query, or an error message for an invalid custom range. */
function resolveRange(f: Filters): { from: Date; to: Date } | { error: string } {
  if (f.preset !== 'custom') return presetRange(f.preset);
  const from = fromInputDate(f.customFrom);
  const to = fromInputDate(f.customTo);
  if (!from || !to) return { error: 'Pick a start and end date.' };
  if (to < from) return { error: 'The end date is before the start date.' };
  if ((to.getTime() - from.getTime()) / 86_400_000 > 366) return { error: 'Pick a range of a year or less.' };
  return { from, to: addDays(to, 1) }; // end date is inclusive in the UI
}

// ─── Location / room filters (values from Clockify custom fields) ───

/** undefined = all, null = not set, else the name. A saved value that no longer exists falls back to all. */
function resolveOption(saved: string, option: FilterOption | undefined): string | null | undefined {
  if (!option?.enabled) return undefined;
  if (saved === NOT_SET) return option.notSetCount > 0 ? null : undefined;
  return option.values.find((v) => v.name.toLowerCase() === saved.toLowerCase())?.name;
}

/** Query keys are hashed as JSON, where undefined (all) and null (not set) would collide. */
const keyOf = (v: string | null | undefined) => (v === undefined ? 'all' : { v });

function OptionFilter(props: {
  id: string;
  label: string;
  allLabel: string;
  option: FilterOption;
  value: string | null | undefined;
  onChange: (v: string) => void;
  numericSort?: boolean;
}) {
  const values = props.numericSort
    ? [...props.option.values].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    : props.option.values;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      <Select value={props.value === undefined ? 'all' : props.value === null ? NOT_SET : props.value} onValueChange={props.onChange}>
        <SelectTrigger id={props.id} className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{props.allLabel}</SelectItem>
          {values.map((v) => (
            <SelectItem key={v.name} value={v.name}>
              {v.name}
            </SelectItem>
          ))}
          {props.option.notSetCount > 0 && (
            <SelectItem value={NOT_SET}>
              <span className="text-muted-foreground">Not set</span>
            </SelectItem>
          )}
        </SelectContent>
      </Select>
    </div>
  );
}

function OptionCell({ value, className }: { value: string | null; className: string }) {
  return (
    <TableCell className={className} title={value ?? undefined}>
      {value ?? (
        <Badge variant="outline" className="font-normal text-muted-foreground">
          Not set
        </Badge>
      )}
    </TableCell>
  );
}

// ─── Sync status ───

function useSyncStatus() {
  return useQuery({
    queryKey: ['clockify-sync-status'],
    queryFn: () => api<SyncStatus>('/clockify/sync-status'),
    refetchInterval: (q) => (q.state.data?.workspaces.some((w) => w.lastRun?.status === 'running') ? 3_000 : 60_000),
  });
}

function SyncIndicator({ status }: { status: SyncStatus }) {
  const canSync = useCan('clockify.sync');
  const queryClient = useQueryClient();
  const [waitingSince, setWaitingSince] = useState<number | null>(null);

  const running = status.workspaces.some((w) => w.lastRun?.status === 'running');
  const failed = status.workspaces.filter((w) => w.lastRun?.status === 'failed');
  const successes = status.workspaces.map((w) => w.lastSuccessAt).filter((x): x is string => !!x);
  // The data is only as fresh as the stalest workspace.
  const oldestSuccess = successes.length === status.workspaces.length ? successes.sort()[0] : null;

  // After "Sync now", poll until every workspace has a run that finished after the request.
  useEffect(() => {
    if (waitingSince === null) return;
    const done = status.workspaces.every((w) => w.lastRun?.finishedAt && new Date(w.lastRun.finishedAt).getTime() >= waitingSince);
    if (done) {
      setWaitingSince(null);
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      if (status.workspaces.some((w) => w.lastRun?.status === 'failed')) toast.error('Sync finished with errors.');
      else toast.success('Appointments are up to date.');
      return;
    }
    const id = setInterval(() => void queryClient.invalidateQueries({ queryKey: ['clockify-sync-status'] }), 3_000);
    const giveUp = setTimeout(() => setWaitingSince(null), 3 * 60_000);
    return () => {
      clearInterval(id);
      clearTimeout(giveUp);
    };
  }, [waitingSince, status, queryClient]);

  // A scheduled sync just finished: refresh the table.
  const lastFinish = status.workspaces.map((w) => w.lastRun?.finishedAt ?? '').sort().at(-1);
  const prevFinish = useRef(lastFinish);
  useEffect(() => {
    if (prevFinish.current && lastFinish !== prevFinish.current) void queryClient.invalidateQueries({ queryKey: ['appointments'] });
    prevFinish.current = lastFinish;
  }, [lastFinish, queryClient]);

  const syncNow = useMutation({
    mutationFn: () => api('/clockify/sync', { method: 'POST' }),
    onSuccess: () => {
      setWaitingSince(Date.now() - 1000);
      toast('Syncing with Clockify…');
      void queryClient.invalidateQueries({ queryKey: ['clockify-sync-status'] });
    },
    onError: (err) => toast.error(err.message),
  });

  const busy = running || waitingSince !== null || syncNow.isPending;

  return (
    <div className="flex items-center gap-3">
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground" aria-live="polite">
        {busy ? (
          <>
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Syncing…
          </>
        ) : failed.length ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex cursor-help items-center gap-1.5 text-warning" tabIndex={0}>
                <AlertTriangle className="size-3.5" aria-hidden="true" /> Last sync failed
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {failed.map((w) => (
                <p key={w.id}>
                  <strong>{w.name}:</strong> {w.lastRun?.error}
                </p>
              ))}
              {oldestSuccess && <p className="mt-1 opacity-80">Data is from {formatRelative(oldestSuccess)}.</p>}
            </TooltipContent>
          </Tooltip>
        ) : oldestSuccess ? (
          <span title={new Date(oldestSuccess).toLocaleString()}>Synced {formatRelative(oldestSuccess)}</span>
        ) : (
          'Not synced yet'
        )}
      </span>
      {canSync && (
        <Button variant="outline" size="sm" onClick={() => syncNow.mutate()} disabled={busy}>
          <RefreshCw className={busy ? 'animate-spin' : undefined} aria-hidden="true" />
          Sync now
        </Button>
      )}
    </div>
  );
}

// ─── Table bits ───

function EndTime({ startAt, endAt }: { startAt: string; endAt: string | null }) {
  if (!endAt) return <span className="text-muted-foreground">Running</span>;
  const days = daysApart(startAt, endAt);
  return (
    <>
      {formatTime(endAt)}
      {days > 0 && (
        <span className="ml-1 text-xs text-muted-foreground" title={`Ends ${formatDate(endAt)}`}>
          +{days}d
        </span>
      )}
    </>
  );
}

function BillableBadge({ billable }: { billable: boolean }) {
  return billable ? (
    <Badge variant="outline" className="border-transparent bg-primary/10 font-normal text-primary">
      Billable
    </Badge>
  ) : (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      Non-billable
    </Badge>
  );
}

function Tags({ tags }: { tags: string[] }) {
  if (!tags.length) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {tags.map((t) => (
        <Badge key={t} variant="secondary" className="max-w-full font-normal" title={t}>
          <span className="truncate">{t}</span>
        </Badge>
      ))}
    </div>
  );
}

function Pagination(props: {
  page: number;
  pageSize: Filters['pageSize'];
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: Filters['pageSize']) => void;
}) {
  const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
  const first = props.total === 0 ? 0 : (props.page - 1) * props.pageSize + 1;
  const last = Math.min(props.page * props.pageSize, props.total);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-2 text-sm">
      <p className="mr-auto text-muted-foreground tabular-nums" aria-live="polite">
        {first.toLocaleString()}–{last.toLocaleString()} of {props.total.toLocaleString()} {props.total === 1 ? 'appointment' : 'appointments'}
      </p>
      <div className="flex items-center gap-2">
        <Label htmlFor="appt-page-size" className="font-normal">
          Rows per page:
        </Label>
        <Select value={String(props.pageSize)} onValueChange={(v) => props.onPageSize(Number(v) as Filters['pageSize'])}>
          <SelectTrigger id="appt-page-size" size="sm" className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor="appt-page" className="sr-only">
          Page
        </Label>
        <Select value={String(props.page)} onValueChange={(v) => props.onPage(Number(v))}>
          <SelectTrigger id="appt-page" size="sm" className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: pages }, (_, i) => (
              <SelectItem key={i} value={String(i + 1)}>
                {i + 1}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">
          of {pages} {pages === 1 ? 'page' : 'pages'}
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

// ─── Page ───

export function AppointmentsPage() {
  const allowed = useCan('appointments.read');
  const canSync = useCan('clockify.sync');
  const status = useSyncStatus();
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput.trim(), 300);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const canEdit = useCan('appointments.edit');
  const canDelete = useCan('appointments.delete');
  const canSelect = canEdit || canDelete;
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Bulk edit: selection is per page and filter; it clears when either changes.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);
  const [bulkRows, setBulkRows] = useState<Appointment[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const tableRef = useRef<HTMLDivElement>(null);

  useEffect(() => localStorage.setItem(FILTERS_KEY, JSON.stringify(filters)), [filters]);
  const update = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));

  const range = useMemo(() => resolveRange(filters), [filters]);
  const options = useQuery({
    queryKey: ['appointments', 'filter-options'], // refreshed with the table after a sync
    queryFn: () => api<AppointmentFilterOptions>('/appointments/filter-options'),
    enabled: allowed,
    staleTime: 5 * 60_000,
  });
  const locationsOn = options.data?.location.enabled ?? false;
  const roomsOn = options.data?.room.enabled ?? false;
  const location = resolveOption(filters.location, options.data?.location);
  const room = resolveOption(filters.room, options.data?.room);

  const rangeOk = 'from' in range;
  const filterKey = JSON.stringify([rangeOk ? [range.from.toISOString(), range.to.toISOString()] : null, search, keyOf(location), keyOf(room), filters.pageSize]);
  // Any filter change starts again at page 1.
  useEffect(() => setPage(1), [filterKey]);

  const query = useQuery({
    queryKey: ['appointments', filterKey, page],
    enabled: allowed && rangeOk,
    queryFn: () =>
      api<AppointmentsResponse>('/appointments/query', {
        method: 'POST',
        body: {
          from: (range as { from: Date }).from.toISOString(),
          to: (range as { to: Date }).to.toISOString(),
          ...(search ? { search } : {}),
          ...(location !== undefined ? { location } : {}),
          ...(room !== undefined ? { room } : {}),
          page,
          pageSize: filters.pageSize,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const total = query.data?.summary.count ?? 0;
  // Rows can disappear (a sync, a smaller result): don't stay on a page past the end.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > 1 && (page - 1) * filters.pageSize >= total) setPage(Math.max(1, Math.ceil(total / filters.pageSize)));
  }, [query.data, query.isPlaceholderData, page, total, filters.pageSize]);
  useEffect(() => {
    setSelected(new Set());
    setLastPicked(null);
  }, [page, filterKey]);
  // New page: back to the top of the table.
  useEffect(() => {
    tableRef.current?.querySelector('[data-slot=table-container]')?.scrollTo({ top: 0 });
  }, [page, filterKey]);

  if (!allowed) return <NoAccess />;

  const rows = query.data?.appointments ?? [];
  const summary = query.data?.summary ?? null;
  const neverSynced = status.data && status.data.workspaces.every((w) => !w.lastSuccessAt);
  const LOCATION_CELL = 'hidden max-w-32 truncate @[44rem]/table:table-cell';
  const ROOM_CELL = 'hidden max-w-28 truncate @[62rem]/table:table-cell';
  // Responsive class per column, for the loading skeleton.
  const columnClasses = [
    ...(canSelect ? ['w-10'] : []),
    undefined,
    'hidden @[70rem]/table:table-cell',
    'hidden @[70rem]/table:table-cell',
    undefined,
    'hidden @[92rem]/table:table-cell',
    'hidden @[54rem]/table:table-cell',
    ...(locationsOn ? [LOCATION_CELL] : []),
    ...(roomsOn ? [ROOM_CELL] : []),
    'hidden @[36rem]/table:table-cell',
    'hidden @[92rem]/table:table-cell',
    undefined,
    undefined,
  ];
  const filtered = !!search || location !== undefined || room !== undefined;
  const picked = rows.filter((r) => selected.has(r.id));
  const allPicked = rows.length > 0 && picked.length === rows.length;
  /** Toggle one row; with Shift, set every row between the last one picked and this one. */
  const pick = (index: number, shift: boolean) => {
    const id = rows[index]!.id;
    const on = !selected.has(id);
    const next = new Set(selected);
    const [from, to] = shift && lastPicked !== null ? [Math.min(lastPicked, index), Math.max(lastPicked, index)] : [index, index];
    for (let i = from; i <= to; i++) {
      if (on) next.add(rows[i]!.id);
      else next.delete(rows[i]!.id);
    }
    setSelected(next);
    setLastPicked(index);
  };
  const clearFilters = () => {
    setSearchInput('');
    update({ location: 'all', room: 'all' });
  };

  return (
    <>
      <PageHeader
        title="Appointments"
        description="Sessions logged in Clockify, synced automatically."
        actions={status.data?.configured && <SyncIndicator status={status.data} />}
      />

      {status.data && !status.data.configured ? (
        <EmptyState icon={<CloudOff />} title="Clockify isn’t connected">
          {canSync
            ? 'Add CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS to the server’s settings, then restart it. Sessions will start syncing within a few minutes.'
            : 'Ask a clinic owner to connect Clockify.'}
        </EmptyState>
      ) : (
        // Fills the rest of the screen; only the table rows scroll.
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="appt-range">Date range</Label>
              <DateRangePicker
                id="appt-range"
                preset={filters.preset}
                from={rangeOk ? range.from : null}
                to={rangeOk ? range.to : null}
                onPreset={(preset) => update({ preset })}
                onCustom={(from, to) => update({ preset: 'custom', customFrom: toInputDate(from), customTo: toInputDate(to) })}
              />
            </div>
            {locationsOn && (
              <OptionFilter id="appt-location" label="Location" allLabel="All locations" option={options.data!.location} value={location} onChange={(v) => update({ location: v })} />
            )}
            {roomsOn && (
              <OptionFilter id="appt-room" label="Room" allLabel="All rooms" option={options.data!.room} value={room} onChange={(v) => update({ room: v })} numericSort />
            )}
            <div className="relative min-w-56 flex-1 sm:max-w-xs">
              <Label htmlFor="appt-search" className="sr-only">
                Search
              </Label>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="appt-search"
                type="search"
                placeholder="Search client, service or staff"
                className="pl-8"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                autoComplete="off"
              />
            </div>
          </div>

          {'error' in range ? (
            <p className="text-sm text-destructive" role="alert">
              {range.error}
            </p>
          ) : query.isError ? (
            <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
          ) : !query.isPending && total === 0 ? (
            neverSynced && !filtered ? (
              <EmptyState icon={<RefreshCw />} title="Waiting for the first sync">
                {canSync ? 'Use Sync now to pull sessions from Clockify, or wait for the next scheduled sync.' : 'Sessions will appear after the first sync with Clockify.'}
              </EmptyState>
            ) : (
              <EmptyState
                icon={<CalendarX2 />}
                title="No appointments found"
                action={
                  filtered ? (
                    <Button variant="outline" size="sm" onClick={clearFilters}>
                      <X aria-hidden="true" /> Clear filters
                    </Button>
                  ) : undefined
                }
              >
                {filtered ? 'Nothing matches these filters in this date range.' : 'No sessions were logged in this date range.'}
              </EmptyState>
            )
          ) : (
            <>
              <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2">
              <div className="text-sm text-muted-foreground" aria-live="polite">
                {summary ? (
                  <>
                    <span className="font-medium text-foreground">{summary.count.toLocaleString()}</span> {summary.count === 1 ? 'session' : 'sessions'} ·{' '}
                    {formatHours(summary.totalSeconds)} · {formatMoney(summary.billableAmountCents, summary.currency)} billable
                  </>
                ) : (
                  <Skeleton className="inline-block h-4 w-56 align-middle" />
                )}
              </div>
              {canSelect && picked.length > 0 && (
                <div className="ml-auto flex items-center gap-2" role="toolbar" aria-label="Selected sessions">
                  <span className="text-sm font-medium tabular-nums" aria-live="polite">
                    {picked.length} selected
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                    Clear
                  </Button>
                  {canDelete && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => {
                        setBulkRows(picked);
                        setDeleteOpen(true);
                      }}
                    >
                      <Trash2 aria-hidden="true" /> Delete
                    </Button>
                  )}
                  {canEdit && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setBulkRows(picked);
                        setBulkOpen(true);
                      }}
                    >
                      <Pencil aria-hidden="true" /> Edit {picked.length === 1 ? 'session' : 'sessions'}
                    </Button>
                  )}
                </div>
              )}
              </div>
              {/* contain:size: the row takes the space left on screen instead of growing with the table's rows. */}
              <div className="flex min-h-80 flex-1 gap-3 [contain:size]">
              <Card ref={tableRef} className="@container/table min-w-0 flex-1 gap-0 overflow-hidden py-0">
                <Table
                  containerClassName={cn('min-h-0 flex-1 overflow-auto transition-opacity duration-(--dur-fast)', query.isPlaceholderData && 'opacity-60')}
                >
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                    <TableRow className="hover:bg-transparent">
                      {canSelect && (
                        <TableHead className="w-10">
                          <Checkbox
                            aria-label="Select all sessions on this page"
                            checked={allPicked ? true : picked.length ? 'indeterminate' : false}
                            onCheckedChange={() => setSelected(allPicked ? new Set() : new Set(rows.map((r) => r.id)))}
                            disabled={!rows.length || query.isPlaceholderData}
                          />
                        </TableHead>
                      )}
                      <TableHead className="w-36">Date</TableHead>
                      <TableHead className="hidden w-24 @[70rem]/table:table-cell">Start</TableHead>
                      <TableHead className="hidden w-28 @[70rem]/table:table-cell">End</TableHead>
                      <TableHead>Client</TableHead>
                      <TableHead className="hidden @[92rem]/table:table-cell">Service</TableHead>
                      <TableHead className="hidden @[54rem]/table:table-cell">Staff</TableHead>
                      {locationsOn && <TableHead className="hidden w-32 @[44rem]/table:table-cell">Location</TableHead>}
                      {roomsOn && <TableHead className="hidden w-28 @[62rem]/table:table-cell">Room</TableHead>}
                      <TableHead className="hidden w-28 @[36rem]/table:table-cell">Billable</TableHead>
                      <TableHead className="hidden @[92rem]/table:table-cell">Tags</TableHead>
                      <TableHead className="w-24 text-right">Duration</TableHead>
                      <TableHead className="w-28 text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {query.isPending
                      ? Array.from({ length: 12 }, (_, i) => (
                          <TableRow key={i}>
                            {columnClasses.map((className, j) => (
                              <TableCell key={j} className={className}>
                                <Skeleton className="h-4 w-full max-w-28" />
                              </TableCell>
                            ))}
                          </TableRow>
                        ))
                      : rows.map((a, index) => (
                          <TableRow
                            key={a.id}
                            tabIndex={0}
                            aria-label={`Open session on ${formatDate(a.startAt)}`}
                            data-state={a.id === openId || selected.has(a.id) ? 'selected' : undefined}
                            className="cursor-pointer focus-visible:bg-muted/50 focus-visible:outline-none"
                            onClick={() => setOpenId(a.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setOpenId(a.id);
                              }
                            }}
                          >
                            {canSelect && (
                              // The cell is the click target (bigger than the box); Shift selects a range.
                              <TableCell
                                className="w-10"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  pick(index, e.shiftKey);
                                }}
                                onKeyDown={(e) => e.stopPropagation()}
                              >
                                <Checkbox checked={selected.has(a.id)} aria-label={`Select session on ${formatDate(a.startAt)}`} />
                              </TableCell>
                            )}
                            <TableCell className="whitespace-nowrap">
                              {formatDate(a.startAt)}
                              <span className="block text-xs tabular-nums text-muted-foreground @[70rem]/table:hidden">{formatTimeRange(a.startAt, a.endAt)}</span>
                            </TableCell>
                            <TableCell className="hidden whitespace-nowrap tabular-nums @[70rem]/table:table-cell">{formatTime(a.startAt)}</TableCell>
                            <TableCell className="hidden whitespace-nowrap tabular-nums @[70rem]/table:table-cell">
                              <EndTime startAt={a.startAt} endAt={a.endAt} />
                            </TableCell>
                            <TableCell className="max-w-48 truncate font-medium" title={a.clientName ?? undefined}>
                              {a.clientName ?? <span className="font-normal text-muted-foreground">No client</span>}
                              <span className="block truncate text-xs font-normal text-muted-foreground @[92rem]/table:hidden">{a.serviceName}</span>
                            </TableCell>
                            <TableCell className="hidden max-w-56 truncate @[92rem]/table:table-cell" title={a.serviceName ?? undefined}>
                              {a.serviceName ?? <span className="text-muted-foreground">—</span>}
                            </TableCell>
                            <TableCell className="hidden max-w-44 truncate @[54rem]/table:table-cell">{a.staffName ?? '—'}</TableCell>
                            {locationsOn && <OptionCell value={a.location} className={LOCATION_CELL} />}
                            {roomsOn && <OptionCell value={a.room} className={ROOM_CELL} />}
                            <TableCell className="hidden @[36rem]/table:table-cell">
                              <BillableBadge billable={a.billable} />
                            </TableCell>
                            <TableCell className="hidden max-w-40 @[92rem]/table:table-cell">
                              <Tags tags={a.tags} />
                            </TableCell>
                            <TableCell className="text-right whitespace-nowrap tabular-nums">{formatDuration(a.durationSeconds)}</TableCell>
                            <TableCell className={cn('text-right whitespace-nowrap tabular-nums', !a.billable && 'text-muted-foreground')}>
                              {a.billable ? formatMoney(a.amountCents, a.currency) : '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                  </TableBody>
                </Table>
                {summary && (
                  <Pagination
                    page={page}
                    pageSize={filters.pageSize}
                    total={summary.count}
                    onPage={setPage}
                    onPageSize={(pageSize) => update({ pageSize })}
                  />
                )}
              </Card>
              {openId && (
                <AppointmentDetailsPane key={openId} id={openId} onClose={() => setOpenId(null)} onEdit={() => setEditingId(openId)} />
              )}
              </div>
            </>
          )}
        </div>
      )}
      <AppointmentEditSheet id={editingId} open={!!editingId} onClose={() => setEditingId(null)} />
      <BulkEditPanel
        open={bulkOpen}
        rows={bulkRows}
        onClose={(keep) => {
          setBulkOpen(false);
          if (keep) setSelected(new Set(keep)); // after saving, what failed stays selected
        }}
      />
      <BulkDeleteDialog
        open={deleteOpen}
        rows={bulkRows}
        onClose={(keep) => {
          setDeleteOpen(false);
          if (keep) setSelected(new Set(keep)); // what couldn't be deleted stays selected
        }}
      />
    </>
  );
}
