import { useNavigate, useSearch } from '@tanstack/react-router';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarX2,
  CircleDollarSign,
  CircleDot,
  Clock,
  CloudOff,
  Command as CommandIcon,
  DoorOpen,
  Download,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Pencil,
  ReceiptText,
  RefreshCw,
  Search,
  Stethoscope,
  Tag,
  Trash2,
  UserRound,
  Users,
  X,
  Link2Off,
  Repeat,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  APPOINTMENT_EXPORT_COLUMNS,
  APPOINTMENT_GROUP_BY,
  APPOINTMENT_READ_PERMISSIONS,
  APPOINTMENT_TABS,
  countFilterConditions,
  emptyFilterTree,
  isSimpleFilterTree,
  PAGE_SIZES,
  type Appointment,
  type AppointmentExportColumn,
  type AppointmentFilterField,
  type AppointmentFilterOptions,
  type AppointmentFilterTree,
  type AppointmentGroupBy,
  type AppointmentSort,
  type AppointmentSortKey,
  type AppointmentsExport,
  type AppointmentsSummary,
  type AppointmentsFacetsResponse,
  type AppointmentsResponse,
  type AppointmentTab,
  type ExportScope,
  type SyncStatus,
  type TableView,
  type TableViewConfig,
  SESSION_TYPE_LABELS,
  SESSION_TYPE_NOT_SET,
  SESSION_WARNING_LABELS,
  isWarningNote,
  type DraftWarning,
  type SessionType,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AppointmentDetailsPane, AppointmentEditSheet, AssistantMissingBadge } from '@/components/appointment-panel';
import { RecurringMark } from '@/components/series-scope';
import { SessionStatusBadge } from '@/components/session-status';
import { outcomeText, outcomeTone } from '@/components/time-off-sessions/text';
import { BulkDeleteDialog } from '@/components/bulk-delete-dialog';
import { useNewSession } from '@/components/appointment-create';
import { BulkEditPanel } from '@/components/bulk-edit-panel';
import {
  AdvancedFilterSheet,
  computeFrozenLayout,
  DENSITY_METRICS,
  DisplayMenu,
  FilterChips,
  FilterMenu,
  SortHeader,
  GroupByMenu,
  GroupHeaderRow,
  PhoneSort,
  RowCards,
  SELECT_COL_WIDTH,
  StatusTabs,
  useTableKeyboard,
  useTablePrefs,
  useTableViews,
  ViewsMenu,
  type FilterFieldDef,
  type GroupByOption,
  type StatusTabItem,
  type TableColumnDef,
} from '@/components/data-table';
import { TablePagination } from '@/components/data-table/pagination';
import { TIGHT, ToolRow } from '@/components/data-table/tool-row';
import { DateRangePicker } from '@/components/date-range-picker';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { PhoneMore } from '@/components/phone-more';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api, apiBlob } from '@/lib/api';
import { addDays, fromInputDate, PRESETS, presetRange, toInputDate, type Preset } from '@/lib/date-ranges';
import { clockLabel, daysApart, formatDate, formatDuration, formatRelative, formatTime } from '@/lib/format';
import { Money } from '@/lib/amounts';
import { useCan, useCanAny } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';
import type { HelpEntry } from '@/components/help/types';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile, PROFILE_BUTTON_IN_ROW } from '@/components/open-profile-button';
import { APPOINTMENTS_HELP } from '@/components/appointments-help';
import { SessionTypeBadge } from '@/components/session-type';
import { draftWarningText } from '@/components/schedule/draft-week';
import { HasWarningsButton, WarningsCell } from '@/components/warnings-column';

/** Column headers that explain themselves with an ⓘ, beside the sort button. */
const COLUMN_HELP: Record<string, HelpEntry> = {
  location: APPOINTMENTS_HELP.location,
  room: APPOINTMENTS_HELP.room,
  status: APPOINTMENTS_HELP.status,
  type: APPOINTMENTS_HELP.sessionType,
  billable: APPOINTMENTS_HELP.billable,
  tags: APPOINTMENTS_HELP.tags,
  warnings: APPOINTMENTS_HELP.warningsColumn,
};

// ─── Persisted non-PHI query controls (date range & page size; search & filter trees are NEVER persisted) ───

const FILTERS_KEY = 'vitalhis.appointments.filters';
const LEGACY_NOT_SET = '__not_set__';

interface StoredRangePrefs {
  preset: Preset;
  customFrom: string;
  customTo: string;
  pageSize: (typeof PAGE_SIZES)[number];
  /** Legacy fields from before location/room moved into the Filter menu (read once to seed session filters). */
  location?: string;
  room?: string;
}

interface RangePrefs {
  preset: Preset;
  customFrom: string;
  customTo: string;
  pageSize: (typeof PAGE_SIZES)[number];
}

function loadInitialRangePrefs(): { prefs: RangePrefs; legacyFilter: AppointmentFilterTree } {
  const today = new Date();
  const fallback: RangePrefs = {
    preset: 'this-week',
    customFrom: toInputDate(addDays(today, -6)),
    customTo: toInputDate(today),
    pageSize: 100,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? 'null') as Partial<StoredRangePrefs> | null;
    if (!saved || !(saved.preset && saved.preset in PRESETS)) {
      return { prefs: fallback, legacyFilter: emptyFilterTree<AppointmentFilterField>() };
    }
    const pageSize = saved.pageSize && PAGE_SIZES.includes(saved.pageSize) ? saved.pageSize : 100;
    const prefs: RangePrefs = {
      preset: saved.preset,
      customFrom: saved.customFrom ?? fallback.customFrom,
      customTo: saved.customTo ?? fallback.customTo,
      pageSize,
    };
    const items: AppointmentFilterTree['items'] = [];
    if (saved.location && saved.location !== 'all') {
      items.push({ field: 'location', op: 'is', values: [saved.location === LEGACY_NOT_SET ? '' : saved.location] });
    }
    if (saved.room && saved.room !== 'all') {
      items.push({ field: 'room', op: 'is', values: [saved.room === LEGACY_NOT_SET ? '' : saved.room] });
    }
    return { prefs, legacyFilter: { match: 'all', items } };
  } catch {
    return { prefs: fallback, legacyFilter: emptyFilterTree<AppointmentFilterField>() };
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
function resolveRange(f: RangePrefs): { from: Date; to: Date } | { error: string } {
  if (f.preset !== 'custom') return presetRange(f.preset);
  const from = fromInputDate(f.customFrom);
  const to = fromInputDate(f.customTo);
  if (!from || !to) return { error: 'Pick a start and end date.' };
  if (to < from) return { error: 'The end date is before the start date.' };
  if ((to.getTime() - from.getTime()) / 86_400_000 > 366) return { error: 'Pick a range of a year or less.' };
  return { from, to: addDays(to, 1) };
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
  const oldestSuccess = successes.length === status.workspaces.length ? successes.sort()[0] : null;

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
    <div className="flex items-center gap-2 max-md:flex-wrap max-md:gap-y-1">
      <span className={cn('flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground', !busy && !failed.length && TIGHT.synced)} aria-live="polite">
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
        <Button variant="outline" size="sm" className="h-8 text-xs" title={oldestSuccess ? `Sync now. Synced ${formatRelative(oldestSuccess)}` : 'Sync now'} onClick={() => syncNow.mutate()} disabled={busy}>
          <RefreshCw className={busy ? 'animate-spin' : undefined} aria-hidden="true" />
          <span className={TIGHT.sync}>Sync now</span>
        </Button>
      )}
    </div>
  );
}

