import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  Activity,
  AlertTriangle,
  Calendar,
  Command as CommandIcon,
  DollarSign,
  Download,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Search,
  Shapes,
  Stethoscope,
  Tag,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  countFilterConditions,
  emptyFilterTree,
  isSimpleFilterTree,
  SERVICE_EXPORT_COLUMNS,
  type AssignSuggestedResult,
  type CatalogService,
  type Discipline,
  type ExportScope,
  type FilterTree,
  type ServiceBulkResult,
  type ServiceExportColumn,
  type ServiceKind,
  type ServicesCatalog,
  type ServicesExport,
  type ServiceUpdateResult,
  type TableView,
  type TableViewConfig,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AdvancedFilterSheet,
  computeFrozenLayout,
  DENSITY_METRICS,
  DisplayMenu,
  evaluateFilterTree,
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
  type EvalFieldMap,
  type FilterFieldDef,
  type GroupByOption,
  type StatusTabItem,
  type TableColumnDef,
} from '@/components/data-table';
import { DetailRow } from '@/components/appointment-panel';
import { PhoneMore } from '@/components/phone-more';
import { DisciplinesDialog } from '@/components/disciplines-dialog';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { NotesSection } from '@/components/notes/notes-section';
import { SidePane } from '@/components/side-pane';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api, apiBlob } from '@/lib/api';
import { Money } from '@/lib/amounts';
import { useCan } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { openShortcutsDialog } from '@/lib/shortcuts';
import { format, parseISO } from 'date-fns';
import { HelpTarget } from '@/components/help/help-target';
import { SERVICES_HELP } from '@/components/services-help';
import { cn } from '@/lib/utils';

const SERVICE_TABS = ['all', 'client', 'internal', 'inactive'] as const;
type ServiceTab = (typeof SERVICE_TABS)[number];

const SERVICE_GROUP_BY = ['none', 'discipline', 'type', 'status'] as const;
type ServiceGroupBy = (typeof SERVICE_GROUP_BY)[number];

type ServiceFilterField = 'name' | 'discipline' | 'type' | 'status' | 'sessionsLastWeek' | 'clientCount' | `rate:${string}`;
type ServiceFilterTree = FilterTree<ServiceFilterField>;
type ServiceSort = { key: string; dir: 'asc' | 'desc' };

const TAB_LABELS: Record<ServiceTab, string> = {
  all: 'All',
  client: 'Client services',
  internal: 'Internal',
  inactive: 'Inactive',
};

const GROUP_BY_LABELS: Record<ServiceGroupBy, string> = {
  none: 'None',
  discipline: 'Discipline',
  type: 'Type',
  status: 'Status',
};

const GROUP_BY_OPTIONS: GroupByOption<ServiceGroupBy>[] = SERVICE_GROUP_BY.map((key) => ({
  key,
  label: GROUP_BY_LABELS[key],
}));

const KIND_LABELS: Record<ServiceKind, string> = { client: 'Client service', internal: 'Internal' };
/** Filter/select value for "no discipline" (a real id is a uuid, so this can't clash). */
const NO_DISCIPLINE = 'none';
const NO_DISCIPLINE_LABEL = 'No discipline';
const STATUS_LABEL = (active: boolean) => (active ? 'Active' : 'Inactive');

const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayLabel = (ymd: string) => shortDay.format(new Date(`${ymd}T12:00:00`));

export const catalogQuery = { queryKey: ['services', 'catalog'], queryFn: () => api<ServicesCatalog>('/services/catalog') };

function matchesTab(s: CatalogService, tab: ServiceTab): boolean {
  switch (tab) {
    case 'all':
      return s.active;
    case 'client':
      return s.active && s.kind === 'client';
    case 'internal':
      return s.active && s.kind === 'internal';
    case 'inactive':
      return !s.active;
  }
}

function groupKeyOfRow(groupBy: ServiceGroupBy, s: CatalogService): string | null {
  switch (groupBy) {
    case 'discipline':
      return s.disciplineId;
    case 'type':
      return s.kind;
    case 'status':
      return s.active ? 'active' : 'inactive';
    default:
      return null;
  }
}

const groupId = (key: string | null) => (key === null ? '__null__' : `v:${key}`);

// ─── Cells & dialogs ───

/** Saves a service's type, discipline or dyad setting, and patches the catalogue in place. */
function useServiceUpdate(service: CatalogService) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { kind?: ServiceKind; disciplineId?: string | null; dyadAllowed?: boolean }) =>
      api<ServiceUpdateResult>(`/services/${service.id}`, { method: 'PATCH', body }),
    onSuccess: ({ kind, disciplineId, dyadAllowed }) => {
      queryClient.setQueryData<ServicesCatalog>(catalogQuery.queryKey, (c) =>
        c && { ...c, services: c.services.map((s) => (s.id === service.id ? { ...s, kind, disciplineId, dyadAllowed } : s)) },
      );
      // Discipline counts; and the clients' multi-select lists client services only.
      void queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => toast.error(err.message),
  });
}

