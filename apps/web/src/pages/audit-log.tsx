import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Calendar, CheckCircle2, Download, FileText, Globe, Loader2, ScrollText, UserRound, X, Zap } from 'lucide-react';
import {
  AUDIT_ACTIONS,
  AUDIT_KIND_LABELS,
  AUDIT_KINDS,
  countFilterConditions,
  emptyFilterTree,
  EXPORT_MAX_ROWS,
  setQuickFilterValues,
  type AuditColumn,
  type AuditEvent,
  type AuditExport,
  type AuditFilterField,
  type AuditFilterTree,
  type AuditKind,
  type AuditQueryResponse,
  type AuditSearch,
} from '@vitalhis/shared';
import { FilterChips, FilterMenu, PhoneSort, RowCards, SortHeader, StatusTabs, type FilterFieldDef, type StatusTabItem } from '@/components/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FieldChanges } from '@/components/field-changes';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import { api, apiBlob } from '@/lib/api';
import { AUDIT_ACTION_LABELS } from '@/lib/audit-labels';
import { useCan, useCanAll } from '@/lib/session';
import { usePhone } from '@/lib/use-media';

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

const OUTCOME_STYLE: Record<AuditEvent['outcome'], string> = {
  success: 'border-transparent bg-success/10 text-success',
  failure: 'border-transparent bg-warning/10 text-warning',
  denied: 'border-transparent bg-destructive/10 text-destructive',
};
const OUTCOME_LABEL: Record<AuditEvent['outcome'], string> = { success: 'Success', failure: 'Failed', denied: 'Denied' };

type View = 'events' | 'changes';
const VIEW_TABS: StatusTabItem<View>[] = [{ id: 'events', label: 'Events' }, { id: 'changes', label: 'Field changes' }];

type KindTab = 'all' | AuditKind;
const KIND_TABS: StatusTabItem<KindTab>[] = [{ id: 'all', label: 'All' }, ...AUDIT_KINDS.map((id) => ({ id, label: AUDIT_KIND_LABELS[id] }))];

const FILTERS: FilterFieldDef<AuditFilterField>[] = [
  { key: 'when', label: 'When', kind: 'date', icon: Calendar },
  { key: 'user', label: 'User', kind: 'text', icon: UserRound },
  {
    key: 'event',
    label: 'Event',
    kind: 'enum',
    icon: Zap,
    ops: ['is', 'is_not'],
    options: AUDIT_ACTIONS.map((a) => ({ value: a, label: AUDIT_ACTION_LABELS[a] ?? a })).sort((x, y) => x.label.localeCompare(y.label)),
  },
  { key: 'result', label: 'Result', kind: 'enum', icon: CheckCircle2, ops: ['is', 'is_not'], options: Object.entries(OUTCOME_LABEL).map(([value, label]) => ({ value, label })) },
  { key: 'record', label: 'Record', kind: 'text', icon: FileText },
  { key: 'ipAddress', label: 'IP address', kind: 'text', icon: Globe },
];

const COLUMNS: { key: AuditColumn; label: string; className?: string }[] = [
  { key: 'when', label: 'When', className: 'w-48' },
  { key: 'user', label: 'User' },
  { key: 'event', label: 'Event' },
  { key: 'result', label: 'Result', className: 'w-28' },
  { key: 'record', label: 'Record', className: 'hidden lg:table-cell' },
  { key: 'ipAddress', label: 'IP address', className: 'hidden md:table-cell' },
];

const PHONE_COLUMNS = COLUMNS.map((c) => ({ key: c.key, label: c.label, width: 0, sortKey: c.key }));

const AUDIT_EXPORT_COLUMNS = [
  { key: 'when', label: 'When' },
  { key: 'user', label: 'User' },
  { key: 'event', label: 'Event' },
  { key: 'result', label: 'Result' },
  { key: 'record', label: 'Record' },
  { key: 'ipAddress', label: 'IP address' },
];

