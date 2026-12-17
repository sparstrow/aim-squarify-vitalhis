import { useCallback, useMemo, useRef, useState } from 'react';
import { addDays, addMonths, format, startOfDay, startOfMonth } from 'date-fns';
import { CalendarX2, Link2Off, SearchX, TriangleAlert } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, type CalendarSession } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { CalendarHeader, CalendarToolbar, CalendarWithPane } from '@/components/calendar/calendar-chrome';
import { DayStrip, useWeekDay } from '@/components/calendar/day-strip';
import { DisciplineLegend } from '@/components/calendar/session-chip';
import { AvailabilityLegend, AvailabilityProvider } from '@/components/calendar/availability';
import { TimeColumns, type TimeColumn } from '@/components/calendar/time-columns';
import { ClientDaysLegend, type ClientDays } from '@/components/calendar/client-days';
import { Agenda } from '@/components/calendar/schedule/agenda';
import { FilterPopover, matchesFilters, NO_FILTERS, activeFilterCount, type ScheduleFilters } from '@/components/calendar/schedule/filters';
import { MonthGrid } from '@/components/calendar/schedule/month-grid';
import { PhoneMore } from '@/components/phone-more';
import { SCHEDULE_VIEW_KEY, dayKey, isToday, matchesSearch, sessionEnd, sessionsByDay, useCalendar, useCalendarKeys, weekDays, weekStart } from '@/lib/calendar';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { formatHours } from '@/lib/format';
import { slotDefaults, useNewSession } from '@/components/appointment-create';
import { useCanAny } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

const VIEWS = [
  { id: 'day', label: 'Day', key: 'D' },
  { id: 'week', label: 'Week', key: 'W' },
  { id: 'month', label: 'Month', key: 'M' },
  { id: 'agenda', label: 'Agenda', key: 'A' },
] as const;
type ScheduleView = (typeof VIEWS)[number]['id'];

const VIEW_STORAGE_KEY = SCHEDULE_VIEW_KEY;

/** The remembered view; anything unexpected (or storage being unavailable) means Week. */
function readView(): ScheduleView {
  try {
    const v = localStorage.getItem(VIEW_STORAGE_KEY);
    return VIEWS.find((x) => x.id === v)?.id ?? 'week';
  } catch {
    return 'week';
  }
}

/** Heading text: a day, a week ("Dec 7 – 13, 2026") or a month. */
function headingFor(view: ScheduleView, date: Date): string {
  if (view === 'day') return format(date, 'EEEE, MMM d, yyyy');
  if (view !== 'week') return format(date, 'MMMM yyyy');
  const a = weekStart(date);
  const b = addDays(a, 6);
  if (a.getFullYear() !== b.getFullYear()) return `${format(a, 'MMM d, yyyy')} – ${format(b, 'MMM d, yyyy')}`;
  return a.getMonth() === b.getMonth() ? `${format(a, 'MMM d')} – ${format(b, 'd, yyyy')}` : `${format(a, 'MMM d')} – ${format(b, 'MMM d, yyyy')}`;
}

/** The fetched range, `to` exclusive. */
function rangeFor(view: ScheduleView, date: Date): { from: Date; to: Date } {
  if (view === 'day') return { from: startOfDay(date), to: addDays(startOfDay(date), 1) };
  if (view === 'week') return { from: weekStart(date), to: addDays(weekStart(date), 7) };
  if (view === 'month') {
    const from = weekStart(startOfMonth(date));
    return { from, to: addDays(from, 42) };
  }
  const from = startOfMonth(date);
  return { from, to: addMonths(from, 1) };
}

/**
 * Day view: one column per staff member with sessions that day (a clinic runs many sessions at once,
 * so a single day column would be unreadable). Unknown staff share one column.
 */
