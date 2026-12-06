import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Calendar,
  CalendarClock,
  Check,
  ChevronsUpDown,
  Command as CommandIcon,
  History,
  Maximize2,
  Minimize2,
  Search,
  UserCog,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  countFilterConditions,
  emptyFilterTree,
  isSimpleFilterTree,
  ROLE_LABELS,
  STAFF_RECENT_DAYS,
  STAFF_TABS,
  type FilterTree,
  type StaffBulkResult,
  type StaffLinkableUsersResponse,
  type StaffListResponse,
  type StaffMember,
  type StaffTab,
  type TableView,
  type TableViewConfig,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { servicesQuery } from '@/components/client-panel';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AdvancedFilterSheet,
  computeFrozenLayout,
  DENSITY_METRICS,
  DisplayMenu,
  evaluateFilterTree,
  FilterChips,
  FilterMenu,
  GroupByMenu,
  GroupHeaderRow,
  SELECT_COL_WIDTH,
  StatusTabs,
  useTableKeyboard,
  useTablePrefs,
  useTableViews,
  ViewsMenu,
  type EvalFieldMap,
  type FilterFieldDef,
  type GroupByOption,
  type StatusTabItem,
  type TableColumnDef,
} from '@/components/data-table';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useCan } from '@/lib/session';
import { openShortcutsDialog } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

const STAFF_GROUP_BY = ['none', 'status'] as const;
type StaffGroupBy = (typeof STAFF_GROUP_BY)[number];

type StaffFilterField = 'name' | 'status' | 'lastSession' | 'recentSessions' | 'nextSession';
type StaffFilterTree = FilterTree<StaffFilterField>;
type StaffSort = { key: string; dir: 'asc' | 'desc' };

const TAB_LABELS: Record<StaffTab, string> = { active: 'Active', inactive: 'Inactive', all: 'All' };

const GROUP_BY_LABELS: Record<StaffGroupBy, string> = { none: 'None', status: 'Status' };
const GROUP_BY_OPTIONS: GroupByOption<StaffGroupBy>[] = STAFF_GROUP_BY.map((key) => ({ key, label: GROUP_BY_LABELS[key] }));

const STATUS_LABEL = (active: boolean) => (active ? 'Active' : 'Inactive');
const localDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('sv-SE') : null);
const hoursOf = (s: StaffMember) => s.recentSeconds / 3600;

export const staffQuery = { queryKey: ['staff'], queryFn: () => api<StaffListResponse>('/staff') };

function matchesTab(s: StaffMember, tab: StaffTab): boolean {
  return tab === 'all' ? true : tab === 'active' ? s.active : !s.active;
}

function groupKeyOfRow(groupBy: StaffGroupBy, s: StaffMember): string | null {
  return groupBy === 'status' ? (s.active ? 'active' : 'inactive') : null;
}

const groupId = (key: string | null) => (key === null ? '__null__' : `v:${key}`);

function StatusBadge({ active }: { active: boolean }) {
  return (
    <Badge variant="outline" className={cn('font-normal', active ? 'border-transparent bg-primary/10 text-primary' : 'text-muted-foreground')}>
      {STATUS_LABEL(active)}
    </Badge>
  );
}

function SessionCell({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <div className="leading-tight">
      <span className="block whitespace-nowrap">{formatDate(iso)}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{formatRelative(iso)}</span>
    </div>
  );
}

