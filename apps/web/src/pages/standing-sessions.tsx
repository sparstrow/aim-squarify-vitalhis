import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarDays,
  Check,
  Clock,
  Command as CommandIcon,
  DoorOpen,
  Download,
  MapPin,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  Repeat,
  Search,
  Stethoscope,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import {
  countFilterConditions,
  STANDING_WARNING_LABELS,
  emptyFilterTree,
  isSimpleFilterTree,
  minutesText,
  REPEAT_LABELS,
  PAGE_SIZES,
  STANDING_EXPORT_COLUMNS,
  STANDING_GROUP_BY,
  STANDING_TABS,
  WEEKDAYS,
  type StandingExport,
  type StandingExportColumn,
  type StandingFilterField,
  type StandingFilterTree,
  type StandingGroupBy,
  type StandingListResponse,
  type StandingListRow,
  type StandingSort,
  type StandingSortKey,
  type StandingTab,
  type ExportScope,
  type TableView,
  type TableViewConfig,
  isWarningNote,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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
import { TablePagination, type PageSize } from '@/components/data-table/pagination';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile, PROFILE_BUTTON_IN_ROW } from '@/components/open-profile-button';
import { PhoneMore } from '@/components/phone-more';
import type { HelpEntry } from '@/components/help/types';
import { MyRecurring, RecurringKey, RecurringMatrix, RecurringViewSwitch, useRecurringBy, useRecurringLayout } from '@/components/schedule/person-recurring';
import { standingTimeText, warningText } from '@/components/schedule/standing-sessions';
import {
  dayName,
  shortDate,
  StandingBulkEditSheet,
  StandingDetailsPane,
  StandingFormSheet,
  standingListKey,
  StandingRemoveDialog,
} from '@/components/standing-session-sheets';
import { STANDING_HELP } from '@/components/standing-sessions-help';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { HasWarningsButton, WarningsCell } from '@/components/warnings-column';
import { api, apiBlob } from '@/lib/api';
import { clockLabel, formatHours } from '@/lib/format';
import { useCan } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { TIGHT, ToolRow } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';

/** Column headers that explain themselves with an ⓘ (only the ones that don’t sort on click). */
const COLUMN_HELP: Record<string, HelpEntry> = { checks: STANDING_HELP.checks };

