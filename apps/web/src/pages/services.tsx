import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, Layers, Loader2, Pencil, Search, Stethoscope, Wand2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { AssignSuggestedResult, CatalogService, ServiceBulkResult, ServiceKind, ServicesCatalog } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ColumnHeaderMenu, describeFilter, filterActive, matchFilter, type ColumnFilter, type FilterKind, type SortState } from '@/components/column-header-menu';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

const KIND_LABELS: Record<ServiceKind, string> = { client: 'Client service', internal: 'Internal' };

export const catalogQuery = { queryKey: ['services', 'catalog'], queryFn: () => api<ServicesCatalog>('/services/catalog') };

function KindCell({ service, canEdit }: { service: CatalogService; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (kind: ServiceKind) => api<{ id: string; kind: ServiceKind }>(`/services/${service.id}`, { method: 'PATCH', body: { kind } }),
    onSuccess: ({ kind }) => {
      queryClient.setQueryData<ServicesCatalog>(catalogQuery.queryKey, (c) =>
        c && { ...c, services: c.services.map((s) => (s.id === service.id ? { ...s, kind } : s)) },
      );
      // The clients' multi-select lists client services only.
      void queryClient.invalidateQueries({ queryKey: ['services'], exact: true });
      toast.success(`${service.name} is now ${kind === 'internal' ? 'internal' : 'a client service'}`);
    },
    onError: (err) => toast.error(err.message),
  });
  if (!canEdit) {
    return (
      <Badge variant="outline" className="font-normal">
        {KIND_LABELS[service.kind]}
      </Badge>
    );
  }
  return (
    <Select value={service.kind} onValueChange={(v) => save.mutate(v as ServiceKind)} disabled={save.isPending}>
      <SelectTrigger size="sm" className="w-34" aria-label={`Type of ${service.name}`}>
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
  const canAssign = useCan('clients.edit');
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
        Price groups
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {priceGroups.map((g) => (
          <Card key={g.id} className="gap-1 px-4 py-3">
            <Link to="/clients" search={{ priceGroup: g.id }} className="text-sm font-medium hover:underline">
              {g.name}
            </Link>
            <p className="text-2xl font-semibold tabular-nums">{g.clientCount.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">{g.kind === 'custom' ? 'clients on their own Clockify rates' : 'clients'}</p>
          </Card>
        ))}
        <Card className="gap-1 px-4 py-3">
          <Link to="/clients" search={{ priceGroup: 'none' }} className="text-sm font-medium hover:underline">
            Not assigned
          </Link>
          <p className="text-2xl font-semibold tabular-nums">{rc.unassigned.toLocaleString()}</p>
          <p className="text-xs text-muted-foreground">active clients</p>
        </Card>
      </div>

      {toAssign > 0 && (
        <Alert>
          <Wand2 aria-hidden="true" />
          <AlertTitle>
            {toAssign.toLocaleString()} {toAssign === 1 ? 'client' : 'clients'} can be assigned from their Clockify rates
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
            {rc.mismatched.toLocaleString()} {rc.mismatched === 1 ? 'client is' : 'clients are'} on a price group their Clockify rates don’t match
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

type ColKey = 'name' | 'status' | 'kind' | 'sessions' | 'clients' | `rate:${string}`;
interface Column {
  key: ColKey;
  label: string;
  kind: FilterKind;
  value: (s: CatalogService) => string | number | null;
  align?: 'end';
  unit?: string;
}

const STATUS_LABEL = (s: CatalogService) => (s.active ? 'Active' : 'Inactive');
/** Inactive services (no active task left on an active project) are hidden until the filter is cleared. */
const DEFAULT_FILTERS: Partial<Record<ColKey, ColumnFilter>> = { status: { kind: 'enum', values: ['Active'] } };
const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const dayLabel = (ymd: string) => shortDay.format(new Date(`${ymd}T12:00:00`));

function BulkTypeDialog({ ids, open, onClose }: { ids: string[]; open: boolean; onClose: (done: boolean) => void }) {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<ServiceKind>('internal');
  const save = useMutation({
    mutationFn: () => api<ServiceBulkResult>('/services/bulk-update', { method: 'POST', body: { ids, kind } }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries({ queryKey: ['services'] });
      toast.success(
        r.updated
          ? `${r.updated} ${r.updated === 1 ? 'service' : 'services'} set to ${KIND_LABELS[kind].toLowerCase()}${r.unchanged ? ` (${r.unchanged} already were)` : ''}`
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
            Edit {ids.length} {ids.length === 1 ? 'service' : 'services'}
          </DialogTitle>
          <DialogDescription>Set the type. Internal services are staff time that isn’t charged to clients, and aren’t offered when picking a client’s services.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="bulk-kind">Type</Label>
          <Select value={kind} onValueChange={(v) => setKind(v as ServiceKind)}>
            <SelectTrigger id="bulk-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="client">{KIND_LABELS.client}</SelectItem>
              <SelectItem value="internal">{KIND_LABELS.internal}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose(false)} disabled={save.isPending}>
            Cancel
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ServicesPage() {
  const allowed = useCan('services.read');
  const canEdit = useCan('services.edit');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Partial<Record<ColKey, ColumnFilter>>>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<SortState>({ key: 'name', dir: 'asc' });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const catalog = useQuery({ ...catalogQuery, enabled: allowed });
  const data = catalog.data;

  const columns = useMemo<Column[]>(() => {
    const templates = data?.priceGroups.filter((g) => g.kind === 'template') ?? [];
    return [
      { key: 'name', label: 'Service', kind: 'text', value: (s) => s.name },
      { key: 'status', label: 'Status', kind: 'enum', value: STATUS_LABEL },
      { key: 'kind', label: 'Type', kind: 'enum', value: (s) => KIND_LABELS[s.kind] },
      ...templates.map<Column>((g) => ({
        key: `rate:${g.id}`,
        label: g.name,
        kind: 'number',
        align: 'end',
        unit: '$ per hour',
        value: (s) => (s.rates[g.id] === undefined ? null : s.rates[g.id]! / 100),
      })),
      { key: 'sessions', label: 'Sessions last week', kind: 'number', align: 'end', value: (s) => s.sessionsLastWeek },
      { key: 'clients', label: 'Clients taking', kind: 'number', align: 'end', value: (s) => s.clientCount },
    ];
  }, [data]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = (data?.services ?? []).filter((s) => (!q || s.name.toLowerCase().includes(q)) && columns.every((c) => matchFilter(c.value(s), filters[c.key])));
    const col = sort && columns.find((c) => c.key === sort.key);
    if (col) {
      const dir = sort!.dir === 'asc' ? 1 : -1;
      out.sort((a, b) => {
        const x = col.value(a);
        const y = col.value(b);
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // empty cells last
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
      });
    }
    return out;
  }, [data, columns, filters, sort, search]);

  // Selection only keeps rows still shown.
  const picked = rows.filter((r) => selected.has(r.id));
  const allPicked = rows.length > 0 && picked.length === rows.length;

  if (!allowed) return <NoAccess />;

  const setFilter = (key: ColKey, f: ColumnFilter | undefined) => setFilters((all) => ({ ...all, [key]: f }));
  const active = columns.filter((c) => filterActive(filters[c.key]));
  const enumOptions = (c: Column) => {
    const counts = new Map<string, number>();
    for (const s of data?.services ?? []) counts.set(String(c.value(s)), (counts.get(String(c.value(s))) ?? 0) + 1);
    return [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count }));
  };

  return (
    <>
      <PageHeader
        title="Services"
        description="Services are the task names in Clockify; prices come from the Clockify project templates. Mark which are internal hours here."
      />
      {catalog.isError ? (
        <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />
      ) : !data ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-24" />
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
          <PriceGroups catalog={data} />

          <section aria-labelledby="services-heading" className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="flex min-h-8 flex-wrap items-center gap-2">
              <h2 id="services-heading" className="mr-2 flex items-center gap-2 text-sm font-medium">
                <Stethoscope className="size-4 text-primary" aria-hidden="true" />
                Services
              </h2>
              {active.map((c) => (
                <Badge key={c.key} variant="secondary" className="gap-1 pr-1 font-normal">
                  {describeFilter(c.label, filters[c.key]!)}
                  <button type="button" onClick={() => setFilter(c.key, undefined)} className="rounded-sm hover:bg-foreground/10" aria-label={`Clear ${c.label} filter`}>
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              ))}
              {active.length > 1 && (
                <Button variant="ghost" size="sm" className="h-7" onClick={() => setFilters({})}>
                  Clear all
                </Button>
              )}
              <div className="ml-auto flex items-center gap-2">
                {canEdit && picked.length > 0 && (
                  <div className="flex items-center gap-2" role="toolbar" aria-label="Selected services">
                    <span className="text-sm font-medium tabular-nums" aria-live="polite">
                      {picked.length} selected
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                      Clear
                    </Button>
                    <Button size="sm" onClick={() => setBulkOpen(true)}>
                      <Pencil aria-hidden="true" /> Edit {picked.length === 1 ? 'service' : 'services'}
                    </Button>
                  </div>
                )}
                <div className="relative w-56">
                  <Label htmlFor="services-search" className="sr-only">
                    Search services
                  </Label>
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input id="services-search" type="search" placeholder="Search services" className="h-8 pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
              </div>
            </div>

            {/* contain:size: the table takes the space left on screen instead of growing the page. */}
            <div className="flex min-h-64 flex-1 [contain:size]">
              <Card className="min-w-0 flex-1 gap-0 overflow-hidden py-0">
                <Table containerClassName="min-h-0 flex-1 overflow-auto">
                  <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                    <TableRow className="hover:bg-transparent">
                      {canEdit && (
                        <TableHead className="w-10">
                          <Checkbox
                            aria-label="Select all services shown"
                            checked={allPicked ? true : picked.length ? 'indeterminate' : false}
                            onCheckedChange={() => setSelected(allPicked ? new Set() : new Set(rows.map((r) => r.id)))}
                            disabled={!rows.length}
                          />
                        </TableHead>
                      )}
                      {columns.map((c) => (
                        <TableHead key={c.key} className={c.align === 'end' ? 'w-28 text-right' : c.key === 'status' ? 'w-28' : c.key === 'kind' ? 'w-40' : undefined}>
                          <ColumnHeaderMenu
                            label={c.label}
                            kind={c.kind}
                            filter={filters[c.key]}
                            onFilter={(f) => setFilter(c.key, f)}
                            sort={sort?.key === c.key ? sort.dir : null}
                            onSort={(dir) => setSort(dir ? { key: c.key, dir } : null)}
                            options={c.kind === 'enum' ? enumOptions(c) : undefined}
                            unit={c.unit}
                            align={c.align}
                          />
                          {c.key === 'sessions' && (
                            <span className="block text-xs font-normal text-muted-foreground">
                              {dayLabel(data.lastWeek.from)} – {dayLabel(data.lastWeek.to)}
                            </span>
                          )}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={columns.length + (canEdit ? 1 : 0)} className="py-10 text-center text-muted-foreground">
                          No services match these filters.{' '}
                          <button type="button" className="font-medium text-primary hover:underline" onClick={() => (setFilters({}), setSearch(''))}>
                            Clear filters
                          </button>
                        </TableCell>
                      </TableRow>
                    ) : (
                      rows.map((s) => (
                        <TableRow key={s.id} data-state={selected.has(s.id) ? 'selected' : undefined}>
                          {canEdit && (
                            <TableCell className="w-10">
                              <Checkbox
                                checked={selected.has(s.id)}
                                aria-label={`Select ${s.name}`}
                                onCheckedChange={() =>
                                  setSelected((cur) => {
                                    const next = new Set(cur);
                                    if (next.has(s.id)) next.delete(s.id);
                                    else next.add(s.id);
                                    return next;
                                  })
                                }
                              />
                            </TableCell>
                          )}
                          {columns.map((c) => (
                            <TableCell key={c.key} className={c.align === 'end' ? 'text-right tabular-nums' : c.key === 'name' ? 'min-w-40 font-medium whitespace-normal' : undefined}>
                              {c.key === 'kind' ? (
                                <KindCell service={s} canEdit={canEdit} />
                              ) : c.key === 'status' ? (
                                <Badge variant="outline" className={cn('font-normal', !s.active && 'text-muted-foreground')}>
                                  {STATUS_LABEL(s)}
                                </Badge>
                              ) : c.key.startsWith('rate:') ? (
                                c.value(s) === null ? <span className="text-muted-foreground">—</span> : formatMoney(Number(c.value(s)) * 100, s.currency)
                              ) : (
                                c.value(s)?.toLocaleString()
                              )}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
                <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                  {rows.length} of {data.services.length} services. Rates are per hour, from each “Project Template” project in Clockify; change them there and
                  they update here on the next sync.
                </p>
              </Card>
            </div>
          </section>
          <BulkTypeDialog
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
    </>
  );
}
