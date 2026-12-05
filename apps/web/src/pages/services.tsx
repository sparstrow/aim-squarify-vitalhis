import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, Layers, Loader2, Search, Stethoscope, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import type { AssignSuggestedResult, CatalogService, ServiceKind, ServicesCatalog } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { useCan } from '@/lib/session';

const KIND_LABELS: Record<ServiceKind, string> = { client: 'Client service', internal: 'Internal' };
type KindFilter = ServiceKind | 'all';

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
      <SelectTrigger size="sm" className="w-36" aria-label={`Type of ${service.name}`}>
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

export function ServicesPage() {
  const allowed = useCan('services.read');
  const canEdit = useCan('services.edit');
  const [kind, setKind] = useState<KindFilter>('all');
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState('');
  const catalog = useQuery({ ...catalogQuery, enabled: allowed });

  const templates = useMemo(() => catalog.data?.priceGroups.filter((g) => g.kind === 'template') ?? [], [catalog.data]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalog.data?.services ?? []).filter(
      (s) => (kind === 'all' || s.kind === kind) && (showInactive || s.active) && (!q || s.name.toLowerCase().includes(q)),
    );
  }, [catalog.data, kind, showInactive, search]);

  if (!allowed) return <NoAccess />;

  return (
    <>
      <PageHeader
        title="Services"
        description="Services are the task names in Clockify; prices come from the Clockify project templates. Mark which are internal hours here."
      />
      {catalog.isError ? (
        <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />
      ) : !catalog.data ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-96" />
        </div>
      ) : catalog.data.services.length === 0 ? (
        <EmptyState icon={<Stethoscope />} title="No services yet">
          Services are the tasks on Clockify projects. They appear here after the next sync.
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-5">
          <PriceGroups catalog={catalog.data} />

          <section aria-labelledby="services-heading" className="flex min-h-80 flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <h2 id="services-heading" className="mr-auto flex items-center gap-2 self-center text-sm font-medium">
                <Stethoscope className="size-4 text-primary" aria-hidden="true" />
                Services
              </h2>
              <div className="flex items-center gap-2">
                <Switch id="services-inactive" checked={showInactive} onCheckedChange={setShowInactive} />
                <Label htmlFor="services-inactive" className="font-normal">
                  Show inactive
                </Label>
              </div>
              <Select value={kind} onValueChange={(v) => setKind(v as KindFilter)}>
                <SelectTrigger className="w-40" aria-label="Type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="client">Client services</SelectItem>
                  <SelectItem value="internal">Internal</SelectItem>
                </SelectContent>
              </Select>
              <div className="relative w-full sm:w-64">
                <Label htmlFor="services-search" className="sr-only">
                  Search services
                </Label>
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input id="services-search" type="search" placeholder="Search services" className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>

            <Card className="min-h-0 flex-1 gap-0 overflow-hidden py-0">
              <Table containerClassName="min-h-0 flex-1 overflow-auto">
                <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)] [&_tr]:border-b-0">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Service</TableHead>
                    <TableHead className="w-40">Type</TableHead>
                    {templates.map((g) => (
                      <TableHead key={g.id} className="w-32 text-right">
                        {g.name}
                      </TableHead>
                    ))}
                    <TableHead className="w-32 text-right">Sessions (90 days)</TableHead>
                    <TableHead className="w-28 text-right">Clients taking</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={4 + templates.length} className="py-10 text-center text-muted-foreground">
                        No services match.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">
                          <span className="flex items-center gap-2">
                            {s.name}
                            {!s.active && (
                              <Badge variant="outline" className="font-normal text-muted-foreground">
                                Inactive
                              </Badge>
                            )}
                          </span>
                        </TableCell>
                        <TableCell>
                          <KindCell service={s} canEdit={canEdit} />
                        </TableCell>
                        {templates.map((g) => (
                          <TableCell key={g.id} className="text-right tabular-nums">
                            {s.rates[g.id] !== undefined ? formatMoney(s.rates[g.id]!, s.currency) : <span className="text-muted-foreground">—</span>}
                          </TableCell>
                        ))}
                        <TableCell className="text-right tabular-nums">{s.sessions90d.toLocaleString()}</TableCell>
                        <TableCell className="text-right tabular-nums">{s.clientCount.toLocaleString()}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
              <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                Rates are per hour, from each “Project Template” project in Clockify. Change them in Clockify; they update here on the next sync.
              </p>
            </Card>
          </section>
        </div>
      )}
    </>
  );
}
