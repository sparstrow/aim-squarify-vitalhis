import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import {
  AlertTriangle,
  Building2,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Download,
  Info,
  Link2,
  Link2Off,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { countFilterConditions, emptyFilterTree, roomsCapacity, type FilterTree, type Location, type LocationsResponse, type LocationUsage, type Room, type RoomsExport, type Unit, type UsageCounts } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, NoAccess, PageHeader } from '@/components/states';
import { evaluateFilterTree, FilterChips, FilterMenu, PhoneSort, RowCards, SortHeader, type EvalFieldMap, type FilterFieldDef } from '@/components/data-table';
import { ExportDialog, type ExportScopeOption } from '@/components/export/export-dialog';
import { SectionTabs } from '@/components/section-tabs';
import { HelpTarget } from '@/components/help/help-target';
import { ADMIN_HELP } from '@/components/locations/help';
import type { HelpEntry } from '@/components/help/types';
import { LocationDialog, RemoveDialog, RoomDialog, UnitDialog } from '@/components/locations/dialogs';
import { HoursTab, hoursSummary } from '@/components/locations/hours';
import { NotesSection } from '@/components/notes/notes-section';
import { apiBlob } from '@/lib/api';
import { disciplineTone, locationsQuery, normValue, useLocationUsage, weekEnd, weekOf } from '@/lib/locations';
import { formatTime } from '@/lib/format';
import { useCan } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

/**
 * Locations (/locations): Location → Unit → Room, with capacity in sessions at once, opening hours
 * and holidays, and how full each place got in a week. Sessions are linked through Clockify's
 * Location and Room no. fields. Ids of locations and units are in the URL (not PHI).
 */

export const LOCATION_TABS = ['overview', 'hours'] as const;
type LocationTab = (typeof LOCATION_TABS)[number];

