import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  Activity,
  Calendar,
  CalendarClock,
  CalendarDays,
  CircleAlert,
  Gauge,
  MapPin,
  Download,
  History,
  Maximize2,
  Minimize2,
  Search,
  Stethoscope,
  UserCog, UserRound,
  X,
  KeyRound,
  Clock,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  countFilterConditions,
  emptyFilterTree,
  evaluateFilterTree,
  isSimpleFilterTree,
  BOOKING_STATUSES,
  BOOKING_STATUS_LABELS,
  STAFF_EXPORT_COLUMNS,
  STAFF_RECENT_DAYS,
  STAFF_TABS,
  type EvalFieldMap,
  type ExportScope,
  type FilterTree,
  type StaffBulkResult,
  type StaffExport,
  type StaffExportColumn,
  type StaffMember,
  type StaffTab,
  type TableView,
  type TableViewConfig,
  GENDER_LABELS,
  GENDER_NOT_SET,
  hoursNowOrNext,
  needsStaffInfo,
  STAFF_MISSING,
  STAFF_MISSING_LABELS,
  staffMissing,
  WEEKDAYS_SHORT,
  weekHoursLabel,
  WORK_SETTING_LABELS,
  WORK_SETTINGS,
  notEnded,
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
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { rememberProfileList } from '@/lib/profile-list';
import { PhoneMore } from '@/components/phone-more';
import {
  CardSort,
  formatCardDate,
  LayoutToggle,
  ProfileCardGrid,
  ProfileCardGridSkeleton,
  useProfileLayout,
  type ProfileCardItem,
  type ProfileLayout,
} from '@/components/profile-card-grid';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { GENDER_HELP } from '@/components/gender/help';
import type { HelpEntry } from '@/components/help/types';
import { MissingBadge, MissingCell, ValueCell } from '@/components/missing-info';
import { todayIso } from '@/components/staff-profile/time-off';
import { useClinicSettings } from '@/lib/clinic-settings';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile, PROFILE_BUTTON_IN_ROW } from '@/components/open-profile-button';
import { STAFF_HELP } from '@/components/staff-profile/help';
import { api, apiBlob } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useCan } from '@/lib/session';
import { servicesQuery } from '@/components/client-services';
import { usePhone } from '@/lib/use-media';
import { TIGHT, ToolRow } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';
import { HoursBadge, StaffStatusBadges, leavingState } from '@/components/staff-profile/hours-badge';
import { ServicesCell } from '@/components/staff-profile/services-offered';
import { AccountCell, SessionCell, STATUS_LABEL, StaffDetailsPane, staffQuery, StatusBadge, StatusCell } from '@/components/staff-panel';

const STAFF_GROUP_BY = ['none', 'status'] as const;
type StaffGroupBy = (typeof STAFF_GROUP_BY)[number];

type StaffFilterField = 'name' | 'status' | 'booking' | 'leaving' | 'services' | 'account' | 'serviceCheck' | 'gender' | 'missing' | 'availability' | 'weekHours' | 'workSettings' | 'joined' | 'lastDay' | 'lastSession' | 'recentSessions' | 'recentHours' | 'nextSession';
type StaffFilterTree = FilterTree<StaffFilterField>;
type StaffSort = { key: string; dir: 'asc' | 'desc' };

const TAB_LABELS: Record<StaffTab, string> = { active: 'Active', inactive: 'Inactive', all: 'All' };

const GROUP_BY_LABELS: Record<StaffGroupBy, string> = { none: 'None', status: 'Status' };
const GROUP_BY_OPTIONS: GroupByOption<StaffGroupBy>[] = STAFF_GROUP_BY.map((key) => ({ key, label: GROUP_BY_LABELS[key] }));

/** ⓘ beside the column headers that need explaining. */
const COLUMN_HELP: Record<string, HelpEntry> = {
  missing: STAFF_HELP.missing,
  services: STAFF_HELP.services,
  availability: STAFF_HELP.availabilityDays,
  weekHours: STAFF_HELP.weekHours,
  booking: STAFF_HELP.booking,
  gender: GENDER_HELP.gender,
  workSettings: STAFF_HELP.workSettings,
  joined: STAFF_HELP.joined,
  lastDay: STAFF_HELP.lastDay,
  account: STAFF_HELP.appAccount,
};

