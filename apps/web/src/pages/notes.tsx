import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Calendar, Download, FileText, NotebookPen, Plus, Search, UserRound, X } from 'lucide-react';
import {
  can,
  countFilterConditions,
  emptyFilterTree,
  NOTE_ENTITY_LABELS,
  NOTE_ENTITY_TYPES,
  NOTE_READ_PERMISSION,
  type NoteEntityType,
  type NoteFilterField,
  type NoteFilterTree,
  type NoteSortKey,
  type NotesExport,
  type NotesQuery,
  type NotesQueryResponse,
  type NoteStatus,
  type NoteWithEntity,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { FilterChips, FilterMenu, PhoneSort, RowCards, SortHeader, StatusTabs, type FilterFieldDef } from '@/components/data-table';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { AddNoteDialog } from '@/components/notes/add-note-dialog';
import { NOTES_HELP } from '@/components/notes/help';
import { NOTE_ENTITY_ICONS, NoteRecordCell } from '@/components/notes/record-cell';
import { PhoneMore } from '@/components/phone-more';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { OverviewWithAppointment } from '@/components/upcoming-warnings';
import { ApiRequestError, api, apiBlob } from '@/lib/api';
import { useOpenClientProfile } from '@/lib/client-profile';
import { formatDate, formatRelative, formatTime } from '@/lib/format';
import { useCan, useCanAny, useSession } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

const NOTE_READ_PERMISSIONS = Object.values(NOTE_READ_PERMISSION);
const ALL_AUTHORS = 'all';

type StatusFilter = 'all' | NoteStatus;

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

const when = (iso: string) => `${formatDate(iso)} · ${formatTime(iso)}`;

const NOTE_FILTERS: FilterFieldDef<NoteFilterField>[] = [
  { key: 'record', label: 'Record', kind: 'text', icon: UserRound },
  { key: 'note', label: 'Note', kind: 'text', icon: FileText },
  { key: 'date', label: 'Date', kind: 'date', icon: Calendar },
];

const COLUMNS: { key: NoteSortKey; label: string; className: string }[] = [
  { key: 'record', label: 'Record', className: 'w-56' },
  { key: 'type', label: 'Type', className: 'w-28' },
  { key: 'note', label: 'Note', className: 'min-w-72' },
  { key: 'addedBy', label: 'Added by', className: 'w-44' },
  { key: 'date', label: 'Date & time', className: 'w-48' },
  { key: 'status', label: 'Status', className: 'w-28' },
];

const PHONE_COLUMNS = COLUMNS.map((c) => ({ key: c.key, label: c.label, width: 0, sortKey: c.key }));

const NOTE_EXPORT_COLUMNS = [
  { key: 'record', label: 'Record' },
  { key: 'type', label: 'Type' },
  { key: 'session', label: 'Appointment time' },
  { key: 'note', label: 'Note' },
  { key: 'author', label: 'Added by' },
  { key: 'createdAt', label: 'Date & time' },
  { key: 'status', label: 'Status' },
  { key: 'invalidReason', label: 'Invalid reason' },
  { key: 'invalidBy', label: 'Marked invalid by' },
  { key: 'invalidAt', label: 'Marked invalid at' },
];

export function NotesPage() {
  const allowed = useCanAny(NOTE_READ_PERMISSIONS);
  const canExport = useCan('data.export');
  const phone = usePhone();
  const { data: session } = useSession();
  const navigate = useNavigate();
  const openClientProfile = useOpenClientProfile();
  const queryClient = useQueryClient();
  const [exportOpen, setExportOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  /** The appointment open beside the table. */
  const [openAppointment, setOpenAppointment] = useState<string | null>(null);

  // Filters live in state only and are sent in the POST body so search text never sits in a URL.
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedTypes, setSelectedTypes] = useState<NoteEntityType[]>([]);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [authorId, setAuthorId] = useState<string>(ALL_AUTHORS);
  const [filterTree, setFilterTree] = useState<NoteFilterTree>(emptyFilterTree<NoteFilterField>());
  const [sort, setSort] = useState<NotesQuery['sort']>(undefined);
  const hasColumnFilter = countFilterConditions(filterTree) > 0;

  /** Dates start newest first, text A to Z; a third click goes back to newest notes first. */
  const toggleSort = (key: NoteSortKey) => {
    const first = key === 'date' ? 'desc' : 'asc';
    setSort((cur) => (cur?.key !== key ? { key, dir: first } : cur.dir === first ? { key, dir: first === 'asc' ? 'desc' : 'asc' } : undefined));
  };

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search), 200);
    return () => window.clearTimeout(id);
  }, [search]);

  const queryBody = useMemo<NotesQuery>(() => {
    const trimmed = debouncedSearch.trim();
    return {
      ...(selectedTypes.length ? { types: selectedTypes } : {}),
      status,
      ...(authorId !== ALL_AUTHORS ? { authorId } : {}),
      ...(trimmed ? { search: trimmed } : {}),
      ...(hasColumnFilter ? { filter: filterTree } : {}),
      ...(sort ? { sort } : {}),
      limit: 200,
    };
  }, [selectedTypes, status, authorId, debouncedSearch, filterTree, hasColumnFilter, sort]);

  const query = useQuery({
    queryKey: ['notes-query', queryBody],
    queryFn: () => api<NotesQueryResponse>('/notes/query', { method: 'POST', body: queryBody }),
    enabled: allowed,
    placeholderData: keepPreviousData,
    retry: (n, e) => !(e instanceof ApiRequestError && e.status === 403) && n < 2,
  });

  const sessionTypes = useMemo<NoteEntityType[]>(
    () => (session ? NOTE_ENTITY_TYPES.filter((t) => can(session.user.permissions, NOTE_READ_PERMISSION[t])) : []),
    [session],
  );

  const data = query.data;
  const availableTypes = data?.types ?? sessionTypes;
  const notes = data?.notes ?? [];
  const authors = data?.authors ?? [];
  const counts = data?.counts;
  const exportScopes = useMemo<ExportScopeOption[]>(
    // The list stops at the newest 200; the file has every match, so a full list has no exact count.
    () => [{ id: 'all', label: 'All notes matching these filters', count: notes.length, unknownCount: notes.length >= 200 }],
    [notes.length],
  );

  if (!allowed) return <NoAccess />;
  if (query.isError && query.error instanceof ApiRequestError && query.error.status === 403) return <NoAccess />;

  const hasFilters = !!search.trim() || selectedTypes.length > 0 || status !== 'all' || authorId !== ALL_AUTHORS || hasColumnFilter;

  const recordCell = ({ entity }: NoteWithEntity) => (
    <span className="flex min-w-0 items-center gap-1">
      <NoteRecordCell entity={entity} />
      {entity.type === 'client' && <OpenClientProfile clientId={entity.id} name={entity.name} />}
      {entity.type === 'staff' && <OpenStaffProfile staffId={entity.id} name={entity.name} />}
    </span>
  );

  const renderCellContent = (key: string, n: NoteWithEntity) => {
    const invalid = n.status === 'invalid';
    switch (key) {
      case 'record':
        return recordCell(n);
      case 'type':
        return (
          <Badge variant="outline" className="font-normal">
            {NOTE_ENTITY_LABELS[n.entity.type]}
          </Badge>
        );
      case 'note':
        return (
          <>
            <p className={cn('text-sm leading-relaxed break-words whitespace-pre-wrap', invalid && 'text-muted-foreground line-through')}>{n.body}</p>
            {invalid && n.invalid && (
              <p className="mt-1 text-xs text-destructive">
                Marked invalid by {n.invalid.by.name} · {when(n.invalid.at)} — {n.invalid.reason}
              </p>
            )}
          </>
        );
      case 'addedBy':
        return (
          <span className="flex items-center gap-2">
            <span
              className={cn(
                'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                invalid ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary',
              )}
              aria-hidden="true"
            >
              {initials(n.author.name)}
            </span>
            <span className="truncate">{n.author.name}</span>
          </span>
        );
      case 'date':
        return <span title={formatRelative(n.createdAt)}>{when(n.createdAt)}</span>;
      default:
        return invalid ? (
          <Badge variant="outline" className="border-destructive/30 bg-destructive/10 font-normal text-destructive">
            Invalid
          </Badge>
        ) : (
          <Badge variant="outline" className="border-transparent bg-primary/10 font-normal text-primary">
            Valid
          </Badge>
        );
    }
  };

  const typeFilter = availableTypes.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by record type">
          <span className="mr-1 text-xs font-medium text-muted-foreground">
            <HelpTarget help={NOTES_HELP.recordType}>Record type</HelpTarget>
          </span>
          <Button
            type="button"
            size="sm"
            variant={selectedTypes.length === 0 ? 'secondary' : 'outline'}
            className={cn('h-7 rounded-full px-3 text-xs', selectedTypes.length === 0 && 'border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15')}
            aria-pressed={selectedTypes.length === 0}
            onClick={() => setSelectedTypes([])}
          >
            All types
          </Button>
          {availableTypes.map((t) => {
            const Icon = NOTE_ENTITY_ICONS[t];
            const active = selectedTypes.includes(t);
            return (
              <Button
                key={t}
                type="button"
                size="sm"
                variant={active ? 'secondary' : 'outline'}
                className={cn('h-7 gap-1.5 rounded-full px-3 text-xs', active && 'border border-primary/30 bg-primary/10 text-primary hover:bg-primary/15')}
                aria-pressed={active}
                onClick={() => toggleType(t)}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {NOTE_ENTITY_LABELS[t]}
              </Button>
            );
          })}
        </div>
  );

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setSelectedTypes([]);
    setStatus('all');
    setAuthorId(ALL_AUTHORS);
    setFilterTree(emptyFilterTree<NoteFilterField>());
  };

  const toggleType = (t: NoteEntityType) => {
    setSelectedTypes((cur) => {
      const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t];
      // Selecting every allowed type is the same as showing all.
      return next.length === availableTypes.length ? [] : next;
    });
  };

  const closeAppointment = () => {
    setOpenAppointment(null);
    // It may have been moved, replaced or deleted from the pane.
    void queryClient.invalidateQueries({ queryKey: ['notes-query'] });
  };

  const openRecord = (entity: NoteWithEntity['entity']) => {
    switch (entity.type) {
      case 'client':
        openClientProfile(entity.id);
        return;
      case 'staff':
        void navigate({ to: '/staff/$staffId', params: { staffId: entity.id } });
        return;
      case 'location':
        void navigate({ to: '/locations', search: { location: entity.id } });
        return;
      case 'service':
        void navigate({ to: '/services', search: { service: entity.id } });
        return;
      case 'appointment':
        // Its id stays out of the URL, so it opens here instead of on Appointments.
        if (!entity.session?.deleted) setOpenAppointment(entity.id);
        return;
    }
  };

  return (
    <>
      <PageHeader
        help={NOTES_HELP.notesPage}
        title="Notes"
        description="Every note across the records you can read, newest first unless you sort a column. Click a row to open its record."
        actions={
            <div className="flex flex-wrap items-center gap-2">
              {counts && (
                <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                  <Badge variant="secondary" className="font-normal tabular-nums">
                    {counts.total.toLocaleString()} {counts.total === 1 ? 'note' : 'notes'}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={cn(
                      'font-normal tabular-nums',
                      counts.invalid > 0 ? 'border-destructive/30 bg-destructive/10 text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {counts.invalid.toLocaleString()} invalid
                  </Badge>
                </div>
              )}
              {canExport && (
                <span className="inline-flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    disabled={query.isPending || query.isPlaceholderData || query.isError || notes.length === 0}
                    onClick={() => setExportOpen(true)}
                  >
                    <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    <span>Export</span>
                  </Button>
                  <HelpTarget help={NOTES_HELP.export} label="Export">
                    {null}
                  </HelpTarget>
                </span>
              )}
              <Button type="button" size="sm" className="h-8 gap-1.5 text-xs" disabled={availableTypes.length === 0} onClick={() => setAdding(true)}>
                <Plus className="size-3.5" aria-hidden="true" />
                Add note
              </Button>
            </div>
        }
      />

      <section aria-label="Filter notes" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex max-w-full min-w-0 items-center gap-1.5 md:contents">
            <StatusTabs
              items={[
                { id: 'all', label: 'All' },
                { id: 'valid', label: 'Valid' },
                { id: 'invalid', label: 'Invalid' },
              ]}
              value={status}
              onChange={setStatus}
            />
            <HelpTarget help={NOTES_HELP.status} current={status} label="status filter">
              <span className="sr-only">Status filter</span>
            </HelpTarget>
          </div>

          <div className="flex w-full items-center gap-1 md:contents">
            <div className="relative min-w-0 flex-1 md:w-64 md:flex-none">
              <Label htmlFor="notes-search" className="sr-only">
                Search notes
              </Label>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="notes-search"
                type="search"
                placeholder="Search notes, records, authors…"
                className="h-8 pl-8 text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') e.currentTarget.blur();
                }}
                autoComplete="off"
              />
            </div>
            <HelpTarget help={NOTES_HELP.search} label="search">
              <span className="sr-only">Search</span>
            </HelpTarget>
          </div>

          <FilterMenu fields={NOTE_FILTERS} value={filterTree} onChange={setFilterTree} />

          <PhoneMore>
          <div className="flex items-center gap-1">
            <Select value={authorId} onValueChange={setAuthorId}>
              <SelectTrigger size="sm" className="h-8 w-44 text-xs max-md:w-48" aria-label="Filter by author">
                <SelectValue placeholder="All authors" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_AUTHORS}>All authors</SelectItem>
                {authors.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <HelpTarget help={NOTES_HELP.author} label="author filter">
              <span className="sr-only">Author filter</span>
            </HelpTarget>
          </div>

          <PhoneSort columns={PHONE_COLUMNS} sort={sort} onSort={setSort} />
          {phone && typeFilter}
          </PhoneMore>

          {hasFilters && (
            <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 px-2 text-xs text-muted-foreground" onClick={clearFilters}>
              <X className="size-3.5" aria-hidden="true" />
              Clear
            </Button>
          )}
        </div>

        <FilterChips fields={NOTE_FILTERS} value={filterTree} onChange={setFilterTree} />

        {!phone && typeFilter}
      </section>

      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.isPending && notes.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon={<NotebookPen />}
            title="No notes match these filters"
            action={
              <Button variant="outline" size="sm" onClick={clearFilters}>
                <X aria-hidden="true" /> Clear filters
              </Button>
            }
          >
            Try widening your search or clearing a filter.
          </EmptyState>
        ) : (
          <EmptyState icon={<NotebookPen />} title="No notes yet">
            Notes on clients, staff, locations, services and appointments appear here. Click Add note to write the first one.
          </EmptyState>
        )
      ) : (
        <OverviewWithAppointment openId={openAppointment} onClose={closeAppointment}>
        <Card className="gap-0 overflow-hidden py-0">
          {phone ? (
            <div className={cn('transition-opacity duration-(--dur-fast)', query.isPlaceholderData && 'opacity-60')}>
              <RowCards
                label="Notes"
                rows={notes}
                loading={query.isPending}
                columns={PHONE_COLUMNS}
                titleKey="record"
                badgeKey="status"
                wideKeys={['note']}
                renderCell={renderCellContent}
                rowId={(n) => n.id}
                rowLabel={(n) => n.entity.name}
                onOpen={(n) => openRecord(n.entity)}
              />
            </div>
          ) : (
          <Table containerClassName={cn('transition-opacity duration-(--dur-fast)', query.isPlaceholderData && 'opacity-60')}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {COLUMNS.map((c) => (
                  <TableHead key={c.key} className={c.className} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <SortHeader
                      label={c.label}
                      dir={sort?.key === c.key ? sort.dir : null}
                      onToggle={() => toggleSort(c.key)}
                      help={c.key === 'status' ? NOTES_HELP.statusColumn : undefined}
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
                        <TableCell key={j}>
                          <Skeleton className={cn('h-4', j === 2 ? 'w-full max-w-md' : 'w-full max-w-28')} />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                : notes.map((n) => {
                    const invalid = n.status === 'invalid';
                    return (
                      <TableRow
                        key={n.id}
                        tabIndex={0}
                        className="cursor-pointer transition-colors duration-(--dur-instant) focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none"
                        onClick={() => openRecord(n.entity)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openRecord(n.entity);
                          }
                        }}
                      >
                        <TableCell className="max-w-60 font-medium">
                          {recordCell(n)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-normal">
                            {NOTE_ENTITY_LABELS[n.entity.type]}
                          </Badge>
                        </TableCell>
                        <TableCell className="min-w-72 max-w-xl whitespace-normal">
                          <p className={cn('text-sm leading-relaxed break-words whitespace-pre-wrap', invalid && 'text-muted-foreground line-through')}>
                            {n.body}
                          </p>
                          {invalid && n.invalid && (
                            <p className="mt-1 text-xs text-destructive">
                              Marked invalid by {n.invalid.by.name} · {when(n.invalid.at)} — {n.invalid.reason}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="max-w-44">
                          <span className="flex items-center gap-2">
                            <span
                              className={cn(
                                'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                                invalid ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary',
                              )}
                              aria-hidden="true"
                            >
                              {initials(n.author.name)}
                            </span>
                            <span className="truncate">{n.author.name}</span>
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums" title={formatRelative(n.createdAt)}>
                          {when(n.createdAt)}
                        </TableCell>
                        <TableCell>
                          {invalid ? (
                            <Badge variant="outline" className="border-destructive/30 bg-destructive/10 font-normal text-destructive">
                              Invalid
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-transparent bg-primary/10 font-normal text-primary">
                              Valid
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
            </TableBody>
          </Table>
          )}
          {data && (
            <p className="border-t bg-card px-4 py-2 text-xs text-muted-foreground tabular-nums">
              Showing {notes.length.toLocaleString()} {notes.length === 1 ? 'note' : 'notes'}
              {notes.length >= 200 ? (sort ? ' (the first 200 in this order).' : ' (newest 200).') : '.'}
            </p>
          )}
        </Card>
        </OverviewWithAppointment>
      )}
      <AddNoteDialog
        open={adding}
        onClose={() => setAdding(false)}
        types={availableTypes}
        initialType={(selectedTypes.length === 1 ? selectedTypes[0] : availableTypes[0]) ?? 'client'}
      />
      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export notes"
          noun={['note', 'notes']}
          scopes={exportScopes}
          columns={NOTE_EXPORT_COLUMNS}
          filenamePrefix="notes"
          onExport={() => {
            const { limit: _, ...exportQuery } = queryBody;
            return apiBlob('/notes/export', { query: exportQuery } satisfies NotesExport);
          }}
        />
      )}
    </>
  );
}