type Disciplines = LocationsResponse['disciplines'];
type DialogState =
  | { kind: 'location'; location: Location | null }
  | { kind: 'unit'; location: Location; unit: Unit | null }
  | { kind: 'room'; location: Location; room: Room | null; unitId: string | null; clockifyValue?: string }
  | { kind: 'remove'; title: string; description: string; path: string; done: string; after?: () => void };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function LocationsPage() {
  const allowed = useCan('locations.read');
  const canEdit = useCan('locations.edit');
  const search = useSearch({ from: '/app/locations' });
  const navigate = useNavigate();
  const query = useQuery({ ...locationsQuery, enabled: allowed });
  const [monday, setMonday] = useState(() => weekOf(new Date()));
  const usage = useLocationUsage(monday, allowed);
  const [dialog, setDialog] = useState<DialogState | null>(null);

  const go = (next: { location?: string; unit?: string; tab?: LocationTab }) =>
    void navigate({ to: '/locations', search: { location: next.location, unit: next.unit, tab: next.tab === 'overview' ? undefined : next.tab } });

  if (!allowed) return <NoAccess />;

  const data = query.data;
  const location = data?.locations.find((l) => l.id === search.location);
  const unit = location?.units.find((u) => u.id === search.unit);
  const usageOf = (id: string) => usage.data?.locations.find((u) => u.locationId === id);

  return (
    <>
      <PageHeader
        title="Locations"
        tabTitle={unit && location ? `${unit.name} · ${location.name}` : location ? location.name : undefined}
        help={ADMIN_HELP.locations}
        description="Where sessions happen, and how full rooms get. Linked to Clockify’s Location and Room no. fields."
        actions={
          canEdit && data ? (
            <Button size="sm" onClick={() => setDialog({ kind: 'location', location: null })}>
              <Plus aria-hidden="true" />
              Add location
            </Button>
          ) : undefined
        }
      />
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !data ? (
        <div className="grid gap-4 xl:grid-cols-[15rem_1fr]" aria-busy="true" aria-label="Loading locations">
          <Skeleton className="hidden h-72 xl:block" />
          <div className="space-y-4">
            <Skeleton className="h-8 w-64" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-40" />
              <Skeleton className="h-40" />
            </div>
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 items-start gap-4 xl:grid-cols-[15rem_1fr]">
          <StructureTree locations={data.locations} selected={{ location: location?.id, unit: unit?.id }} go={go} />
          <div className="min-w-0 space-y-4">
            <Breadcrumb location={location} unit={unit} go={go} />
            {search.location && !location ? (
              <EmptyState icon={<MapPin />} title="This location doesn’t exist" action={<Button variant="outline" size="sm" onClick={() => go({})}>All locations</Button>}>
                It may have been removed, or the link is old.
              </EmptyState>
            ) : location ? (
              <LocationView
                key={location.id}
                data={data}
                location={location}
                unit={unit}
                tab={search.tab ?? 'overview'}
                usage={usageOf(location.id)}
                usageState={usage}
                monday={monday}
                setMonday={setMonday}
                canEdit={canEdit}
                go={go}
                open={setDialog}
              />
            ) : (
              <AllLocations data={data} usageOf={usageOf} usageLoading={usage.isPending} canEdit={canEdit} go={go} open={setDialog} />
            )}
          </div>
        </div>
      )}
      {dialog?.kind === 'location' && (
        <LocationDialog location={dialog.location} onClose={() => setDialog(null)} onSaved={(l) => !dialog.location && go({ location: l.id })} />
      )}
      {dialog?.kind === 'unit' && <UnitDialog location={dialog.location} unit={dialog.unit} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'room' && data && (
        <RoomDialog
          location={dialog.location}
          room={dialog.room}
          defaultUnitId={dialog.unitId}
          initialValue={dialog.clockifyValue}
          disciplines={data.disciplines}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveDialog title={dialog.title} description={dialog.description} path={dialog.path} done={dialog.done} onRemoved={dialog.after} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

// ─── Left: structure tree ───

function StructureTree({
  locations,
  selected,
  go,
}: {
  locations: Location[];
  selected: { location?: string; unit?: string };
  go: (s: { location?: string; unit?: string }) => void;
}) {
  const Row = ({ depth, icon, label, meta, active, onClick }: { depth: number; icon: ReactNode; label: string; meta?: number; active: boolean; onClick: () => void }) => (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-sm transition-colors duration-(--dur-fast) ease-(--ease-standard) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4 [&>svg]:shrink-0',
        active ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted',
      )}
      style={{ paddingLeft: `${0.5 + depth * 1}rem` }}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{meta}</span>}
    </button>
  );
  return (
    <Card className="hidden gap-0 py-2 xl:sticky xl:top-0 xl:flex">
      <nav aria-label="Locations structure" className="px-2">
        <p className="px-2 pt-1 pb-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase"><HelpTarget help={ADMIN_HELP.locationsStructure}>Structure</HelpTarget></p>
        <Row depth={0} icon={<Building2 aria-hidden="true" />} label="All locations" active={!selected.location} onClick={() => go({})} />
        {locations.map((l) => (
          <div key={l.id}>
            <Row
              depth={0}
              icon={<MapPin aria-hidden="true" />}
              label={l.name}
              meta={l.rooms.length}
              active={selected.location === l.id && !selected.unit}
              onClick={() => go({ location: l.id })}
            />
            {selected.location === l.id &&
              l.units.map((u) => (
                <Row
                  key={u.id}
                  depth={1}
                  icon={<Building2 aria-hidden="true" />}
                  label={u.name}
                  meta={l.rooms.filter((r) => r.unitId === u.id).length}
                  active={selected.unit === u.id}
                  onClick={() => go({ location: l.id, unit: u.id })}
                />
              ))}
          </div>
        ))}
        {locations.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No locations yet.</p>}
      </nav>
    </Card>
  );
}

