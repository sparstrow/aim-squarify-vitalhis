import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import {
  Plus,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Cake, CalendarCheck,
  CalendarClock,
  CalendarDays,
  CircleAlert,
  CircleDot,
  ChevronLeft,
  ChevronRight,
  Command as CommandIcon,
  Download,
  History,
  Repeat,
  Target,
  UserRoundCheck,
  Layers,
  Maximize2,
  Minimize2,
  Pencil,
  Scale,
  Search,
  Stethoscope,
  UserRound,
  UsersRound,
  X,
  Contact,
  Mail,
} from 'lucide-react';
import {
  CARE_STATUS_LABELS,
  CLIENT_EXPORT_COLUMNS,
  CLIENT_MISSING_LABELS,
  CLIENT_PLAN_FIELDS,
  DYAD_LABELS,
  GENDER_LABELS,
  goalShort,
  needsClientInfo,
  PLAN_ONLY_MISSING,
  SESSION_DAYS_LABELS,
  WEEKDAYS_SHORT,
  CLIENT_GROUP_BY,
  CLIENT_PAGE_SIZES,
  CLIENT_TABS,
  countFilterConditions,
  emptyFilterTree,
  isSimpleFilterTree,
  type CareStatus,
  type Client,
  type ClientExportColumn,
  type ClientFilterField,
  type ClientFilterTree,
  type ClientGroupBy,
  type ClientListRow,
  type ClientSort,
  type ClientSortKey,
  type ClientsExport,
  type ClientsFacetsResponse,
  type ClientsOrderQuery,
  type ClientsResponse,
  type ClientTab,
  type ExportScope,
  type RateMatch,
  type TableView,
  type TableViewConfig,
} from '@vitalhis/shared';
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
import { CareStatusBadge } from '@/components/care-status';
import { ClientBulkEditDialog } from '@/components/client-bulk-edit-dialog';
import { ClientDetailsPane } from '@/components/client-panel';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { useOpenClientProfile } from '@/lib/client-profile';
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
  SELECT_COL_WIDTH,
  StatusTabs,
  useTableKeyboard,
  useTablePrefs,
  useTableViews,
  ViewsMenu,
  PhoneSort,
  RowCards,
  type FilterFieldDef,
  type GroupByOption,
  type StatusTabItem,
  type TableColumnDef,
} from '@/components/data-table';
import { ClientAddDialog } from '@/components/client-add-dialog';
import { MissingBadge, MissingCell, ValueCell } from '@/components/missing-info';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { ServiceBadgeList } from '@/components/service-badge';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, PROFILE_BUTTON_IN_ROW } from '@/components/open-profile-button';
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
import type { HelpEntry } from '@/components/help/types';
import { ageToday, formatBirthDate } from '@/components/client-birth-date';
import { GENDER_HELP } from '@/components/gender/help';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { CLIENTS_HELP } from '@/components/clients-help';
import { api, apiBlob } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { useCan } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { openShortcutsDialog } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

type PageSize = (typeof CLIENT_PAGE_SIZES)[number];

const TAB_LABELS: Record<ClientTab, string> = {
  active: 'Active',
  new: 'New',
  on_hold: 'On hold',
  discharged: 'Stopped service',
  archived: 'Archived',
  all: 'All',
};

const GROUP_BY_LABELS: Record<ClientGroupBy, string> = {
  none: 'None',
  careStatus: 'Status',
  priceGroup: 'Price group',
  rateMatch: 'Rate match',
  archived: 'Archived in Clockify',
};

const FIELD_LABELS: Record<ClientFilterField, string> = {
  name: 'Client',
  parentName: 'Parent name',
  parentEmail: 'Parent email',
  careStatus: 'Status',
  service: 'Service',
  priceGroup: 'Price group',
  rateMatch: 'Rate match',
  priceCheck: 'Price check',
  serviceCheck: 'Service check',
  gender: 'Gender',
  missing: 'Missing info',
  dyad: 'Dyad',
  goal: 'Weekly goal',
  standing: 'Recurring sessions',
  startDate: 'Start date',
  dateOfBirth: 'Date of birth',
  availability: 'Client availability',
  sessionDays: 'Session days',
  lastSession: 'Last session',
  nextSession: 'Next session',
};

const RATE_MATCH_LABELS: Record<RateMatch, string> = {
  template: 'Matches template',
  custom: 'Custom rates',
  ambiguous: 'Multiple templates',
  none: 'No comparable rates',
};

/** ⓘ beside the sort button of the column headers that need explaining. */
const COLUMN_HELP: Record<string, HelpEntry> = { parentName: CLIENTS_HELP.parentName, parentEmail: CLIENTS_HELP.parentEmail, careStatus: CLIENTS_HELP.status, priceGroup: CLIENTS_HELP.priceGroup, services: CLIENTS_HELP.servicesTaken, missing: CLIENTS_HELP.missing, dyad: CLIENTS_HELP.dyad, goal: SCHEDULE_HELP.weeklyGoals, standing: SCHEDULE_HELP.standingSessions, gender: GENDER_HELP.gender, dateOfBirth: CLIENTS_HELP.dateOfBirth, age: CLIENTS_HELP.dateOfBirth, startDate: CLIENTS_HELP.startDate, availability: SCHEDULE_HELP.clientAvailability, sessionDays: CLIENTS_HELP.sessionDays };