function staffColumns(day: Date, sessions: CalendarSession[]): TimeColumn[] {
  const byStaff = new Map<string, { name: string; sessions: CalendarSession[] }>();
  for (const s of sessions) {
    const key = s.staffId ?? 'unknown';
    const e = byStaff.get(key) ?? { name: s.staffId ? (s.staffName ?? 'Unnamed staff') : 'Unknown staff', sessions: [] };
    e.sessions.push(s);
    byStaff.set(key, e);
  }
  const cols = [...byStaff].sort(([ak, a], [bk, b]) => (ak === 'unknown' ? 1 : bk === 'unknown' ? -1 : a.name.localeCompare(b.name)));
  if (!cols.length) {
    return [{ key: dayKey(day), label: format(day, 'EEEE, MMM d'), header: <span className="text-sm font-medium">{format(day, 'EEEE, MMM d')}</span>, sessions: [], highlight: isToday(day), day }];
  }
  return cols.map(([key, c]) => ({
    key,
    staffId: key === 'unknown' ? undefined : key,
    label: c.name,
    header: (
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="truncate text-xs font-medium text-foreground" title={c.name}>
          {c.name}
        </span>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {c.sessions.length} {c.sessions.length === 1 ? 'session' : 'sessions'}
        </span>
      </span>
    ),
    sessions: c.sessions,
    highlight: isToday(day),
    day,
  }));
}

const STEP_LABEL: Record<ScheduleView, string> = { day: 'day', week: 'week', month: 'month', agenda: 'month' };
const EMPTY_TITLE: Record<ScheduleView, string> = { day: 'No sessions this day', week: 'No sessions this week', month: 'No sessions this month', agenda: 'No sessions this month' };

/** Day / Week / Month / Agenda control for the toolbar. */
function ViewSwitch({ view, onChange }: { view: ScheduleView; onChange: (v: ScheduleView) => void }) {
  return (
    <div role="group" aria-label="Calendar view" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={view === v.id}
          title={`${v.label} (${v.key})`}
          onClick={() => onChange(v.id)}
          className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm max-md:px-2 pointer-coarse:h-9"
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}

/** Grey blocks while the first range loads. */
function ScheduleSkeleton() {
  return (
    <div className="min-h-0 flex-1 space-y-2 rounded-lg border p-3" role="status" aria-label="Loading sessions">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-14 w-full" />
      ))}
    </div>
  );
}

/** Schedule: sessions by day, week, month or agenda. Read-only; a click opens the appointment details. */
export function SchedulePage() {
  return (
    <>
      <CalendarHeader description="Sessions from Clockify by day, week or month. Click a session for details." />
      <ScheduleCalendar />
    </>
  );
}

/**
 * The Schedule body: toolbar, summary and the chosen view. With `staffId` (the Schedule tab of a
 * staff profile) it shows only that person's sessions, and the Day view is a single column.
 */