function Breadcrumb({ location, unit, go }: { location?: Location; unit?: Unit; go: (s: { location?: string; unit?: string }) => void }) {
  const crumbs = [
    { label: 'All locations', onClick: () => go({}) },
    ...(location ? [{ label: location.name, onClick: () => go({ location: location.id }) }] : []),
    ...(location && unit ? [{ label: unit.name, onClick: () => go({ location: location.id, unit: unit.id }) }] : []),
  ];
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1 text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.label + i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />}
              {last ? (
                <span aria-current="page" className="font-medium">
                  {c.label}
                </span>
              ) : (
                <button type="button" onClick={c.onClick} className="text-muted-foreground hover:text-foreground hover:underline">
                  {c.label}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// ─── All locations ───

function AllLocations({
  data,
  usageOf,
  usageLoading,
  canEdit,
  go,
  open,
}: {
  data: LocationsResponse;
  usageOf: (id: string) => LocationUsage | undefined;
  usageLoading: boolean;
  canEdit: boolean;
  go: (s: { location?: string }) => void;
  open: (d: DialogState) => void;
}) {
  return (
    <>
      {data.locations.length === 0 ? (
        <EmptyState
          icon={<MapPin />}
          title="No locations yet"
          action={canEdit ? <Button size="sm" onClick={() => open({ kind: 'location', location: null })}>Add location</Button> : undefined}
        >
          Add each clinic site with the value staff use in Clockify’s Location field.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.locations.map((l) => {
            const u = usageOf(l.id);
            return (
              <button
                key={l.id}
                type="button"
                onClick={() => go({ location: l.id })}
                className="group rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <Card className="h-full gap-3 transition-shadow duration-(--dur-fast) ease-(--ease-standard) group-hover:shadow-md">
                  <CardHeader className="flex flex-row items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary" aria-hidden="true">
                      <MapPin className="size-4" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <CardTitle className="truncate text-base">{l.name}</CardTitle>
                      <CardDescription className="truncate">{l.address ?? hoursSummary(l.hours)}</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <MiniMap rooms={l.rooms} disciplines={data.disciplines} />
                    <dl className="grid grid-cols-3 gap-2 text-center text-xs">
                      <Metric label="Units" value={l.units.length} />
                      <Metric label="Rooms" value={l.rooms.length} />
                      <Metric label="At once" value={roomsCapacity(l.rooms)} />
                    </dl>
                    <p className="text-xs text-muted-foreground">
                      This week: {usageLoading ? '…' : u ? `${plural(u.total.sessions, 'session')} · busiest ${u.total.peak} at once` : 'no sessions'}
                    </p>
                  </CardContent>
                </Card>
              </button>
            );
          })}
        </div>
      )}
      <ClockifyCard data={data} canEdit={canEdit} open={open} />
    </>
  );
}

function Metric({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-md bg-muted/60 py-1.5">
      <dd className="text-base font-semibold tabular-nums">{value}</dd>
      <dt className="text-muted-foreground">{label}</dt>
    </div>
  );
}

/** Rooms as tiles, wider for more capacity, coloured by their first discipline. */
function MiniMap({ rooms, disciplines, className }: { rooms: Room[]; disciplines: Disciplines; className?: string }) {
  const phone = usePhone();
  if (!rooms.length)
    return <div className={cn('flex h-16 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground', className)}>No rooms yet</div>;
  return (
    <div className={cn('flex flex-wrap gap-1 rounded-md border bg-muted/30 p-1.5', className)} aria-hidden="true">
      {rooms.map((r) => (
        <div
          key={r.id}
          title={`${r.name} · ${plural(r.capacity, 'session')} at once`}
          className={cn('flex h-7 min-w-0 items-center justify-center truncate rounded-sm border px-1 text-[10px] font-medium max-md:block max-md:text-left max-md:leading-[1.625rem]', disciplineTone(disciplines, r.disciplineIds[0]).tile)}
          style={phone ? { flexGrow: 1, flexBasis: 'calc(50% - 0.125rem)' } : { flexGrow: r.capacity, flexBasis: `${r.capacity * 1.75}rem` }}
        >
          {r.name.replace(/\s+room$/i, '')}
        </div>
      ))}
    </div>
  );
}

// ─── One location (or one unit of it) ───

function LocationView({
  data,
  location,
  unit,
  tab,
  usage,
  usageState,
  monday,
  setMonday,
  canEdit,
  go,
  open,
}: {
  data: LocationsResponse;
  location: Location;
  unit: Unit | undefined;
  tab: LocationTab;
  usage: LocationUsage | undefined;
  usageState: ReturnType<typeof useLocationUsage>;
  monday: string;
  setMonday: (m: string) => void;
  canEdit: boolean;
  go: (s: { location?: string; unit?: string; tab?: LocationTab }) => void;
  open: (d: DialogState) => void;
}) {
  const rooms = unit ? location.rooms.filter((r) => r.unitId === unit.id) : location.rooms;
  const capacity = roomsCapacity(rooms);
  const roomUsage = (id: string) => usage?.rooms.find((r) => r.roomId === id);
  // For a unit, add up its rooms; for the location, use the location-wide count (it includes sessions without a room).
  const week: UsageCounts | undefined = unit
    ? usage && {
        sessions: rooms.reduce((n, r) => n + (roomUsage(r.id)?.sessions ?? 0), 0),
        peak: Math.max(0, ...rooms.map((r) => roomUsage(r.id)?.peak ?? 0)),
        peakAt: null,
        overCapacityMinutes: rooms.reduce((n, r) => n + (roomUsage(r.id)?.overCapacityMinutes ?? 0), 0),
      }
    : usage?.total;
  const groups: { unit: Unit | null; rooms: Room[] }[] = unit
    ? [{ unit, rooms }]
    : [
        ...(location.rooms.some((r) => !r.unitId) || !location.units.length ? [{ unit: null, rooms: location.rooms.filter((r) => !r.unitId) }] : []),
        ...location.units.map((u) => ({ unit: u, rooms: location.rooms.filter((r) => r.unitId === u.id) })),
      ];

  const title = unit ? unit.name : location.name;
  const removeLocation = () =>
    open({
      kind: 'remove',
      title: `Remove ${location.name}?`,
      description: `Its ${plural(location.units.length, 'unit')} and ${plural(location.rooms.length, 'room')} go too. Sessions in Clockify keep their Location value; the audit log keeps a record.`,
      path: `/locations/${location.id}`,
      done: 'Location removed',
      after: () => go({}),
    });
  const removeUnit = (u: Unit) =>
    open({
      kind: 'remove',
      title: `Remove ${u.name}?`,
      description: `Its rooms stay at ${location.name}, without a unit.`,
      path: `/locations/${location.id}/units/${u.id}`,
      done: 'Unit removed',
      after: () => go({ location: location.id }),
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {unit ? <span>Unit at {location.name}</span> : location.address && <span>{location.address}</span>}
            <span className="inline-flex items-center gap-1">
              <Link2 className="size-3.5" aria-hidden="true" />
              <HelpTarget help={ADMIN_HELP.clockifyLocation}>Clockify Location:</HelpTarget> <code className="rounded bg-muted px-1 font-mono text-xs text-foreground">{location.clockifyValue}</code>
            </span>
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2 max-md:w-full">
            {unit ? (
              <>
                <Button variant="outline" size="sm" onClick={() => open({ kind: 'unit', location, unit })}>
                  <Pencil aria-hidden="true" />
                  Rename
                </Button>
                <Button variant="outline" size="sm" onClick={() => removeUnit(unit)}>
                  <Trash2 aria-hidden="true" />
                  Remove
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" size="sm" onClick={() => open({ kind: 'location', location })}>
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
                <Button variant="outline" size="sm" onClick={() => open({ kind: 'unit', location, unit: null })}>
                  <Building2 aria-hidden="true" />
                  Add unit
                </Button>
                <Button variant="outline" size="icon" onClick={removeLocation} aria-label={`Remove ${location.name}`} title="Remove location">
                  <Trash2 aria-hidden="true" />
                </Button>
              </>
            )}
            <Button size="sm" onClick={() => open({ kind: 'room', location, room: null, unitId: unit?.id ?? null })}>
              <Plus aria-hidden="true" />
              Add room
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<DoorOpen />} value={rooms.length} label={unit || !location.units.length ? 'Rooms' : `Rooms in ${plural(location.units.length, 'unit')}`} />
        <Stat icon={<Users />} value={capacity} label="Capacity (at once)" help={ADMIN_HELP.capacity} />
        <Stat icon={<MapPin />} value={usageState.isPending ? '…' : (week?.sessions ?? 0).toLocaleString()} label="Sessions this week" help={ADMIN_HELP.sessionsThisWeek} />
        <Stat
          icon={<AlertTriangle />}
          value={usageState.isPending ? '…' : `${week?.peak ?? 0} / ${capacity}`}
          label="Busiest this week"
          help={ADMIN_HELP.busiest}
          warn={!!week && week.peak > capacity}
        />
      </div>

      {!unit && (
        <SectionTabs
          tabs={[
            { id: 'overview', label: 'Overview' },
            { id: 'hours', label: 'Hours' },
          ]}
          active={tab}
          onChange={(t) => go({ location: location.id, tab: t })}
          label="Location sections"
          idPrefix="location-tab"
        />
      )}
      <div role={unit ? undefined : 'tabpanel'} id={`location-tab-${tab}`} aria-labelledby={unit ? undefined : `location-tab-btn-${tab}`} className="space-y-4">
        {tab === 'hours' && !unit ? (
          <HoursTab key={location.id} location={location} canEdit={canEdit} />
        ) : (
          <>
            <WeekNav monday={monday} setMonday={setMonday} fetching={usageState.isFetching} />
            {usageState.isError && <ErrorState message={usageState.error.message} onRetry={() => void usageState.refetch()} />}
            {!unit && usage && <DayStrip usage={usage} capacity={capacity} />}
            {!unit && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {groups.map((g) => (
                  <button
                    key={g.unit?.id ?? 'none'}
                    type="button"
                    disabled={!g.unit}
                    onClick={() => g.unit && go({ location: location.id, unit: g.unit.id })}
                    className="group rounded-xl text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default"
                  >
                    <Card className="h-full gap-3 py-4 transition-shadow duration-(--dur-fast) ease-(--ease-standard) group-enabled:group-hover:shadow-md">
                      <CardHeader className="px-4">
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <Building2 className="size-4 text-muted-foreground" aria-hidden="true" />
                          {g.unit?.name ?? (location.units.length ? 'Not in a unit' : location.name)}
                        </CardTitle>
                        <CardDescription className="text-xs">
                          {plural(g.rooms.length, 'room')} · {plural(roomsCapacity(g.rooms), 'session')} at once
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="px-4">
                        <MiniMap rooms={g.rooms} disciplines={data.disciplines} />
                      </CardContent>
                    </Card>
                  </button>
                ))}
              </div>
            )}
            <RoomsTable
              rooms={rooms}
              location={location}
              unitId={unit?.id ?? null}
              unitName={unit?.name}
              monday={monday}
              showUnit={!unit && location.units.length > 0}
              disciplines={data.disciplines}
              roomUsage={roomUsage}
              usageLoading={usageState.isPending}
              withoutRoom={unit ? undefined : usage?.withoutRoom}
              canEdit={canEdit}
              open={open}
            />
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              Capacity counts sessions at once. A child with their therapist is one session; an assistant or supervisor joining, or a dyad (one therapist with
              two children), is still one. Sessions are matched to rooms by Clockify’s Room no. field.
            </p>
            {!unit && (
              <Card>
                <CardContent>
                  <NotesSection entityType="location" entityId={location.id} recordName={location.name} />
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ icon, value, label, warn, help }: { icon: ReactNode; value: ReactNode; label: string; warn?: boolean; help?: HelpEntry }) {
  return (
    <Card className="gap-1 py-3">
      <CardContent className="flex items-center gap-3 px-4">
        <span
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-md max-md:hidden [&>svg]:size-4', warn ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary')}
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0">
          <p className={cn('text-xl font-semibold tabular-nums', warn && 'text-destructive')}>{value}</p>
          <p className="text-xs leading-tight text-muted-foreground">{help ? <HelpTarget help={help}>{label}</HelpTarget> : label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function WeekNav({ monday, setMonday, fetching }: { monday: string; setMonday: (m: string) => void; fetching: boolean }) {
  const start = new Date(`${monday}T00:00:00`);
  const shift = (days: number) => setMonday(format(addDays(start, days), 'yyyy-MM-dd'));
  const thisWeek = weekOf(new Date());
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="icon" className="size-8" onClick={() => shift(-7)} aria-label="Previous week">
        <ChevronLeft aria-hidden="true" />
      </Button>
      <Button variant="outline" size="icon" className="size-8" onClick={() => shift(7)} aria-label="Next week">
        <ChevronRight aria-hidden="true" />
      </Button>
      <span className="text-sm font-medium" aria-live="polite">
        {format(start, 'MMM d')} – {format(new Date(`${weekEnd(monday)}T00:00:00`), 'MMM d, yyyy')}
      </span>
      {monday !== thisWeek && (
        <Button variant="ghost" size="sm" onClick={() => setMonday(thisWeek)}>
          This week
        </Button>
      )}
      {fetching && <span className="text-xs text-muted-foreground">Updating…</span>}
    </div>
  );
}

/** Seven small bars: the busiest moment of each day against capacity. */
function DayStrip({ usage, capacity }: { usage: LocationUsage; capacity: number }) {
  // Leave headroom above the capacity line so it shows.
  const max = Math.max(capacity * 1.15, ...usage.days.map((d) => d.peak), 1);
  return (
    <Card className="py-3">
      <CardContent className="px-4">
        <ul className="grid grid-cols-7 gap-2" aria-label="Busiest moment each day">
          {usage.days.map((d) => {
            const over = d.peak > capacity;
            return (
              <li key={d.date} className="flex flex-col items-center gap-1 text-xs">
                <div className="relative flex h-16 w-full max-w-10 items-end overflow-hidden rounded-sm bg-muted" title={`${d.sessions} sessions, busiest ${d.peak} at once`}>
                  <div
                    className={cn('w-full rounded-sm transition-[height] duration-(--dur-base) ease-(--ease-standard)', over ? 'bg-destructive' : 'bg-primary/70')}
                    style={{ height: `${(d.peak / max) * 100}%` }}
                  />
                  <div className="absolute inset-x-0 border-t border-dashed border-foreground/40" style={{ bottom: `${(capacity / max) * 100}%` }} aria-hidden="true" />
                </div>
                <span className="text-muted-foreground">{format(new Date(`${d.date}T00:00:00`), 'EEE')}</span>
                <span className={cn('font-medium tabular-nums', over && 'text-destructive')}>
                  <span className="sr-only">{format(new Date(`${d.date}T00:00:00`), 'EEEE')}: busiest </span>
                  {d.peak}
                  <span className="sr-only"> at once, {d.sessions} sessions</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">Bars: most sessions at once each day. Dashed line: capacity ({capacity}).</p>
      </CardContent>
    </Card>
  );
}

type RoomColumn = 'room' | 'unit' | 'clockifyRoom' | 'disciplines' | 'capacity' | 'thisWeek' | 'busiest';

const ROOM_HEADERS: { key: RoomColumn; label: string; help?: HelpEntry; end?: boolean }[] = [
  { key: 'room', label: 'Room' },
  { key: 'unit', label: 'Unit' },
  { key: 'clockifyRoom', label: 'Clockify Room no.', help: ADMIN_HELP.clockifyRoom },
  { key: 'disciplines', label: 'For', help: ADMIN_HELP.roomDisciplines },
  { key: 'capacity', label: 'Capacity', help: ADMIN_HELP.capacity, end: true },
  { key: 'thisWeek', label: 'This week', end: true },
  { key: 'busiest', label: 'Busiest', help: ADMIN_HELP.busiest, end: true },
];

function RoomsTable({
  rooms,
  location,
  unitId,
  unitName,
  monday,
  showUnit,
  disciplines,
  roomUsage,
  usageLoading,
  withoutRoom,
  canEdit,
  open,
}: {
  rooms: Room[];
  location: Location;
  unitId: string | null;
  unitName?: string;
  monday: string;
  showUnit: boolean;
  disciplines: Disciplines;
  roomUsage: (id: string) => (UsageCounts & { roomId: string }) | undefined;
  usageLoading: boolean;
  withoutRoom: number | undefined;
  canEdit: boolean;
  open: (d: DialogState) => void;
}) {
  const canExport = useCan('data.export');
  const phone = usePhone();
  const [exportOpen, setExportOpen] = useState(false);
  const [filterTree, setFilterTree] = useState<FilterTree<RoomColumn>>(emptyFilterTree<RoomColumn>());
  const [sort, setSort] = useState<{ key: RoomColumn; dir: 'asc' | 'desc' }>();
  const exportScopes = useMemo<ExportScopeOption[]>(
    () => [{ id: 'all', label: 'Every room here, filtered or not', count: rooms.length }],
    [rooms.length],
  );
  const exportColumns = useMemo(
    () => [
      { key: 'room', label: 'Room' },
      ...(showUnit ? [{ key: 'unit', label: 'Unit' }] : []),
      { key: 'clockifyRoom', label: 'Clockify Room no.' },
      { key: 'disciplines', label: 'For' },
      { key: 'capacity', label: 'Capacity' },
      { key: 'thisWeek', label: 'This week' },
      { key: 'busiest', label: 'Busiest' },
    ],
    [showUnit],
  );

  if (!rooms.length)
    return (
      <EmptyState
        icon={<DoorOpen />}
        title="No rooms here yet"
        action={canEdit ? <Button size="sm" onClick={() => open({ kind: 'room', location, room: null, unitId: null })}>Add room</Button> : undefined}
      >
        Add each room with how many sessions it holds at once.
      </EmptyState>
    );
  const discName = (id: string) => disciplines.find((d) => d.id === id)?.name;
  const cell = (key: string, r: Room) => {
    const u = roomUsage(r.id);
    const over = !!u && u.peak > r.capacity;
    switch (key) {
      case 'room':
        return r.name;
      case 'unit':
        return location.units.find((x) => x.id === r.unitId)?.name ?? '—';
      case 'clockifyRoom':
        return <code className="rounded bg-muted px-1 font-mono text-xs">{r.clockifyValue}</code>;
      case 'disciplines':
        return r.disciplineIds.length ? (
          <span className="flex items-center gap-x-2.5 whitespace-nowrap max-md:flex-wrap max-md:whitespace-normal">
            {r.disciplineIds.map((id) => (
              <span key={id} className="inline-flex items-center gap-1.5">
                <span className={cn('size-1.5 rounded-full', disciplineTone(disciplines, id).dot)} aria-hidden="true" />
                {discName(id) ?? 'Removed'}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">Any</span>
        );
      case 'capacity':
        return r.capacity;
      case 'thisWeek':
        return usageLoading ? '…' : (u?.sessions ?? 0);
      case 'actions':
        return (
          <span className="inline-flex justify-end">
            <Button variant="ghost" size="icon" className="size-7" onClick={() => open({ kind: 'room', location, room: r, unitId: r.unitId })} aria-label={`Edit ${r.name}`}>
              <Pencil aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() =>
                open({ kind: 'remove', title: `Remove ${r.name}?`, description: 'Sessions in Clockify keep their Room no. value; the audit log keeps a record.', path: `/locations/${location.id}/rooms/${r.id}`, done: 'Room removed' })
              }
              aria-label={`Remove ${r.name}`}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </span>
        );
      default:
        return usageLoading ? (
          '…'
        ) : over ? (
          <span className="inline-flex items-center gap-1 font-medium text-destructive" title={`Over capacity for ${u.overCapacityMinutes} min${u.peakAt ? `, first at ${formatTime(u.peakAt)}` : ''}`}>
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            {u.peak} / {r.capacity}
            <span className="sr-only">, over capacity for {u.overCapacityMinutes} minutes</span>
          </span>
        ) : (
          `${u?.peak ?? 0} / ${r.capacity}`
        );
    }
  };

  // What each column holds, for sorting and filtering. A room for any discipline has an empty list.
  const values: EvalFieldMap<Room, RoomColumn> = {
    room: { kind: 'text', getValue: (r) => r.name },
    unit: { kind: 'text', getValue: (r) => location.units.find((x) => x.id === r.unitId)?.name ?? null },
    clockifyRoom: { kind: 'text', getValue: (r) => r.clockifyValue },
    disciplines: { kind: 'list', getValue: (r) => r.disciplineIds.map((id) => discName(id) ?? 'Removed') },
    capacity: { kind: 'number', getValue: (r) => r.capacity },
    thisWeek: { kind: 'number', getValue: (r) => roomUsage(r.id)?.sessions ?? 0 },
    busiest: { kind: 'number', getValue: (r) => roomUsage(r.id)?.peak ?? 0 },
  };
  const headers = ROOM_HEADERS.filter((h) => showUnit || h.key !== 'unit');
  const choices = (names: (string | null)[], none: string) =>
    [...new Set(names)].sort((a, b) => (a ?? '').localeCompare(b ?? '')).map((n) => ({ value: n ?? '', label: n ?? none }));
  const fields: FilterFieldDef<RoomColumn>[] = headers.map((h) => {
    const base = { key: h.key, label: h.label };
    if (h.key === 'unit') return { ...base, kind: 'enum', ops: ['is', 'is_not'], options: choices(rooms.map((r) => values.unit.getValue(r) as string | null), 'No unit') };
    if (h.key === 'disciplines')
      return { ...base, kind: 'enum', ops: ['is', 'is_not'], options: choices(rooms.flatMap((r) => (r.disciplineIds.length ? (values.disciplines.getValue(r) as string[]) : [null])), 'Any') };
    return { ...base, kind: values[h.key].kind === 'number' ? 'number' : 'text' };
  });
  const sortValue = (r: Room, key: RoomColumn) => {
    const v = values[key].getValue(r);
    return Array.isArray(v) ? v.join(', ') : (v ?? '');
  };
  const shown = rooms.filter((r) => evaluateFilterTree(r, filterTree, values));
  if (sort) {
    const flip = sort.dir === 'asc' ? 1 : -1;
    shown.sort((a, b) => flip * String(sortValue(a, sort.key)).localeCompare(String(sortValue(b, sort.key)), undefined, { numeric: true }));
  }
  const toggleSort = (key: RoomColumn) =>
    setSort((cur) => (cur?.key !== key ? { key, dir: 'asc' } : cur.dir === 'asc' ? { key, dir: 'desc' } : undefined));

  return (
    <>
      <Card className="gap-0 overflow-hidden py-0">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          <span className="text-xs font-medium text-muted-foreground">Rooms</span>
          <FilterMenu fields={fields} value={filterTree} onChange={setFilterTree} />
          <PhoneSort columns={headers.map((h) => ({ key: h.key, label: h.label, width: 0, sortKey: h.key }))} sort={sort} onSort={setSort} />
          <FilterChips fields={fields} value={filterTree} onChange={setFilterTree} />
          {canExport && (
            <span className="ml-auto inline-flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-xs"
                onClick={() => setExportOpen(true)}
              >
                <Download className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Export</span>
              </Button>
              <HelpTarget help={ADMIN_HELP.roomsExport} label="Export">
                {null}
              </HelpTarget>
            </span>
          )}
        </div>
        {phone ? (
          <>
            <RowCards
              label="Rooms"
              rows={shown}
              columns={[...headers.map((h) => ({ key: h.key, label: h.label })), ...(canEdit ? [{ key: 'actions', label: 'Actions' }] : [])]}
              titleKey="room"
              badgeKey={canEdit ? 'actions' : 'busiest'}
              wideKeys={['disciplines']}
              renderCell={cell}
              rowId={(r) => r.id}
              rowLabel={(r) => r.name}
            />
            {shown.length === 0 && countFilterConditions(filterTree) > 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">No rooms match these filters.</p>}
          </>
        ) : (
          <Table className="text-sm">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {headers.map((h) => (
                <TableHead key={h.key} className={h.end ? 'text-right' : undefined} aria-sort={sort?.key === h.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  <SortHeader label={h.label} dir={sort?.key === h.key ? sort.dir : null} onToggle={() => toggleSort(h.key)} help={h.help} align={h.end ? 'end' : 'start'} />
                </TableHead>
              ))}
              {canEdit && <TableHead className="w-20"><span className="sr-only">Actions</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && countFilterConditions(filterTree) > 0 && (
              <TableRow>
                <TableCell colSpan={headers.length + (canEdit ? 1 : 0)} className="py-6 text-center text-muted-foreground">
                  No rooms match these filters.
                </TableCell>
              </TableRow>
            )}
            {shown.map((r) => {
              return (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{cell('room', r)}</TableCell>
                  {showUnit && <TableCell className="text-muted-foreground">{cell('unit', r)}</TableCell>}
                  <TableCell>{cell('clockifyRoom', r)}</TableCell>
                  <TableCell>{cell('disciplines', r)}</TableCell>
                  <TableCell className="text-right tabular-nums">{cell('capacity', r)}</TableCell>
                  <TableCell className="text-right tabular-nums">{cell('thisWeek', r)}</TableCell>
                  <TableCell className="text-right tabular-nums">{cell('busiest', r)}</TableCell>
                  {canEdit && (
                    <TableCell className="text-right">
                      {cell('actions', r)}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        )}
        {!!withoutRoom && (
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            {plural(withoutRoom, 'session')} this week at {location.name} had no room (or one that isn’t listed) in Clockify.
          </p>
        )}
      </Card>
      {canExport && (
        <ExportDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          title="Export rooms"
          subtitle={unitName ? `${location.name} · ${unitName}` : location.name}
          phi={false}
          noun={['room', 'rooms']}
          scopes={exportScopes}
          columns={exportColumns}
          filenamePrefix="rooms"
          onExport={() =>
            apiBlob('/locations/export', {
              locationId: location.id,
              unitId,
              week: monday,
            } satisfies RoomsExport)
          }
        />
      )}
    </>
  );
}

// ─── Clockify values ───

function ClockifyCard({ data, canEdit, open }: { data: LocationsResponse; canEdit: boolean; open: (d: DialogState) => void }) {
  const { locationValues, roomValues, sessionsWithoutLocation } = data.clockify;
  const locByValue = (v: string | null) => (v === null ? undefined : data.locations.find((l) => normValue(l.clockifyValue) === normValue(v)));
  const unlinkedRooms = roomValues.filter((r) => !r.matchId);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base"><HelpTarget help={ADMIN_HELP.inClockify}>In Clockify</HelpTarget></CardTitle>
        <CardDescription>
          Values staff used in the Location and Room no. fields over the last year, and what they link to. {plural(sessionsWithoutLocation, 'session')} had no
          Location.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section aria-labelledby="ck-loc" className="space-y-2">
          <h3 id="ck-loc" className="text-sm font-medium">
            <HelpTarget help={ADMIN_HELP.clockifyLocationField}>Location field</HelpTarget>
          </h3>
          {locationValues.length === 0 ? (
            <p className="text-sm text-muted-foreground">No values yet.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {locationValues.map((v) => {
                const l = data.locations.find((x) => x.id === v.matchId);
                return (
                  <li key={v.value} className="flex items-center gap-2 px-3 py-2 text-sm max-md:flex-wrap">
                    <code className="font-mono text-xs">{v.value}</code>
                    <span className="text-xs text-muted-foreground tabular-nums">{plural(v.sessions, 'session')}</span>
                    <span className="ml-auto">{l ? <LinkedBadge to={l.name} /> : <UnlinkedBadge />}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section aria-labelledby="ck-room" className="space-y-2">
          <h3 id="ck-room" className="text-sm font-medium">
            <HelpTarget help={ADMIN_HELP.clockifyRoomField}>Room no. field</HelpTarget>
          </h3>
          {roomValues.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nobody has filled in Room no. yet. Once staff do, sessions count toward each room’s capacity.</p>
          ) : (
            <>
              <ul className="divide-y rounded-md border">
                {roomValues.map((v) => {
                  const loc = locByValue(v.location);
                  const room = loc?.rooms.find((r) => r.id === v.matchId);
                  return (
                    <li key={`${v.location ?? ''}|${v.value}`} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <code className="font-mono text-xs">{v.value}</code>
                      <span className="text-xs text-muted-foreground">
                        {v.location ?? 'no location'} · {plural(v.sessions, 'session')}
                      </span>
                      <span className="ml-auto flex items-center gap-2">
                        {room ? (
                          <LinkedBadge to={room.name} />
                        ) : (
                          <>
                            <UnlinkedBadge />
                            {canEdit && loc && (
                              <Button variant="outline" size="sm" className="h-7" onClick={() => open({ kind: 'room', location: loc, room: null, unitId: null, clockifyValue: v.value })}>
                                Add as room
                              </Button>
                            )}
                          </>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {unlinkedRooms.length > 0 && (
                <p className="text-xs text-muted-foreground">Unlinked values don’t count toward a room. Add the room, or fix the value on those sessions in Clockify.</p>
              )}
            </>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

const LinkedBadge = ({ to }: { to: string }) => (
  <Badge variant="secondary" className="gap-1">
    <Link2 aria-hidden="true" />
    {to}
  </Badge>
);
const UnlinkedBadge = () => (
  <Badge variant="outline" className="gap-1 text-muted-foreground">
    <Link2Off aria-hidden="true" />
    Not linked
  </Badge>
);