function DisciplineCell({ service, disciplines, canEdit }: { service: CatalogService; disciplines: Discipline[]; canEdit: boolean }) {
  const save = useServiceUpdate(service);
  const current = disciplines.find((d) => d.id === service.disciplineId);
  if (!canEdit) {
    return current ? (
      <Badge variant="outline" className="font-normal">
        {current.name}
      </Badge>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }
  return (
    <Select
      value={service.disciplineId ?? NO_DISCIPLINE}
      onValueChange={(v) => {
        const disciplineId = v === NO_DISCIPLINE ? null : v;
        save.mutate(
          { disciplineId },
          {
            onSuccess: () =>
              toast.success(
                disciplineId ? `${service.name} is now in ${disciplines.find((d) => d.id === disciplineId)?.name ?? 'that discipline'}` : `${service.name} has no discipline`,
              ),
          },
        );
      }}
      disabled={save.isPending}
    >
      <SelectTrigger size="sm" className={cn('h-7 w-32 text-xs', !current && 'text-muted-foreground')} aria-label={`Discipline of ${service.name}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {disciplines.map((d) => (
          <SelectItem key={d.id} value={d.id}>
            {d.name}
          </SelectItem>
        ))}
        <SelectItem value={NO_DISCIPLINE} className="text-muted-foreground">
          {NO_DISCIPLINE_LABEL}
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

function KindCell({ service, canEdit }: { service: CatalogService; canEdit: boolean }) {
  const save = useServiceUpdate(service);
  if (!canEdit) {
    return (
      <Badge variant="outline" className="font-normal">
        {KIND_LABELS[service.kind]}
      </Badge>
    );
  }
  return (
    <Select
      value={service.kind}
      onValueChange={(v) => {
        const kind = v as ServiceKind;
        save.mutate({ kind }, { onSuccess: () => toast.success(`${service.name} is now ${kind === 'internal' ? 'internal' : 'a client service'}`) });
      }}
      disabled={save.isPending}
    >
      <SelectTrigger size="sm" className="h-7 w-34 text-xs" aria-label={`Type of ${service.name}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="client">{KIND_LABELS.client}</SelectItem>
        <SelectItem value="internal">{KIND_LABELS.internal}</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** Counts of clients per price group, and the "assign from Clockify rates" action. */
function PriceGroups({ catalog }: { catalog: ServicesCatalog }) {
  const canAssign = useCan('billing.edit');
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const { rateCheck: rc, priceGroups } = catalog;
  const toAssign = Object.values(rc.suggested).reduce((a, b) => a + b, 0);

  const assign = useMutation({
    mutationFn: () => api<AssignSuggestedResult>('/clients/price-groups/assign-suggested', { method: 'POST' }),
    onSuccess: ({ assigned }) => {
      setConfirm(false);
      void queryClient.invalidateQueries({ queryKey: ['services', 'catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['clients'], predicate: (q) => q.queryKey[1] !== 'detail' });
      toast.success(`${assigned.toLocaleString()} ${assigned === 1 ? 'client' : 'clients'} assigned a price group`);
    },
    onError: (err) => toast.error(err.message),
  });

  return (
    <section aria-labelledby="price-groups-heading" className="space-y-3">
      <h2 id="price-groups-heading" className="flex items-center gap-2 text-sm font-medium">
        <Layers className="size-4 text-primary" aria-hidden="true" />
        <HelpTarget help={SERVICES_HELP.priceGroups}>Price groups</HelpTarget>
      </h2>
      <div className="grid grid-cols-3 gap-2 md:gap-3 xl:grid-cols-5">
        {priceGroups.map((g) => (
          <Card key={g.id} className="min-w-0 gap-1 px-4 py-3 max-md:gap-0.5 max-md:px-2.5 max-md:py-2">
            <Link to="/clients" search={{ priceGroup: g.id }} className="min-w-0 text-sm font-medium break-words hover:underline max-md:text-xs max-md:leading-tight">
              {g.name}
            </Link>
            <p className="text-2xl font-semibold tabular-nums max-md:text-xl">{g.clientCount.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground max-md:line-clamp-2 max-md:text-[11px] max-md:leading-tight">{g.kind === 'custom' ? 'clients on their own Clockify rates' : 'clients'}</p>
          </Card>
        ))}
        <Card className="min-w-0 gap-1 px-4 py-3 max-md:gap-0.5 max-md:px-2.5 max-md:py-2">
          <Link to="/clients" search={{ priceGroup: 'none' }} className="min-w-0 text-sm font-medium break-words hover:underline max-md:text-xs max-md:leading-tight">
            Not assigned
          </Link>
          <p className="text-2xl font-semibold tabular-nums max-md:text-xl">{rc.unassigned.toLocaleString()}</p>
          <p className="text-xs text-muted-foreground max-md:line-clamp-2 max-md:text-[11px] max-md:leading-tight">active clients</p>
        </Card>
      </div>

      {toAssign > 0 && (
        <Alert>
          <Wand2 aria-hidden="true" />
          <AlertTitle>
            <HelpTarget help={SERVICES_HELP.assignSuggested}>
              {toAssign.toLocaleString()} {toAssign === 1 ? 'client' : 'clients'} can be assigned from their Clockify rates
            </HelpTarget>
          </AlertTitle>
          <AlertDescription>
            <p>
              {priceGroups
                .filter((g) => rc.suggested[g.id])
                .map((g) => `${g.name}: ${rc.suggested[g.id]!.toLocaleString()}`)
                .join(' · ')}
              {rc.noSuggestion > 0 && ` · ${rc.noSuggestion.toLocaleString()} can’t be matched (no comparable rates); set those by hand.`}
            </p>
            {canAssign && (
              <Button size="sm" className="mt-2" onClick={() => setConfirm(true)}>
                <Wand2 aria-hidden="true" /> Assign price groups
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {rc.mismatched > 0 && (
        <Alert>
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>
            <HelpTarget help={SERVICES_HELP.mismatched}>
              {rc.mismatched.toLocaleString()} {rc.mismatched === 1 ? 'client is' : 'clients are'} on a price group their Clockify rates don’t match
            </HelpTarget>
          </AlertTitle>
          <AlertDescription>
            <Link to="/clients" search={{ priceGroup: 'review' }} className="font-medium text-primary hover:underline">
              Review them
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <Dialog open={confirm} onOpenChange={(o) => !assign.isPending && setConfirm(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Assign price groups?</DialogTitle>
            <DialogDescription>
              {toAssign.toLocaleString()} active {toAssign === 1 ? 'client' : 'clients'} with no price group will be put on the group their Clockify rates
              match. Clients whose rates differ from every template go on Custom rates. Clients already on a group aren’t changed, and Clockify isn’t changed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={assign.isPending}>
              Cancel
            </Button>
            <Button onClick={() => assign.mutate()} disabled={assign.isPending}>
              {assign.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Assign {toAssign.toLocaleString()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Leave a field as it is in a bulk edit. */
const KEEP = 'keep';

function BulkEditDialog({ ids, disciplines, open, onClose }: { ids: string[]; disciplines: Discipline[]; open: boolean; onClose: (done: boolean) => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<ServiceKind | typeof KEEP>(KEEP);
  const [discipline, setDiscipline] = useState<string>(KEEP);
  const body = {
    ids,
    ...(kind !== KEEP ? { kind } : {}),
    ...(discipline !== KEEP ? { disciplineId: discipline === NO_DISCIPLINE ? null : discipline } : {}),
  };
  const nothing = kind === KEEP && discipline === KEEP;
  const save = useMutation({
    mutationFn: () => api<ServiceBulkResult>('/services/bulk-update', { method: 'POST', body }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      toast.success(
        r.updated
          ? `${r.updated} ${r.updated === 1 ? 'service' : 'services'} updated${r.unchanged ? ` (${r.unchanged} already were)` : ''}`
          : 'Nothing to change: they already were',
      );
      onClose(true);
    },
    onError: (err) => toast.error(err.message),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !save.isPending && onClose(false)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={SERVICES_HELP.bulkEdit}>
              Edit {ids.length} {ids.length === 1 ? 'service' : 'services'}
            </HelpTarget>
          </DialogTitle>
          <DialogDescription>
            Set the discipline, the type, or both. Internal services are staff time that isn’t charged to clients, and aren’t offered when picking a client’s
            services.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="bulk-discipline">
              <HelpTarget help={SERVICES_HELP.discipline}>Discipline</HelpTarget>
            </Label>
            <Select value={discipline} onValueChange={setDiscipline}>
              <SelectTrigger id="bulk-discipline" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEEP} className="text-muted-foreground">
                  Leave as is
                </SelectItem>
                {disciplines.map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
                <SelectItem value={NO_DISCIPLINE}>{NO_DISCIPLINE_LABEL}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bulk-kind">
              <HelpTarget help={SERVICES_HELP.type}>Type</HelpTarget>
            </Label>
            <Select value={kind} onValueChange={(v) => setKind(v as ServiceKind | typeof KEEP)}>
              <SelectTrigger id="bulk-kind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={KEEP} className="text-muted-foreground">
                  Leave as is
                </SelectItem>
                <SelectItem value="client">{KIND_LABELS.client}</SelectItem>
                <SelectItem value="internal">{KIND_LABELS.internal}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={nothing || save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DyadRow({ service, canEdit }: { service: CatalogService; canEdit: boolean }) {
  const save = useServiceUpdate(service);
  if (!canEdit) {
    return (
      <HelpTarget help={SERVICES_HELP.dyadAllowed}>
        <span>{service.dyadAllowed ? 'Can be a dyad' : 'Not a dyad service'}</span>
      </HelpTarget>
    );
  }
  const id = `dyad-${service.id}`;
  return (
    <div className="flex items-center gap-2">
      <Switch
        id={id}
        checked={service.dyadAllowed}
        onCheckedChange={(dyadAllowed) => {
          save.mutate(
            { dyadAllowed },
            {
              onSuccess: () =>
                toast.success(dyadAllowed ? `${service.name} can now be a dyad` : `${service.name} is no longer a dyad service`),
            },
          );
        }}
        disabled={save.isPending}
      />
      <Label htmlFor={id} className="font-normal">
        <HelpTarget help={SERVICES_HELP.dyadAllowed}>Can be a dyad</HelpTarget>
      </Label>
    </div>
  );
}

// ─── Details pane ───

function ServiceDetailsPane({
  service,
  disciplines,
  templates,
  canEdit,
  seesMoney,
  onClose,
}: {
  service: CatalogService;
  disciplines: Discipline[];
  templates: ServicesCatalog['priceGroups'];
  canEdit: boolean;
  seesMoney: boolean;
  onClose: () => void;
}) {
  const rates = templates.filter((g) => service.rates[g.id] !== undefined);
  return (
    <SidePane
      label="Service details"
      icon={<Stethoscope />}
      title={service.name}
      description={`${STATUS_LABEL(service.active)} · ${KIND_LABELS[service.kind]}`}
      onClose={onClose}
      footer={
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-5">
        <div>
          <DetailRow icon={<Activity />} label="Status">
            <Badge variant="outline" className={cn('font-normal', !service.active && 'text-muted-foreground')}>
              {STATUS_LABEL(service.active)}
            </Badge>
          </DetailRow>
          <DetailRow icon={<Tag />} label="Type">
            <KindCell service={service} canEdit={canEdit} />
          </DetailRow>
          <DetailRow icon={<Shapes />} label="Discipline">
            <DisciplineCell service={service} disciplines={disciplines} canEdit={canEdit} />
          </DetailRow>
          <DetailRow icon={<Users />} label="Dyads">
            <DyadRow service={service} canEdit={canEdit} />
          </DetailRow>
          <DetailRow icon={<Calendar />} label="Sessions last week">
            <span className="tabular-nums">{service.sessionsLastWeek.toLocaleString()}</span>
          </DetailRow>
          <DetailRow icon={<Users />} label="Clients taking">
            <span className="tabular-nums">{service.clientCount.toLocaleString()}</span>
          </DetailRow>
        </div>

        {seesMoney && rates.length > 0 && (
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <DollarSign className="size-4 text-primary" aria-hidden="true" />
              <HelpTarget help={SERVICES_HELP.rates}>Rates (per hour)</HelpTarget>
            </h3>
            <ul className="divide-y rounded-md border text-sm">
              {rates.map((g) => (
                <li key={g.id} className="flex items-baseline justify-between gap-2 px-3 py-1.5">
                  <span className="truncate">{g.name}</span>
                  <span className="shrink-0 text-right tabular-nums">
                    <Money cents={service.rates[g.id]!} currency={service.currency} />
                    {service.priceChanges[g.id] && (
                      <span className="block text-xs text-muted-foreground">
                        since {format(parseISO(service.priceChanges[g.id]!.from), 'MMM d, yyyy')}
                        {service.priceChanges[g.id]!.previousCents !== null && <> (was <Money cents={service.priceChanges[g.id]!.previousCents} currency={service.currency} />)</>}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <NotesSection entityType="service" entityId={service.id} recordName={service.name} />
      </div>
    </SidePane>
  );
}

// ─── Page ───

export function ServicesPage() {
  const allowed = useCan('services.read');
  const canEdit = useCan('services.edit');
  const canExport = useCan('data.export');
  const phone = usePhone();
  // Rates and price groups are dollar values (the server sends none without billing.read).
  const seesMoney = useCan('billing.read');
  const routeSearch = useSearch({ from: '/app/services' });
  const navigate = useNavigate();
  const openId = routeSearch.service ?? null;
  const setOpenId = useCallback(
    (id: string | null) => void navigate({ to: '/services', search: id ? { service: id } : {}, replace: true }),
    [navigate],
  );

  const [tab, setTab] = useState<ServiceTab>('all');
  const [filterTree, setFilterTree] = useState<ServiceFilterTree>(() => emptyFilterTree<ServiceFilterField>());
  const [sort, setSort] = useState<ServiceSort | undefined>({ key: 'name', dir: 'asc' });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [lastPicked, setLastPicked] = useState<number | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [disciplinesOpen, setDisciplinesOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  // Controlled popover/sheet states for keyboard shortcuts
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [filterMenuField, setFilterMenuField] = useState<ServiceFilterField | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [draftFilter, setDraftFilter] = useState<ServiceFilterTree>(() => emptyFilterTree<ServiceFilterField>());

  const tableCardRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const catalog = useQuery({ ...catalogQuery, enabled: allowed });
  const data = catalog.data;
  const openService = useMemo(() => (openId ? (data?.services.find((s) => s.id === openId) ?? null) : null), [data, openId]);
  const templates = useMemo(() => data?.priceGroups.filter((g) => g.kind === 'template') ?? [], [data]);
  const disciplines = useMemo(() => data?.disciplines ?? [], [data]);
  const disciplineName = useMemo(() => new Map(disciplines.map((d) => [d.id, d.name])), [disciplines]);

  const allColumns = useMemo<TableColumnDef[]>(
    () => [
      { key: 'name', label: 'Service', width: 240, locked: true, sortKey: 'name' },
      { key: 'discipline', label: 'Discipline', width: 148, sortKey: 'discipline' },
      { key: 'status', label: 'Status', width: 108, sortKey: 'status' },
      { key: 'kind', label: 'Type', width: 164, sortKey: 'kind' },
      ...templates.map<TableColumnDef>((g) => ({
        key: `rate:${g.id}`,
        label: g.name,
        width: 124,
        align: 'end',
        sortKey: `rate:${g.id}`,
      })),
      { key: 'sessions', label: 'Sessions last week', width: 156, align: 'end', sortKey: 'sessions' },
      { key: 'clients', label: 'Clients taking', width: 132, align: 'end', sortKey: 'clients' },
    ],
    [templates],
  );

  const prefs = useTablePrefs<ServiceGroupBy>({
    tableKey: 'services',
    allColumns,
    validGroupBys: SERVICE_GROUP_BY,
    ready: !!data,
  });

  // Saved views (server-side). Apply the user's default view once once catalog & views are ready.
  const viewsQuery = useTableViews('services', allowed);
  const savedViews = viewsQuery.data?.views ?? [];
  const defaultAppliedRef = useRef(false);

  const applyView = useCallback(
    (v: TableView) => {
      const c = v.config;
      if (c.tab && (SERVICE_TABS as readonly string[]).includes(c.tab)) {
        setTab(c.tab as ServiceTab);
      } else {
        setTab('all');
      }
      setFilterTree((c.filter as ServiceFilterTree | undefined) ?? emptyFilterTree<ServiceFilterField>());
      setSort(c.sort ? (c.sort as ServiceSort) : { key: 'name', dir: 'asc' });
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

  // Field evaluator map matching SQL compiler semantics.
  const evalFieldMap = useMemo<EvalFieldMap<CatalogService, ServiceFilterField>>(() => {
    const map: Record<string, EvalFieldMap<CatalogService, string>[string]> = {
      name: { kind: 'text', getValue: (s) => s.name },
      discipline: { kind: 'text', getValue: (s) => s.disciplineId ?? NO_DISCIPLINE },
      type: { kind: 'text', getValue: (s) => s.kind },
      status: { kind: 'text', getValue: (s) => (s.active ? 'active' : 'inactive') },
      sessionsLastWeek: { kind: 'number', getValue: (s) => s.sessionsLastWeek },
      clientCount: { kind: 'number', getValue: (s) => s.clientCount },
    };
    for (const g of templates) {
      map[`rate:${g.id}`] = {
        kind: 'number',
        getValue: (s) => (s.rates[g.id] === undefined ? null : s.rates[g.id]! / 100),
      };
    }
    return map as EvalFieldMap<CatalogService, ServiceFilterField>;
  }, [templates]);

  const fieldLabels = useMemo<Record<string, string>>(() => {
    const labels: Record<string, string> = {
      name: 'Service',
      discipline: 'Discipline',
      type: 'Type',
      status: 'Status',
      sessionsLastWeek: 'Sessions last week',
      clientCount: 'Clients taking',
    };
    for (const g of templates) labels[`rate:${g.id}`] = g.name;
    return labels;
  }, [templates]);

  const filterFields = useMemo<FilterFieldDef<ServiceFilterField>[]>(() => {
    const all = data?.services ?? [];
    let clientCount = 0;
    let internalCount = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    const perDiscipline = new Map<string, number>();
    for (const s of all) {
      const d = s.disciplineId ?? NO_DISCIPLINE;
      perDiscipline.set(d, (perDiscipline.get(d) ?? 0) + 1);
      if (s.kind === 'client') clientCount++;
      else internalCount++;
      if (s.active) activeCount++;
      else inactiveCount++;
    }
    return [
      { key: 'name', label: 'Service', kind: 'text', icon: Stethoscope },
      {
        key: 'discipline',
        label: 'Discipline',
        kind: 'enum',
        icon: Shapes,
        ops: ['is', 'is_not'],
        options: [
          ...disciplines.map((d) => ({ value: d.id, label: d.name, count: perDiscipline.get(d.id) ?? 0 })),
          { value: NO_DISCIPLINE, label: NO_DISCIPLINE_LABEL, count: perDiscipline.get(NO_DISCIPLINE) ?? 0 },
        ],
      },
      {
        key: 'type',
        label: 'Type',
        kind: 'enum',
        icon: Tag,
        ops: ['is', 'is_not'],
        options: [
          { value: 'client', label: KIND_LABELS.client, count: clientCount },
          { value: 'internal', label: KIND_LABELS.internal, count: internalCount },
        ],
      },
      {
        key: 'status',
        label: 'Status',
        kind: 'enum',
        icon: Activity,
        ops: ['is', 'is_not'],
        options: [
          { value: 'active', label: 'Active', count: activeCount },
          { value: 'inactive', label: 'Inactive', count: inactiveCount },
        ],
      },
      ...templates.map<FilterFieldDef<ServiceFilterField>>((g) => ({
        key: `rate:${g.id}`,
        label: g.name,
        kind: 'number',
        icon: DollarSign,
        unit: '$ / hr',
      })),
      { key: 'sessionsLastWeek', label: 'Sessions last week', kind: 'number', icon: Calendar },
      { key: 'clientCount', label: 'Clients taking', kind: 'number', icon: Users },
    ];
  }, [data, templates, disciplines]);

  // Services filtered by search + filterTree (minus the active tab) — used for tabCounts.
  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.services ?? []).filter(
      (s) => (!q || s.name.toLowerCase().includes(q)) && evaluateFilterTree(s, filterTree, evalFieldMap),
    );
  }, [data, search, filterTree, evalFieldMap]);

  const tabCounts = useMemo<Record<ServiceTab, number>>(() => {
    let all = 0;
    let client = 0;
    let internal = 0;
    let inactive = 0;
    for (const s of baseFiltered) {
      if (s.active) {
        all++;
        if (s.kind === 'client') client++;
        else internal++;
      } else {
        inactive++;
      }
    }
    return { all, client, internal, inactive };
  }, [baseFiltered]);

  // Synchronous preview count for Advanced filter sheet ("Show N services").
  const previewCount = useMemo(() => {
    if (!advancedOpen || !data) return null;
    const q = search.trim().toLowerCase();
    let n = 0;
    for (const s of data.services) {
      if (matchesTab(s, tab) && (!q || s.name.toLowerCase().includes(q)) && evaluateFilterTree(s, draftFilter, evalFieldMap)) {
        n++;
      }
    }
    return n;
  }, [advancedOpen, data, search, tab, draftFilter, evalFieldMap]);

  const sortValueOf = useCallback((s: CatalogService, key: string): string | number | null => {
    switch (key) {
      case 'name':
        return s.name;
      case 'discipline':
        return s.disciplineId ? (disciplineName.get(s.disciplineId) ?? null) : null;
      case 'status':
        return STATUS_LABEL(s.active);
      case 'kind':
        return KIND_LABELS[s.kind];
      case 'sessions':
        return s.sessionsLastWeek;
      case 'clients':
        return s.clientCount;
      default:
        if (key.startsWith('rate:')) {
          const gid = key.slice(5);
          return s.rates[gid] === undefined ? null : s.rates[gid]!;
        }
        return null;
    }
  }, [disciplineName]);

  const rows = useMemo(() => {
    const out = baseFiltered.filter((s) => matchesTab(s, tab));
    const compareSort = (a: CatalogService, b: CatalogService): number => {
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
        if (ga !== gb) {
          if (prefs.groupBy === 'type') return ga === 'client' ? -1 : 1;
          // Disciplines by name; "No discipline" last.
          if (prefs.groupBy === 'discipline') {
            if (!ga || !gb) return ga ? -1 : 1;
            return (disciplineName.get(ga) ?? '').localeCompare(disciplineName.get(gb) ?? '');
          }
          if (prefs.groupBy === 'status') return ga === 'active' ? -1 : 1;
          return ga.localeCompare(gb);
        }
      }
      return compareSort(a, b);
    });
    return out;
  }, [baseFiltered, tab, sort, prefs.groupBy, sortValueOf, disciplineName]);

  const renderedGroups = useMemo(() => {
    if (prefs.groupBy === 'none') return null;
    const groups: { id: string; key: string | null; rows: CatalogService[] }[] = [];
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
      frozen.ordered.filter(
        (c): c is TableColumnDef & { key: ServiceExportColumn } =>
          (SERVICE_EXPORT_COLUMNS as readonly string[]).includes(c.key) || (seesMoney && c.key.startsWith('rate:')),
      ),
    [frozen.ordered, seesMoney],
  );

  const exportScopes = useMemo<ExportScopeOption[]>(() => {
    const opts: ExportScopeOption[] = [];
    if (canEdit) {
      opts.push({ id: 'selected', label: 'Selected rows', count: picked.length });
    }
    opts.push({ id: 'all', label: 'All rows in this view', count: rows.length });
    return opts;
  }, [canEdit, picked.length, rows.length]);

  const handleExport = useCallback(
    (scope: ExportScope) => {
      const serviceScope: ServicesExport['scope'] = scope === 'selected' ? 'selected' : 'all';
      const columns = exportColumns.map((c) => c.key);
      const body: ServicesExport = {
        scope: serviceScope,
        columns,
        ids: (serviceScope === 'selected' ? picked : rows).map((r) => r.id),
      };
      return apiBlob('/services/export', body);
    },
    [exportColumns, picked, rows],
  );

  useEffect(() => {
    const el = tableCardRef.current?.querySelector<HTMLElement>('[data-slot=table-container]') ?? null;
    scrollContainerRef.current = el;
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
    setTab((cur) => {
      const idx = SERVICE_TABS.indexOf(cur);
      const next = (idx + dir + SERVICE_TABS.length) % SERVICE_TABS.length;
      return SERVICE_TABS[next]!;
    });
    setActiveViewId(null);
  }, []);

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
    onOpenRow: (s) => setOpenId(s.id),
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
    setFilterTree(emptyFilterTree<ServiceFilterField>());
    setTab('all');
    setActiveViewId(null);
  };

  const toggleSort = (key: string) => {
    setActiveViewId(null);
    const defaultDir = key === 'sessions' || key === 'clients' || key.startsWith('rate:') ? 'desc' : 'asc';
    const otherDir = defaultDir === 'desc' ? 'asc' : 'desc';
    setSort((cur) => {
      if (!cur || cur.key !== key) return { key, dir: defaultDir };
      if (cur.dir === defaultDir) return { key, dir: otherDir };
      return undefined;
    });
  };

  const tabItems: StatusTabItem<ServiceTab>[] = SERVICE_TABS.map((id) => ({
    id,
    label: TAB_LABELS[id],
    count: tabCounts[id],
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

  const renderCellContent = (colKey: string, s: CatalogService) => {
    if (colKey === 'name') {
      return (
        <span className="block truncate font-medium" title={s.name}>
          {s.name}
        </span>
      );
    }
    if (colKey === 'status') {
      return (
        <Badge variant="outline" className={cn('font-normal', !s.active && 'text-muted-foreground')}>
          {STATUS_LABEL(s.active)}
        </Badge>
      );
    }
    if (colKey === 'discipline') {
      return (
        <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}>
          <DisciplineCell service={s} disciplines={disciplines} canEdit={canEdit} />
        </span>
      );
    }
    if (colKey === 'kind') {
      return (
        <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation()}>
          <KindCell service={s} canEdit={canEdit} />
        </span>
      );
    }
    if (colKey.startsWith('rate:')) {
      const gid = colKey.slice(5);
      const cents = s.rates[gid];
      return cents === undefined ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className="whitespace-nowrap tabular-nums"><Money cents={cents} currency={s.currency} /></span>
      );
    }
    if (colKey === 'sessions') {
      return <span className="whitespace-nowrap tabular-nums">{s.sessionsLastWeek.toLocaleString()}</span>;
    }
    if (colKey === 'clients') {
      return <span className="whitespace-nowrap tabular-nums">{s.clientCount.toLocaleString()}</span>;
    }
    return null;
  };

  const renderDataRow = (s: CatalogService) => {
    const isSelected = selected.has(s.id);
    const isOpen = s.id === openId;
    const isFocused = s.id === focusedId;
    // Sticky cells paint over the row's border, so they draw their own.
    const stickyBg = cn(isSelected || isOpen ? 'bg-accent' : 'bg-card group-hover/row:bg-muted', 'shadow-[inset_0_-1px_0_var(--border)]');

    return (
      <TableRow
        key={s.id}
        role="row"
        tabIndex={0}
        data-row-id={s.id}
        aria-selected={isSelected || isOpen}
        data-state={isSelected || isOpen ? 'selected' : undefined}
        style={{ height: densityMetrics.rowHeight }}
        className={cn(
          'group/row cursor-pointer transition-colors duration-(--dur-instant) focus-visible:outline-none',
          (isSelected || isOpen) && 'bg-accent hover:bg-accent',
          isFocused && 'ring-2 ring-inset ring-primary bg-primary/[0.06] dark:bg-primary/[0.12]',
        )}
        onClick={() => {
          const idx = navigableRows.findIndex((r) => r.id === s.id);
          if (idx >= 0) setFocusIndex(idx);
          setOpenId(s.id);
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
              className={cn(
                'overflow-hidden px-3 py-0',
                col.align === 'end' && 'text-right',
                st.className,
                prefs.pinned[col.key] && stickyBg,
              )}
            >
              {renderCellContent(col.key, s)}
            </TableCell>
          );
        })}
      </TableRow>
    );
  };

  const groupHeading = (key: string | null): string => {
    switch (prefs.groupBy) {
      case 'discipline':
        return key === null ? NO_DISCIPLINE_LABEL : (disciplineName.get(key) ?? NO_DISCIPLINE_LABEL);
      case 'type':
        return key === 'internal' ? KIND_LABELS.internal : KIND_LABELS.client;
      case 'status':
        return key === 'active' ? 'Active' : 'Inactive';
      default:
        return key ?? 'Not set';
    }
  };

  const totalColSpan = frozen.ordered.length + (canEdit ? 1 : 0);

  return (
    <>
      <PageHeader
        help={SERVICES_HELP.services}
        title="Services"
        tabTitle={openService ? openService.name : undefined}
        description={`Services are the task names in Clockify${seesMoney ? '; prices come from the Clockify project templates' : ''}. Set each service’s discipline and mark which are internal hours here.`}
        actions={
          canEdit &&
          data && (
            <Button variant="outline" size="sm" onClick={() => setDisciplinesOpen(true)}>
              <Shapes aria-hidden="true" /> Disciplines
            </Button>
          )
        }
      />
      {catalog.isError ? (
        <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />
      ) : !data ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 md:gap-3 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-24 max-md:h-16" />
            ))}
          </div>
          <Skeleton className="h-96" />
        </div>
      ) : data.services.length === 0 ? (
        <EmptyState icon={<Stethoscope />} title="No services yet">
          Services are the tasks on Clockify projects. They appear here after the next sync.
        </EmptyState>
      ) : (
        // Fills the rest of the screen; only the table rows scroll.
        <div className="flex min-h-0 flex-1 flex-col gap-5">
          {seesMoney && <PriceGroups catalog={data} />}

          <section aria-labelledby="services-heading" className="flex min-h-0 flex-1 flex-col gap-3">
            <h2 id="services-heading" className="sr-only">
              Services
            </h2>

            {/* Primary table toolbar */}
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
              </div>

              <div className="flex w-full items-center gap-1 md:contents">
              <div className="relative min-w-0 flex-1 md:w-52 md:flex-none">
                <Label htmlFor="services-search" className="sr-only">
                  Search services
                </Label>
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  ref={searchInputRef}
                  id="services-search"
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
                resultNoun="services"
                triggerBadgeCount={advancedBadgeCount}
              />

              <div className="contents flex-wrap items-center gap-2 md:ml-auto md:flex">
                <PhoneSort
                  columns={frozen.ordered}
                  sort={sort}
                  onSort={(next) => {
                    setSort(next);
                    setActiveViewId(null);
                  }}
                />
                <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap" aria-live="polite">
                  {rows.length.toLocaleString()} {rows.length === 1 ? 'result' : 'results'}
                </span>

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
                  table="services"
                  views={savedViews}
                  activeViewId={activeViewId}
                  onApply={applyView}
                  buildConfig={buildCurrentViewConfig}
                  fieldLabels={fieldLabels}
                  groupByLabels={GROUP_BY_LABELS}
                  tabLabels={TAB_LABELS}
                  defaultTab="all"
                  defaultColumnCount={prefs.defaultColumns.length}
                  fallbackLabel="Active services"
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
                      disabled={catalog.isPending || rows.length === 0}
                      onClick={() => setExportOpen(true)}
                    >
                      <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span>Export</span>
                    </Button>
                    <HelpTarget help={SERVICES_HELP.export} label="Export">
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
            {canEdit && picked.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-primary/[0.05] px-3 py-1.5" role="toolbar" aria-label="Selected services">
                <span className="text-xs font-medium tabular-nums" aria-live="polite">
                  {picked.length.toLocaleString()} selected
                </span>
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
                <div className="ml-auto flex items-center gap-2 max-md:w-full max-md:[&>*]:flex-1">
                  <Button size="sm" className="h-7 text-xs" onClick={() => setBulkOpen(true)}>
                    <Pencil className="size-3.5" aria-hidden="true" /> Edit {picked.length === 1 ? 'service' : 'services'}
                  </Button>
                </div>
              </div>
            )}

            {/* contain:size: the table takes the space left on screen instead of growing the page. */}
            <div className="flex min-h-64 flex-1 gap-3 md:[contain:size]">
              <Card ref={tableCardRef} className="flex min-w-0 flex-1 flex-col gap-0 overflow-hidden py-0 max-md:self-start">
                {phone ? (
                  rows.length === 0 ? (
                    <p className="px-4 py-10 text-center text-sm text-muted-foreground">
                      No services match these filters.{' '}
                      <button type="button" className="font-medium text-primary hover:underline" onClick={clearAllFilters}>
                        <X className="mr-0.5 inline size-3" aria-hidden="true" />
                        Clear filters
                      </button>
                    </p>
                  ) : (
                    <RowCards
                      label="Services"
                      rows={rows}
                      groups={renderedGroups?.map((g) => ({
                        id: g.id,
                        label: groupHeading(g.key),
                        count: g.rows.length,
                        collapsed: prefs.collapsedGroups.has(g.id),
                        onToggle: () => prefs.toggleGroupCollapsed(g.id),
                        rows: g.rows,
                      }))}
                      columns={frozen.ordered}
                      titleKey="name"
                      badgeKey="status"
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
                          style={{
                            width: SELECT_COL_WIDTH,
                            minWidth: SELECT_COL_WIDTH,
                            maxWidth: SELECT_COL_WIDTH,
                            position: 'sticky',
                            left: 0,
                          }}
                          className="z-30 h-auto bg-muted px-2.5 py-1.5"
                        >
                          <Checkbox
                            aria-label="Select all services shown"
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
                              <SortHeader label={col.label} dir={isSorted ? sort.dir : null} onToggle={() => toggleSort(col.sortKey!)} align={col.align} />
                            ) : (
                              <span className="block truncate">{col.label}</span>
                            )}
                            {col.key === 'sessions' && (
                              <span className="block text-[10px] font-normal tracking-normal text-muted-foreground normal-case">
                                {dayLabel(data.lastWeek.from)} – {dayLabel(data.lastWeek.to)}
                              </span>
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
                          No services match these filters.{' '}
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
                        const groupLabel = groupHeading(g.key);
                        const groupSwatch =
                          prefs.groupBy === 'status' && g.key !== null ? (
                            <Badge variant="outline" className={cn('font-normal', g.key !== 'active' && 'text-muted-foreground')}>
                              {groupLabel}
                            </Badge>
                          ) : undefined;

                        return (
                          <Fragment key={g.id}>
                            <GroupHeaderRow
                              colSpan={totalColSpan}
                              groupKey={g.key}
                              label={groupLabel}
                              hideLabel={prefs.groupBy === 'status' && g.key !== null}
                              swatch={groupSwatch}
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
                  {rows.length.toLocaleString()} of {data.services.length.toLocaleString()} services. Rates are per hour, from each “Project Template” project in Clockify; change them there and they update here on the next sync.
                </p>
              </Card>
              {openService && (
                <ServiceDetailsPane
                  key={openService.id}
                  service={openService}
                  disciplines={disciplines}
                  templates={templates}
                  canEdit={canEdit}
                  seesMoney={seesMoney}
                  onClose={() => setOpenId(null)}
                />
              )}
            </div>
          </section>
          <BulkEditDialog
            key={bulkOpen ? 'open' : 'closed'}
            ids={picked.map((p) => p.id)}
            disciplines={disciplines}
            open={bulkOpen}
            onClose={(done) => {
              setBulkOpen(false);
              if (done) setSelected(new Set());
            }}
          />
          {canEdit && (
            <DisciplinesDialog key={disciplinesOpen ? 'disciplines-open' : 'disciplines-closed'} disciplines={disciplines} open={disciplinesOpen} onOpenChange={setDisciplinesOpen} />
          )}
        </div>
      )}

      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export services"
          phi={false}
          subtitle={
            savedViews.find((v) => v.id === activeViewId)?.name ??
            (tab === 'all' ? 'Active services' : tab === 'client' ? 'Client services' : `${TAB_LABELS[tab]} services`)
          }
          noun={['service', 'services']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="services"
          onExport={handleExport}
        />
      )}
    </>
  );
}