const ALL_COLUMNS: TableColumnDef[] = [
  { key: 'name', label: 'Client', width: 240, locked: true, sortKey: 'name' },
  { key: 'parentName', label: 'Parent name', width: 176, sortKey: 'parentName' },
  { key: 'parentEmail', label: 'Parent email', width: 232, sortKey: 'parentEmail' },
  { key: 'careStatus', label: 'Status', width: 120, sortKey: 'careStatus' },
  { key: 'missing', label: 'Missing info', width: 248, sortKey: 'missing' },
  { key: 'priceGroup', label: 'Price group', width: 184, sortKey: 'priceGroup' },
  { key: 'services', label: 'Services', width: 280, sortKey: 'services' },
  { key: 'dyad', label: 'Dyad', width: 184 },
  { key: 'goal', label: 'Weekly goal', width: 264, sortKey: 'goal' },
  { key: 'standing', label: 'Recurring sessions', width: 200, sortKey: 'standing' },
  { key: 'lastSession', label: 'Last session', width: 156, sortKey: 'lastSession' },
  { key: 'nextSession', label: 'Next session', width: 156, sortKey: 'nextSession' },
  // Picked under Display.
  { key: 'gender', label: 'Gender', width: 112, sortKey: 'gender', optional: true },
  { key: 'dateOfBirth', label: 'Date of birth', width: 148, sortKey: 'dateOfBirth', optional: true },
  { key: 'age', label: 'Age', width: 112, sortKey: 'age', optional: true },
  { key: 'startDate', label: 'Start date', width: 136, sortKey: 'startDate', optional: true },
  { key: 'availability', label: 'Client availability', width: 208, optional: true },
  { key: 'sessionDays', label: 'Session days', width: 256, optional: true },
];

const GROUP_BY_OPTIONS: GroupByOption<ClientGroupBy>[] = CLIENT_GROUP_BY.map((key) => ({
  key,
  label: GROUP_BY_LABELS[key],
}));

// Without billing.read (e.g. Scheduler) price groups and rate matches aren't shown, filtered or grouped
// by; the server refuses them too.
const PRICING_FIELDS: ReadonlySet<string> = new Set(['priceGroup', 'rateMatch', 'priceCheck']);
const NO_MONEY_GROUP_BYS = CLIENT_GROUP_BY.filter((g) => !PRICING_FIELDS.has(g));
const NO_MONEY_GROUP_BY_OPTIONS = GROUP_BY_OPTIONS.filter((o) => !PRICING_FIELDS.has(o.key));

// The same without schedule.plan (e.g. Accountant) for goals, standing sessions and availability.
const PLAN_FIELDS: ReadonlySet<string> = new Set(CLIENT_PLAN_FIELDS);
const asksPlan = (c: { field: string; values: string[] }) =>
  PLAN_FIELDS.has(c.field) || (c.field === 'missing' && c.values.some((v) => (PLAN_ONLY_MISSING as readonly string[]).includes(v)));