const SET_OPTIONS = [
  { value: 'set', label: 'Set' },
  { value: 'not_set', label: 'Not set' },
];
const setOrNot = (v: unknown) => (v ? 'set' : 'not_set');
const weekGoal = (s: StaffMember) => weekHoursLabel(s.minWeekHours, s.maxWeekHours);
const dateText = (iso: string | null) => iso && formatDate(`${iso}T12:00:00`);

const localDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('sv-SE') : null);
const hoursOf = (s: StaffMember) => s.recentSeconds / 3600;

function matchesTab(s: StaffMember, tab: StaffTab): boolean {
  return tab === 'all' ? true : tab === 'active' ? s.active : !s.active;
}

function groupKeyOfRow(groupBy: StaffGroupBy, s: StaffMember): string | null {
  return groupBy === 'status' ? (s.active ? 'active' : 'inactive') : null;
}

const groupId = (key: string | null) => (key === null ? '__null__' : `v:${key}`);

// ─── Page ───

export function StaffPage() {
  const allowed = useCan('staff.read');
  const canEdit = useCan('staff.edit');
  const canExport = useCan('data.export');
  const canManageAccess = useCan('users.manage');
  const phone = usePhone();
  const [layout, setLayout] = useProfileLayout('vitalhis.staff.layout');
  const [openId, setOpenId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const handleLayoutChange = (next: ProfileLayout) => {
    setLayout(next);
    if (next === 'cards') setOpenId(null);
  };

  // `/staff?services=review` (from notifications) opens on staff with services to review.
  // `/staff?gender=not_set` (from Settings) opens on staff with no gender filled in.
  const linked = useSearch({ strict: false }) as { services?: string; gender?: string };
  const linkedServices = linked.services;
  const reviewTree = (): StaffFilterTree =>
    linkedServices === 'review' ? { match: 'all', items: [{ field: 'serviceCheck', op: 'is', values: ['needs_review'] }] } : linked.gender === 'not_set' ? { match: 'all', items: [{ field: 'gender', op: 'is', values: [GENDER_NOT_SET] }] } : emptyFilterTree<StaffFilterField>();
  const [tab, setTab] = useState<StaffTab>(linkedServices === 'review' ? 'all' : 'active');
  const [filterTree, setFilterTree] = useState<StaffFilterTree>(reviewTree);
  const prevLinked = useRef(linkedServices);
  useEffect(() => {
    if (prevLinked.current === linkedServices) return;
    prevLinked.current = linkedServices;
    setFilterTree(reviewTree());
    if (linkedServices === 'review') setTab('all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedServices]);
  const [sort, setSort] = useState<StaffSort | undefined>({ key: 'name', dir: 'asc' });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);

  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuField, setFilterMenuField] = useState<StaffFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [draftFilter, setDraftFilter] = useState<StaffFilterTree>(() => emptyFilterTree<StaffFilterField>());

  const tableCardRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const query = useQuery({ ...staffQuery, enabled: allowed });
  const data = query.data;

  const settings = useClinicSettings();
  const whereTheyWork = settings.data?.whereTheyWork ?? false;
  const leavingSoonDays = settings.data?.leavingSoonDays ?? 0;
  const today = todayIso();
  const missingOf = useCallback((s: StaffMember) => staffMissing(s, { today, whereTheyWork }), [today, whereTheyWork]);
  const missingLabels = (s: StaffMember) => missingOf(s).map((k) => STAFF_MISSING_LABELS[k]);

  const allColumns = useMemo<TableColumnDef[]>(
    () => [
      { key: 'name', label: 'Name', width: 240, locked: true, sortKey: 'name' },
      { key: 'status', label: 'Status', width: 140, sortKey: 'status' },
      { key: 'missing', label: 'Missing info', width: 248, sortKey: 'missing' },
      { key: 'services', label: 'Services offered', width: 280, sortKey: 'services' },
      { key: 'availability', label: 'Availability', width: 208 },
      { key: 'weekHours', label: 'Weekly hours goal', width: 190, sortKey: 'weekHours' },
      { key: 'account', label: 'App account', width: 200, sortKey: 'account' },
      { key: 'lastSession', label: 'Last session', width: 150, sortKey: 'lastSession' },
      { key: 'nextSession', label: 'Next session', width: 150, sortKey: 'nextSession' },
      { key: 'sessions', label: `Sessions (${STAFF_RECENT_DAYS} d)`, width: 140, align: 'end', sortKey: 'sessions' },
      { key: 'hours', label: `Hours (${STAFF_RECENT_DAYS} d)`, width: 130, align: 'end', sortKey: 'hours' },
      // Picked under Display.
      { key: 'booking', label: 'Booking', width: 144, sortKey: 'booking', optional: true },
      { key: 'gender', label: 'Gender', width: 112, sortKey: 'gender', optional: true },
      ...(whereTheyWork ? [{ key: 'workSettings', label: 'Where they work', width: 208, optional: true }] : []),
      { key: 'jobTitle', label: 'Job title', width: 208, sortKey: 'jobTitle', optional: true },
      { key: 'joined', label: 'Joined the clinic', width: 168, sortKey: 'joined', optional: true },
      { key: 'lastDay', label: 'Last day', width: 136, sortKey: 'lastDay', optional: true },
    ],
    [whereTheyWork],
  );

  const prefs = useTablePrefs<StaffGroupBy>({
    tableKey: 'staff',
    allColumns,
    defaultDensity: 'compact',
    validGroupBys: STAFF_GROUP_BY,
    ready: !!data && !settings.isPending,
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
      booking: { kind: 'text', getValue: (s) => s.bookingStatus },
      leaving: { kind: 'text', getValue: (s) => leavingState(s, leavingSoonDays) ?? 'staying' },
      services: { kind: 'list', getValue: (s) => notEnded(s.services, today).map((x) => x.name) },
      account: { kind: 'text', getValue: (s) => s.user?.name ?? null },
      serviceCheck: { kind: 'text', getValue: (s) => (s.services.some((x) => x.needsReview) ? 'needs_review' : 'ok') },
      gender: { kind: 'text', getValue: (s) => (s.gender ? GENDER_LABELS[s.gender] : GENDER_NOT_SET) },
      missing: { kind: 'list', getValue: missingOf },
      availability: { kind: 'text', getValue: (s) => setOrNot(hoursNowOrNext(s.hoursSchedules, today)) },
      weekHours: { kind: 'text', getValue: (s) => setOrNot(weekGoal(s)) },
      workSettings: { kind: 'list', getValue: (s) => s.workSettings },
      joined: { kind: 'date', getValue: (s) => s.clinicStartOn },
      lastDay: { kind: 'date', getValue: (s) => s.lastDay },
      lastSession: { kind: 'date', getValue: (s) => localDay(s.lastSessionAt) },
      recentSessions: { kind: 'number', getValue: (s) => s.recentSessions },
      recentHours: { kind: 'number', getValue: (s) => s.recentSeconds / 3600 },
      nextSession: { kind: 'date', getValue: (s) => localDay(s.nextSessionAt) },
    }),
    [missingOf, today, leavingSoonDays],
  );

  const fieldLabels = useMemo<Record<string, string>>(
    () => ({
      name: 'Name',
      status: 'Status',
      booking: 'Booking',
      leaving: 'Leaving',
      services: 'Service',
      account: 'App account',
      serviceCheck: 'Service check',
      gender: 'Gender',
      missing: 'Missing info',
      availability: 'Availability',
      weekHours: 'Weekly hours goal',
      workSettings: 'Where they work',
      joined: 'Joined the clinic',
      lastDay: 'Last day',
      lastSession: 'Last session',
      recentSessions: `Sessions (${STAFF_RECENT_DAYS} d)`,
      recentHours: `Hours (${STAFF_RECENT_DAYS} d)`,
      nextSession: 'Next session',
    }),
    [],
  );

  // The Service filter lists every service, also one nobody offers yet.
  const seesCatalogue = useCan('clients.read');
  const catalogue = useQuery({ ...servicesQuery, enabled: allowed && seesCatalogue }).data?.services;

  const filterFields = useMemo<FilterFieldDef<StaffFilterField>[]>(() => {
    const all = data?.staff ?? [];
    const activeCount = all.filter((s) => s.active).length;
    // Values with how many staff have each; the empty value is "none".
    const counted = (values: (s: StaffMember) => string[], none: string, every: readonly string[] = []) => {
      const counts = new Map<string, number>(every.map((v) => [v, 0]));
      let empty = 0;
      for (const s of all) {
        const list = values(s);
        if (list.length === 0) empty++;
        for (const v of new Set(list)) counts.set(v, (counts.get(v) ?? 0) + 1);
      }
      const options = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([value, count]) => ({ value, label: value, count }));
      return [...options, { value: '', label: none, count: empty }];
    };
    const setCounts = (has: (s: StaffMember) => unknown) => SET_OPTIONS.map((o) => ({ ...o, count: all.filter((s) => setOrNot(has(s)) === o.value).length }));
    return [
      { key: 'name', label: 'Name', kind: 'text', icon: UserCog },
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
      {
        key: 'booking',
        label: 'Booking',
        kind: 'enum',
        icon: CalendarClock,
        ops: ['is', 'is_not'],
        options: BOOKING_STATUSES.map((b) => ({ value: b, label: BOOKING_STATUS_LABELS[b], count: all.filter((s) => s.bookingStatus === b).length })),
      },
      {
        key: 'leaving',
        label: 'Leaving',
        kind: 'enum',
        icon: History,
        ops: ['is', 'is_not'],
        options: [
          { value: 'leaving_soon', label: `Leaving soon (${leavingSoonDays} days)`, count: all.filter((s) => leavingState(s, leavingSoonDays) === 'leaving_soon').length },
          { value: 'left', label: 'Last day passed', count: all.filter((s) => leavingState(s, leavingSoonDays) === 'left').length },
        ],
      },
      { key: 'services', label: 'Service', kind: 'enum', icon: Stethoscope, ops: ['is', 'is_not', 'is_empty', 'is_not_empty'], options: counted((s) => notEnded(s.services, today).map((x) => x.name), 'No services', catalogue?.filter((x) => x.active && x.kind === 'client').map((x) => x.name)) },
      { key: 'account', label: 'App account', kind: 'enum', icon: UserCog, ops: ['is', 'is_not', 'is_empty', 'is_not_empty'], options: counted((s) => (s.user ? [s.user.name] : []), 'No account') },
      {
        key: 'serviceCheck',
        label: 'Service check',
        kind: 'enum',
        icon: Stethoscope,
        ops: ['is', 'is_not'],
        options: [{ value: 'needs_review', label: 'Needs review', count: all.filter((s) => s.services.some((x) => x.needsReview)).length }],
      },
      {
        key: 'gender',
        label: 'Gender',
        kind: 'enum',
        icon: UserRound,
        ops: ['is', 'is_not'],
        options: [GENDER_LABELS.female, GENDER_LABELS.male, GENDER_NOT_SET].map((v) => ({ value: v, label: v, count: all.filter((s) => (s.gender ? GENDER_LABELS[s.gender] : GENDER_NOT_SET) === v).length })),
      },
      {
        key: 'missing',
        label: 'Missing info',
        kind: 'enum',
        icon: CircleAlert,
        ops: ['is', 'is_not', 'is_empty', 'is_not_empty'],
        options: STAFF_MISSING.filter((k) => whereTheyWork || k !== 'workSettings').map((k) => ({ value: k, label: STAFF_MISSING_LABELS[k], count: all.filter((s) => missingOf(s).includes(k)).length })),
      },
      { key: 'availability', label: 'Availability', kind: 'enum', icon: CalendarDays, ops: ['is'], options: setCounts((s) => hoursNowOrNext(s.hoursSchedules, today)) },
      { key: 'weekHours', label: 'Weekly hours goal', kind: 'enum', icon: Gauge, ops: ['is'], options: setCounts(weekGoal) },
      ...(whereTheyWork
        ? [
            {
              key: 'workSettings' as const,
              label: 'Where they work',
              kind: 'enum' as const,
              icon: MapPin,
              ops: ['is' as const, 'is_not' as const],
              options: [
                ...WORK_SETTINGS.map((w) => ({ value: w, label: WORK_SETTING_LABELS[w], count: all.filter((s) => s.workSettings.includes(w)).length })),
                { value: '', label: 'Not set', count: all.filter((s) => !s.workSettings.length).length },
              ],
            },
          ]
        : []),
      { key: 'joined', label: 'Joined the clinic', kind: 'date', icon: CalendarDays },
      { key: 'lastDay', label: 'Last day', kind: 'date', icon: CalendarDays },
      { key: 'lastSession', label: 'Last session', kind: 'date', icon: History },
      { key: 'recentSessions', label: `Sessions (${STAFF_RECENT_DAYS} d)`, kind: 'number', icon: Calendar },
      { key: 'recentHours', label: `Hours (${STAFF_RECENT_DAYS} d)`, kind: 'number', icon: Clock, unit: 'h' },
      { key: 'nextSession', label: 'Next session', kind: 'date', icon: CalendarClock },
    ];
  }, [data, missingOf, today, whereTheyWork, catalogue]);

  // Filtered by search + filterTree (minus the tab), used for tab counts.
  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.staff ?? []).filter((s) => (!q || s.name.toLowerCase().includes(q) || !!s.fullName?.toLowerCase().includes(q)) && evaluateFilterTree(s, filterTree, evalFieldMap));
  }, [data, search, filterTree, evalFieldMap]);

  const tabCounts = useMemo<Record<StaffTab, number>>(() => {
    const active = baseFiltered.filter((s) => s.active).length;
    return { active, inactive: baseFiltered.length - active, all: baseFiltered.length };
  }, [baseFiltered]);

  const previewCount = useMemo(() => {
    if (!advancedOpen || !data) return null;
    const q = search.trim().toLowerCase();
    return data.staff.filter(
      (s) => matchesTab(s, tab) && (!q || s.name.toLowerCase().includes(q) || !!s.fullName?.toLowerCase().includes(q)) && evaluateFilterTree(s, draftFilter, evalFieldMap),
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
      case 'services':
        return notEnded(s.services, todayIso()).map((x) => x.name).sort().join(', ') || null;
      case 'lastSession':
        return s.lastSessionAt;
      case 'nextSession':
        return s.nextSessionAt;
      case 'missing':
        return needsStaffInfo(s, today) ? missingOf(s).length : null;
      case 'weekHours':
        return s.maxWeekHours ?? s.minWeekHours;
      case 'booking':
        return BOOKING_STATUSES.indexOf(s.bookingStatus);
      case 'gender':
        return s.gender;
      case 'jobTitle':
        return s.jobTitle;
      case 'joined':
        return s.clinicStartOn;
      case 'lastDay':
        return s.lastDay;
      case 'sessions':
        return s.recentSessions;
      case 'hours':
        return s.recentSeconds;
      default:
        return null;
    }
  }, [missingOf, today]);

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

  /** The list on screen, for Previous / Next on a profile opened from it. */
  const profileList = () => rows.map((r) => r.id);
  const openProfile = (id: string) =>
    void navigate({ to: '/staff/$staffId', params: { staffId: id }, state: { listKey: rememberProfileList({ kind: 'staff', ids: profileList() }) } });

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

  const exportColumns = useMemo(
    () =>
      frozen.ordered.filter((c): c is TableColumnDef & { key: StaffExportColumn } =>
        (STAFF_EXPORT_COLUMNS as readonly string[]).includes(c.key),
      ),
    [frozen.ordered],
  );

  const exportScopes = useMemo<ExportScopeOption[]>(() => {
    const opts: ExportScopeOption[] = [];
    if (canEdit && layout === 'list') {
      opts.push({ id: 'selected', label: 'Selected rows', count: picked.length });
    }
    opts.push({ id: 'all', label: 'All rows in this view', count: rows.length });
    return opts;
  }, [canEdit, layout, picked.length, rows.length]);

  const handleExport = useCallback(
    (scope: ExportScope) => {
      const columns = exportColumns.map((c) => c.key);
      const body: StaffExport = {
        scope,
        columns,
        ids: (scope === 'selected' ? picked : rows).map((r) => r.id),
      };
      return apiBlob('/staff/export', body);
    },
    [exportColumns, picked, rows],
  );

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
    enabled: layout === 'list' && allowed && !!data,
    headerHeight: densityMetrics.headerHeight,
    scrollContainerRef,
    searchInputRef,
    resetDeps: [resetKey],
    canSelect: canEdit,
    selected,
    onToggleSelect: toggleSelectOne,
    onToggleSelectAll: toggleSelectAll,
    onClearSelection: () => {
      if (openId) setOpenId(null);
      setSelected(new Set());
    },
    onOpenRow: (row) => setOpenId(row.id),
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

  const openMember = openId ? data?.staff.find((m) => m.id === openId) : undefined;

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
    const defaultDir = ['name', 'status', 'services', 'booking', 'gender', 'jobTitle'].includes(key) ? 'asc' : 'desc';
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
          <span className="flex min-w-0 items-center gap-2 max-md:flex-wrap">
            <span className="min-w-0 max-md:max-w-full">
              <span className="block truncate font-medium" title={s.name}>
                {s.name}
              </span>
              {s.fullName && s.fullName !== s.name && (
                <span className="block truncate text-xs text-muted-foreground" title={s.fullName}>
                  {s.fullName}
                </span>
              )}
            </span>
            <OpenStaffProfile staffId={s.id} name={s.name} list={profileList} className={PROFILE_BUTTON_IN_ROW} />
            <HoursBadge member={s} />
            <StaffStatusBadges member={s} />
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
      case 'missing':
        return <MissingCell needed={needsStaffInfo(s, today)} labels={missingLabels(s)} />;
      case 'availability':
        return <ValueCell value={hoursNowOrNext(s.hoursSchedules, today)?.days.map((d) => WEEKDAYS_SHORT[d - 1]).join(', ')} />;
      case 'weekHours':
        return <ValueCell value={weekGoal(s)} />;
      case 'booking':
        return <ValueCell value={BOOKING_STATUS_LABELS[s.bookingStatus]} />;
      case 'gender':
        return <ValueCell value={s.gender && GENDER_LABELS[s.gender]} />;
      case 'workSettings':
        return <ValueCell value={s.workSettings.map((w) => WORK_SETTING_LABELS[w]).join(', ')} />;
      case 'jobTitle':
        return <ValueCell value={s.jobTitle} />;
      case 'joined':
        return <ValueCell value={dateText(s.clinicStartOn)} />;
      case 'lastDay':
        // Empty is normal: they aren't leaving.
        return s.lastDay ? <ValueCell value={dateText(s.lastDay)} /> : <span className="text-muted-foreground">—</span>;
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
    const isOpen = s.id === openId;
    const isSelected = selected.has(s.id);
    const isFocused = s.id === focusedId;
    // Sticky cells paint over the row's border, so they draw their own.
    const stickyBg = cn(isOpen || isSelected ? 'bg-accent' : 'bg-card group-hover/row:bg-muted', 'shadow-[inset_0_-1px_0_var(--border)]');

    return (
      <TableRow
        key={s.id}
        role="row"
        tabIndex={0}
        data-row-id={s.id}
        aria-selected={isOpen || isSelected}
        aria-label={`Open ${s.name}`}
        data-state={isOpen || isSelected ? 'selected' : undefined}
        style={{ height: densityMetrics.rowHeight }}
        className={cn(
          'group/row cursor-pointer transition-colors duration-(--dur-instant) focus-visible:outline-none',
          (isOpen || isSelected) && 'bg-accent hover:bg-accent',
          isFocused && 'ring-2 ring-inset ring-primary bg-primary/[0.06] dark:bg-primary/[0.12]',
        )}
        onClick={() => {
          const idx = navigableRows.findIndex((r) => r.id === s.id);
          if (idx >= 0) setFocusIndex(idx);
          setOpenId(s.id);
        }}
        onDoubleClick={() => openProfile(s.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpenId(s.id);
          }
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

  const toStaffCard = (s: StaffMember): ProfileCardItem => {
    const servicesText = notEnded(s.services, todayIso()).map((x) => x.name).join(', ');
    const footerRight = s.nextSessionAt
      ? {
          label: 'Next session',
          value: formatCardDate(s.nextSessionAt),
          title: `${formatDate(s.nextSessionAt)} · ${formatRelative(s.nextSessionAt)}`,
        }
      : s.lastSessionAt
        ? {
            label: 'Last session',
            value: formatCardDate(s.lastSessionAt),
            title: `${formatDate(s.lastSessionAt)} · ${formatRelative(s.lastSessionAt)}`,
          }
        : {
            label: 'Next session',
            value: 'None booked',
            muted: true,
          };
    return {
      id: s.id,
      name: s.name,
      subtitle: s.fullName && s.fullName !== s.name ? s.fullName : undefined,
      status: (
        <>
          <StatusBadge active={s.active} />
          <MissingBadge labels={missingLabels(s)} />
        </>
      ),
      secondary: servicesText || 'No services',
      secondaryMuted: !servicesText,
      footerLeft: {
        label: `Last ${STAFF_RECENT_DAYS} d`,
        value: `${s.recentSessions.toLocaleString()} · ${hoursOf(s).toFixed(1)} h`,
        muted: s.recentSessions === 0,
        title: `${s.recentSessions.toLocaleString()} ${s.recentSessions === 1 ? 'session' : 'sessions'}, ${hoursOf(s).toFixed(1)} h in the last ${STAFF_RECENT_DAYS} days`,
      },
      footerRight,
      onOpen: () => openProfile(s.id),
      newTab: <OpenStaffProfile staffId={s.id} name={s.name} list={profileList} />,
    };
  };

  const totalColSpan = frozen.ordered.length + (canEdit ? 1 : 0);
  const usersLink = canManageAccess && (
    <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs" asChild>
      <Link to="/settings/users" title="Users">
        <KeyRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span className={TIGHT.label}>Users</span>
      </Link>
    </Button>
  );
  // With the tools (its name is then in the top bar); on its own when there's nothing to list.
  const heading = (place: 'compact' | 'inToolbar') => (
    <PageHeader
      {...{ [place]: true }}
      actions={(place === 'compact' && usersLink) || undefined}
      title="Staff"
      help={STAFF_HELP.staffList}
    />
  );

  return (
    <>
      {query.isError || data?.staff.length === 0 ? heading('compact') : null}
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !data ? (
        <div className="space-y-3">
          <ToolRow>
            {heading('inToolbar')}
            <Skeleton className="h-8 w-80" />
          </ToolRow>
          {layout === 'cards' ? (
            <ProfileCardGridSkeleton count={8} label="Loading staff" />
          ) : (
            <div className="space-y-2">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-11" />
              ))}
            </div>
          )}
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

          <ToolRow>
            {heading('inToolbar')}
            <div className="flex max-w-full min-w-0 items-center gap-1 md:contents">
            <StatusTabs
            className="md:shrink-0"
              items={tabItems}
              value={tab}
              onChange={(next) => {
                setTab(next);
                setActiveViewId(null);
              }}
            />
            </div>

            <div className="flex w-full items-center gap-1 md:contents">
            <div className={cn('relative min-w-0 flex-1 md:max-w-52 md:min-w-32', TIGHT.search)}>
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
              previewCount={previewCount}
              previewLoading={false}
              resultNoun="staff"
              triggerBadgeCount={advancedBadgeCount}
            />

            <div className="contents">
              <span className="ml-auto max-md:hidden" />
              {layout === 'cards' ? (
                <CardSort
                  columns={allColumns}
                  sort={sort}
                  onSort={(next) => {
                    setSort(next);
                    setActiveViewId(null);
                  }}
                />
              ) : (
                <PhoneSort
                  columns={frozen.ordered}
                  sort={sort}
                  onSort={(next) => {
                    setSort(next);
                    setActiveViewId(null);
                  }}
                />
              )}
              <span className={cn('text-xs text-muted-foreground tabular-nums whitespace-nowrap', TIGHT.results)} aria-live="polite">
                {rows.length.toLocaleString()} {rows.length === 1 ? 'result' : 'results'}
              </span>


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

              <span className="inline-flex items-center">
                <LayoutToggle value={layout} onChange={handleLayoutChange} />
                <HelpTarget help={STAFF_HELP.layoutView} label="Cards or List view">
                  {null}
                </HelpTarget>
              </span>

              {layout === 'list' && (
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
              )}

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

              {canExport && (
                <span className="inline-flex items-center">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    disabled={query.isPending || rows.length === 0}
                    onClick={() => setExportOpen(true)}
                  title="Export"
                  >
                    <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <span className={TIGHT.label}>Export</span>
                  </Button>
                  <HelpTarget help={STAFF_HELP.export} label="Export">
                    {null}
                  </HelpTarget>
                </span>
              )}

              {usersLink}
            </div>
            </PhoneMore>
          </ToolRow>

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

          {layout === 'list' && canEdit && picked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-primary/[0.05] px-3 py-1.5" role="toolbar" aria-label="Selected staff">
              <span className="text-xs font-medium tabular-nums" aria-live="polite">
                {picked.length.toLocaleString()} selected
              </span>
              <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
                Clear
              </Button>
              <div className="ml-auto flex items-center gap-2 max-md:w-full max-md:[&>*]:flex-1">
                <Button id="staff-bulk-active" size="sm" className="h-7 text-xs" onClick={() => bulk.mutate(true)} disabled={bulk.isPending} title="Mark active (E)">
                  Mark active
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => bulk.mutate(false)} disabled={bulk.isPending}>
                  Mark inactive
                </Button>
              </div>
            </div>
          )}

          {layout === 'cards' ? (
            <div className="space-y-3">
              {rows.length === 0 ? (
                <div className="rounded-xl border border-dashed bg-card px-4 py-12 text-center text-sm text-muted-foreground">
                  No staff match these filters.{' '}
                  <button type="button" className="font-medium text-primary hover:underline" onClick={clearAllFilters}>
                    <X className="mr-0.5 inline size-3" aria-hidden="true" />
                    Clear filters
                  </button>
                </div>
              ) : (
                <ProfileCardGrid
                  label="Staff"
                  items={rows.map(toStaffCard)}
                  groups={renderedGroups?.map((g) => ({
                    id: g.id,
                    label: g.key === 'active' ? 'Active' : 'Inactive',
                    swatch: <StatusBadge active={g.key === 'active'} />,
                    count: g.rows.length,
                    collapsed: prefs.collapsedGroups.has(g.id),
                    onToggle: () => prefs.toggleGroupCollapsed(g.id),
                    items: g.rows.map(toStaffCard),
                  }))}
                />
              )}
              <p className="px-1 text-xs text-muted-foreground">
                {rows.length.toLocaleString()} of {data.staff.length.toLocaleString()} staff. Sessions and hours count the last {STAFF_RECENT_DAYS} days of synced sessions.
              </p>
            </div>
          ) : (
          /* contain:size: the table takes the space left on screen instead of growing the page. */
          <div className="flex min-h-64 flex-1 gap-3 md:[contain:size]">
            <Card ref={tableCardRef} className="flex min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0 max-md:self-start">
              {phone ? (
                rows.length === 0 ? (
                  <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                    No staff match these filters.{' '}
                    <button type="button" className="font-medium text-primary hover:underline" onClick={clearAllFilters}>
                      <X className="mr-0.5 inline size-3" aria-hidden="true" />
                      Clear filters
                    </button>
                  </p>
                ) : (
                  <RowCards
                    label="Staff"
                    rows={rows}
                    groups={renderedGroups?.map((g) => ({
                      id: g.id,
                      label: g.key === 'active' ? 'Active' : 'Inactive',
                      count: g.rows.length,
                      collapsed: prefs.collapsedGroups.has(g.id),
                      onToggle: () => prefs.toggleGroupCollapsed(g.id),
                      rows: g.rows,
                    }))}
                    columns={frozen.ordered}
                    titleKey="name"
                    badgeKey="status"
                    wideKeys={['services', 'account']}
                    renderCell={renderCellContent}
                    rowId={(s) => s.id}
                    rowLabel={(s) => s.name}
                    openId={openId}
                    onOpen={(s) => setOpenId(s.id)}
                    selected={selected}
                    onToggleSelect={canEdit ? (s) => toggleSelectOne(s.id) : undefined}
                    selectAll={canEdit ? { state: allPicked ? true : picked.length ? 'indeterminate' : false, onToggle: toggleSelectAll } : undefined}
                  />
                )
              ) : (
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
                            <SortHeader label={col.label} dir={isSorted ? sort.dir : null} onToggle={() => toggleSort(col.sortKey!)} help={COLUMN_HELP[col.key]} align={col.align} />
                          ) : (
                            <span className="block truncate">{COLUMN_HELP[col.key] ? <HelpTarget help={COLUMN_HELP[col.key]!}>{col.label}</HelpTarget> : col.label}</span>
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
              )}
              <p className="border-t bg-card px-4 py-2 text-xs text-muted-foreground">
                {rows.length.toLocaleString()} of {data.staff.length.toLocaleString()} staff. Sessions and hours count the last {STAFF_RECENT_DAYS} days of synced sessions.
              </p>
            </Card>
            {openMember && <StaffDetailsPane key={openMember.id} list={profileList} member={openMember} canEdit={canEdit} onClose={() => setOpenId(null)} onOpenProfile={() => openProfile(openMember.id)} />}
          </div>
          )}
        </section>
      )}

      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export staff"
          subtitle={savedViews.find((v) => v.id === activeViewId)?.name ?? `${TAB_LABELS[tab]} staff`}
          noun={['staff member', 'staff']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="staff"
          onExport={handleExport}
        />
      )}
    </>
  );
}