export function AuditLogPage() {
  const allowed = useCanAll(['audit.read', 'settings.access']);
  const phone = usePhone();
  const canExport = useCan('data.export');
  const [view, setView] = useState<View>('events');
  const [exportOpen, setExportOpen] = useState(false);
  const [filterTree, setFilterTree] = useState<AuditFilterTree>(emptyFilterTree<AuditFilterField>());
  const [kind, setKind] = useState<KindTab>('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterField, setFilterField] = useState<AuditFilterField | null>(null);
  const [sort, setSort] = useState<AuditSearch['sort']>(undefined);
  // The tab is one more condition on top of the Filter menu's.
  const filter = setQuickFilterValues(filterTree, 'kind', kind === 'all' ? [] : [kind]);
  const hasFilter = countFilterConditions(filter) > 0;
  const search: AuditSearch = { ...(hasFilter ? { filter } : {}), ...(sort ? { sort } : {}) };

  const openFilter = (field: AuditFilterField | null) => {
    setFilterField(field);
    setFilterOpen(true);
  };
  const clearFilters = () => {
    setFilterTree(emptyFilterTree<AuditFilterField>());
    setKind('all');
  };

  const toggleSort = (key: AuditColumn) => {
    const first = key === 'when' ? 'desc' : 'asc';
    setSort((cur) => (cur?.key !== key ? { key, dir: first } : cur.dir === first ? { key, dir: first === 'asc' ? 'desc' : 'asc' } : undefined));
  };

  const query = useInfiniteQuery({
    queryKey: ['audit-events', search],
    enabled: allowed && view === 'events',
    initialPageParam: { page: 1 } as { page: number; upTo?: string },
    queryFn: ({ pageParam }) => api<AuditQueryResponse>('/audit-events/query', { method: 'POST', body: { ...search, ...pageParam, limit: 50 } }),
    getNextPageParam: (last, pages) => (last.hasMore && last.upTo ? { page: pages.length + 1, upTo: last.upTo } : undefined),
    refetchOnWindowFocus: false,
  });

  const events = query.data?.pages.flatMap((p) => p.events) ?? [];
  const renderCell = (key: string, e: AuditEvent) => {
    switch (key) {
      case 'when':
        return <span className="tabular-nums" title={e.occurredAt}>{dateFmt.format(new Date(e.occurredAt))}</span>;
      case 'user':
        return e.actorEmail ?? <span className="text-muted-foreground">{e.metadata.via === 'cli' ? 'Command line' : 'Unknown'}</span>;
      case 'event':
        return AUDIT_ACTION_LABELS[e.action] ?? e.action;
      case 'result':
        return <Badge variant="outline" className={OUTCOME_STYLE[e.outcome]}>{OUTCOME_LABEL[e.outcome]}</Badge>;
      case 'record':
        return <span className="font-mono text-xs text-muted-foreground">{e.entityType ? `${e.entityType}${e.entityId ? `:${e.entityId}` : ''}` : '—'}</span>;
      default:
        return <span className="font-mono text-xs text-muted-foreground">{e.ipAddress ?? '—'}</span>;
    }
  };
  // The log grows as it is read (viewing it is itself an event), so 'all' never shows a number.
  const exportScopes = useMemo<ExportScopeOption[]>(
    () => [
      { id: 'page', label: 'Events loaded on screen', count: events.length },
      { id: 'all', label: hasFilter ? 'Matching events, up to 10,000' : sort ? 'All events in this order, up to 10,000' : 'Newest events, up to 10,000', count: query.hasNextPage ? EXPORT_MAX_ROWS : events.length, unknownCount: true },
    ],
    [events.length, query.hasNextPage, hasFilter, sort],
  );

  if (!allowed) return <NoAccess />;

  return (
    <>
      <PageHeader
        compact
        help={ADMIN_HELP.auditLog}
        title="Audit log"
        actions={
          canExport && view === 'events' ? (
            <span className="inline-flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                disabled={query.isPending || query.isError || events.length === 0}
                onClick={() => setExportOpen(true)}
              >
                <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Export</span>
              </Button>
              <HelpTarget help={ADMIN_HELP.auditExport} label="Export">
                {null}
              </HelpTarget>
            </span>
          ) : undefined
        }
      />
      <div className="flex items-center gap-1">
        <StatusTabs label="What to show" items={VIEW_TABS} value={view} onChange={setView} />
        <HelpTarget help={ADMIN_HELP.auditView} label="What to show">
          {null}
        </HelpTarget>
      </div>
      {view === 'changes' ? (
        <FieldChanges />
      ) : (
        <>
          {/* Stays in view: the log is long, and the filters are how to find anything in it. */}
          <div className="sticky top-0 z-20 -mx-3 -my-2 flex flex-wrap items-center gap-2 bg-background px-3 py-2 md:-mx-5 md:px-5">
            <div className="flex max-w-full min-w-0 items-center gap-1">
              <StatusTabs label="Kind of event" items={KIND_TABS} value={kind} onChange={setKind} />
              <HelpTarget help={ADMIN_HELP.auditKind} label="Kind of event">
                {null}
              </HelpTarget>
            </div>
            <FilterMenu
              fields={FILTERS}
              value={filterTree}
              onChange={setFilterTree}
              open={filterOpen}
              onOpenChange={(open) => (open ? openFilter(null) : setFilterOpen(false))}
              initialField={filterField}
            />
            <PhoneSort columns={PHONE_COLUMNS} sort={sort} onSort={setSort} />
            <FilterChips fields={FILTERS} value={filterTree} onChange={setFilterTree} onOpenField={openFilter} />
          </div>
          {query.isError ? (
            <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
          ) : !query.isPending && events.length === 0 && hasFilter ? (
            <EmptyState
              icon={<ScrollText />}
              title="No events match these filters"
              action={
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  <X aria-hidden="true" /> Clear filters
                </Button>
              }
            >
              Try widening your filters.
            </EmptyState>
          ) : !query.isPending && events.length === 0 ? (
            <EmptyState icon={<ScrollText />} title="No events yet">Events appear here as people use the app.</EmptyState>
          ) : (
            <>
            <Card className="gap-0 overflow-hidden py-0">
              {phone ? (
                <RowCards
                  label="Audit events"
                  rows={events}
                  loading={query.isPending}
                  columns={PHONE_COLUMNS}
                  titleKey="when"
                  badgeKey="result"
                  wideKeys={['user', 'event', 'record']}
                  renderCell={renderCell}
                  rowId={(e) => e.id}
                  rowLabel={(e) => AUDIT_ACTION_LABELS[e.action] ?? e.action}
                />
              ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {COLUMNS.map((c) => (
                      <TableHead key={c.key} className={c.className} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <SortHeader
                          label={c.label}
                          dir={sort?.key === c.key ? sort.dir : null}
                          onToggle={() => toggleSort(c.key)}
                          help={c.key === 'result' ? ADMIN_HELP.auditResult : c.key === 'record' ? ADMIN_HELP.auditRecord : undefined}
                        />
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {query.isPending
                    ? Array.from({ length: 8 }, (_, i) => (
                        <TableRow key={i}>
                          {Array.from({ length: 6 }, (__, j) => (
                            <TableCell key={j} className={j === 4 ? 'hidden lg:table-cell' : j === 5 ? 'hidden md:table-cell' : undefined}>
                              <Skeleton className="h-4 w-full max-w-32" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ))
                    : events.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell className="whitespace-nowrap tabular-nums" title={e.occurredAt}>
                            {dateFmt.format(new Date(e.occurredAt))}
                          </TableCell>
                          <TableCell className="max-w-44 truncate" title={e.actorEmail ?? undefined}>{e.actorEmail ?? <span className="text-muted-foreground">{e.metadata.via === 'cli' ? 'Command line' : 'Unknown'}</span>}</TableCell>
                          <TableCell className="min-w-44 whitespace-normal">{AUDIT_ACTION_LABELS[e.action] ?? e.action}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={OUTCOME_STYLE[e.outcome]}>{OUTCOME_LABEL[e.outcome]}</Badge>
                          </TableCell>
                          <TableCell className="hidden max-w-40 truncate font-mono text-xs text-muted-foreground lg:table-cell">
                            {e.entityType ? `${e.entityType}${e.entityId ? `:${e.entityId}` : ''}` : '—'}
                          </TableCell>
                          <TableCell className="hidden font-mono text-xs text-muted-foreground md:table-cell">{e.ipAddress ?? '—'}</TableCell>
                        </TableRow>
                      ))}
                </TableBody>
              </Table>
              )}
              {query.hasNextPage && (
                <div className="flex justify-center border-t p-3">
                  <Button variant="outline" size="sm" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                    {query.isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden="true" />}
                    {sort ? 'Load more events' : 'Load older events'}
                  </Button>
                </div>
              )}
            </Card>
            </>
          )}
        </>
      )}
      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export audit log"
          phi={false}
          noun={['event', 'events']}
          scopes={exportScopes}
          columns={AUDIT_EXPORT_COLUMNS}
          filenamePrefix="audit-log"
          onExport={(scope) =>
            apiBlob(
              '/audit-events/export',
              (scope === 'page' ? { scope: 'page', ids: events.map((e) => e.id) } : { scope: 'all', query: search }) satisfies AuditExport,
            )
          }
        />
      )}
    </>
  );
}