/** The filter tree without conditions this account can't use (from a saved view or a link made by someone with more access). */
function allowedFilter(tree: ClientFilterTree, seesMoney: boolean, canPlan: boolean): ClientFilterTree {
  if (seesMoney && canPlan) return tree;
  const keep = (c: { field: string; values: string[] }) => (seesMoney || !PRICING_FIELDS.has(c.field)) && (canPlan || !asksPlan(c));
  const items = tree.items
    .map((it) => ('conditions' in it ? { ...it, conditions: it.conditions.filter(keep) } : it))
    .filter((it) => ('conditions' in it ? it.conditions.length > 0 : keep(it)));
  return { ...tree, items };
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Map deep links into a filter tree: `/clients?priceGroup=<id | none | review>` from Services, and
 * `/clients?services=review` from notifications, and `/clients?gender=not_set` from Settings.
 */
function filterTreeFromLinkedGroup(linked: string | undefined, services?: string, gender?: string): ClientFilterTree {
  if (gender === 'not_set') return { match: 'all', items: [{ field: 'gender', op: 'is', values: ['not_set'] }] };
  if (services === 'review') return { match: 'all', items: [{ field: 'serviceCheck', op: 'is', values: ['needs_review'] }] };
  if (!linked) return emptyFilterTree<ClientFilterField>();
  if (linked === 'review') {
    return { match: 'all', items: [{ field: 'priceCheck', op: 'is', values: ['needs_review'] }] };
  }
  if (linked === 'none') {
    return { match: 'all', items: [{ field: 'priceGroup', op: 'is', values: [''] }] };
  }
  if (!UUID_RE.test(linked)) return emptyFilterTree<ClientFilterField>();
  return { match: 'all', items: [{ field: 'priceGroup', op: 'is', values: [linked] }] };
}

function groupKeyOfRow(groupBy: ClientGroupBy, row: Client): string | null {
  switch (groupBy) {
    case 'careStatus':
      return row.careStatus;
    case 'priceGroup':
      return row.priceGroup?.name ?? null;
    case 'rateMatch':
      return row.rateMatch;
    case 'archived':
      return row.archived ? 'true' : 'false';
    default:
      return null;
  }
}

const groupId = (key: string | null) => (key === null ? '__null__' : `v:${key}`);

// ─── Cell renderers ───

function SessionCell({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <div className="leading-tight">
      <span className="block whitespace-nowrap">{formatDate(iso)}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{formatRelative(iso)}</span>
    </div>
  );
}

/** The client's first parent or contact, and how many more they have (all of them are in the client pane). */
function ParentNameCell({ client }: { client: ClientListRow }) {
  if (!client.contact) return <span className="text-muted-foreground">None added</span>;
  const more = client.contactCount - 1;
  return (
    <span className="flex items-center gap-1.5 overflow-hidden">
      <span className="truncate" title={client.contact.name}>
        {client.contact.name}
      </span>
      {more > 0 && (
        <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground" title={`${more} more in the client’s details`}>
          +{more}
          <span className="sr-only"> more</span>
        </Badge>
      )}
    </span>
  );
}

function ParentEmailCell({ contact }: { contact: ClientListRow['contact'] }) {
  if (!contact?.email) return <span className="text-muted-foreground">{contact ? 'No email' : '—'}</span>;
  return (
    <span className="block truncate" title={contact.email}>
      {contact.email}
    </span>
  );
}

const GOALS_SHOWN = 2;

/** The first weekly goals, then how many more. */
function GoalsCell({ goals }: { goals: NonNullable<ClientListRow['plan']>['goals'] }) {
  if (!goals.length) return <ValueCell value={null} />;
  const more = goals.length - GOALS_SHOWN;
  return (
    <span className="flex items-center gap-1.5 overflow-hidden" title={goals.map(goalShort).join(', ')}>
      <span className="truncate">{goals.slice(0, GOALS_SHOWN).map(goalShort).join(', ')}</span>
      {more > 0 && (
        <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground">
          +{more}
          <span className="sr-only"> more</span>
        </Badge>
      )}
    </span>
  );
}

function ServicesCell({ services }: { services: Client['services'] }) {
  return <ServiceBadgeList services={services} />;
}

/** The client's price group; a warning when their Clockify rates point to another. */
function PriceGroupCell({ client }: { client: Client }) {
  const g = client.priceGroup;
  const other = client.suggestedPriceGroup && client.suggestedPriceGroup.id !== g?.id ? client.suggestedPriceGroup : null;
  return (
    <span className="flex items-center gap-1.5 overflow-hidden">
      {g ? (
        <Badge variant={g.kind === 'custom' ? 'outline' : 'secondary'} className="max-w-36 font-normal">
          <span className="truncate">{g.name}</span>
        </Badge>
      ) : (
        <span className="truncate text-muted-foreground">Not assigned</span>
      )}
      {g && other && (
        <Tooltip>
          <TooltipTrigger asChild>
            <AlertTriangle className="size-4 shrink-0 text-warning" aria-label={`Clockify rates match ${other.name}`} />
          </TooltipTrigger>
          <TooltipContent>Clockify rates match {other.name}</TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

function StatusGroupBadge({ archived }: { archived: boolean }) {
  return archived ? (
    <Badge variant="outline" className="font-normal text-muted-foreground">
      Archived
    </Badge>
  ) : (
    <Badge variant="outline" className="border-transparent bg-primary/10 font-normal text-primary">
      Active
    </Badge>
  );
}

// ─── Footer pagination ───

function Pagination(props: {
  page: number;
  pageSize: PageSize;
  total: number;
  onPage: (p: number) => void;
  onPageSize: (s: PageSize) => void;
  className?: string;
}) {
  const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
  const first = props.total === 0 ? 0 : (props.page - 1) * props.pageSize + 1;
  const last = Math.min(props.page * props.pageSize, props.total);
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-card px-4 py-2 text-xs', props.className)}>
      <p className="mr-auto text-muted-foreground tabular-nums" aria-live="polite">
        <span className="font-medium text-foreground">
          {first.toLocaleString()}–{last.toLocaleString()}
        </span>{' '}
        of {props.total.toLocaleString()} {props.total === 1 ? 'client' : 'clients'}
      </p>
      <div className="flex items-center gap-2">
        <Label htmlFor="clients-page-size" className="text-xs font-normal text-muted-foreground">
          Rows per page:
        </Label>
        <Select value={String(props.pageSize)} onValueChange={(v) => props.onPageSize(Number(v) as PageSize)}>
          <SelectTrigger id="clients-page-size" size="sm" className="h-7 w-18 text-xs">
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
      <div className="flex items-center gap-1.5">
        <Label htmlFor="clients-page" className="sr-only">
          Page
        </Label>
        <Select value={String(props.page)} onValueChange={(v) => props.onPage(Number(v))}>
          <SelectTrigger id="clients-page" size="sm" className="h-7 w-16 text-xs">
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
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => props.onPage(props.page - 1)}
          disabled={props.page <= 1}
          aria-label="Previous page"
          title="Previous page (Alt+←)"
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => props.onPage(props.page + 1)}
          disabled={props.page >= pages}
          aria-label="Next page"
          title="Next page (Alt+→)"
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}

// ─── Page ───

export function ClientsPage() {
  const allowed = useCan('clients.read');
  const canEdit = useCan('clients.edit');
  const phone = usePhone();
  const [layout, setLayout] = useProfileLayout('vitalhis.clients.layout');
  const canExport = useCan('data.export');
  const canAdd = useCan('billing.edit') && canEdit;
  const seesMoney = useCan('billing.read');
  const canPlan = useCan('schedule.plan');
  const allColumns = useMemo(() => ALL_COLUMNS.filter((c) => (seesMoney || !PRICING_FIELDS.has(c.key)) && (canPlan || !PLAN_FIELDS.has(c.key))), [seesMoney, canPlan]);
  const linkedSearch = useSearch({ strict: false }) as { priceGroup?: string; services?: string; gender?: string };
  const linkedGroup = linkedSearch.priceGroup;
  const linkedServices = linkedSearch.services;
  const linkedGender = linkedSearch.gender;

  const [tab, setTab] = useState<ClientTab>(linkedGroup || linkedServices === 'review' || linkedGender ? 'all' : 'active');
  const [rawFilterTree, setFilterTree] = useState<ClientFilterTree>(() => filterTreeFromLinkedGroup(linkedGroup, linkedServices, linkedGender));
  const filterTree = useMemo(() => allowedFilter(rawFilterTree, seesMoney, canPlan), [rawFilterTree, seesMoney, canPlan]);
  const [rawSort, setSort] = useState<ClientSort | undefined>(undefined);
  const sort = rawSort && PLAN_FIELDS.has(rawSort.key) && !canPlan ? undefined : rawSort;
  const [searchInput, setSearchInput] = useState('');
  const search = useDebounced(searchInput.trim(), 300);
  const [pageSize, setPageSize] = useState<PageSize>(100);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const openClientProfile = useOpenClientProfile();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const handleLayoutChange = (next: ProfileLayout) => {
    setLayout(next);
    if (next === 'cards') {
      setOpenId(null);
      setBulkOpen(false);
    }
  };

  // Popover/sheet controlled open states (for keyboard shortcuts F / Shift+F / G / V)
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuField, setFilterMenuField] = useState<ClientFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);

  // Debounced draft filter for the Advanced sheet's "Show N clients" preview count.
  const [draftFilter, setDraftFilter] = useState<ClientFilterTree>(emptyFilterTree<ClientFilterField>());
  const debouncedDraft = useDebounced(draftFilter, 250);

  const tableCardRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Sync URL deep link (?priceGroup=) whenever it changes.
  const linkKey = `${linkedGroup ?? ''}|${linkedServices ?? ''}|${linkedGender ?? ''}`;
  const prevLinkedRef = useRef(linkKey);
  useEffect(() => {
    if (prevLinkedRef.current !== linkKey) {
      prevLinkedRef.current = linkKey;
      setFilterTree(filterTreeFromLinkedGroup(linkedGroup, linkedServices, linkedGender));
      setTab(linkedGroup || linkedServices === 'review' || linkedGender ? 'all' : 'active');
      setActiveViewId(null);
    }
  }, [linkKey, linkedGroup, linkedServices, linkedGender]);

  const prefs = useTablePrefs<ClientGroupBy>({
    tableKey: 'clients',
    allColumns,
    validGroupBys: seesMoney ? CLIENT_GROUP_BY : NO_MONEY_GROUP_BYS,
  });

  // Saved views (server-side). Apply the user's default view once on load unless a deep link was passed.
  const viewsQuery = useTableViews('clients', allowed);
  const savedViews = viewsQuery.data?.views ?? [];
  const defaultAppliedRef = useRef(false);

  const applyView = useCallback(
    (v: TableView) => {
      const c = v.config;
      if (c.tab && (CLIENT_TABS as readonly string[]).includes(c.tab)) {
        setTab(c.tab as ClientTab);
      } else {
        setTab('active');
      }
      setFilterTree((c.filter as ClientFilterTree | undefined) ?? emptyFilterTree<ClientFilterField>());
      setSort(c.sort ? (c.sort as ClientSort) : undefined);
      prefs.applyViewDisplayPrefs(c);
      setActiveViewId(v.id);
    },
    [prefs],
  );

  useEffect(() => {
    if (defaultAppliedRef.current || !viewsQuery.isSuccess) return;
    defaultAppliedRef.current = true;
    if (linkedGroup) return;
    const def = viewsQuery.data.views.find((v) => v.isDefault);
    if (def) applyView(def);
  }, [viewsQuery.isSuccess, viewsQuery.data, applyView, linkedGroup]);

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

  // Facets for Filter dropdown & Advanced sheet (no client names; counts scoped to active tab).
  const facets = useQuery({
    queryKey: ['clients', 'facets', tab],
    queryFn: () => api<ClientsFacetsResponse>('/clients/facets', { method: 'POST', body: { tab } }),
    enabled: allowed,
    staleTime: 60_000,
  });

  const filterFields = useMemo<FilterFieldDef<ClientFilterField>[]>(() => {
    const mapFacet = (list: ClientsFacetsResponse['service'] | undefined) =>
      (list ?? []).map((o) => ({
        value: o.value ?? '',
        label: o.label,
        count: o.count,
      }));

    const fields = [
      { key: 'name', label: 'Client', kind: 'text', icon: UserRound },
      { key: 'parentName', label: 'Parent name', kind: 'text', icon: Contact },
      { key: 'parentEmail', label: 'Parent email', kind: 'text', icon: Mail },
      {
        key: 'careStatus',
        label: 'Status',
        kind: 'enum',
        icon: CircleDot,
        ops: ['is', 'is_not'],
        options: facets.data
          ? mapFacet(facets.data.careStatus)
          : Object.entries(CARE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'service',
        label: 'Service',
        kind: 'enum',
        icon: Stethoscope,
        ops: ['is', 'is_not', 'is_empty', 'is_not_empty'],
        options: mapFacet(facets.data?.service),
      },
      {
        key: 'priceGroup',
        label: 'Price group',
        kind: 'enum',
        icon: Layers,
        ops: ['is', 'is_not', 'is_empty', 'is_not_empty'],
        options: mapFacet(facets.data?.priceGroup),
      },
      {
        key: 'rateMatch',
        label: 'Rate match',
        kind: 'enum',
        icon: Scale,
        ops: ['is', 'is_not'],
        options: mapFacet(facets.data?.rateMatch),
      },
      {
        key: 'priceCheck',
        label: 'Price check',
        kind: 'enum',
        icon: AlertTriangle,
        ops: ['is', 'is_not'],
        options:
          facets.data?.priceCheck.map((o) => ({ value: o.value ?? '', label: o.label, count: o.count })) ?? [
            { value: 'needs_review', label: 'Needs review' },
          ],
      },
      {
        key: 'serviceCheck',
        label: 'Service check',
        kind: 'enum',
        icon: Stethoscope,
        ops: ['is', 'is_not'],
        options:
          facets.data?.serviceCheck.map((o) => ({ value: o.value ?? '', label: o.label, count: o.count })) ?? [
            { value: 'needs_review', label: 'Needs review' },
          ],
      },
      {
        key: 'gender',
        label: 'Gender',
        kind: 'enum',
        icon: UserRound,
        ops: ['is', 'is_not'],
        options: mapFacet(facets.data?.gender),
      },
      {
        key: 'missing',
        label: 'Missing info',
        kind: 'enum',
        icon: CircleAlert,
        ops: ['is', 'is_not', 'is_empty', 'is_not_empty'],
        options: mapFacet(facets.data?.missing),
      },
      { key: 'dyad', label: 'Dyad', kind: 'enum', icon: UsersRound, ops: ['is', 'is_not'], options: mapFacet(facets.data?.dyad) },
      { key: 'goal', label: 'Weekly goal', kind: 'enum', icon: Target, ops: ['is'], options: mapFacet(facets.data?.goal) },
      { key: 'standing', label: 'Recurring sessions', kind: 'enum', icon: Repeat, ops: ['is'], options: mapFacet(facets.data?.standing) },
      { key: 'startDate', label: 'Start date', kind: 'date', icon: CalendarCheck },
      { key: 'dateOfBirth', label: 'Date of birth', kind: 'date', icon: Cake },
      { key: 'availability', label: 'Client availability', kind: 'enum', icon: UserRoundCheck, ops: ['is'], options: mapFacet(facets.data?.availability) },
      { key: 'sessionDays', label: 'Session days', kind: 'enum', icon: CalendarDays, ops: ['is', 'is_not'], options: mapFacet(facets.data?.sessionDays) },
      { key: 'lastSession', label: 'Last session', kind: 'date', icon: History },
      { key: 'nextSession', label: 'Next session', kind: 'date', icon: CalendarClock },
    ] satisfies FilterFieldDef<ClientFilterField>[];
    return fields.filter((f) => (seesMoney || !PRICING_FIELDS.has(f.key)) && (canPlan || !PLAN_FIELDS.has(f.key)));
  }, [facets.data, seesMoney, canPlan]);

  const hasFilter = countFilterConditions(filterTree) > 0;
  const filterKey = JSON.stringify([search, tab, hasFilter ? filterTree : null, prefs.groupBy, sort ?? null, pageSize]);

  useEffect(() => setPage(1), [filterKey]);

  const query = useQuery({
    queryKey: ['clients', 'list', filterKey, page],
    enabled: allowed,
    queryFn: () =>
      api<ClientsResponse>('/clients/query', {
        method: 'POST',
        body: {
          ...(search ? { search } : {}),
          tab,
          ...(hasFilter ? { filter: filterTree } : {}),
          groupBy: prefs.groupBy,
          ...(sort ? { sort } : {}),
          page,
          pageSize,
        },
      }),
    placeholderData: keepPreviousData,
  });

  /** The list on screen, for Previous / Next on a profile opened from it. */
  const profileList: ClientsOrderQuery = {
    ...(search ? { search } : {}),
    tab,
    ...(hasFilter ? { filter: filterTree } : {}),
    groupBy: prefs.groupBy,
    ...(sort ? { sort } : {}),
  };
  const openProfile = (id: string) => openClientProfile(id, undefined, profileList);

  // Live debounced preview count while the Advanced filter sheet is open.
  const draftHasFilter = countFilterConditions(debouncedDraft) > 0;
  const previewQuery = useQuery({
    queryKey: ['clients', 'preview', search, tab, draftHasFilter ? debouncedDraft : null],
    enabled: allowed && advancedOpen,
    queryFn: () =>
      api<ClientsResponse>('/clients/query', {
        method: 'POST',
        body: {
          ...(search ? { search } : {}),
          tab,
          ...(draftHasFilter ? { filter: debouncedDraft } : {}),
          page: 1,
          pageSize: 100,
        },
      }),
    placeholderData: keepPreviousData,
  });

  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > 1 && (page - 1) * pageSize >= total) {
      setPage(Math.max(1, Math.ceil(total / pageSize)));
    }
  }, [query.data, query.isPlaceholderData, page, total, pageSize]);

  useEffect(() => {
    const el = tableCardRef.current?.querySelector<HTMLElement>('[data-slot=table-container]') ?? null;
    scrollContainerRef.current = el;
    el?.scrollTo({ top: 0 });
  }, [page, filterKey, query.isPending]);

  const rows = query.data?.clients ?? [];
  const tabCounts = query.data?.tabCounts;

  // Build rendered groups on this page, enriched with server-side whole-set group totals.
  // Never group placeholder rows (show flat while new results load).
  const renderedGroups = useMemo(() => {
    if (prefs.groupBy === 'none' || query.isPlaceholderData) return null;
    const totalsByKey = new Map<string, number>();
    for (const g of query.data?.groups ?? []) {
      totalsByKey.set(groupId(g.key), g.count);
    }
    const groups: { id: string; key: string | null; rows: ClientListRow[]; count: number }[] = [];
    for (const row of rows) {
      const k = groupKeyOfRow(prefs.groupBy, row);
      const gid = groupId(k);
      const last = groups[groups.length - 1];
      if (last && last.id === gid) {
        last.rows.push(row);
      } else {
        groups.push({
          id: gid,
          key: k,
          rows: [row],
          count: totalsByKey.get(gid) ?? 1,
        });
      }
    }
    for (const g of groups) {
      if (!totalsByKey.has(g.id)) g.count = g.rows.length;
    }
    return groups;
  }, [prefs.groupBy, rows, query.data?.groups, query.isPlaceholderData]);

  const navigableRows = useMemo(() => {
    if (!renderedGroups) return rows;
    return renderedGroups.flatMap((g) => (prefs.collapsedGroups.has(g.id) ? [] : g.rows));
  }, [renderedGroups, rows, prefs.collapsedGroups]);

  const densityMetrics = DENSITY_METRICS[prefs.density];
  const frozen = useMemo(
    () => computeFrozenLayout(prefs.visibleColumns, prefs.pinned, canEdit),
    [prefs.visibleColumns, prefs.pinned, canEdit],
  );

  // Selection only keeps rows still shown (this page, this filter).
  const picked = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const allPicked = rows.length > 0 && picked.length === rows.length;

  const exportColumns = useMemo(
    () =>
      frozen.ordered.filter(
        (c): c is TableColumnDef & { key: ClientExportColumn } =>
          (CLIENT_EXPORT_COLUMNS as readonly string[]).includes(c.key) && (seesMoney || c.key !== 'priceGroup'),
      ),
    [frozen.ordered, seesMoney],
  );

  const exportScopes = useMemo<ExportScopeOption[]>(() => {
    const opts: ExportScopeOption[] = [];
    if (canEdit && layout === 'list') {
      opts.push({ id: 'selected', label: 'Selected rows', count: picked.length });
    }
    opts.push(
      { id: 'page', label: 'This page', count: rows.length },
      { id: 'all', label: 'All rows in this view', count: total },
    );
    return opts;
  }, [canEdit, layout, picked.length, rows.length, total]);

  const handleExport = useCallback(
    (scope: ExportScope) => {
      const columns = exportColumns.map((c) => c.key);
      const body: ClientsExport =
        scope === 'all'
          ? {
              scope: 'all',
              columns,
              query: {
                ...(search ? { search } : {}),
                tab,
                ...(hasFilter ? { filter: filterTree } : {}),
                groupBy: prefs.groupBy,
                ...(sort ? { sort } : {}),
              },
            }
          : {
              scope,
              columns,
              ids: (scope === 'selected' ? picked : rows).map((r) => r.id),
            };
      return apiBlob('/clients/export', body);
    },
    [exportColumns, search, tab, hasFilter, filterTree, prefs.groupBy, sort, picked, rows],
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
      const idx = CLIENT_TABS.indexOf(cur);
      const next = (idx + dir + CLIENT_TABS.length) % CLIENT_TABS.length;
      return CLIENT_TABS[next]!;
    });
    setActiveViewId(null);
  }, []);

  const { focusedId, setFocusIndex } = useTableKeyboard({
    rows: navigableRows,
    enabled: layout === 'list' && allowed && !query.isPending,
    headerHeight: densityMetrics.headerHeight,
    scrollContainerRef,
    searchInputRef,
    resetDeps: [page, filterKey, prefs.groupBy],
    canSelect: canEdit,
    selected,
    onToggleSelect: toggleSelectOne,
    onToggleSelectAll: toggleSelectAll,
    onClearSelection: () => {
      if (openId) setOpenId(null);
      setSelected(new Set());
    },
    onEditSelected: canEdit ? () => picked.length > 0 && setBulkOpen(true) : undefined,
    onOpenRow: (row) => setOpenId(row.id),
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

  const hasAnyFilter = !!search || hasFilter || tab !== 'active';
  const clearAllFilters = () => {
    setSearchInput('');
    setFilterTree(emptyFilterTree<ClientFilterField>());
    setTab('active');
    setActiveViewId(null);
  };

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

  const toggleSort = (key: ClientSortKey) => {
    setActiveViewId(null);
    const defaultDir = key === 'lastSession' || key === 'missing' ? 'desc' : 'asc';
    const otherDir = defaultDir === 'desc' ? 'asc' : 'desc';
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: defaultDir };
      if (cur.dir === defaultDir) return { key, dir: otherDir };
      return undefined;
    });
  };

  const tabItems: StatusTabItem<ClientTab>[] = CLIENT_TABS.map((id) => ({
    id,
    label: TAB_LABELS[id],
    count: tabCounts?.[id],
  }));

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

  const renderCellContent = (colKey: string, c: ClientListRow) => {
    switch (colKey) {
      case 'name':
        return (
          <span className="flex items-center gap-2 overflow-hidden">
            <span className="truncate font-medium" title={c.name}>
              {c.name}
            </span>
            <OpenClientProfile clientId={c.id} name={c.name} list={profileList} className={PROFILE_BUTTON_IN_ROW} />
            {c.archived && (
              <Badge variant="outline" className="shrink-0 font-normal text-muted-foreground">
                Archived
              </Badge>
            )}
          </span>
        );
      case 'parentName':
        return <ParentNameCell client={c} />;
      case 'parentEmail':
        return <ParentEmailCell contact={c.contact} />;
      case 'careStatus':
        return <CareStatusBadge status={c.careStatus} />;
      case 'priceGroup':
        return <PriceGroupCell client={c} />;
      case 'services':
        return <ServicesCell services={c.services} />;
      case 'lastSession':
        return <SessionCell iso={c.lastSessionAt} empty="None yet" />;
      case 'nextSession':
        return <SessionCell iso={c.nextSessionAt} empty="None booked" />;
      case 'missing':
        return <MissingCell needed={needsClientInfo(c)} labels={c.missing.map((k) => CLIENT_MISSING_LABELS[k])} />;
      case 'dyad':
        return <ValueCell value={c.dyad && DYAD_LABELS[c.dyad]} />;
      case 'goal':
        return <GoalsCell goals={c.plan?.goals ?? []} />;
      case 'standing':
        return <ValueCell value={c.plan?.standing ? `${c.plan.standing} a week` : null} />;
      case 'gender':
        return <ValueCell value={c.gender && GENDER_LABELS[c.gender]} />;
      case 'dateOfBirth':
        return <ValueCell value={c.dateOfBirth && formatBirthDate(c.dateOfBirth)} />;
      case 'age':
        return <ValueCell value={ageToday(c.dateOfBirth)} />;
      case 'startDate':
        return <ValueCell value={c.startDate && formatDate(`${c.startDate}T12:00:00`)} />;
      case 'availability':
        return <ValueCell value={c.plan?.availability.map((d) => WEEKDAYS_SHORT[d - 1]).join(', ')} />;
      case 'sessionDays':
        return <ValueCell value={c.sessionDays && SESSION_DAYS_LABELS[c.sessionDays]} />;
      default:
        return null;
    }
  };

  const renderDataRow = (c: ClientListRow) => {
    const isOpen = c.id === openId;
    const isSelected = selected.has(c.id);
    const isFocused = c.id === focusedId;
    // Sticky cells paint over the row's border, so they draw their own.
    const stickyBg = cn(isOpen || isSelected ? 'bg-accent' : 'bg-card group-hover/row:bg-muted', 'shadow-[inset_0_-1px_0_var(--border)]');

    return (
      <TableRow
        key={c.id}
        role="row"
        tabIndex={0}
        data-row-id={c.id}
        aria-selected={isOpen || isSelected}
        aria-label={`Open ${c.name}`}
        data-state={isOpen || isSelected ? 'selected' : undefined}
        style={{ height: densityMetrics.rowHeight }}
        className={cn(
          'group/row cursor-pointer transition-colors duration-(--dur-instant) focus-visible:outline-none',
          (isOpen || isSelected) && 'bg-accent hover:bg-accent',
          isFocused && 'ring-2 ring-inset ring-primary bg-primary/[0.06] dark:bg-primary/[0.12]',
        )}
        onClick={() => {
          const idx = navigableRows.findIndex((r) => r.id === c.id);
          if (idx >= 0) setFocusIndex(idx);
          setOpenId(c.id);
        }}
        onDoubleClick={() => openProfile(c.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpenId(c.id);
          }
        }}
      >
        {canEdit && (
          <TableCell
            style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
            className={cn('z-10 cursor-default px-2.5 py-0', stickyBg)}
            onClick={(e) => {
              e.stopPropagation();
              pickRange(c.id, e.shiftKey);
            }}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}
          >
            <Checkbox checked={isSelected} aria-label={`Select ${c.name}`} />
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
              {renderCellContent(col.key, c)}
            </TableCell>
          );
        })}
      </TableRow>
    );
  };

  const groupHeading = (key: string | null): string => {
    switch (prefs.groupBy) {
      case 'careStatus':
        return CARE_STATUS_LABELS[key as CareStatus] ?? key ?? 'Not set';
      case 'priceGroup':
        return key ?? 'Not assigned';
      case 'rateMatch':
        return RATE_MATCH_LABELS[key as RateMatch] ?? key ?? 'Not set';
      case 'archived':
        return key === 'true' ? 'Archived' : 'Active';
      default:
        return key ?? 'Not set';
    }
  };

  const toClientCard = (c: ClientListRow): ProfileCardItem => {
    const servicesText = c.services.map((s) => s.name).join(', ');
    const secondaryParts = [servicesText, seesMoney && c.priceGroup ? c.priceGroup.name : null].filter(Boolean);
    return {
      id: c.id,
      name: c.name,
      status: (
        <>
          <CareStatusBadge status={c.careStatus} />
          {c.archived && (
            <Badge variant="outline" className="font-normal text-muted-foreground">
              Archived
            </Badge>
          )}
          <MissingBadge labels={c.missing.map((k) => CLIENT_MISSING_LABELS[k])} />
        </>
      ),
      secondary: secondaryParts.join(' · ') || 'No services',
      secondaryMuted: secondaryParts.length === 0,
      footerLeft: {
        label: 'Next session',
        value: c.nextSessionAt ? formatCardDate(c.nextSessionAt) : 'None booked',
        muted: !c.nextSessionAt,
        title: c.nextSessionAt ? `${formatDate(c.nextSessionAt)} · ${formatRelative(c.nextSessionAt)}` : undefined,
      },
      footerRight: {
        label: 'Last session',
        value: c.lastSessionAt ? formatCardDate(c.lastSessionAt) : 'None yet',
        muted: !c.lastSessionAt,
        title: c.lastSessionAt ? `${formatDate(c.lastSessionAt)} · ${formatRelative(c.lastSessionAt)}` : undefined,
      },
      onOpen: () => openProfile(c.id),
      newTab: <OpenClientProfile clientId={c.id} name={c.name} list={profileList} />,
    };
  };

  const totalColSpan = frozen.ordered.length + (canEdit ? 1 : 0);

  return (
    <>
      <PageHeader
        help={CLIENTS_HELP.clients}
        title="Clients"
        description="Everyone the clinic sees. Names follow Clockify; services taken are kept here for scheduling."
        actions={
          canAdd ? (
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus aria-hidden="true" />
              Add client
            </Button>
          ) : undefined
        }
      />

      {addOpen && <ClientAddDialog onClose={() => setAddOpen(false)} onAdded={(id) => openClientProfile(id)} />}

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        {/* Primary table toolbar: tabs -> search -> Filter -> Advanced | results -> ? -> Group by -> Collapse/Expand -> Display -> Views */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex max-w-full min-w-0 items-center gap-1 md:contents">
          <StatusTabs
            items={tabItems}
            value={tab}
            onChange={(next) => {
              setTab(next);
              setActiveViewId(null);
            }}
          />
          <HelpTarget help={CLIENTS_HELP.tabs} label="the tabs">
            {null}
          </HelpTarget>
          </div>

          <div className="flex w-full items-center gap-1 md:contents">
          <div className="relative min-w-0 flex-1 md:w-52 md:flex-none">
            <Label htmlFor="clients-search" className="sr-only">
              Search clients
            </Label>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={searchInputRef}
              id="clients-search"
              type="search"
              placeholder="Name, parent or email… (/)"
              className="h-8 pl-8 text-xs"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.blur();
              }}
              autoComplete="off"
            />
          </div>
          <HelpTarget help={CLIENTS_HELP.search} label="Search">
            {null}
          </HelpTarget>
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
            previewCount={previewQuery.data?.total ?? null}
            previewLoading={previewQuery.isFetching}
            resultNoun="clients"
            triggerBadgeCount={advancedBadgeCount}
          />

          <div className="contents flex-wrap items-center gap-2 md:ml-auto md:flex">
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
            <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap" aria-live="polite">
              {query.data ? `${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}` : <Skeleton className="inline-block h-3.5 w-16 align-middle" />}
            </span>

            {layout === 'list' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1 px-2 text-xs text-muted-foreground max-md:hidden"
                onClick={openShortcutsDialog}
                title="Keyboard shortcuts (?)"
                aria-label="Keyboard shortcuts"
              >
                <CommandIcon className="size-3.5" aria-hidden="true" />
                <span className="font-mono font-semibold">?</span>
              </Button>
            )}

            <GroupByMenu
              options={seesMoney ? GROUP_BY_OPTIONS : NO_MONEY_GROUP_BY_OPTIONS}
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
                onClick={() =>
                  allGroupsCollapsed
                    ? prefs.expandAllGroups()
                    : prefs.collapseAllGroups(renderedGroups.map((g) => g.id))
                }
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

            <span className="inline-flex items-center">
              <LayoutToggle value={layout} onChange={handleLayoutChange} />
              <HelpTarget help={CLIENTS_HELP.layoutView} label="Cards or List view">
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
              table="clients"
              views={savedViews}
              activeViewId={activeViewId}
              onApply={applyView}
              buildConfig={buildCurrentViewConfig}
              fieldLabels={FIELD_LABELS}
              groupByLabels={GROUP_BY_LABELS}
              tabLabels={TAB_LABELS}
              defaultTab="active"
              defaultColumnCount={prefs.defaultColumns.length}
              fallbackLabel="Active clients"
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
                  disabled={query.isPending || query.isPlaceholderData || query.isError || total === 0 || rows.length === 0}
                  onClick={() => setExportOpen(true)}
                >
                  <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Export</span>
                </Button>
                <HelpTarget help={CLIENTS_HELP.export} label="Export">
                  {null}
                </HelpTarget>
              </span>
            )}
          </div>
          </PhoneMore>
        </div>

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
        {layout === 'list' && canEdit && picked.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-primary/[0.05] px-3 py-1.5" role="toolbar" aria-label="Selected clients">
            <span className="text-xs font-medium tabular-nums" aria-live="polite">
              {picked.length.toLocaleString()} selected
            </span>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
            <div className="ml-auto flex items-center gap-2">
              <Button size="sm" className="h-7 text-xs" onClick={() => setBulkOpen(true)} title="Edit selected (E)">
                <Pencil className="size-3.5" aria-hidden="true" /> Edit {picked.length === 1 ? 'client' : 'clients'}
              </Button>
            </div>
          </div>
        )}

        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : !query.isPending && total === 0 ? (
          hasAnyFilter || (tabCounts && tabCounts.all > 0) ? (
            <EmptyState
              icon={<UsersRound />}
              title="No clients found"
              action={
                hasAnyFilter ? (
                  <Button variant="outline" size="sm" onClick={clearAllFilters}>
                    <X aria-hidden="true" /> Clear filters
                  </Button>
                ) : undefined
              }
            >
              Nothing matches these filters.
            </EmptyState>
          ) : (
            <EmptyState icon={<UsersRound />} title="No clients yet">
              {canAdd ? 'Click Add client to add the first one. Projects already in Clockify appear here after the next sync.' : 'Clients appear here once someone adds them, or after the next Clockify sync.'}
            </EmptyState>
          )
        ) : layout === 'cards' ? (
          <div className="space-y-3">
            {query.isPending ? (
              <ProfileCardGridSkeleton count={12} label="Loading clients" />
            ) : (
              <ProfileCardGrid
                label="Clients"
                items={rows.map(toClientCard)}
                dimmed={query.isPlaceholderData}
                groups={renderedGroups?.map((g) => {
                  const badgeGroup = (prefs.groupBy === 'archived' || prefs.groupBy === 'careStatus') && g.key !== null;
                  const groupSwatch = !badgeGroup ? undefined : prefs.groupBy === 'archived' ? (
                    <StatusGroupBadge archived={g.key === 'true'} />
                  ) : (
                    <CareStatusBadge status={g.key as CareStatus} />
                  );
                  return {
                    id: g.id,
                    label: groupHeading(g.key),
                    swatch: groupSwatch,
                    count: g.count,
                    collapsed: prefs.collapsedGroups.has(g.id),
                    onToggle: () => prefs.toggleGroupCollapsed(g.id),
                    items: g.rows.map(toClientCard),
                  };
                })}
              />
            )}
            {query.data && (
              <div className="overflow-hidden rounded-xl border bg-card">
                <Pagination page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} className="border-t-0" />
              </div>
            )}
          </div>
        ) : (
          /* contain:size pins the table card to remaining viewport height so only the rows scroll. On a phone the page scrolls. */
          <div className="flex min-h-80 flex-1 gap-3 md:[contain:size]">
            <Card ref={tableCardRef} className="flex min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0 max-md:self-start">
              {phone ? (
                <RowCards
                  label="Clients"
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
                  columns={frozen.ordered}
                  titleKey="name"
                  badgeKey="careStatus"
                  wideKeys={['parentEmail', 'services']}
                  renderCell={renderCellContent}
                  rowId={(c) => c.id}
                  rowLabel={(c) => c.name}
                  openId={openId}
                  onOpen={(c) => setOpenId(c.id)}
                  selected={selected}
                  onToggleSelect={canEdit ? (c) => toggleSelectOne(c.id) : undefined}
                  selectAll={canEdit ? { state: allPicked ? true : picked.length ? 'indeterminate' : false, onToggle: toggleSelectAll } : undefined}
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
                    {canEdit && (
                      <TableHead
                        style={{ width: SELECT_COL_WIDTH, minWidth: SELECT_COL_WIDTH, maxWidth: SELECT_COL_WIDTH, position: 'sticky', left: 0 }}
                        className="z-30 h-auto bg-muted px-2.5 py-0"
                      >
                        <Checkbox
                          aria-label="Select all clients shown"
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
                            'h-auto px-3 py-0 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase',
                            col.align === 'end' && 'text-right',
                            st.className,
                          )}
                        >
                          {col.sortKey ? (
                            <SortHeader
                              label={col.label}
                              dir={isSorted ? sort.dir : null}
                              onToggle={() => toggleSort(col.sortKey as ClientSortKey)}
                              help={COLUMN_HELP[col.key]}
                              align={col.align}
                            />
                          ) : (
                            <span className="block truncate">{COLUMN_HELP[col.key] ? <HelpTarget help={COLUMN_HELP[col.key]!}>{col.label}</HelpTarget> : col.label}</span>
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
                        {canEdit && <TableCell className="px-2.5 py-0" />}
                        {frozen.ordered.map((col) => (
                          <TableCell key={col.key} className="px-3 py-0">
                            <Skeleton className="h-4 w-full max-w-36" />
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
                      const badgeGroup = (prefs.groupBy === 'archived' || prefs.groupBy === 'careStatus') && g.key !== null;
                      const groupSwatch = !badgeGroup ? undefined : prefs.groupBy === 'archived' ? (
                        <StatusGroupBadge archived={g.key === 'true'} />
                      ) : (
                        <CareStatusBadge status={g.key as CareStatus} />
                      );

                      return (
                        <Fragment key={g.id}>
                          <GroupHeaderRow
                            colSpan={totalColSpan}
                            groupKey={g.key}
                            label={groupLabel}
                            hideLabel={badgeGroup}
                            swatch={groupSwatch}
                            count={g.count}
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

              {query.data && (
                <Pagination page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={setPageSize} />
              )}
            </Card>

            {openId && <ClientDetailsPane key={openId} id={openId} list={profileList} onClose={() => setOpenId(null)} onOpenProfile={() => openProfile(openId)} />}
            <ClientBulkEditDialog
              key={bulkOpen ? 'open' : 'closed'}
              ids={picked.map((p) => p.id)}
              open={bulkOpen}
              onClose={(done) => {
                setBulkOpen(false);
                if (done) setSelected(new Set());
              }}
            />
          </div>
        )}
      </div>

      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export clients"
          subtitle={savedViews.find((v) => v.id === activeViewId)?.name ?? `${TAB_LABELS[tab]} clients`}
          noun={['client', 'clients']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="clients"
          onExport={handleExport}
        />
      )}
    </>
  );
}