function StatusCell({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (active: boolean) => api<StaffMember>(`/staff/${member.id}`, { method: 'PATCH', body: { active } }),
    onSuccess: (updated) => {
      queryClient.setQueryData<StaffListResponse>(staffQuery.queryKey, (d) =>
        d && { staff: d.staff.map((s) => (s.id === updated.id ? updated : s)) },
      );
      toast.success(`Marked ${member.name} ${updated.active ? 'active' : 'inactive'}`);
    },
    onError: (err) => toast.error(err.message),
  });
  if (!canEdit) return <StatusBadge active={member.active} />;
  return (
    <Select value={member.active ? 'active' : 'inactive'} onValueChange={(v) => save.mutate(v === 'active')} disabled={save.isPending}>
      <SelectTrigger size="sm" className="h-7 w-28 text-xs" aria-label={`Status of ${member.name}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="active">Active</SelectItem>
        <SelectItem value="inactive">Inactive</SelectItem>
      </SelectContent>
    </Select>
  );
}

function ServiceChips({ services }: { services: StaffMember['services'] }) {
  if (!services.length) return <span className="text-muted-foreground">None yet</span>;
  const shown = services.slice(0, 2);
  return (
    <span className="flex min-w-0 items-center gap-1 overflow-hidden">
      {shown.map((s) => (
        <Badge key={s.id} variant="secondary" className="max-w-36 font-normal">
          <span className="truncate">{s.name}</span>
        </Badge>
      ))}
      {services.length > shown.length && (
        <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground">
          +{services.length - shown.length}
        </Badge>
      )}
    </span>
  );
}

/** Services this staff member offers. Picks are saved when the list closes. */
function ServicesCell({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const services = useQuery({ ...servicesQuery, enabled: canEdit && open });
  const save = useMutation({
    mutationFn: (serviceIds: string[]) => api<StaffMember>(`/staff/${member.id}/services`, { method: 'PUT', body: { serviceIds } }),
    onSuccess: (updated) => {
      queryClient.setQueryData<StaffListResponse>(staffQuery.queryKey, (d) =>
        d && { staff: d.staff.map((s) => (s.id === updated.id ? updated : s)) },
      );
      toast.success(`Saved services for ${member.name}`);
    },
    onError: (err) => toast.error(err.message),
  });
  const title = member.services.map((s) => s.name).join(', ') || undefined;
  if (!canEdit) {
    return (
      <span className="block" title={title}>
        <ServiceChips services={member.services} />
      </span>
    );
  }
  const current = member.services.map((s) => s.id);
  // Offered client services, plus any already picked that are no longer offered.
  const options = [
    ...(services.data?.services ?? []).filter((s) => s.kind === 'client' && s.active).map((s) => ({ id: s.id, name: s.name })),
    ...member.services.filter((m) => !services.data?.services.some((s) => s.id === m.id && s.kind === 'client' && s.active)),
  ];
  const onOpenChange = (next: boolean) => {
    if (next) setDraft(current);
    else {
      const changed = draft.length !== current.length || draft.some((id) => !current.includes(id));
      if (changed) save.mutate(draft);
    }
    setOpen(next);
  };
  const toggle = (id: string) => setDraft((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 w-full justify-between gap-1 px-1.5 font-normal"
          disabled={save.isPending}
          title={title}
          aria-label={`Services offered by ${member.name}`}
        >
          <ServiceChips services={member.services} />
          <ChevronsUpDown className="shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search services…" />
          <CommandList>
            {services.isPending ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading services…</p>
            ) : services.isError ? (
              <p className="px-3 py-6 text-center text-sm text-destructive">Couldn’t load services.</p>
            ) : (
              <>
                <CommandEmpty>No match.</CommandEmpty>
                <CommandGroup>
                  {options.map((o) => (
                    <CommandItem key={o.id} value={`${o.name} ${o.id}`} onSelect={() => toggle(o.id)}>
                      <Check className={cn(draft.includes(o.id) ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                      {o.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">Saved when you close this list.</p>
      </PopoverContent>
    </Popover>
  );
}

const NOT_LINKED = 'none';
const linkableUsersQuery = {
  queryKey: ['staff', 'linkable-users'],
  queryFn: () => api<StaffLinkableUsersResponse>('/staff/linkable-users'),
  staleTime: 60_000,
};

/** The app account that sees this staff member's sessions. Owners and admins pick it here. */
function AccountCell({ member, canEdit }: { member: StaffMember; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const users = useQuery({ ...linkableUsersQuery, enabled: canEdit });
  const save = useMutation({
    mutationFn: (userId: string | null) => api<StaffMember>(`/staff/${member.id}/user`, { method: 'PUT', body: { userId } }),
    onSuccess: (updated) => {
      queryClient.setQueryData<StaffListResponse>(staffQuery.queryKey, (d) =>
        d && { staff: d.staff.map((s) => (s.id === updated.id ? updated : s)) },
      );
      toast.success(updated.user ? `Linked ${member.name} to ${updated.user.name}` : `Unlinked ${member.name}`);
    },
    onError: (err) => toast.error(err.message),
  });
  if (!canEdit) {
    return member.user ? <span className="block truncate">{member.user.name}</span> : <span className="text-muted-foreground">Not linked</span>;
  }
  const options = users.data?.users ?? [];
  // Keep the current account listed even if it was turned off since.
  const current = member.user && !options.some((u) => u.id === member.user!.id) ? [{ id: member.user.id, name: member.user.name, email: '', role: 'staff' as const }] : [];
  return (
    <Select
      value={member.user?.id ?? NOT_LINKED}
      onValueChange={(v) => save.mutate(v === NOT_LINKED ? null : v)}
      disabled={save.isPending || users.isPending}
    >
      <SelectTrigger size="sm" className="h-7 w-full max-w-48 text-xs" aria-label={`App account for ${member.name}`}>
        <SelectValue placeholder={users.isError ? 'Couldn’t load accounts' : 'Loading…'} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NOT_LINKED}>
          <span className="text-muted-foreground">Not linked</span>
        </SelectItem>
        <SelectSeparator />
        {[...current, ...options].map((u) => (
          <SelectItem key={u.id} value={u.id}>
            {u.name}
            {u.email && <span className="text-muted-foreground"> · {ROLE_LABELS[u.role]}</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ─── Page ───

export function StaffPage() {
  const allowed = useCan('staff.read');
  const canEdit = useCan('staff.edit');
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<StaffTab>('active');
  const [filterTree, setFilterTree] = useState<StaffFilterTree>(() => emptyFilterTree<StaffFilterField>());
  const [sort, setSort] = useState<StaffSort | undefined>({ key: 'name', dir: 'asc' });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);

  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuField, setFilterMenuField] = useState<StaffFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [draftFilter, setDraftFilter] = useState<StaffFilterTree>(() => emptyFilterTree<StaffFilterField>());

  const tableCardRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const query = useQuery({ ...staffQuery, enabled: allowed });
  const data = query.data;

  const allColumns = useMemo<TableColumnDef[]>(
    () => [
      { key: 'name', label: 'Name', width: 240, locked: true, sortKey: 'name' },
      { key: 'status', label: 'Status', width: 140, sortKey: 'status' },
      { key: 'services', label: 'Services offered', width: 280 },
      { key: 'account', label: 'App account', width: 200, sortKey: 'account' },
      { key: 'lastSession', label: 'Last session', width: 150, sortKey: 'lastSession' },
      { key: 'nextSession', label: 'Next session', width: 150, sortKey: 'nextSession' },
      { key: 'sessions', label: `Sessions (${STAFF_RECENT_DAYS} d)`, width: 140, align: 'end', sortKey: 'sessions' },
      { key: 'hours', label: `Hours (${STAFF_RECENT_DAYS} d)`, width: 130, align: 'end', sortKey: 'hours' },
    ],
    [],
  );

  const prefs = useTablePrefs<StaffGroupBy>({
    tableKey: 'staff',
    allColumns,
    validGroupBys: STAFF_GROUP_BY,
    ready: !!data,
  });

  const viewsQuery = useTableViews('staff', allowed);
  const savedViews = viewsQuery.data?.views ?? [];
  const defaultAppliedRef = useRef(false);

  const applyView = useCallback(
    (v: TableView) => {
      const c = v.config;
      setTab(c.tab && (STAFF_TABS as readonly string[]).includes(c.tab) ? (c.tab as StaffTab) : 'active');
      setFilterTree((c.filter as StaffFilterTree | undefined) ?? emptyFilterTree<StaffFilterField>());
      setSort(c.sort ? (c.sort as StaffSort) : { key: 'name', dir: 'asc' });
      prefs.applyViewDisplayPrefs(c);
      setActiveViewId(v.id);
    },
    [prefs],
  );

  useEffect(() => {
    if (defaultAppliedRef.current || !viewsQuery.isSuccess || !data) return;
    defaultAppliedRef.current = true;
    const def = viewsQuery.data.views.find((v) => v.isDefault);
    if (def) applyView(def);
  }, [viewsQuery.isSuccess, viewsQuery.data, data, applyView]);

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

  const evalFieldMap = useMemo<EvalFieldMap<StaffMember, StaffFilterField>>(
    () => ({
      name: { kind: 'text', getValue: (s) => s.name },
      status: { kind: 'text', getValue: (s) => (s.active ? 'active' : 'inactive') },
      lastSession: { kind: 'date', getValue: (s) => localDay(s.lastSessionAt) },
      recentSessions: { kind: 'number', getValue: (s) => s.recentSessions },
      nextSession: { kind: 'date', getValue: (s) => localDay(s.nextSessionAt) },
    }),
    [],
  );

  const fieldLabels = useMemo<Record<string, string>>(
    () => ({
      name: 'Name',
      status: 'Status',
      lastSession: 'Last session',
      recentSessions: `Sessions (${STAFF_RECENT_DAYS} d)`,
      nextSession: 'Next session',
    }),
    [],
  );

  const filterFields = useMemo<FilterFieldDef<StaffFilterField>[]>(() => {
    const all = data?.staff ?? [];
    const activeCount = all.filter((s) => s.active).length;
    return [
      { key: 'name', label: 'Name', kind: 'text', icon: UserCog, quickFilter: false },
      {
        key: 'status',
        label: 'Status',
        kind: 'enum',
        icon: Activity,
        ops: ['is', 'is_not'],
        options: [
          { value: 'active', label: 'Active', count: activeCount },
          { value: 'inactive', label: 'Inactive', count: all.length - activeCount },
        ],
      },
      { key: 'lastSession', label: 'Last session', kind: 'date', icon: History, quickFilter: false },
      { key: 'recentSessions', label: `Sessions (${STAFF_RECENT_DAYS} d)`, kind: 'number', icon: Calendar, quickFilter: false },
      { key: 'nextSession', label: 'Next session', kind: 'date', icon: CalendarClock, quickFilter: false },
    ];
  }, [data]);

  // Filtered by search + filterTree (minus the tab), used for tab counts.
  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.staff ?? []).filter((s) => (!q || s.name.toLowerCase().includes(q)) && evaluateFilterTree(s, filterTree, evalFieldMap));
  }, [data, search, filterTree, evalFieldMap]);

  const tabCounts = useMemo<Record<StaffTab, number>>(() => {
    const active = baseFiltered.filter((s) => s.active).length;
    return { active, inactive: baseFiltered.length - active, all: baseFiltered.length };
  }, [baseFiltered]);

  const previewCount = useMemo(() => {
    if (!advancedOpen || !data) return null;
    const q = search.trim().toLowerCase();
    return data.staff.filter(
      (s) => matchesTab(s, tab) && (!q || s.name.toLowerCase().includes(q)) && evaluateFilterTree(s, draftFilter, evalFieldMap),
    ).length;
  }, [advancedOpen, data, search, tab, draftFilter, evalFieldMap]);

  const sortValueOf = useCallback((s: StaffMember, key: string): string | number | null => {
    switch (key) {
      case 'name':
        return s.name;
      case 'status':
        return STATUS_LABEL(s.active);
      case 'account':
        return s.user?.name ?? null;
      case 'lastSession':
        return s.lastSessionAt;
      case 'nextSession':
        return s.nextSessionAt;
      case 'sessions':
        return s.recentSessions;
      case 'hours':
        return s.recentSeconds;
      default:
        return null;
    }
  }, []);

  const rows = useMemo(() => {
    const out = baseFiltered.filter((s) => matchesTab(s, tab));
    const compareSort = (a: StaffMember, b: StaffMember): number => {
      if (!sort) return a.name.localeCompare(b.name);
      const dir = sort.dir === 'asc' ? 1 : -1;
      const x = sortValueOf(a, sort.key);
      const y = sortValueOf(b, sort.key);
      if (x === null || y === null) {
        if (x !== y) return x === null ? 1 : -1; // empty cells always last
        return a.name.localeCompare(b.name);
      }
      const diff = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return diff !== 0 ? diff * dir : a.name.localeCompare(b.name);
    };
    out.sort((a, b) => {
      if (prefs.groupBy !== 'none') {
        const ga = groupKeyOfRow(prefs.groupBy, a) ?? '';
        const gb = groupKeyOfRow(prefs.groupBy, b) ?? '';
        if (ga !== gb) return ga === 'active' ? -1 : 1;
      }
      return compareSort(a, b);
    });
    return out;
  }, [baseFiltered, tab, sort, prefs.groupBy, sortValueOf]);

  const renderedGroups = useMemo(() => {
    if (prefs.groupBy === 'none') return null;
    const groups: { id: string; key: string | null; rows: StaffMember[] }[] = [];
    for (const row of rows) {
      const k = groupKeyOfRow(prefs.groupBy, row);
      const gid = groupId(k);
      const last = groups[groups.length - 1];
      if (last && last.id === gid) last.rows.push(row);
      else groups.push({ id: gid, key: k, rows: [row] });
    }
    return groups;
  }, [prefs.groupBy, rows]);

  const navigableRows = useMemo(() => {
    if (!renderedGroups) return rows;
    return renderedGroups.flatMap((g) => (prefs.collapsedGroups.has(g.id) ? [] : g.rows));
  }, [renderedGroups, rows, prefs.collapsedGroups]);

  const densityMetrics = DENSITY_METRICS[prefs.density];
  const frozen = useMemo(
    () => computeFrozenLayout(prefs.visibleColumns, prefs.pinned, canEdit),
    [prefs.visibleColumns, prefs.pinned, canEdit],
  );

  // Selection only keeps rows still shown.
  const picked = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const allPicked = rows.length > 0 && picked.length === rows.length;

  useEffect(() => {
    scrollContainerRef.current = tableCardRef.current?.querySelector<HTMLElement>('[data-slot=table-container]') ?? null;
  }, [data, rows.length]);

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
    setTab((cur) => STAFF_TABS[(STAFF_TABS.indexOf(cur) + dir + STAFF_TABS.length) % STAFF_TABS.length]!);
    setActiveViewId(null);
  }, []);

  const bulk = useMutation({
    mutationFn: (active: boolean) => api<StaffBulkResult>('/staff/bulk-update', { method: 'POST', body: { ids: picked.map((p) => p.id), active } }),
    onSuccess: (r, active) => {
      void queryClient.invalidateQueries({ queryKey: ['staff'] });
      setSelected(new Set());
      const word = active ? 'active' : 'inactive';
      toast.success(
        r.updated
          ? `${r.updated} staff marked ${word}${r.unchanged ? ` (${r.unchanged} already ${r.unchanged === 1 ? 'was' : 'were'})` : ''}`
          : 'Nothing to change: they already were',
      );
    },
    onError: (err) => toast.error(err.message),
  });

  const hasFilter = countFilterConditions(filterTree) > 0;
  const resetKey = JSON.stringify([search, tab, hasFilter ? filterTree : null, prefs.groupBy, sort ?? null]);

  const { focusedId, setFocusIndex } = useTableKeyboard({
    rows: navigableRows,
    enabled: allowed && !!data,
    headerHeight: densityMetrics.headerHeight,
    scrollContainerRef,
    searchInputRef,
    resetDeps: [resetKey],
    canSelect: canEdit,
    selected,
    onToggleSelect: toggleSelectOne,
    onToggleSelectAll: toggleSelectAll,
    onClearSelection: () => setSelected(new Set()),
    // E has no dialog here; the action bar's buttons do the editing. Focus them instead.
    onEditSelected: canEdit ? () => document.getElementById('staff-bulk-active')?.focus() : undefined,
    onOpenFilter: () => {
      setFilterMenuField(null);
      setFilterMenuOpen(true);
    },
    onOpenAdvanced: () => setAdvancedOpen(true),
    onOpenGroupBy: () => setGroupByOpen(true),
    onOpenViews: () => setViewsOpen(true),
    onPrevTab: () => cycleTab(-1),
    onNextTab: () => cycleTab(1),
  });

  if (!allowed) return <NoAccess />;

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
    setSearch('');
    setFilterTree(emptyFilterTree<StaffFilterField>());
    setTab('active');
    setActiveViewId(null);
  };

  const toggleSort = (key: string) => {
    setActiveViewId(null);
    const defaultDir = key === 'name' || key === 'status' ? 'asc' : 'desc';
    const otherDir = defaultDir === 'desc' ? 'asc' : 'desc';
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: defaultDir };
      if (cur.dir === defaultDir) return { key, dir: otherDir };
      return undefined;
    });
  };

  const tabItems: StatusTabItem<StaffTab>[] = STAFF_TABS.map((id) => ({ id, label: TAB_LABELS[id], count: tabCounts[id] }));

  const allGroupsCollapsed = !!renderedGroups && renderedGroups.length > 0 && renderedGroups.every((g) => prefs.collapsedGroups.has(g.id));
  const advancedBadgeCount = !isSimpleFilterTree(filterTree) ? countFilterConditions(filterTree) : 0;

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

  const renderCellContent = (colKey: string, s: StaffMember) => {
    switch (colKey) {
      case 'name':
        return (
          <span className="block truncate font-medium" title={s.name}>
            {s.name}
          </span>
        );
      case 'status':
        return (
          <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}>
            <StatusCell member={s} canEdit={canEdit} />
          </span>
        );
      case 'services':
        return (
          <span className="block" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}>
            <ServicesCell member={s} canEdit={canEdit} />
          </span>
        );
      case 'account':
        return (
          <span className="block" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}>
            <AccountCell member={s} canEdit={canEdit} />
          </span>
        );
      case 'lastSession':
        return <SessionCell iso={s.lastSessionAt} empty="None synced" />;
      case 'nextSession':
        return <SessionCell iso={s.nextSessionAt} empty="None booked" />;
      case 'sessions':
        return <span className="whitespace-nowrap tabular-nums">{s.recentSessions.toLocaleString()}</span>;
      case 'hours':
        return <span className="whitespace-nowrap tabular-nums">{hoursOf(s).toFixed(1)} h</span>;
      default:
        return null;
    }
  };

  const renderDataRow = (s: StaffMember) => {
    const isSelected = selected.has(s.id);
    const isFocused = s.id === focusedId;
    // Sticky cells paint over the row's border, so they draw their own.
    const stickyBg = cn(isSelected ? 'bg-accent' : 'bg-card group-hover/row:bg-muted', 'shadow-[inset_0_-1px_0_var(--border)]');

    return (
      <TableRow
        key={s.id}
        role="row"
        tabIndex={0}
        data-row-id={s.id}
        aria-selected={isSelected}
        data-state={isSelected ? 'selected' : undefined}
        style={{ height: densityMetrics.rowHeight }}
        className={cn(
          'group/row transition-colors duration-(--dur-instant) focus-visible:outline-none',
          isSelected && 'bg-accent hover:bg-accent',
          isFocused && 'ring-2 ring-inset ring-primary bg-primary/[0.06] dark:bg-primary/[0.12]',
        )}
        onClick={() => {
          const idx = navigableRows.findIndex((r) => r.id === s.id);
          if (idx >= 0) setFocusIndex(idx);
        }}
      >
        {canEdit && (
          <TableCell
            style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
            className={cn('z-10 px-2.5 py-0', stickyBg)}
            onClick={(e) => {
              e.stopPropagation();
              pickRange(s.id, e.shiftKey);
            }}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
          >
            <Checkbox checked={isSelected} aria-label={`Select ${s.name}`} />
          </TableCell>
        )}
        {frozen.ordered.map((col) => {
          const st = stickyStyle(col, false);
          return (
            <TableCell
              key={col.key}
              style={st.style}
              className={cn('overflow-hidden px-3 py-0', col.align === 'end' && 'text-right', st.className, prefs.pinned[col.key] && stickyBg)}
            >
              {renderCellContent(col.key, s)}
            </TableCell>
          );
        })}
      </TableRow>
    );
  };

  const totalColSpan = frozen.ordered.length + (canEdit ? 1 : 0);

  return (
    <>
      <PageHeader
        title="Staff"
        description="Staff are found from sessions in Clockify (limited members included). Names follow Clockify; active is set here."
      />
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !data ? (
        <div className="space-y-3">
          <Skeleton className="h-8 w-80" />
          <div className="space-y-2">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        </div>
      ) : data.staff.length === 0 ? (
        <EmptyState icon={<UserCog />} title="No staff yet">
          Staff appear after the next Clockify sync.
        </EmptyState>
      ) : (
        <section aria-labelledby="staff-heading" className="flex min-h-0 flex-1 flex-col gap-3">
          <h2 id="staff-heading" className="sr-only">
            Staff
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <StatusTabs
              items={tabItems}
              value={tab}
              onChange={(next) => {
                setTab(next);
                setActiveViewId(null);
              }}
            />

            <div className="relative w-full sm:w-52">
              <Label htmlFor="staff-search" className="sr-only">
                Search staff
              </Label>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={searchInputRef}
                id="staff-search"
                type="search"
                placeholder="Search… (/)"
                className="h-8 pl-8 text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') e.currentTarget.blur();
                }}
                autoComplete="off"
              />
            </div>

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
              previewCount={previewCount}
              previewLoading={false}
              resultNoun="staff"
              triggerBadgeCount={advancedBadgeCount}
            />

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap" aria-live="polite">
                {rows.length.toLocaleString()} {rows.length === 1 ? 'result' : 'results'}
              </span>

              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1 px-2 text-xs text-muted-foreground"
                onClick={openShortcutsDialog}
                title="Keyboard shortcuts (?)"
                aria-label="Keyboard shortcuts"
              >
                <CommandIcon className="size-3.5" aria-hidden="true" />
                <span className="font-mono font-semibold">?</span>
              </Button>

              <GroupByMenu
                options={GROUP_BY_OPTIONS}
                value={prefs.groupBy}
                onChange={(g) => {
                  prefs.setGroupBy(g);
                  setActiveViewId(null);
                }}
                open={groupByOpen}
                onOpenChange={setGroupByOpen}
              />

              {prefs.groupBy !== 'none' && renderedGroups && renderedGroups.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() => (allGroupsCollapsed ? prefs.expandAllGroups() : prefs.collapseAllGroups(renderedGroups.map((g) => g.id)))}
                >
                  {allGroupsCollapsed ? (
                    <>
                      <Maximize2 className="size-3.5" aria-hidden="true" /> Expand all
                    </>
                  ) : (
                    <>
                      <Minimize2 className="size-3.5" aria-hidden="true" /> Collapse all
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
                table="staff"
                views={savedViews}
                activeViewId={activeViewId}
                onApply={applyView}
                buildConfig={buildCurrentViewConfig}
                fieldLabels={fieldLabels}
                groupByLabels={GROUP_BY_LABELS}
                tabLabels={TAB_LABELS}
                defaultTab="active"
                defaultColumnCount={prefs.defaultColumns.length}
                fallbackLabel="Active staff"
                open={viewsOpen}
                onOpenChange={setViewsOpen}
              />
            </div>
          </div>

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

          {canEdit && picked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-primary/[0.05] px-3 py-1.5" role="toolbar" aria-label="Selected staff">
              <span className="text-xs font-medium tabular-nums" aria-live="polite">
                {picked.length.toLocaleString()} selected
              </span>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
              <div className="ml-auto flex items-center gap-2">
                <Button id="staff-bulk-active" size="sm" className="h-7 text-xs" onClick={() => bulk.mutate(true)} disabled={bulk.isPending} title="Mark active (E)">
                  Mark active
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => bulk.mutate(false)} disabled={bulk.isPending}>
                  Mark inactive
                </Button>
              </div>
            </div>
          )}

          {/* contain:size: the table takes the space left on screen instead of growing the page. */}
          <div className="flex min-h-64 flex-1 [contain:size]">
            <Card ref={tableCardRef} className="flex min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0">
              <Table style={{ minWidth: frozen.totalWidth }} containerClassName="min-h-0 flex-1 overflow-auto">
                <TableHeader className="sticky top-0 z-20 bg-muted shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                  <TableRow className="hover:bg-transparent" style={{ minHeight: densityMetrics.headerHeight }}>
                    {canEdit && (
                      <TableHead
                        style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
                        className="z-30 h-auto bg-muted px-2.5 py-1.5"
                      >
                        <Checkbox
                          aria-label="Select all staff shown"
                          checked={allPicked ? true : picked.length ? 'indeterminate' : false}
                          onCheckedChange={toggleSelectAll}
                          disabled={!rows.length}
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
                            'h-auto px-3 py-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase',
                            col.align === 'end' && 'text-right',
                            st.className,
                          )}
                        >
                          {col.sortKey ? (
                            <button
                              type="button"
                              onClick={() => toggleSort(col.sortKey!)}
                              className={cn(
                                'inline-flex w-full items-center gap-1 rounded-sm py-0.5 uppercase transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                col.align === 'end' && 'justify-end',
                              )}
                            >
                              <span className="truncate">{col.label}</span>
                              {isSorted &&
                                (sort.dir === 'asc' ? (
                                  <ArrowUp className="size-3 shrink-0 text-primary" aria-hidden="true" />
                                ) : (
                                  <ArrowDown className="size-3 shrink-0 text-primary" aria-hidden="true" />
                                ))}
                            </button>
                          ) : (
                            <span className="block truncate">{col.label}</span>
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={totalColSpan} className="py-10 text-center text-muted-foreground">
                        No staff match these filters.{' '}
                        <button type="button" className="font-medium text-primary hover:underline" onClick={clearAllFilters}>
                          <X className="mr-0.5 inline size-3" aria-hidden="true" />
                          Clear filters
                        </button>
                      </TableCell>
                    </TableRow>
                  ) : renderedGroups ? (
                    renderedGroups.map((g) => {
                      const collapsed = prefs.collapsedGroups.has(g.id);
                      const groupAllSelected = g.rows.length > 0 && g.rows.every((r) => selected.has(r.id));
                      const groupSomeSelected = !groupAllSelected && g.rows.some((r) => selected.has(r.id));
                      const groupLabel = g.key === 'active' ? 'Active' : 'Inactive';
                      return (
                        <Fragment key={g.id}>
                          <GroupHeaderRow
                            colSpan={totalColSpan}
                            groupKey={g.key}
                            label={groupLabel}
                            hideLabel
                            swatch={<StatusBadge active={g.key === 'active'} />}
                            count={g.rows.length}
                            collapsed={collapsed}
                            onToggleCollapse={() => prefs.toggleGroupCollapsed(g.id)}
                            canSelect={canEdit}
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
              <p className="border-t bg-card px-4 py-2 text-xs text-muted-foreground">
                {rows.length.toLocaleString()} of {data.staff.length.toLocaleString()} staff. Sessions and hours count the last {STAFF_RECENT_DAYS} days of synced sessions.
              </p>
            </Card>
          </div>
        </section>
      )}
    </>
  );
}