// ─── Cell renderers ───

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
    <div className="flex items-center gap-1 overflow-hidden">
      {tags.slice(0, 2).map((t) => (
        <Badge key={t} variant="secondary" className="max-w-28 font-normal" title={t}>
          <span className="truncate">{t}</span>
        </Badge>
      ))}
      {tags.length > 2 && (
        <span className="shrink-0 text-xs text-muted-foreground" title={tags.slice(2).join(', ')}>
          +{tags.length - 2}
        </span>
      )}
    </div>
  );
}

function NotSetBadge({ value }: { value: string | null }) {
  if (value) return <span className="block truncate">{value}</span>;
  return (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      Not set
    </Badge>
  );
}

const TAB_LABELS: Record<AppointmentTab, string> = {
  all: 'All',
  billable: 'Billable',
  non_billable: 'Non-billable',
};

const GROUP_BY_LABELS: Record<AppointmentGroupBy, string> = {
  none: 'None',
  client: 'Client',
  service: 'Service',
  staff: 'Staff',
  location: 'Location',
  room: 'Room',
  status: 'Status',
  type: 'Session type',
  date: 'Date',
  billable: 'Billable',
};

const FIELD_LABELS: Record<AppointmentFilterField, string> = {
  tags: 'Tag',
  startTime: 'Start time',
  endTime: 'End time',
  amount: 'Amount',
  client: 'Client',
  service: 'Service',
  staff: 'Staff',
  location: 'Location',
  room: 'Room',
  status: 'Status',
  type: 'Session type',
  coveringFor: 'Covering for',
  billable: 'Billable',
  duration: 'Duration',
  date: 'Date',
  warnings: 'Warning',
};

const shortDayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
function formatDateGroupKey(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return shortDayFmt.format(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function groupKeyOfRow(groupBy: AppointmentGroupBy, row: Appointment): string | null {
  switch (groupBy) {
    case 'client':
      return row.clientName || null;
    case 'service':
      return row.serviceName || null;
    case 'staff':
      return row.staffName || null;
    case 'location':
      return row.location || null;
    case 'room':
      return row.room || null;
    case 'status':
      return row.status?.label ?? null;
    case 'type':
      return row.type ?? null;
    case 'date':
      return toInputDate(new Date(row.startAt));
    case 'billable':
      return row.billable ? 'true' : 'false';
    default:
      return null;
  }
}

/** Conditions this person may not filter by (from a saved view made with more access); the server refuses them. */
/** Hours (and the billable amount) of every session in the range and filters, not just this page. */
function Totals({ summary, money }: { summary: AppointmentsSummary; money: boolean }) {
  const { totalSeconds, billableSeconds, billableAmountCents, currency } = summary;
  const items: { label: string; value: ReactNode }[] = [
    { label: 'Total', value: formatDuration(totalSeconds) },
    ...(billableSeconds === null
      ? []
      : [
          { label: 'Billable', value: formatDuration(billableSeconds) },
          { label: 'Non-billable', value: formatDuration(totalSeconds - billableSeconds) },
        ]),
    ...(money ? [{ label: 'Amount', value: <Money cents={billableAmountCents} currency={currency} /> }] : []),
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <dl aria-label="Totals" className="contents">
        {items.map((i) => (
          <div key={i.label} className="flex items-baseline gap-1.5">
            <dt className="text-xs text-muted-foreground">{i.label}</dt>
            <dd className="text-xs font-semibold tabular-nums max-md:text-sm">{i.value}</dd>
          </div>
        ))}
      </dl>
      <HelpTarget help={APPOINTMENTS_HELP.totals} label="the totals">
        {null}
      </HelpTarget>
    </div>
  );
}

function withoutFields(tree: AppointmentFilterTree, hidden: ReadonlySet<string>): AppointmentFilterTree {
  const keep = (c: { field: string }) => !hidden.has(c.field);
  const items = tree.items
    .map((it) => ('conditions' in it ? { ...it, conditions: it.conditions.filter(keep) } : it))
    .filter((it) => ('conditions' in it ? it.conditions.length > 0 : keep(it)));
  return { ...tree, items };
}

const groupId = (key: string | null) => (key === null ? '__null__' : `v:${key}`);

// ─── Page ───

export function AppointmentsPage() {
  const allowed = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  // Staff accounts see only their own sessions (linked on the Staff page), without amounts.
  const seesAll = useCan('appointments.read');
  // Session amounts are dollar values: billing.read only (the server leaves them out otherwise).
  const seesMoney = useCan('billing.read');
  // Whether a session is billable: billing.status only (left out by the server the same way).
  const seesBillable = useCan('billing.status');
  const canSync = useCan('clockify.sync');
  const canEdit = useCan('appointments.edit');
  const canDelete = useCan('appointments.delete');
  const canExport = useCan('data.export');
  // The scheduling checks' warnings: people who plan the schedule and see every session.
  const canPlan = useCan('schedule.plan') && seesAll;
  const canSelect = canEdit || canDelete;
  const phone = usePhone();

  const status = useSyncStatus();
  // Other pages link here (?warnings=1) to the upcoming sessions with a warning.
  const navigate = useNavigate();
  const linked = useSearch({ from: '/app/appointments' });
  const [fromLink] = useState(linked.warnings === 1);
  const initial = useMemo(() => {
    const loaded = loadInitialRangePrefs();
    return fromLink ? { ...loaded, prefs: { ...loaded.prefs, preset: 'next-12-weeks' as const } } : loaded;
  }, [fromLink]);
  // Once read, the link's setting leaves the address, so a reload doesn't undo what was picked since.
  useEffect(() => {
    if (linked.warnings) void navigate({ to: '/appointments', search: {}, replace: true });
  }, [linked.warnings, navigate]);
  const [rangePrefs, setRangePrefs] = useState<RangePrefs>(initial.prefs);
  const [pickedTab, setTab] = useState<AppointmentTab>('all');
  const tab = seesBillable ? pickedTab : 'all';
  const [rawFilterTree, setFilterTree] = useState<AppointmentFilterTree>(initial.legacyFilter);
  const filterTree = useMemo(
    () => withoutFields(rawFilterTree, new Set([...(seesMoney ? [] : ['amount']), ...(seesBillable ? [] : ['billable']), ...(canPlan ? [] : ['warnings'])])),
    [rawFilterTree, seesMoney, seesBillable, canPlan],
  );
  const [sort, setSort] = useState<AppointmentSort | undefined>(undefined);
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput.trim(), 300);
  const [page, setPage] = useState(1);

  const [openId, setOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const booking = useNewSession();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);
  const [bulkRows, setBulkRows] = useState<Appointment[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // Popover/sheet controlled open states (so keyboard shortcuts F / Shift+F / G / V can open them)
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuField, setFilterMenuField] = useState<AppointmentFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  // Debounced draft filter for the Advanced sheet's "Show N appointments" preview count.
  const [draftFilter, setDraftFilter] = useState<AppointmentFilterTree>(emptyFilterTree<AppointmentFilterField>());
  const debouncedDraft = useDebounced(draftFilter, 250);

  const tableCardRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Persist ONLY date range & page size (never search text or filter trees), and not a link's dates.
  useEffect(() => {
    if (fromLink && rangePrefs === initial.prefs) return;
    try {
      localStorage.setItem(FILTERS_KEY, JSON.stringify(rangePrefs));
    } catch {
      // Ignore storage failures.
    }
  }, [rangePrefs, fromLink, initial]);

  const updateRange = (patch: Partial<RangePrefs>) => setRangePrefs((r) => ({ ...r, ...patch }));
  const range = useMemo(() => resolveRange(rangePrefs), [rangePrefs]);
  const rangeOk = 'from' in range;

  // "Has warnings": only the sessions the scheduling checks flag, within the dates and filters picked.
  const [warningsOn, setWarningsOn] = useState(fromLink);
  const onlyWarnings = canPlan && warningsOn;
  const warnings = canPlan ? (onlyWarnings ? 'only' : 'show') : undefined;
  const fromIso = rangeOk ? range.from.toISOString() : '';
  const toIso = rangeOk ? range.to.toISOString() : '';

  const options = useQuery({
    queryKey: ['appointments', 'filter-options'],
    queryFn: () => api<AppointmentFilterOptions>('/appointments/filter-options'),
    enabled: allowed,
    staleTime: 5 * 60_000,
  });
  const locationsOn = options.data?.location.enabled ?? false;
  const roomsOn = options.data?.room.enabled ?? false;

  const facets = useQuery({
    queryKey: ['appointments', 'facets', fromIso, toIso],
    queryFn: () => api<AppointmentsFacetsResponse>('/appointments/facets', { method: 'POST', body: { from: fromIso, to: toIso } }),
    enabled: allowed && rangeOk,
    staleTime: 60_000,
  });

  // Column definitions (client locked as identity anchor like prototype; location/room shown when configured).
  const allColumns = useMemo<TableColumnDef[]>(
    () => [
      { key: 'client', label: 'Client', width: 210, locked: true, sortKey: 'client' },
      { key: 'date', label: 'Date', width: 148, sortKey: 'start' },
      { key: 'start', label: 'Start', width: 92, sortKey: 'startTime' },
      { key: 'end', label: 'End', width: 100, sortKey: 'endTime' },
      { key: 'service', label: 'Service', width: 190, sortKey: 'service' },
      { key: 'staff', label: 'Staff', width: 156, sortKey: 'staff' },
      ...(locationsOn ? [{ key: 'location', label: 'Location', width: 136, sortKey: 'location' }] : []),
      ...(roomsOn ? [{ key: 'room', label: 'Room', width: 112, sortKey: 'room' }] : []),
      { key: 'status', label: 'Status', width: 212, sortKey: 'status' },
      ...(canPlan ? [{ key: 'warnings', label: 'Warnings', width: 260, sortKey: 'warnings' as const }] : []),
      { key: 'type', label: 'Session type', width: 196, sortKey: 'type' },
      ...(seesBillable ? [{ key: 'billable', label: 'Billable', width: 116, sortKey: 'billable' as const }] : []),
      { key: 'tags', label: 'Tags', width: 168, sortKey: 'tags' },
      { key: 'duration', label: 'Duration', width: 96, align: 'end', sortKey: 'duration' },
      ...(seesMoney ? [{ key: 'amount', label: 'Amount', width: 112, align: 'end' as const, sortKey: 'amount' as const }] : []),
    ],
    [locationsOn, roomsOn, seesMoney, seesBillable, canPlan],
  );

  const groupByOptions = useMemo<GroupByOption<AppointmentGroupBy>[]>(
    () =>
      APPOINTMENT_GROUP_BY.filter((g) => (g !== 'location' || locationsOn) && (g !== 'room' || roomsOn) && (g !== 'billable' || seesBillable)).map((key) => ({
        key,
        label: GROUP_BY_LABELS[key],
      })),
    [locationsOn, roomsOn, seesBillable],
  );

  const prefs = useTablePrefs<AppointmentGroupBy>({
    tableKey: 'appointments',
    allColumns,
    validGroupBys: APPOINTMENT_GROUP_BY,
    defaultDensity: 'compact',
  });

  // Saved views (server-side). Apply the user's default view once when the page opens.
  const viewsQuery = useTableViews('appointments', allowed);
  const savedViews = viewsQuery.data?.views ?? [];
  const defaultAppliedRef = useRef(false);

  const applyView = useCallback(
    (v: TableView) => {
      const c = v.config;
      if (c.tab && (APPOINTMENT_TABS as readonly string[]).includes(c.tab)) {
        setTab(c.tab as AppointmentTab);
      } else {
        setTab('all');
      }
      setFilterTree((c.filter as AppointmentFilterTree | undefined) ?? emptyFilterTree<AppointmentFilterField>());
      setSort(c.sort ? (c.sort as AppointmentSort) : undefined);
      prefs.applyViewDisplayPrefs(c);
      setActiveViewId(v.id);
    },
    [prefs],
  );

  useEffect(() => {
    if (defaultAppliedRef.current || !viewsQuery.isSuccess) return;
    defaultAppliedRef.current = true;
    const def = viewsQuery.data.views.find((v) => v.isDefault);
    if (def) applyView(def);
  }, [viewsQuery.isSuccess, viewsQuery.data, applyView]);

  const buildCurrentViewConfig = useCallback((): TableViewConfig => {
    return {
      tab,
      ...(countFilterConditions(filterTree) > 0 ? { filter: filterTree } : {}),
      groupBy: prefs.groupBy,
      sort: sort ?? null,
      columns: prefs.columns,
      pinned: prefs.pinned,
      density: prefs.density,
    };
  }, [tab, filterTree, prefs.groupBy, prefs.columns, prefs.pinned, prefs.density, sort]);

  // Filter field definitions (populated with live facet counts).
  const filterFields = useMemo<FilterFieldDef<AppointmentFilterField>[]>(() => {
    const toOptions = (buckets: { value: string | null; count: number }[] | undefined, numericSort = false) => {
      const list = (buckets ?? []).map((b) => ({
        value: b.value ?? '',
        label: b.value ?? 'Not set',
        count: b.count,
      }));
      if (numericSort) {
        const nonEmpty = list.filter((o) => o.value !== '').sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
        const empty = list.filter((o) => o.value === '');
        return [...nonEmpty, ...empty];
      }
      return list;
    };

    const toTimeOptions = (buckets: { value: string | null; count: number }[] | undefined) =>
      (buckets ?? []).map((b) => ({ value: b.value ?? '', label: b.value ? clockLabel(b.value) : 'Still running', count: b.count }));

    return [
      { key: 'client', label: 'Client', kind: 'enum', icon: UserRound, options: toOptions(facets.data?.client) },
      { key: 'service', label: 'Service', kind: 'enum', icon: Stethoscope, options: toOptions(facets.data?.service) },
      { key: 'staff', label: 'Staff', kind: 'enum', icon: Users, options: toOptions(facets.data?.staff) },
      ...(locationsOn ? [{ key: 'location' as const, label: 'Location', kind: 'enum' as const, icon: MapPin, options: toOptions(facets.data?.location) }] : []),
      ...(roomsOn ? [{ key: 'room' as const, label: 'Room', kind: 'enum' as const, icon: DoorOpen, options: toOptions(facets.data?.room, true) }] : []),
      { key: 'status', label: 'Status', kind: 'enum', icon: CircleDot, options: toOptions(facets.data?.status) },
      {
        key: 'type',
        label: 'Session type',
        kind: 'enum',
        icon: Repeat,
        options: (facets.data?.type ?? []).map((b) => ({ value: b.value ?? '', label: b.value ? SESSION_TYPE_LABELS[b.value as SessionType] : SESSION_TYPE_NOT_SET, count: b.count })),
      },
      { key: 'coveringFor', label: 'Covering for', kind: 'enum', icon: Users, options: toOptions(facets.data?.coveringFor).filter((o) => o.value !== '') },
      ...(seesBillable
        ? [
            {
              key: 'billable' as const,
              label: 'Billable',
              kind: 'boolean' as const,
              icon: ReceiptText,
              options: [
                { value: 'true', label: 'Billable' },
                { value: 'false', label: 'Non-billable' },
              ],
            },
          ]
        : []),
      { key: 'tags', label: 'Tags', kind: 'enum', icon: Tag, ops: ['is', 'is_not', 'is_empty', 'is_not_empty'], options: toOptions(facets.data?.tags) },
      { key: 'startTime', label: 'Start time', kind: 'enum', icon: Clock, ops: ['is', 'is_not'], options: toTimeOptions(facets.data?.startTime) },
      { key: 'endTime', label: 'End time', kind: 'enum', icon: Clock, ops: ['is', 'is_not', 'is_empty', 'is_not_empty'], options: toTimeOptions(facets.data?.endTime) },
      { key: 'duration', label: 'Duration', kind: 'number', icon: Clock, unit: 'min' },
      ...(seesMoney ? [{ key: 'amount' as const, label: 'Amount', kind: 'number' as const, icon: CircleDollarSign, unit: '$' }] : []),
      { key: 'date', label: 'Date', kind: 'date', icon: Calendar },
      ...(canPlan
        ? [
            {
              key: 'warnings' as const,
              label: 'Warning',
              kind: 'enum' as const,
              icon: AlertTriangle,
              ops: ['is', 'is_not', 'is_empty', 'is_not_empty'] as FilterFieldDef['ops'],
              options: (facets.data?.warnings ?? []).map((b) => ({ value: b.value ?? '', label: b.value ? SESSION_WARNING_LABELS[b.value as DraftWarning['kind']] : 'Nothing to check', count: b.count })),
            },
          ]
        : []),
    ];
  }, [facets.data, locationsOn, roomsOn, seesMoney, seesBillable, canPlan]);

  const effectiveGroupBy =
    (prefs.groupBy === 'location' && !locationsOn) || (prefs.groupBy === 'room' && !roomsOn) || (prefs.groupBy === 'billable' && !seesBillable) ? 'none' : prefs.groupBy;

  const hasFilter = countFilterConditions(filterTree) > 0;
  const filterKey = JSON.stringify([fromIso, toIso, warnings, search, tab, hasFilter ? filterTree : null, effectiveGroupBy, sort ?? null, rangePrefs.pageSize]);

  useEffect(() => setPage(1), [filterKey]);

  const query = useQuery({
    queryKey: ['appointments', 'list', filterKey, page],
    enabled: allowed && rangeOk,
    queryFn: () =>
      api<AppointmentsResponse>('/appointments/query', {
        method: 'POST',
        body: {
          from: fromIso,
          to: toIso,
          ...(warnings ? { warnings } : {}),
          ...(search ? { search } : {}),
          tab,
          ...(hasFilter ? { filter: filterTree } : {}),
          groupBy: effectiveGroupBy,
          ...(sort ? { sort } : {}),
          page,
          pageSize: rangePrefs.pageSize,
        },
      }),
    placeholderData: keepPreviousData,
  });

  // Live debounced count query while the Advanced filter sheet is open.
  const draftHasFilter = countFilterConditions(debouncedDraft) > 0;
  const previewQuery = useQuery({
    queryKey: ['appointments', 'preview', fromIso, toIso, onlyWarnings, search, tab, draftHasFilter ? debouncedDraft : null],
    enabled: allowed && rangeOk && advancedOpen,
    queryFn: () =>
      api<AppointmentsResponse>('/appointments/query', {
        method: 'POST',
        body: {
          from: fromIso,
          to: toIso,
          ...(onlyWarnings ? { warnings: 'only' } : {}),
          ...(search ? { search } : {}),
          tab,
          ...(draftHasFilter ? { filter: debouncedDraft } : {}),
          page: 1,
          pageSize: 100,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const total = query.data?.summary.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / rangePrefs.pageSize));

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > 1 && (page - 1) * rangePrefs.pageSize >= total) {
      setPage(Math.max(1, Math.ceil(total / rangePrefs.pageSize)));
    }
  }, [query.data, query.isPlaceholderData, page, total, rangePrefs.pageSize]);

  useEffect(() => {
    setSelected(new Set());
    setLastPicked(null);
  }, [page, filterKey]);

  useEffect(() => {
    const el = tableCardRef.current?.querySelector<HTMLElement>('[data-slot=table-container]') ?? null;
    scrollContainerRef.current = el;
    el?.scrollTo({ top: 0 });
  }, [page, filterKey, query.isPending]);

  const rows = query.data?.appointments ?? [];
  const summary = query.data?.summary ?? null;
  const tabCounts = query.data?.tabCounts;

  // Build rendered groups on this page, enriched with server-side whole-set group totals.
  const renderedGroups = useMemo(() => {
    // While new results load, the rows on screen are the previous query's (possibly another
    // grouping or none): grouping them would split one key into many groups. Show them flat.
    if (effectiveGroupBy === 'none' || query.isPlaceholderData) return null;
    const totalsByKey = new Map<string, { count: number; totalSeconds: number }>();
    for (const g of query.data?.groups ?? []) {
      totalsByKey.set(groupId(g.key), { count: g.count, totalSeconds: g.totalSeconds });
    }
    const groups: { id: string; key: string | null; rows: Appointment[]; count: number; totalSeconds: number }[] = [];
    for (const row of rows) {
      const k = groupKeyOfRow(effectiveGroupBy, row);
      const gid = groupId(k);
      const last = groups[groups.length - 1];
      if (last && last.id === gid) {
        last.rows.push(row);
      } else {
        const srv = totalsByKey.get(gid);
        groups.push({
          id: gid,
          key: k,
          rows: [row],
          count: srv?.count ?? 1,
          totalSeconds: srv?.totalSeconds ?? (row.durationSeconds ?? 0),
        });
      }
    }
    // Fallback sums if server groups haven't loaded yet.
    for (const g of groups) {
      if (!totalsByKey.has(g.id)) {
        g.count = g.rows.length;
        g.totalSeconds = g.rows.reduce((sum, r) => sum + (r.durationSeconds ?? 0), 0);
      }
    }
    return groups;
  }, [effectiveGroupBy, rows, query.data?.groups, query.isPlaceholderData]);

  // Rows currently visible in the DOM (excluding rows inside collapsed groups) for keyboard navigation.
  const navigableRows = useMemo(() => {
    if (!renderedGroups) return rows;
    return renderedGroups.flatMap((g) => (prefs.collapsedGroups.has(g.id) ? [] : g.rows));
  }, [renderedGroups, rows, prefs.collapsedGroups]);

  const densityMetrics = DENSITY_METRICS[prefs.density];
  const frozen = useMemo(
    () => computeFrozenLayout(prefs.visibleColumns, prefs.pinned, canSelect),
    [prefs.visibleColumns, prefs.pinned, canSelect],
  );

  const picked = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const allPicked = rows.length > 0 && picked.length === rows.length;

  const exportColumns = useMemo(
    () =>
      frozen.ordered.filter(
        (c): c is TableColumnDef & { key: AppointmentExportColumn } =>
          (APPOINTMENT_EXPORT_COLUMNS as readonly string[]).includes(c.key) && (seesMoney || c.key !== 'amount'),
      ),
    [frozen.ordered, seesMoney],
  );

  const exportScopes = useMemo<ExportScopeOption[]>(() => {
    const opts: ExportScopeOption[] = [];
    if (canSelect) {
      opts.push({ id: 'selected', label: 'Selected rows', count: picked.length });
    }
    opts.push(
      { id: 'page', label: 'This page', count: rows.length },
      { id: 'all', label: 'All rows in this view', count: total },
    );
    return opts;
  }, [canSelect, picked.length, rows.length, total]);

  const handleExport = useCallback(
    (scope: ExportScope) => {
      const columns = exportColumns.map((c) => c.key);
      const body: AppointmentsExport =
        scope === 'all'
          ? {
              scope: 'all',
              columns,
              query: {
                from: fromIso,
                to: toIso,
                ...(onlyWarnings ? { warnings: 'only' as const } : {}),
                ...(search ? { search } : {}),
                tab,
                ...(hasFilter ? { filter: filterTree } : {}),
                groupBy: effectiveGroupBy,
                ...(sort ? { sort } : {}),
              },
            }
          : {
              scope,
              columns,
              ids: (scope === 'selected' ? picked : rows).map((r) => r.id),
            };
      return apiBlob('/appointments/export', body);
    },
    [exportColumns, fromIso, toIso, onlyWarnings, search, tab, hasFilter, filterTree, effectiveGroupBy, sort, picked, rows],
  );

  const toggleSelectOne = useCallback((id: string) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelected(allPicked ? new Set() : new Set(rows.map((r) => r.id)));
  }, [allPicked, rows]);

  const cycleTab = useCallback((dir: -1 | 1) => {
    setTab((cur) => {
      const idx = APPOINTMENT_TABS.indexOf(cur);
      const next = (idx + dir + APPOINTMENT_TABS.length) % APPOINTMENT_TABS.length;
      return APPOINTMENT_TABS[next]!;
    });
    setActiveViewId(null);
  }, []);

  const { focusedId, setFocusIndex } = useTableKeyboard({
    rows: navigableRows,
    enabled: allowed && !query.isPending,
    headerHeight: densityMetrics.headerHeight,
    scrollContainerRef,
    searchInputRef,
    resetDeps: [page, filterKey, effectiveGroupBy],
    canSelect,
    selected,
    onToggleSelect: toggleSelectOne,
    onToggleSelectAll: toggleSelectAll,
    onClearSelection: () => {
      if (openId) setOpenId(null);
      else setSelected(new Set());
    },
    onOpenRow: (row) => setOpenId(row.id),
    onEditRow: canEdit ? (row) => setEditingId(row.id) : undefined,
    onDeleteSelected: canDelete
      ? () => {
          if (picked.length > 0) {
            setBulkRows(picked);
            setDeleteOpen(true);
          }
        }
      : undefined,
    onOpenFilter: () => {
      setFilterMenuField(null);
      setFilterMenuOpen(true);
    },
    onOpenAdvanced: () => setAdvancedOpen(true),
    onOpenGroupBy: () => setGroupByOpen(true),
    onOpenViews: () => setViewsOpen(true),
    onPrevTab: () => cycleTab(-1),
    onNextTab: () => cycleTab(1),
    onPrevPage: () => setPage((p) => Math.max(1, p - 1)),
    onNextPage: () => setPage((p) => Math.min(totalPages, p + 1)),
  });

  if (!allowed) return <NoAccess />;

  const neverSynced = status.data && status.data.workspaces.every((w) => !w.lastSuccessAt);
  const hasAnyFilter = !!search || hasFilter || tab !== 'all' || onlyWarnings;

  const pickRange = (rowId: string, shift: boolean) => {
    const index = rows.findIndex((r) => r.id === rowId);
    if (index < 0) return;
    const on = !selected.has(rowId);
    const next = new Set(selected);
    const [from, to] = shift && lastPicked !== null ? [Math.min(lastPicked, index), Math.max(lastPicked, index)] : [index, index];
    for (let i = from; i <= to; i++) {
      if (on) next.add(rows[i]!.id);
      else next.delete(rows[i]!.id);
    }
    setSelected(next);
    setLastPicked(index);
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setFilterTree(emptyFilterTree<AppointmentFilterField>());
    setTab('all');
    setWarningsOn(false);
    setActiveViewId(null);
  };

  const toggleSort = (key: AppointmentSortKey) => {
    setActiveViewId(null);
    const defaultDir = key === 'start' || key === 'duration' || key === 'amount' ? 'desc' : 'asc';
    const otherDir = defaultDir === 'desc' ? 'asc' : 'desc';
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: defaultDir };
      if (cur.dir === defaultDir) return { key, dir: otherDir };
      return undefined;
    });
  };

  const tabItems: StatusTabItem<AppointmentTab>[] = APPOINTMENT_TABS.map((id) => ({
    id,
    label: TAB_LABELS[id],
    count: tabCounts?.[id],
  }));

  const allGroupsCollapsed = !!renderedGroups && renderedGroups.length > 0 && renderedGroups.every((g) => prefs.collapsedGroups.has(g.id));

  const advancedBadgeCount = !isSimpleFilterTree(filterTree) ? countFilterConditions(filterTree) : 0;

  // Sticky style helper for frozen columns.
  const stickyStyle = (col: TableColumnDef, isHeader: boolean): { style: CSSProperties; className: string } => {
    const side = prefs.pinned[col.key];
    const base: CSSProperties = { width: col.width, minWidth: col.width, maxWidth: col.width };
    if (!side) return { style: base, className: '' };
    const isLastLeft = col.key === frozen.lastLeftKey;
    const isFirstRight = col.key === frozen.firstRightKey;
    return {
      style: {
        ...base,
        position: 'sticky',
        ...(side === 'left' ? { left: frozen.leftOffsets[col.key] } : { right: frozen.rightOffsets[col.key] }),
      },
      className: cn(
        isHeader ? 'z-30 bg-muted' : 'z-10',
        isLastLeft && 'border-r shadow-[2px_0_6px_-2px_rgba(0,0,0,0.12)]',
        isFirstRight && 'border-l shadow-[-2px_0_6px_-2px_rgba(0,0,0,0.12)]',
      ),
    };
  };

  const renderCellContent = (colKey: string, a: Appointment) => {
    switch (colKey) {
      case 'client':
        return (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium" title={a.clientName ?? undefined}>
              {a.clientName ?? <span className="font-normal text-muted-foreground">No client</span>}
            </span>
            <RecurringMark kind={a.recurring} />
            <OpenClientProfile clientId={a.clientId} name={a.clientName ?? 'client'} className={PROFILE_BUTTON_IN_ROW} />
          </span>
        );
      case 'date':
        return <span className="whitespace-nowrap">{formatDate(a.startAt)}</span>;
      case 'start':
        return <span className="whitespace-nowrap tabular-nums">{formatTime(a.startAt)}</span>;
      case 'end':
        return (
          <span className="whitespace-nowrap tabular-nums">
            <EndTime startAt={a.startAt} endAt={a.endAt} />
          </span>
        );
      case 'service':
        return (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate" title={a.serviceName ?? undefined}>
              {a.serviceName ?? <span className="text-muted-foreground">—</span>}
            </span>
            {a.assistantMissing && <AssistantMissingBadge compact />}
          </span>
        );
      case 'staff':
        return (
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate" title={a.staffName ?? undefined}>
              {a.staffName ?? <span className="text-muted-foreground">—</span>}
            </span>
            <OpenStaffProfile staffId={a.staffId} name={a.staffName ?? 'therapist'} className={PROFILE_BUTTON_IN_ROW} />
          </span>
        );
      case 'location':
        return <NotSetBadge value={a.location} />;
      case 'room':
        return <NotSetBadge value={a.room} />;
      case 'status':
        return a.timeOff ? (
          <span className="flex min-w-0 flex-col items-start gap-0.5">
            <SessionStatusBadge status={a.status} />
            <span className={cn('max-w-full truncate text-xs', outcomeTone(a.timeOff))} title={outcomeText(a.timeOff, a.startAt)}>
              {outcomeText(a.timeOff, a.startAt)}
            </span>
          </span>
        ) : (
          <SessionStatusBadge status={a.status} />
        );
      case 'warnings': {
        // Not checked: cancelled, still running, or not a client session.
        if (!a.warnings) return <span className="text-muted-foreground">—</span>;
        const note = a.warnings.find(isWarningNote);
        return <WarningsCell problems={a.warnings.filter((w) => !isWarningNote(w)).map(draftWarningText)} note={note && draftWarningText(note)} />;
      }
      case 'type':
        return <SessionTypeBadge t={a} />;
      case 'billable':
        return a.billable === null ? null : <BillableBadge billable={a.billable} />;
      case 'tags':
        return <Tags tags={a.tags} />;
      case 'duration':
        return <span className="whitespace-nowrap tabular-nums">{formatDuration(a.durationSeconds)}</span>;
      case 'amount':
        return (
          <span className={cn('whitespace-nowrap tabular-nums', !a.billable && 'text-muted-foreground')}>
            {a.billable ? <Money cents={a.amountCents} currency={a.currency} /> : '—'}
          </span>
        );
      default:
        return null;
    }
  };

  const groupHeading = (key: string | null): string =>
    key === null ? 'Not set' : effectiveGroupBy === 'type' ? SESSION_TYPE_LABELS[key as SessionType] : effectiveGroupBy === 'billable' ? (key === 'true' ? 'Billable' : 'Non-billable') : effectiveGroupBy === 'date' ? formatDateGroupKey(key) : key;

  // Phone cards: date and time are one prominent line, and a session with no client is headed by its service.
  const whenShown = frozen.ordered.some((c) => c.key === 'date' || c.key === 'start' || c.key === 'end');
  const cardColumns: TableColumnDef[] = [
    ...(whenShown ? [{ key: 'when', label: 'When', width: 0 }] : []),
    ...frozen.ordered.filter((c) => c.key !== 'date' && c.key !== 'start' && c.key !== 'end'),
  ];
  const renderCardCell = (colKey: string, a: Appointment) => {
    if (colKey === 'when')
      return (
        <span className="font-medium tabular-nums">
          {formatDate(a.startAt)} · {formatTime(a.startAt)} – <EndTime startAt={a.startAt} endAt={a.endAt} />
        </span>
      );
    if (colKey === 'client' && !a.clientName && a.serviceName)
      return (
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{a.serviceName}</span>
          <RecurringMark kind={a.recurring} />
        </span>
      );
    return renderCellContent(colKey, a);
  };

  const renderDataRow = (a: Appointment) => {
    const isSelected = selected.has(a.id);
    const isOpen = a.id === openId;
    const isFocused = a.id === focusedId;
    // Sticky cells paint over the row's border, so they draw their own.
    const stickyBg = cn(isSelected || isOpen ? 'bg-accent' : 'bg-card group-hover/row:bg-muted', 'shadow-[inset_0_-1px_0_var(--border)]');

    return (
      <TableRow
        key={a.id}
        role="row"
        tabIndex={0}
        data-row-id={a.id}
        aria-selected={isSelected}
        aria-label={`Open session on ${formatDate(a.startAt)}`}
        data-state={isSelected || isOpen ? 'selected' : undefined}
        style={{ height: densityMetrics.rowHeight }}
        className={cn(
          'group/row cursor-pointer transition-colors duration-(--dur-instant) focus-visible:outline-none',
          (isSelected || isOpen) && 'bg-accent hover:bg-accent',
          isFocused && 'ring-2 ring-inset ring-primary bg-primary/[0.06] dark:bg-primary/[0.12]',
        )}
        onClick={() => {
          const idx = navigableRows.findIndex((r) => r.id === a.id);
          if (idx >= 0) setFocusIndex(idx);
          setOpenId(a.id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpenId(a.id);
          }
        }}
      >
        {canSelect && (
          <TableCell
            style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
            className={cn('z-10 px-2.5 py-0', stickyBg)}
            onClick={(e) => {
              e.stopPropagation();
              pickRange(a.id, e.shiftKey);
            }}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
          >
            <Checkbox checked={isSelected} aria-label={`Select session on ${formatDate(a.startAt)}`} />
          </TableCell>
        )}
        {frozen.ordered.map((col) => {
          const st = stickyStyle(col, false);
          return (
            <TableCell
              key={col.key}
              style={st.style}
              className={cn(
                'overflow-hidden px-3 py-0',
                col.align === 'end' && 'text-right',
                st.className,
                prefs.pinned[col.key] && stickyBg,
              )}
            >
              {renderCellContent(col.key, a)}
            </TableCell>
          );
        })}
      </TableRow>
    );
  };

  const totalColSpan = frozen.ordered.length + (canSelect ? 1 : 0);

  return (
    <>
      {status.data && !status.data.configured ? (
        <>
          <PageHeader compact title="Appointments" help={APPOINTMENTS_HELP.appointments} />
          <EmptyState icon={<CloudOff />} title="Clockify isn’t connected">
            {canSync
              ? 'Add CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS to the server’s settings, then restart it. Sessions will start syncing within a few minutes.'
              : 'Ask a clinic owner to connect Clockify.'}
          </EmptyState>
        </>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {/* One row: title -> tabs -> search -> date range -> Filter -> Advanced | results -> Group by -> Collapse/Expand -> Display -> Views -> Export -> Sync -> New session */}
          <ToolRow>
            <PageHeader
              inToolbar
              title="Appointments"
              help={APPOINTMENTS_HELP.appointments}
              actions={
                status.data?.configured && (
                  <>
                    <SyncIndicator status={status.data} />
                    {booking.button}
                  </>
                )
              }
            />
            <div className="flex max-w-full min-w-0 items-center gap-1 md:contents">
            {/* All / Billable / Non-billable: nothing to choose between without billing.status. */}
            {seesBillable && (
              <StatusTabs
                className="md:shrink-0"
                items={tabItems}
                value={tab}
                onChange={(next) => {
                  setTab(next);
                  setActiveViewId(null);
                }}
              />
            )}
            </div>

            <div className="flex w-full items-center gap-1 md:contents">
            <div className="relative min-w-0 flex-1 md:max-w-52 md:min-w-32">
              <Label htmlFor="appt-search" className="sr-only">
                Search appointments
              </Label>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={searchInputRef}
                id="appt-search"
                type="search"
                placeholder="Search… (/)"
                className="h-8 pl-8 text-xs"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.currentTarget.blur();
                  }
                }}
                autoComplete="off"
              />
            </div>
            </div>

            <DateRangePicker
              id="appt-range"
              preset={rangePrefs.preset}
              from={rangeOk ? range.from : null}
              to={rangeOk ? range.to : null}
              onPreset={(preset) => updateRange({ preset })}
              onCustom={(from, to) => updateRange({ preset: 'custom', customFrom: toInputDate(from), customTo: toInputDate(to) })}
              className="text-xs max-md:max-w-full max-md:min-w-0"
            />

            {canPlan && (
              <HasWarningsButton
                on={onlyWarnings}
                count={summary?.withWarnings}
                help={APPOINTMENTS_HELP.hasWarnings}
                onToggle={() => {
                  setWarningsOn(!onlyWarnings);
                  setActiveViewId(null);
                }}
              />
            )}

            <FilterMenu
              fields={filterFields}
              value={filterTree}
              onChange={(next) => {
                setFilterTree(next);
                setActiveViewId(null);
              }}
              open={filterMenuOpen}
              onOpenChange={(o) => {
                setFilterMenuOpen(o);
                if (!o) setFilterMenuField(null);
              }}
              initialField={filterMenuField}
            />

            <PhoneMore>
            <AdvancedFilterSheet
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
              fields={filterFields}
              value={filterTree}
              onApply={(next) => {
                setFilterTree(next);
                setActiveViewId(null);
              }}
              onDraftChange={setDraftFilter}
              previewCount={previewQuery.data?.summary.count ?? null}
              previewLoading={previewQuery.isFetching}
              resultNoun="appointments"
              triggerBadgeCount={advancedBadgeCount}
            />

            <div className="contents">
              <span className="ml-auto max-md:hidden" />
              <PhoneSort columns={frozen.ordered} sort={sort} onSort={(next) => { setSort(next); setActiveViewId(null); }} />
              <span className={cn('text-xs text-muted-foreground tabular-nums whitespace-nowrap', TIGHT.results)} aria-live="polite">
                {summary ? `${summary.count.toLocaleString()} ${summary.count === 1 ? 'result' : 'results'}` : <Skeleton className="inline-block h-3.5 w-16 align-middle" />}
              </span>

              <GroupByMenu
                options={groupByOptions}
                value={effectiveGroupBy}
                onChange={(g) => {
                  prefs.setGroupBy(g);
                  setActiveViewId(null);
                }}
                open={groupByOpen}
                onOpenChange={setGroupByOpen}
              />

              {effectiveGroupBy !== 'none' && renderedGroups && renderedGroups.length > 0 && (
                <Button
                  title={allGroupsCollapsed ? 'Expand all' : 'Collapse all'}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() =>
                    allGroupsCollapsed
                      ? prefs.expandAllGroups()
                      : prefs.collapseAllGroups(renderedGroups.map((g) => g.id))
                  }
                >
                  {allGroupsCollapsed ? (
                    <>
                      <Maximize2 className="size-3.5" aria-hidden="true" /> <span className={TIGHT.last}>Expand all</span>
                    </>
                  ) : (
                    <>
                      <Minimize2 className="size-3.5" aria-hidden="true" /> <span className={TIGHT.last}>Collapse all</span>
                    </>
                  )}
                </Button>
              )}

              <DisplayMenu
                density={prefs.density}
                onChangeDensity={(d) => {
                  prefs.setDensity(d);
                  setActiveViewId(null);
                }}
                allColumns={allColumns}
                columns={prefs.columns}
                defaultColumns={prefs.defaultColumns}
                onChangeColumns={(cols) => {
                  prefs.setColumns(cols);
                  setActiveViewId(null);
                }}
                pinned={prefs.pinned}
                onTogglePin={(k, side) => {
                  prefs.togglePin(k, side);
                  setActiveViewId(null);
                }}
                onResetColumns={() => {
                  prefs.resetColumns();
                  setActiveViewId(null);
                }}
              />

              <ViewsMenu
                table="appointments"
                views={savedViews}
                activeViewId={activeViewId}
                onApply={applyView}
                buildConfig={buildCurrentViewConfig}
                fieldLabels={FIELD_LABELS}
                groupByLabels={GROUP_BY_LABELS}
                tabLabels={TAB_LABELS}
                defaultColumnCount={prefs.defaultColumns.length}
                fallbackLabel="All appointments"
                open={viewsOpen}
                onOpenChange={setViewsOpen}
              />

              {canExport && (
                <span className="inline-flex items-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    disabled={
                      !rangeOk ||
                      query.isPending ||
                      query.isPlaceholderData ||
                      query.isError ||
                      total === 0 ||
                      rows.length === 0 ||
                      searchInput.trim() !== search
                    }
                    onClick={() => setExportOpen(true)}
                    title="Export"
                  >
                    <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <span className={TIGHT.label}>Export</span>
                  </Button>
                  <HelpTarget help={APPOINTMENTS_HELP.export} label="Export">
                    {null}
                  </HelpTarget>
                </span>
              )}
            </div>
            </PhoneMore>
          </ToolRow>

          {/* Active filter chips */}
          <FilterChips
            fields={filterFields}
            value={filterTree}
            onChange={(next) => {
              setFilterTree(next);
              setActiveViewId(null);
            }}
            onOpenAdvanced={() => setAdvancedOpen(true)}
            onOpenField={(field) => {
              setFilterMenuField(field);
              setFilterMenuOpen(true);
            }}
          />

          {/* Selection action bar */}
          {canSelect && picked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-primary/[0.05] px-3 py-1.5" role="toolbar" aria-label="Selected sessions">
              <span className="text-xs font-medium tabular-nums" aria-live="polite">
                {picked.length.toLocaleString()} selected
              </span>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
              <div className="ml-auto flex items-center gap-2 max-md:w-full">
                {canDelete && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs text-destructive hover:text-destructive max-md:flex-1"
                    onClick={() => {
                      setBulkRows(picked);
                      setDeleteOpen(true);
                    }}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" /> Delete
                  </Button>
                )}
                {canEdit && (
                  <Button
                    size="sm"
                    className="h-7 text-xs max-md:flex-1"
                    onClick={() => {
                      setBulkRows(picked);
                      setBulkOpen(true);
                    }}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" /> Edit {picked.length === 1 ? 'session' : 'sessions'}
                  </Button>
                )}
              </div>
            </div>
          )}

          {'error' in range ? (
            <p className="text-sm text-destructive" role="alert">
              {range.error}
            </p>
          ) : query.isError ? (
            <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
          ) : query.data?.own?.linkedStaff === 0 ? (
            <EmptyState icon={<Link2Off />} title="Your account isn’t linked to Clockify yet">
              Ask a clinic owner or admin to link your account to your name on the Staff page. Your sessions will show here after that.
            </EmptyState>
          ) : !query.isPending && total === 0 ? (
            neverSynced && !hasAnyFilter ? (
              <EmptyState icon={<RefreshCw />} title="Waiting for the first sync">
                {canSync ? 'Use Sync now to pull sessions from Clockify, or wait for the next scheduled sync.' : 'Sessions will appear after the first sync with Clockify.'}
              </EmptyState>
            ) : (
              <EmptyState
                icon={<CalendarX2 />}
                title="No appointments found"
                action={
                  hasAnyFilter ? (
                    <Button variant="outline" size="sm" onClick={clearAllFilters}>
                      <X aria-hidden="true" /> Clear filters
                    </Button>
                  ) : undefined
                }
              >
                {onlyWarnings && !hasFilter && !search && tab === 'all' ? 'No sessions in this date range have a warning.' : hasAnyFilter ? 'Nothing matches these filters in this date range.' : 'No sessions were logged in this date range.'}
              </EmptyState>
            )
          ) : (
            /* contain:size pins the table card to remaining viewport height so only the rows scroll. */
            <div className="flex min-h-80 flex-1 gap-3 md:[contain:size]">
              <Card ref={tableCardRef} className="flex min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0 max-md:self-start">
                {phone && summary && (
                  <div className="border-b px-4 py-2">
                    <Totals summary={summary} money={seesMoney} />
                  </div>
                )}
                {phone ? (
                  <RowCards
                    label="Appointments"
                    rows={rows}
                    loading={query.isPending}
                    groups={renderedGroups?.map((g) => ({
                      id: g.id,
                      label: groupHeading(g.key),
                      count: g.count,
                      collapsed: prefs.collapsedGroups.has(g.id),
                      onToggle: () => prefs.toggleGroupCollapsed(g.id),
                      rows: g.rows,
                    }))}
                    columns={cardColumns}
                    titleKey="client"
                    badgeKey={seesBillable ? 'billable' : undefined}
                    wideKeys={['when', 'service', 'tags', 'warnings']}
                    renderCell={renderCardCell}
                    rowId={(a) => a.id}
                    rowLabel={(a) => `session on ${formatDate(a.startAt)}`}
                    openId={openId}
                    onOpen={(a) => setOpenId(a.id)}
                    selected={selected}
                    onToggleSelect={canSelect ? (a) => toggleSelectOne(a.id) : undefined}
                    selectAll={canSelect ? { state: allPicked ? true : picked.length ? 'indeterminate' : false, onToggle: toggleSelectAll } : undefined}
                  />
                ) : (
                <Table
                  style={{ minWidth: frozen.totalWidth }}
                  containerClassName={cn(
                    'min-h-0 flex-1 overflow-auto transition-opacity duration-(--dur-fast)',
                    query.isPlaceholderData && 'opacity-60',
                  )}
                >
                  <TableHeader className="sticky top-0 z-20 bg-muted shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                    <TableRow className="hover:bg-transparent" style={{ height: densityMetrics.headerHeight }}>
                      {canSelect && (
                        <TableHead
                          style={{
                            width: SELECT_COL_WIDTH,
                            minWidth: SELECT_COL_WIDTH,
                            maxWidth: SELECT_COL_WIDTH,
                            position: 'sticky',
                            left: 0,
                          }}
                          className="z-30 h-auto bg-muted px-2.5 py-0"
                        >
                          <Checkbox
                            aria-label="Select all sessions on this page"
                            checked={allPicked ? true : picked.length ? 'indeterminate' : false}
                            onCheckedChange={toggleSelectAll}
                            disabled={!rows.length || query.isPlaceholderData}
                          />
                        </TableHead>
                      )}
                      {frozen.ordered.map((col) => {
                        const st = stickyStyle(col, true);
                        const isSorted = !!col.sortKey && sort?.key === col.sortKey;
                        return (
                          <TableHead
                            key={col.key}
                            style={st.style}
                            className={cn(
                              'h-auto px-3 py-0 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase',
                              col.align === 'end' && 'text-right',
                              st.className,
                            )}
                          >
                            {col.sortKey ? (
                              <SortHeader
                                label={col.label}
                                dir={isSorted ? sort.dir : null}
                                onToggle={() => toggleSort(col.sortKey as AppointmentSortKey)}
                                help={COLUMN_HELP[col.key]}
                                align={col.align}
                              />
                            ) : (
                              <span className="block truncate">{col.label}</span>
                            )}
                          </TableHead>
                        );
                      })}
                    </TableRow>
                  </TableHeader>

                  <TableBody>
                    {query.isPending ? (
                      Array.from({ length: 12 }, (_, i) => (
                        <TableRow key={i} style={{ height: densityMetrics.rowHeight }}>
                          {canSelect && (
                            <TableCell className="px-2.5 py-0">
                              <Skeleton className="size-4" />
                            </TableCell>
                          )}
                          {frozen.ordered.map((col) => (
                            <TableCell key={col.key} className="px-3 py-0">
                              <Skeleton className="h-4 w-full max-w-28" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    ) : renderedGroups ? (
                      renderedGroups.map((g) => {
                        const collapsed = prefs.collapsedGroups.has(g.id);
                        const groupAllSelected = g.rows.length > 0 && g.rows.every((r) => selected.has(r.id));
                        const groupSomeSelected = !groupAllSelected && g.rows.some((r) => selected.has(r.id));
                        const groupLabel = groupHeading(g.key);
                        const groupSwatch =
                          effectiveGroupBy === 'billable' && g.key !== null ? (
                            <BillableBadge billable={g.key === 'true'} />
                          ) : effectiveGroupBy === 'status' && g.key !== null && g.rows[0]?.status ? (
                            <SessionStatusBadge status={g.rows[0].status} />
                          ) : undefined;
                        const hideGroupLabel =
                          (effectiveGroupBy === 'billable' && g.key !== null) ||
                          (effectiveGroupBy === 'status' && g.key !== null && !!g.rows[0]?.status);

                        return (
                          <Fragment key={g.id}>
                            <GroupHeaderRow
                              colSpan={totalColSpan}
                              groupKey={g.key}
                              label={groupLabel}
                              hideLabel={hideGroupLabel}
                              swatch={groupSwatch}
                              count={g.count}
                              totalSeconds={g.totalSeconds}
                              collapsed={collapsed}
                              onToggleCollapse={() => prefs.toggleGroupCollapsed(g.id)}
                              canSelect={canSelect}
                              selectionState={groupAllSelected ? true : groupSomeSelected ? 'indeterminate' : false}
                              onToggleSelect={() => {
                                setSelected((cur) => {
                                  const next = new Set(cur);
                                  if (groupAllSelected) g.rows.forEach((r) => next.delete(r.id));
                                  else g.rows.forEach((r) => next.add(r.id));
                                  return next;
                                });
                              }}
                            />
                            {!collapsed && g.rows.map(renderDataRow)}
                          </Fragment>
                        );
                      })
                    ) : (
                      rows.map(renderDataRow)
                    )}
                  </TableBody>
                </Table>
                )}

                {summary && (
                  <TablePagination
                    noun={['appointment', 'appointments']}
                    totals={!phone && <Totals summary={summary} money={seesMoney} />}
                    page={page}
                    pageSize={rangePrefs.pageSize}
                    total={summary.count}
                    onPage={setPage}
                    onPageSize={(pageSize) => updateRange({ pageSize })}
                  />
                )}
              </Card>

              {openId && (
                <AppointmentDetailsPane
                  key={openId}
                  id={openId}
                  onClose={() => setOpenId(null)}
                  onEdit={() => setEditingId(openId)}
                  onOpen={setOpenId}
                />
              )}
            </div>
          )}
        </div>
      )}

      <AppointmentEditSheet
        id={editingId}
        open={!!editingId}
        onClose={() => setEditingId(null)}
        onReplaced={(oldId, newId) => setOpenId((o) => (o === oldId ? newId : o))}
      />
      <BulkEditPanel
        open={bulkOpen}
        rows={bulkRows}
        onClose={(keep) => {
          setBulkOpen(false);
          if (keep) setSelected(new Set(keep));
        }}
      />
      {booking.sheet}
      <BulkDeleteDialog
        open={deleteOpen}
        rows={bulkRows}
        onClose={(keep) => {
          setDeleteOpen(false);
          if (keep) setSelected(new Set(keep));
        }}
      />
      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export appointments"
          subtitle={savedViews.find((v) => v.id === activeViewId)?.name ?? `${TAB_LABELS[tab]} appointments`}
          noun={['appointment', 'appointments']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="appointments"
          onExport={handleExport}
        />
      )}
    </>
  );
}
