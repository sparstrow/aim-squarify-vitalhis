import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Calendar, Columns3, FileText, KeyRound, Loader2, ScrollText, Search, Shuffle, UserRound, X } from 'lucide-react';
import {
  CHANGE_RECORDS,
  CHANGE_TYPE_LABELS,
  CHANGE_TYPES,
  countFilterConditions,
  emptyFilterTree,
  flattenFilterConditions,
  setQuickFilterCondition,
  type ChangeFilterField,
  type ChangeFilterTree,
  type ChangeQueryResponse,
  type RecordChange,
} from '@vitalhis/shared';
import { FilterChips, FilterMenu, RowCards, type FilterFieldDef } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import type { HelpEntry } from '@/components/help/types';
import { ADMIN_HELP } from '@/components/locations/help';
import { api } from '@/lib/api';
import { usePhone } from '@/lib/use-media';

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const FILTERS: FilterFieldDef<ChangeFilterField>[] = [
  { key: 'key', label: 'Record key', kind: 'text', icon: KeyRound },
  { key: 'when', label: 'Date and time', kind: 'date', icon: Calendar },
  { key: 'user', label: 'User', kind: 'text', icon: UserRound },
  {
    key: 'record',
    label: 'Record type',
    kind: 'enum',
    icon: FileText,
    ops: ['is', 'is_not'],
    options: Object.entries(CHANGE_RECORDS)
      .map(([value, r]) => ({ value, label: r.label }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  },
  { key: 'field', label: 'Field', kind: 'text', icon: Columns3 },
  { key: 'type', label: 'Type of change', kind: 'enum', icon: Shuffle, ops: ['is', 'is_not'], options: CHANGE_TYPES.map((value) => ({ value, label: CHANGE_TYPE_LABELS[value] })) },
];

const COLUMNS = [
  { key: 'when', label: 'Date and time' },
  { key: 'user', label: 'User' },
  { key: 'record', label: 'Record type' },
  { key: 'key', label: 'Record key' },
  { key: 'field', label: 'Field' },
  { key: 'type', label: 'Type of change' },
  { key: 'old', label: 'Old value' },
  { key: 'new', label: 'New value' },
];

const COLUMN_HELP: Partial<Record<string, HelpEntry>> = {
  key: ADMIN_HELP.changeKey,
  old: ADMIN_HELP.changeValues,
};

/** The Audit log's Field changes view: one row per changed field, with the value before and after. */
export function FieldChanges() {
  const phone = usePhone();
  const [filter, setFilter] = useState<ChangeFilterTree>(emptyFilterTree<ChangeFilterField>());
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterField, setFilterField] = useState<ChangeFilterField | null>(null);
  const [typed, setTyped] = useState('');
  const hasFilter = countFilterConditions(filter) > 0;
  const searched = flattenFilterConditions(filter).find((c) => c.field === 'key')?.values[0] ?? '';

  const searchKey = (value: string) => {
    const v = value.trim();
    setTyped(v);
    setFilter((tree) => setQuickFilterCondition(tree, 'key', 'contains', v ? [v] : []));
  };
  const changeFilter = (tree: ChangeFilterTree) => {
    setTyped(flattenFilterConditions(tree).find((c) => c.field === 'key')?.values[0] ?? '');
    setFilter(tree);
  };
  const openFilter = (field: ChangeFilterField | null) => {
    setFilterField(field);
    setFilterOpen(true);
  };

  const query = useInfiniteQuery({
    queryKey: ['record-changes', filter],
    initialPageParam: { page: 1 } as { page: number; upTo?: string },
    queryFn: ({ pageParam }) =>
      api<ChangeQueryResponse>('/record-changes/query', { method: 'POST', body: { ...(hasFilter ? { filter } : {}), ...pageParam, limit: 100 } }),
    getNextPageParam: (last, pages) => (last.hasMore && last.upTo ? { page: pages.length + 1, upTo: last.upTo } : undefined),
    refetchOnWindowFocus: false,
  });
  const changes = query.data?.pages.flatMap((p) => p.changes) ?? [];

  const renderCell = (key: string, c: RecordChange) => {
    switch (key) {
      case 'when':
        return <span className="whitespace-nowrap tabular-nums" title={c.changedAt}>{dateFmt.format(new Date(c.changedAt))}</span>;
      case 'user':
        return c.actorEmail ?? <span className="text-muted-foreground">{c.source ?? 'System'}</span>;
      case 'record':
        return (
          <span className="block">
            {c.recordLabel}
            {c.about && <span className="block text-xs text-muted-foreground">{c.about}</span>}
          </span>
        );
      case 'key':
        return (
          <button
            type="button"
            className="block max-w-28 truncate text-left font-mono text-xs text-primary underline-offset-2 hover:underline"
            title={`${c.recordKey}: show every change to this record`}
            onClick={() => searchKey(c.recordKey)}
          >
            {c.recordKey}
          </button>
        );
      case 'field':
        return c.fieldLabel;
      case 'type':
        return CHANGE_TYPE_LABELS[c.type];
      default: {
        const value = key === 'old' ? c.oldValue : c.newValue;
        return value === null ? <span className="text-muted-foreground">—</span> : <span className="block max-w-56 min-w-36 whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</span>;
      }
    }
  };

  return (
    <>
      <div className="sticky top-0 z-20 -mx-3 -my-2 flex flex-wrap items-center gap-2 bg-background px-3 py-2 md:-mx-5 md:px-5">
        <form
          className="flex max-w-full items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            searchKey(typed);
          }}
        >
          <Input
            value={typed}
            onChange={(e) => (e.target.value ? setTyped(e.target.value) : searchKey(''))}
            placeholder="Search by record key"
            aria-label="Search by record key"
            className="h-8 w-72 max-w-full font-mono text-xs"
          />
          <Button type="submit" variant="outline" size="sm" className="h-8">
            <Search aria-hidden="true" /> Search
          </Button>
          <HelpTarget help={ADMIN_HELP.changeKey} label="Record key">
            {null}
          </HelpTarget>
        </form>
        <FilterMenu
          fields={FILTERS}
          value={filter}
          onChange={changeFilter}
          open={filterOpen}
          onOpenChange={(open) => (open ? openFilter(null) : setFilterOpen(false))}
          initialField={filterField}
        />
        <FilterChips fields={FILTERS} value={filter} onChange={changeFilter} onOpenField={openFilter} />
      </div>
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.isPending && changes.length === 0 && hasFilter ? (
        <EmptyState
          icon={<ScrollText />}
          title={searched ? 'No changes for this key' : 'No changes match these filters'}
          action={
            <Button variant="outline" size="sm" onClick={() => changeFilter(emptyFilterTree<ChangeFilterField>())}>
              <X aria-hidden="true" /> Clear filters
            </Button>
          }
        >
          Changes made before field changes were recorded aren’t listed here.
        </EmptyState>
      ) : !query.isPending && changes.length === 0 ? (
        <EmptyState icon={<ScrollText />} title="No field changes yet">Changes appear here from the day this was turned on.</EmptyState>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          {phone ? (
            <RowCards
              label="Field changes"
              rows={changes}
              loading={query.isPending}
              columns={COLUMNS}
              titleKey="field"
              badgeKey="type"
              wideKeys={['user', 'record', 'key', 'old', 'new']}
              renderCell={renderCell}
              rowId={(c) => c.id}
              rowLabel={(c) => `${c.recordLabel}: ${c.fieldLabel}`}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  {COLUMNS.map((c) => (
                    <TableHead key={c.key}>
                      {COLUMN_HELP[c.key] ? <HelpTarget help={COLUMN_HELP[c.key]!}>{c.label}</HelpTarget> : c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {query.isPending
                  ? Array.from({ length: 8 }, (_, i) => (
                      <TableRow key={i}>
                        {COLUMNS.map((c) => (
                          <TableCell key={c.key}>
                            <Skeleton className="h-4 w-full max-w-24" />
                          </TableCell>
                        ))}
                      </TableRow>
                    ))
                  : changes.map((change) => (
                      <TableRow key={change.id}>
                        {COLUMNS.map((c) => (
                          <TableCell key={c.key} className="align-top whitespace-normal">
                            {renderCell(c.key, change)}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
              </TableBody>
            </Table>
          )}
          {query.hasNextPage && (
            <div className="flex justify-center border-t p-3">
              <Button variant="outline" size="sm" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                {query.isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden="true" />}
                Load older changes
              </Button>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