/** Page size is the only query control remembered (search text and filters can hold names). */
const PAGE_SIZE_KEY = 'vitalhis.standing.pageSize';
function loadPageSize(): PageSize {
  try {
    const n = Number(localStorage.getItem(PAGE_SIZE_KEY)) as PageSize;
    return PAGE_SIZES.includes(n) ? n : 100;
  } catch {
    return 100;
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

const TAB_LABELS: Record<StandingTab, string> = { current: 'Current', to_check: 'To check', ended: 'Ended', all: 'All' };

const GROUP_BY_LABELS: Record<StandingGroupBy, string> = {
  none: 'None',
  client: 'Client',
  service: 'Service',
  staff: 'Therapist',
  location: 'Location',
  room: 'Room',
  weekday: 'Day',
};

const FIELD_LABELS: Record<StandingFilterField, string> = {
  client: 'Client',
  service: 'Service',
  staff: 'Therapist',
  location: 'Location',
  room: 'Room',
  weekday: 'Day',
  start: 'Start time',
  duration: 'Length',
  checks: 'Warning',
  startsOn: 'From',
  endsOn: 'Until',
};

const COLUMNS: TableColumnDef[] = [
  { key: 'client', label: 'Client', width: 210, locked: true, sortKey: 'client' },
  { key: 'day', label: 'Day', width: 124, sortKey: 'day' },
  { key: 'time', label: 'Time', width: 176, sortKey: 'time' },
  { key: 'repeats', label: 'Repeats', width: 124 },
  { key: 'service', label: 'Service', width: 200, sortKey: 'service' },
  { key: 'staff', label: 'Therapist', width: 156, sortKey: 'staff' },
  { key: 'location', label: 'Location', width: 136, sortKey: 'location' },
  { key: 'room', label: 'Room', width: 112, sortKey: 'room' },
  { key: 'duration', label: 'Length', width: 96, sortKey: 'duration' },
  { key: 'startsOn', label: 'From', width: 128, sortKey: 'startsOn' },
  { key: 'endsOn', label: 'Until', width: 128, sortKey: 'endsOn' },
  { key: 'checks', label: 'Warnings', width: 280, sortKey: 'checks' },
];

/** Table column → export column(s): the time column is a start and an end in Excel. */
const exportKeys = (column: string): StandingExportColumn[] =>
  column === 'time' ? ['start', 'end'] : (STANDING_EXPORT_COLUMNS as readonly string[]).includes(column) ? [column as StandingExportColumn] : [];

function groupKeyOfRow(groupBy: StandingGroupBy, row: StandingListRow): string | null {
  switch (groupBy) {
    case 'client':
      return row.clientName;
    case 'service':
      return row.serviceName;
    case 'staff':
      return row.staffName;
    case 'weekday':
      return String(row.weekday);
    case 'location':
      return row.location;
    case 'room':
      return row.room;
    default:
      return null;
  }
}

const groupId = (key: string | null) => (key === null ? '__null__' : `v:${key.toLowerCase()}`);

function NotSet({ value }: { value: string | null }) {
  return value ? <span className="block truncate">{value}</span> : <span className="text-muted-foreground">Not set</span>;
}

function Checks({ row }: { row: StandingListRow }) {
  const problems = row.warnings.filter((w) => !isWarningNote(w));
  if (!problems.length && !row.checkedOn) return <span className="text-muted-foreground">Ended</span>;
  const note = row.warnings.find(isWarningNote);
  return <WarningsCell problems={problems.map(warningText)} note={note && warningText(note)} />;
}

function renderCell(column: string, s: StandingListRow) {
  switch (column) {
    case 'client':
      return (
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate font-medium" title={s.clientName}>
            {s.clientName}
          </span>
          <OpenClientProfile clientId={s.clientId} name={s.clientName} className={PROFILE_BUTTON_IN_ROW} />
        </span>
      );
    case 'day':
      return dayName(s.weekday);
    case 'time':
      return <span className="whitespace-nowrap tabular-nums max-md:whitespace-normal">{standingTimeText(s)}</span>;
    case 'repeats':
      return REPEAT_LABELS[s.everyWeeks];
    case 'service':
      return (
        <span className="block truncate" title={s.serviceName}>
          {s.serviceName}
        </span>
      );
    case 'staff':
      return (
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate" title={s.staffName}>
            {s.staffName}
          </span>
          <OpenStaffProfile staffId={s.staffId} name={s.staffName} className={PROFILE_BUTTON_IN_ROW} />
        </span>
      );
    case 'location':
      return <NotSet value={s.location} />;
    case 'room':
      return <NotSet value={s.room} />;
    case 'duration':
      return <span className="whitespace-nowrap tabular-nums">{minutesText(s.minutes)}</span>;
    case 'startsOn':
      return <span className="whitespace-nowrap">{shortDate(s.startsOn)}</span>;
    case 'endsOn':
      return s.endsOn ? <span className="whitespace-nowrap">{shortDate(s.endsOn)}</span> : <span className="text-muted-foreground">Ongoing</span>;
    case 'checks':
      return <Checks row={s} />;
    default:
      return null;
  }
}

export function StandingSessionsPage() {
  const plan = useCan('schedule.plan');
  const own = useCan('appointments.read_own');
  if (plan) return <PlannerPage />;
  if (!own) return <NoAccess />;
  return (
    <>
      <PageHeader title="Weekly recurring sessions" help={STANDING_HELP.ownPage} />
      <MyRecurring />
    </>
  );
}

/** Every client's, with everything to change them. */
function PlannerPage() {
  const allowed = useCan('schedule.plan');
  const canExport = useCan('data.export');
  const phone = usePhone();

  const [tab, setTab] = useState<StandingTab>('current');
  const [filterTree, setFilterTree] = useState<StandingFilterTree>(emptyFilterTree<StandingFilterField>());
  const [onlyWarnings, setOnlyWarnings] = useState(false);
  const [sort, setSort] = useState<StandingSort | undefined>(undefined);
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput.trim(), 300);
  const [page, setPage] = useState(1);
  const [listPageSize, setPageSize] = useState<PageSize>(loadPageSize);

  const [layout, setLayout] = useRecurringLayout('list');
  const [by, setBy] = useRecurringBy();
  const calendar = layout === 'calendar';
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<{ row: StandingListRow | null } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);
  const [bulkRows, setBulkRows] = useState<StandingListRow[]>([]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // Popover/sheet controlled open states (so keyboard shortcuts F / Shift+F / G / V can open them)
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuField, setFilterMenuField] = useState<StandingFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  // Debounced draft filter for the Advanced sheet's "Show N" preview count.
  const [draftFilter, setDraftFilter] = useState<StandingFilterTree>(emptyFilterTree<StandingFilterField>());
  const debouncedDraft = useDebounced(draftFilter, 250);

  const tableCardRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PAGE_SIZE_KEY, String(listPageSize));
    } catch {
      // Ignore storage failures.
    }
  }, [listPageSize]);

  const prefs = useTablePrefs<StandingGroupBy>({ tableKey: 'standing_sessions', allColumns: COLUMNS, validGroupBys: STANDING_GROUP_BY, defaultDensity: 'compact' });

  // Saved views (server-side). Apply the user's default view once when the page opens.
  const viewsQuery = useTableViews('standing_sessions', allowed);
  const savedViews = viewsQuery.data?.views ?? [];
  const defaultAppliedRef = useRef(false);

  const applyView = useCallback(
    (v: TableView) => {
      const c = v.config;
      setTab(c.tab && (STANDING_TABS as readonly string[]).includes(c.tab) ? (c.tab as StandingTab) : 'current');
      setFilterTree((c.filter as StandingFilterTree | undefined) ?? emptyFilterTree<StandingFilterField>());
      setSort(c.sort ? (c.sort as StandingSort) : undefined);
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

  const buildCurrentViewConfig = useCallback(
    (): TableViewConfig => ({
      tab,
      ...(countFilterConditions(filterTree) > 0 ? { filter: filterTree } : {}),
      groupBy: prefs.groupBy,
      sort: sort ?? null,
      columns: prefs.columns,
      pinned: prefs.pinned,
      density: prefs.density,
    }),
    [tab, filterTree, prefs.groupBy, prefs.columns, prefs.pinned, prefs.density, sort],
  );

  const groupByOptions = useMemo<GroupByOption<StandingGroupBy>[]>(() => STANDING_GROUP_BY.map((key) => ({ key, label: GROUP_BY_LABELS[key] })), []);

  // The calendar shows a week at once, not a page.
  const pageSize: PageSize = calendar ? 500 : listPageSize;
  const hasFilter = countFilterConditions(filterTree) > 0;
  const groupBy = prefs.groupBy;
  const filterKey = JSON.stringify([search, tab, onlyWarnings, hasFilter ? filterTree : null, groupBy, sort ?? null, pageSize]);

  useEffect(() => setPage(1), [filterKey]);

  const listBody = {
    ...(search ? { search } : {}),
    tab,
    ...(hasFilter ? { filter: filterTree } : {}),
    ...(onlyWarnings ? { onlyWarnings } : {}),
    groupBy,
    ...(sort ? { sort } : {}),
  };

  const query = useQuery({
    queryKey: [...standingListKey, 'list', filterKey, page],
    enabled: allowed,
    queryFn: () => api<StandingListResponse>('/standing-sessions/query', { method: 'POST', body: { ...listBody, page, pageSize } }),
    placeholderData: keepPreviousData,
  });

  // Live debounced count query while the Advanced filter sheet is open.
  const draftHasFilter = countFilterConditions(debouncedDraft) > 0;
  const previewQuery = useQuery({
    queryKey: [...standingListKey, 'preview', search, tab, onlyWarnings, draftHasFilter ? debouncedDraft : null],
    enabled: allowed && advancedOpen,
    queryFn: () =>
      api<StandingListResponse>('/standing-sessions/query', {
        method: 'POST',
        body: { ...(search ? { search } : {}), tab, ...(onlyWarnings ? { onlyWarnings } : {}), ...(draftHasFilter ? { filter: debouncedDraft } : {}) },
      }),
    placeholderData: keepPreviousData,
  });

  const rows = query.data?.rows ?? [];
  const summary = query.data?.summary ?? null;
  const facets = query.data?.facets;
  const total = summary?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > 1 && (page - 1) * pageSize >= total) setPage(totalPages);
  }, [query.data, query.isPlaceholderData, page, total, pageSize, totalPages]);

  useEffect(() => {
    setSelected(new Set());
    setLastPicked(null);
  }, [page, filterKey]);

  useEffect(() => {
    const el = tableCardRef.current?.querySelector<HTMLElement>('[data-slot=table-container]') ?? null;
    scrollContainerRef.current = el;
    el?.scrollTo({ top: 0 });
  }, [page, filterKey, query.isPending]);

  // Filter field definitions, with counts over the open tab.
  const filterFields = useMemo<FilterFieldDef<StandingFilterField>[]>(() => {
    const toOptions = (buckets: { value: string | null; count: number }[] | undefined) =>
      (buckets ?? []).map((b) => ({ value: b.value ?? '', label: b.value ?? 'Not set', count: b.count }));
    const days = new Map((facets?.weekday ?? []).map((b) => [b.value, b.count]));
    return [
      { key: 'client', label: 'Client', kind: 'enum', icon: UserRound, options: toOptions(facets?.client) },
      { key: 'service', label: 'Service', kind: 'enum', icon: Stethoscope, options: toOptions(facets?.service) },
      { key: 'staff', label: 'Therapist', kind: 'enum', icon: Users, options: toOptions(facets?.staff) },
      { key: 'location', label: 'Location', kind: 'enum', icon: MapPin, options: toOptions(facets?.location) },
      { key: 'room', label: 'Room', kind: 'enum', icon: DoorOpen, options: toOptions(facets?.room) },
      {
        key: 'weekday',
        label: 'Day',
        kind: 'enum',
        icon: CalendarDays,
        options: WEEKDAYS.map((w) => ({ value: String(w), label: dayName(w), count: days.get(String(w)) ?? 0 })),
        ops: ['is', 'is_not'],
      },
      { key: 'start', label: 'Start time', kind: 'enum', icon: Clock, ops: ['is', 'is_not'], options: (facets?.start ?? []).map((b) => ({ value: b.value ?? '', label: clockLabel(b.value ?? ''), count: b.count })) },
      { key: 'duration', label: 'Length', kind: 'number', icon: Clock, unit: 'min' },
      { key: 'startsOn', label: 'From', kind: 'date', icon: Calendar },
      { key: 'endsOn', label: 'Until', kind: 'date', icon: Calendar },
      {
        key: 'checks',
        label: 'Warning',
        kind: 'enum',
        icon: AlertTriangle,
        ops: ['is', 'is_not', 'is_empty', 'is_not_empty'],
        options: (facets?.checks ?? []).map((b) => ({ value: b.value ?? '', label: b.value ? STANDING_WARNING_LABELS[b.value as keyof typeof STANDING_WARNING_LABELS] : 'Nothing to check', count: b.count })),
      },
    ];
  }, [facets]);

  // Rows of this page in their groups, with whole-set group totals from the server.
  const renderedGroups = useMemo(() => {
    // While new results load, the rows on screen are the previous query's: show them flat.
    if (groupBy === 'none' || query.isPlaceholderData) return null;
    const totals = new Map((query.data?.groups ?? []).map((g) => [groupId(g.key), g]));
    const groups: { id: string; key: string | null; rows: StandingListRow[]; count: number; minutes: number }[] = [];
    for (const row of query.data?.rows ?? []) {
      const key = groupKeyOfRow(groupBy, row);
      const id = groupId(key);
      const last = groups[groups.length - 1];
      if (last && last.id === id) last.rows.push(row);
      else groups.push({ id, key, rows: [row], count: totals.get(id)?.count ?? 1, minutes: totals.get(id)?.minutes ?? row.minutes });
    }
    return groups;
  }, [groupBy, query.data, query.isPlaceholderData]);

  // Rows currently visible (excluding rows inside collapsed groups) for keyboard navigation.
  const navigableRows = useMemo(() => {
    if (!renderedGroups) return query.data?.rows ?? [];
    return renderedGroups.flatMap((g) => (prefs.collapsedGroups.has(g.id) ? [] : g.rows));
  }, [renderedGroups, query.data, prefs.collapsedGroups]);

  const densityMetrics = DENSITY_METRICS[prefs.density];
  const frozen = useMemo(() => computeFrozenLayout(prefs.visibleColumns, prefs.pinned, true), [prefs.visibleColumns, prefs.pinned]);

  const picked = rows.filter((r) => selected.has(r.id));
  const allPicked = rows.length > 0 && picked.length === rows.length;
  const openRow = rows.find((r) => r.id === openId) ?? null;

  const exportColumns = useMemo(
    () => frozen.ordered.flatMap((c) => exportKeys(c.key).map((key) => ({ key, label: key === 'start' ? 'Start' : key === 'end' ? 'End' : c.label }))),
    [frozen.ordered],
  );
  const exportScopes: ExportScopeOption[] = [
    { id: 'selected', label: 'Selected rows', count: picked.length },
    { id: 'page', label: 'This page', count: rows.length },
    { id: 'all', label: 'All rows in this view', count: total },
  ];
  const handleExport = (scope: ExportScope) => {
    const columns = exportColumns.map((c) => c.key);
    const body: StandingExport =
      scope === 'all' ? { scope, columns, query: listBody } : { scope, columns, ids: (scope === 'selected' ? picked : rows).map((r) => r.id) };
    return apiBlob('/standing-sessions/export', body);
  };

  const toggleSelectOne = useCallback((id: string) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = () => setSelected(allPicked ? new Set() : new Set(rows.map((r) => r.id)));

  const cycleTab = useCallback((dir: -1 | 1) => {
    setTab((cur) => STANDING_TABS[(STANDING_TABS.indexOf(cur) + dir + STANDING_TABS.length) % STANDING_TABS.length]!);
    setActiveViewId(null);
  }, []);

  const openBulk = (which: 'edit' | 'remove', which_rows: StandingListRow[]) => {
    setBulkRows(which_rows);
    if (which === 'edit') setBulkOpen(true);
    else setRemoveOpen(true);
  };

  const { focusedId, setFocusIndex } = useTableKeyboard({
    rows: navigableRows,
    enabled: allowed && !query.isPending && !calendar,
    headerHeight: densityMetrics.headerHeight,
    scrollContainerRef,
    searchInputRef,
    resetDeps: [page, filterKey, groupBy],
    canSelect: true,
    selected,
    onToggleSelect: toggleSelectOne,
    onToggleSelectAll: toggleSelectAll,
    onClearSelection: () => {
      if (openId) setOpenId(null);
      else setSelected(new Set());
    },
    onOpenRow: (row) => setOpenId(row.id),
    onEditRow: (row) => setForm({ row: rows.find((r) => r.id === row.id) ?? null }),
    onDeleteSelected: () => {
      if (picked.length) openBulk('remove', picked);
    },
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

  const hasAnyFilter = !!search || hasFilter || onlyWarnings;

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
    setFilterTree(emptyFilterTree<StandingFilterField>());
    setOnlyWarnings(false);
    setActiveViewId(null);
  };

  const changeFilter = (next: StandingFilterTree) => {
    setFilterTree(next);
    setActiveViewId(null);
  };

  const toggleSort = (key: StandingSortKey) => {
    setActiveViewId(null);
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: 'asc' };
      if (cur.dir === 'asc') return { key, dir: 'desc' };
      return undefined;
    });
  };

  const tabItems: StatusTabItem<StandingTab>[] = STANDING_TABS.map((id) => ({ id, label: TAB_LABELS[id], count: query.data?.tabCounts[id] }));
  const allGroupsCollapsed = !!renderedGroups && renderedGroups.length > 0 && renderedGroups.every((g) => prefs.collapsedGroups.has(g.id));
  const advancedBadgeCount = !isSimpleFilterTree(filterTree) ? countFilterConditions(filterTree) : 0;

  // Sticky style helper for frozen columns.
  const stickyStyle = (col: TableColumnDef, isHeader: boolean): { style: CSSProperties; className: string } => {
    const side = prefs.pinned[col.key];
    const base: CSSProperties = { width: col.width, minWidth: col.width, maxWidth: col.width };
    if (!side) return { style: base, className: '' };
    return {
      style: { ...base, position: 'sticky', ...(side === 'left' ? { left: frozen.leftOffsets[col.key] } : { right: frozen.rightOffsets[col.key] }) },
      className: cn(
        isHeader ? 'z-30 bg-muted' : 'z-10',
        col.key === frozen.lastLeftKey && 'border-r shadow-[2px_0_6px_-2px_rgba(0,0,0,0.12)]',
        col.key === frozen.firstRightKey && 'border-l shadow-[-2px_0_6px_-2px_rgba(0,0,0,0.12)]',
      ),
    };
  };

  // On phones, day and time come first among a card's details.
  const cardColumns = [...frozen.ordered].sort((a, b) => Number(b.key === 'day' || b.key === 'time') - Number(a.key === 'day' || a.key === 'time'));

  const rowLabel = (s: StandingListRow) => `${dayName(s.weekday)} ${standingTimeText(s)} recurring session`;

  const renderDataRow = (s: StandingListRow) => {
    const isSelected = selected.has(s.id);
    const isOpen = s.id === openId;
    // Sticky cells paint over the row's border, so they draw their own.
    const stickyBg = cn(isSelected || isOpen ? 'bg-accent' : 'bg-card group-hover/row:bg-muted', 'shadow-[inset_0_-1px_0_var(--border)]');
    return (
      <TableRow
        key={s.id}
        role="row"
        tabIndex={0}
        data-row-id={s.id}
        aria-selected={isSelected}
        aria-label={`Open ${rowLabel(s)}`}
        data-state={isSelected || isOpen ? 'selected' : undefined}
        style={{ height: densityMetrics.rowHeight }}
        className={cn(
          'group/row cursor-pointer transition-colors duration-(--dur-instant) focus-visible:outline-none',
          (isSelected || isOpen) && 'bg-accent hover:bg-accent',
          s.id === focusedId && 'ring-2 ring-inset ring-primary bg-primary/[0.06] dark:bg-primary/[0.12]',
        )}
        onClick={() => {
          const idx = navigableRows.findIndex((r) => r.id === s.id);
          if (idx >= 0) setFocusIndex(idx);
          setOpenId(s.id);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpenId(s.id);
          }
        }}
      >
        <TableCell
          style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
          className={cn('z-10 px-2.5 py-0', stickyBg)}
          onClick={(e) => {
            e.stopPropagation();
            pickRange(s.id, e.shiftKey);
          }}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
        >
          <Checkbox checked={isSelected} aria-label={`Select ${rowLabel(s)}`} />
        </TableCell>
        {frozen.ordered.map((col) => {
          const st = stickyStyle(col, false);
          return (
            <TableCell key={col.key} style={st.style} className={cn('overflow-hidden px-3 py-0', st.className, prefs.pinned[col.key] && stickyBg)}>
              {renderCell(col.key, s)}
            </TableCell>
          );
        })}
      </TableRow>
    );
  };

  const addButton = (
    <Button size="sm" className="h-8" title="New recurring session" onClick={() => setForm({ row: null })}>
      <Plus aria-hidden="true" />
      <span>
        New<span className={TIGHT.last}> recurring session</span>
      </span>
    </Button>
  );

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <ToolRow>
          <PageHeader inToolbar title="Weekly recurring sessions" help={STANDING_HELP.page} actions={addButton} />
          <span className="flex max-w-full min-w-0 items-center gap-1 md:contents">
            <StatusTabs
              className="md:shrink-0"
              items={tabItems}
              value={tab}
              onChange={(next) => {
                setTab(next);
                setActiveViewId(null);
              }}
            />
            <HelpTarget help={STANDING_HELP.tabs} label="the tabs">
              {null}
            </HelpTarget>
          </span>

          <RecurringViewSwitch
            value={calendar ? by : 'list'}
            onChange={(next) => {
              setLayout(next === 'list' ? 'list' : 'calendar');
              if (next !== 'list') setBy(next);
              setSelected(new Set());
            }}
          />

          <div className="flex w-full items-center gap-1 md:contents">
          <div className="relative min-w-0 flex-1 md:max-w-52 md:min-w-32">
            <Label htmlFor="standing-search" className="sr-only">
              Search recurring sessions
            </Label>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={searchInputRef}
              id="standing-search"
              type="search"
              placeholder="Search… (/)"
              className="h-8 pl-8 text-xs"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
              autoComplete="off"
            />
          </div>
          </div>

          <HasWarningsButton
            on={onlyWarnings}
            count={summary?.withWarnings}
            help={STANDING_HELP.hasWarnings}
            onToggle={() => {
              setOnlyWarnings(!onlyWarnings);
              setActiveViewId(null);
            }}
          />

          <FilterMenu
            fields={filterFields}
            value={filterTree}
            onChange={changeFilter}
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
            onApply={changeFilter}
            onDraftChange={setDraftFilter}
            previewCount={previewQuery.data?.summary.count ?? null}
            previewLoading={previewQuery.isFetching}
            resultNoun="recurring sessions"
            triggerBadgeCount={advancedBadgeCount}
          />

          <div className="contents">
            <span className="ml-auto max-md:hidden" />
            <PhoneSort columns={frozen.ordered} sort={sort} onSort={(next) => { setSort(next); setActiveViewId(null); }} />
            <span className={cn('text-xs text-muted-foreground tabular-nums whitespace-nowrap', TIGHT.results)} aria-live="polite">
              {summary ? `${summary.count.toLocaleString()} ${summary.count === 1 ? 'result' : 'results'}` : <Skeleton className="inline-block h-3.5 w-16 align-middle" />}
            </span>

            {!calendar && (
            <GroupByMenu
              options={groupByOptions}
              value={groupBy}
              onChange={(g) => {
                prefs.setGroupBy(g);
                setActiveViewId(null);
              }}
              open={groupByOpen}
              onOpenChange={setGroupByOpen}
            />
            )}

            {!calendar && renderedGroups && renderedGroups.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                title={allGroupsCollapsed ? 'Expand all' : 'Collapse all'}
                  onClick={() => (allGroupsCollapsed ? prefs.expandAllGroups() : prefs.collapseAllGroups(renderedGroups.map((g) => g.id)))}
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

            {!calendar && (
            <DisplayMenu
              density={prefs.density}
              onChangeDensity={(d) => {
                prefs.setDensity(d);
                setActiveViewId(null);
              }}
              allColumns={COLUMNS}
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
            )}

            {calendar && query.data && <RecurringKey rows={rows} disciplines={query.data.disciplines} />}

            <ViewsMenu
              table="standing_sessions"
              views={savedViews}
              activeViewId={activeViewId}
              onApply={applyView}
              buildConfig={buildCurrentViewConfig}
              fieldLabels={FIELD_LABELS}
              groupByLabels={GROUP_BY_LABELS}
              tabLabels={TAB_LABELS}
              defaultColumnCount={prefs.defaultColumns.length}
              fallbackLabel="Current recurring sessions"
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
                  disabled={query.isPending || query.isPlaceholderData || query.isError || total === 0 || searchInput.trim() !== search}
                  onClick={() => setExportOpen(true)}
                  title="Export"
                >
                  <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className={TIGHT.label}>Export</span>
                </Button>
                <HelpTarget help={STANDING_HELP.export} label="Export">
                  {null}
                </HelpTarget>
              </span>
            )}
          </div>
          </PhoneMore>
        </ToolRow>

        <FilterChips
          fields={filterFields}
          value={filterTree}
          onChange={changeFilter}
          onOpenAdvanced={() => setAdvancedOpen(true)}
          onOpenField={(field) => {
            setFilterMenuField(field);
            setFilterMenuOpen(true);
          }}
        />

        {picked.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-primary/[0.05] px-3 py-1.5" role="toolbar" aria-label="Selected recurring sessions">
            <span className="text-xs font-medium tabular-nums" aria-live="polite">
              {picked.length.toLocaleString()} selected
            </span>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
            <div className="ml-auto flex items-center gap-2 max-md:w-full">
              <Button variant="outline" size="sm" className="h-7 text-xs text-destructive hover:text-destructive max-md:flex-1" onClick={() => openBulk('remove', picked)}>
                <Trash2 className="size-3.5" aria-hidden="true" /> Remove
              </Button>
              <Button size="sm" className="h-7 text-xs max-md:flex-1" onClick={() => openBulk('edit', picked)}>
                <Pencil className="size-3.5" aria-hidden="true" /> Edit {picked.length === 1 ? 'session' : 'sessions'}
              </Button>
            </div>
          </div>
        )}

        {calendar && total > rows.length && rows.length > 0 && <p className="text-xs text-muted-foreground">The first {rows.length} of {total} are shown. Filter to see the others.</p>}
        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !query.isPending && total === 0 ? (
          hasAnyFilter ? (
            <EmptyState
              icon={<Repeat />}
              title="No recurring sessions found"
              action={
                <Button variant="outline" size="sm" onClick={clearAllFilters}>
                  <X aria-hidden="true" /> Clear filters
                </Button>
              }
            >
              {onlyWarnings && !hasFilter && !search ? 'None on this tab have a warning.' : 'Nothing matches these filters on this tab.'}
            </EmptyState>
          ) : tab === 'to_check' ? (
            <EmptyState icon={<Check />} title="Nothing to check">
              No current recurring session has a warning.
            </EmptyState>
          ) : tab === 'ended' ? (
            <EmptyState icon={<Repeat />} title="None have ended">
              Recurring sessions past their Until date show here.
            </EmptyState>
          ) : (
            <EmptyState icon={<Repeat />} title={tab === 'all' ? 'No recurring sessions yet' : 'No current recurring sessions'} action={addButton}>
              Add how each client is normally booked, one session at a time.
            </EmptyState>
          )
        ) : (
          /* contain:size pins the table card to remaining viewport height so only the rows scroll. */
          <div className="flex min-h-80 flex-1 gap-3 md:[contain:size]">
            {calendar ? (
              query.isPending ? <Skeleton className="min-w-0 flex-1" /> : <RecurringMatrix rows={rows} by={by} disciplines={query.data?.disciplines ?? []} onOpen={setOpenId} selectedId={openRow?.id ?? null} />
            ) : (
            <Card ref={tableCardRef} className="flex min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0 max-md:self-start">
              {phone ? (
                <RowCards
                  label="Recurring sessions"
                  rows={rows}
                  loading={query.isPending}
                  groups={renderedGroups?.map((g) => ({
                    id: g.id,
                    label: g.key === null ? 'Not set' : groupBy === 'weekday' ? dayName(Number(g.key)) : g.key,
                    count: g.count,
                    collapsed: prefs.collapsedGroups.has(g.id),
                    onToggle: () => prefs.toggleGroupCollapsed(g.id),
                    rows: g.rows,
                  }))}
                  columns={cardColumns}
                  titleKey="client"
                  wideKeys={['service', 'checks']}
                  renderCell={renderCell}
                  rowId={(s) => s.id}
                  rowLabel={rowLabel}
                  openId={openId}
                  onOpen={(s) => setOpenId(s.id)}
                  selected={selected}
                  onToggleSelect={(s) => toggleSelectOne(s.id)}
                  selectAll={{ state: allPicked ? true : picked.length ? 'indeterminate' : false, onToggle: toggleSelectAll }}
                />
              ) : (
              <Table
                style={{ minWidth: frozen.totalWidth }}
                containerClassName={cn('min-h-0 flex-1 overflow-auto transition-opacity duration-(--dur-fast)', query.isPlaceholderData && 'opacity-60')}
              >
                <TableHeader className="sticky top-0 z-20 bg-muted shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                  <TableRow className="hover:bg-transparent" style={{ height: densityMetrics.headerHeight }}>
                    <TableHead
                      style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
                      className="z-30 h-auto bg-muted px-2.5 py-0"
                    >
                      <Checkbox
                        aria-label="Select all recurring sessions on this page"
                        checked={allPicked ? true : picked.length ? 'indeterminate' : false}
                        onCheckedChange={toggleSelectAll}
                        disabled={!rows.length || query.isPlaceholderData}
                      />
                    </TableHead>
                    {frozen.ordered.map((col) => {
                      const st = stickyStyle(col, true);
                      const isSorted = !!col.sortKey && sort?.key === col.sortKey;
                      return (
                        <TableHead
                          key={col.key}
                          style={st.style}
                          className={cn('h-auto px-3 py-0 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase', st.className)}
                        >
                          {col.sortKey ? (
                            <SortHeader
                              label={col.label}
                              dir={isSorted ? sort.dir : null}
                              onToggle={() => toggleSort(col.sortKey as StandingSortKey)}
                              help={COLUMN_HELP[col.key]}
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
                        <TableCell className="px-2.5 py-0">
                          <Skeleton className="size-4" />
                        </TableCell>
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
                      const groupAllSelected = g.rows.every((r) => selected.has(r.id));
                      const groupSomeSelected = !groupAllSelected && g.rows.some((r) => selected.has(r.id));
                      return (
                        <Fragment key={g.id}>
                          <GroupHeaderRow
                            colSpan={frozen.ordered.length + 1}
                            groupKey={g.key}
                            label={g.key === null ? 'Not set' : groupBy === 'weekday' ? dayName(Number(g.key)) : g.key}
                            count={g.count}
                            totalSeconds={g.minutes * 60}
                            collapsed={collapsed}
                            onToggleCollapse={() => prefs.toggleGroupCollapsed(g.id)}
                            canSelect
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
                  page={page}
                  pageSize={pageSize}
                  total={summary.count}
                  noun={['recurring session', 'recurring sessions']}
                  summaryText={`${formatHours(summary.minutes * 60)} a week`}
                  onPage={setPage}
                  onPageSize={setPageSize}
                />
              )}
            </Card>
            )}

            {openRow && (
              <StandingDetailsPane
                key={openRow.id}
                row={openRow}
                onClose={() => setOpenId(null)}
                onEdit={() => setForm({ row: openRow })}
                onRemove={() => openBulk('remove', [openRow])}
              />
            )}
          </div>
        )}
      </div>

      <StandingFormSheet target={form} onClose={() => setForm(null)} />
      <StandingBulkEditSheet
        open={bulkOpen}
        rows={bulkRows}
        onClose={(keep) => {
          setBulkOpen(false);
          if (keep) setSelected(new Set(keep));
        }}
      />
      <StandingRemoveDialog
        open={removeOpen}
        rows={bulkRows}
        onClose={(keep) => {
          setRemoveOpen(false);
          if (keep) setSelected(new Set(keep));
        }}
      />
      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export recurring sessions"
          subtitle={savedViews.find((v) => v.id === activeViewId)?.name ?? `${TAB_LABELS[tab]} recurring sessions`}
          noun={['recurring session', 'recurring sessions']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="standing-sessions"
          onExport={handleExport}
        />
      )}
    </>
  );
}