/** The Schedule, or one staff member's (staff profile) or one client's sessions (client profile; filtered in the browser). */
export function ScheduleCalendar({ staffId, clientId, lastDay = null }: { staffId?: string; clientId?: string; lastDay?: string | null }) {
  const allowed = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const [view, setViewState] = useState<ScheduleView>(readView);
  const [date, setDate] = useState(() => startOfDay(new Date()));
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<ScheduleFilters>(NO_FILTERS);
  const [openId, setOpenId] = useState<string | null>(null);
  /** Hour to scroll the Day view to, when opened from a Week hour block. */
  const [focusHour, setFocusHour] = useState<number | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  const single = !!staffId || !!clientId;
  const phone = usePhone();
  const week = useMemo(() => weekDays(date), [date]);
  const [selectedDay, setSelectedDay, resetSelectedDay] = useWeekDay(week);

  const setView = useCallback((v: ScheduleView) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, v);
    } catch {
      // Storage unavailable: the choice just isn't remembered.
    }
  }, []);

  const { from, to } = rangeFor(view, date);
  const query = useCalendar(staffId ? 'profile' : clientId ? 'client_profile' : 'schedule', from, to, allowed, staffId);
  const data = query.data;
  // The booking form picks clients by Clockify project id.
  const clientProject = clientId ? data?.clients.find((c) => c.id === clientId)?.projectId : undefined;
  const booking = useNewSession(staffId ? { staffId } : clientProject ? { clientId: clientProject } : {});
  // A client profile asks for the range and keeps that client's sessions (no client id in the query).
  const scoped = useMemo(() => (clientId ? (data?.sessions ?? []).filter((s) => s.clientId === clientId) : (data?.sessions ?? [])), [data, clientId]);

  const step = (dir: 1 | -1) => {
    setFocusHour(undefined);
    setDate((d) => (view === 'day' ? addDays(d, dir) : view === 'week' ? addDays(d, 7 * dir) : addMonths(d, dir)));
  };
  const goToday = () => {
    setFocusHour(undefined);
    resetSelectedDay();
    setDate(startOfDay(new Date()));
  };
  const openDay = (d: Date, hour?: number) => {
    setDate(startOfDay(d));
    setFocusHour(hour);
    setView('day');
  };

  useCalendarKeys(
    {
      onToday: goToday,
      onPrev: () => step(-1),
      onNext: () => step(1),
      onFocusSearch: () => searchRef.current?.focus(),
      views: { d: () => setView('day'), w: () => setView('week'), m: () => setView('month'), a: () => setView('agenda') },
    },
    allowed,
  );

  const sessions = useMemo(() => scoped.filter((s) => matchesFilters(s, filters) && matchesSearch(s, search.trim())), [scoped, filters, search]);
  const byDay = useMemo(() => sessionsByDay(sessions), [sessions]);
  // A client profile: "Left" after their last day, "Away" on their time off.
  const client = useMemo<ClientDays | undefined>(() => (clientId ? { lastDay, away: (data?.clientAway ?? []).filter((a) => a.clientId === clientId) } : undefined), [data, clientId, lastDay]);
  const disciplines = useMemo(() => data?.disciplines ?? [], [data]);
  const seconds = sessions.reduce((sum, s) => sum + (s.endAt ? (sessionEnd(s).getTime() - new Date(s.startAt).getTime()) / 1000 : 0), 0);
  const narrowed = !!search.trim() || activeFilterCount(filters) > 0;
  const clearNarrowing = () => {
    setSearch('');
    setFilters(NO_FILTERS);
  };

  if (!allowed) return <NoAccess />;

  const dayColumn = (d: Date): TimeColumn => ({
    key: dayKey(d),
    label: format(d, 'EEEE, MMM d'),
    header: (
      <span className="flex flex-col items-center leading-tight">
        <span className="text-[11px] text-muted-foreground">{format(d, 'EEE')}</span>
        <span className={cn('text-sm font-medium', isToday(d) && 'text-primary')}>{format(d, 'MMM d')}</span>
      </span>
    ),
    sessions: byDay.get(dayKey(d)) ?? [],
    highlight: isToday(d),
    day: d,
    staffId,
    client,
  });
  const columns: TimeColumn[] =
    view !== 'day'
      ? phone
        ? [dayColumn(selectedDay)]
        : week.map(dayColumn)
      : single
        ? [dayColumn(date)]
        : staffColumns(date, byDay.get(dayKey(date)) ?? []);
  const agendaGroups = [...byDay].map(([k, list]) => ({ day: new Date(`${k}T00:00:00`), sessions: list }));

  let body;
  if (query.isError) body = <ErrorState message="The calendar could not be loaded." onRetry={() => void query.refetch()} />;
  else if (!data) body = <ScheduleSkeleton />;
  else if (data.own?.linkedStaff === 0)
    body = (
      <EmptyState icon={<Link2Off />} title="Your account isn’t linked to Clockify yet">
        Ask a clinic owner or admin to link your account to your name on the Staff page. Your sessions will show here after that.
      </EmptyState>
    );
  else if (scoped.length > 0 && sessions.length === 0)
    body = (
      <EmptyState icon={<SearchX />} title="No sessions match" action={<Button variant="outline" size="sm" onClick={clearNarrowing}>Clear search and filters</Button>}>
        Nothing in this range matches the search or filters.
      </EmptyState>
    );
  else if (view === 'agenda' && sessions.length === 0) body = <EmptyState icon={<CalendarX2 />} title={EMPTY_TITLE[view]}>Try another month.</EmptyState>;
  else if (view === 'agenda') body = <Agenda groups={agendaGroups} disciplines={disciplines} onOpen={setOpenId} selectedId={openId} client={client} />;
  else if (view === 'month') body = <MonthGrid days={Array.from({ length: 42 }, (_, i) => addDays(from, i))} month={date} byDay={byDay} disciplines={disciplines} onOpen={setOpenId} onOpenDay={openDay} selectedId={openId} staffId={staffId} client={client} />;
  else {
    const timeGrid = (
      <TimeColumns
        // Remount per view and date, so it scrolls to the right hour each time.
        key={`${view}:${phone && view === 'week' ? dayKey(selectedDay) : dayKey(date)}:${focusHour ?? ''}`}
        columns={columns}
        disciplines={disciplines}
        fields={view === 'day' ? ['time', 'client', 'service', 'room'] : ['time', 'client', 'service']}
        // One column for a staff profile's Day view: give it room (full width on phones).
        minColumnWidth={view === 'day' ? (single ? (phone ? 200 : 320) : 150) : 120}
        onOpen={setOpenId}
        selectedId={openId}
        emptyColumnHint={view === 'day' ? 'No sessions' : undefined}
        // Week: a day with more than 3 sessions at once shows hourly counts; a click opens the day there.
        maxLanes={view === 'week' ? 3 : undefined}
        onBucketOpen={(c, hour) => openDay(c.day, hour)}
        scrollToHour={view === 'day' ? focusHour : undefined}
        onSlotOpen={booking.openAt && ((c, minutes) => booking.openAt!(slotDefaults(c.day, minutes, c.staffId)))}
      />
    );
    body =
      phone && view === 'week' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <DayStrip days={week} selected={selectedDay} onSelect={setSelectedDay} hasSessions={new Set(byDay.keys())} />
          {timeGrid}
        </div>
      ) : (
        timeGrid
      );
  }

  const showSummary = !!data && !query.isError && data.own?.linkedStaff !== 0;

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <CalendarToolbar
          heading={headingFor(view, date)}
          date={date}
          onDateChange={(d) => setDate(startOfDay(d))}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          onToday={goToday}
          stepLabel={STEP_LABEL[view]}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search sessions"
          searchRef={searchRef}
        >
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2 md:contents">
            <FilterPopover data={data} filters={filters} onChange={setFilters} />
            <ViewSwitch view={view} onChange={setView} />
          </div>
          {booking.button}
        </CalendarToolbar>
        {booking.sheet}
        {data?.truncated && (
          <Alert>
            <TriangleAlert />
            <AlertTitle>Some sessions are not shown</AlertTitle>
            <AlertDescription>This range has more sessions than can be shown at once. Try a shorter range, such as a week.</AlertDescription>
          </Alert>
        )}
        {showSummary && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 md:gap-y-1">
            <p className="text-xs text-muted-foreground" aria-live="polite">
              <HelpTarget help={CALENDAR_HELP.weekSummary}>
                {scoped.length === 0 ? EMPTY_TITLE[view] : `${sessions.length.toLocaleString()} ${sessions.length === 1 ? 'session' : 'sessions'} · ${formatHours(seconds)}`}
                {narrowed && scoped.length > 0 && ' (filtered)'}
              </HelpTarget>
            </p>
            <PhoneMore label="Key">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <DisciplineLegend disciplines={disciplines} />
                {(data.availability.length > 0 || data.timeOff.length > 0) && <AvailabilityLegend />}
                {client && (client.lastDay || client.away.length > 0) && <ClientDaysLegend />}
              </div>
            </PhoneMore>
          </div>
        )}
        <CalendarWithPane openId={openId} onClose={() => setOpenId(null)}>
          <AvailabilityProvider data={data}>
            <div aria-busy={query.isPlaceholderData} className={cn('flex min-h-0 flex-1 flex-col transition-opacity duration-(--dur-fast) ease-(--ease-standard)', query.isPlaceholderData && 'opacity-60')}>
              {body}
            </div>
          </AvailabilityProvider>
        </CalendarWithPane>
      </div>
    </>
  );
}
