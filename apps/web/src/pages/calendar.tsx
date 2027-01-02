import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { addDays, addMonths, format, startOfDay, startOfMonth } from 'date-fns';
import { CalendarX2, Link2Off, SearchX, TriangleAlert } from 'lucide-react';
import { APPOINTMENT_READ_PERMISSIONS, matchesCalendarFilter, type CalendarSession, type ClosedDay, type DraftPerson } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { CalendarHeader, CalendarModes, CalendarPage, CalendarStatus, CalendarToolbar, CalendarWithPane, KEY_LIST } from '@/components/calendar/calendar-chrome';
import { CalendarAdvancedFilter, CalendarFilterButton, CalendarFilterChips, CalendarViews, useCalendarFilter, useCalendarFilterFields, useCalendarViews } from '@/components/calendar/calendar-filter';
import { useSessionEdit } from '@/components/calendar/session-edit';
import { DayStrip, useWeekDay } from '@/components/calendar/day-strip';
import { AvailabilityLegend, AvailabilityProvider } from '@/components/calendar/availability';
import { TimeColumns, type TimeColumn } from '@/components/calendar/time-columns';
import { ClientDaysLegend, type ClientDays } from '@/components/calendar/client-days';
import { ClosedDayBadges, ClosedDayBanner, ClosedDaysLegend, closedOnDay } from '@/components/calendar/closed-days';
import { Agenda } from '@/components/calendar/schedule/agenda';
import { MonthGrid } from '@/components/calendar/schedule/month-grid';
import { NextUp } from '@/components/calendar/schedule/next-up';
import { WeekHoursGoal } from '@/components/calendar/week-hours-goal';
import { cancelledNote, counted, SCHEDULE_VIEW_KEY, dayKey, isToday, matchesSearch, sessionEnd, sessionsByDay, useCalendar, useCalendarKeys, weekDays, weekStart } from '@/lib/calendar';
import { HelpTarget } from '@/components/help/help-target';
import { OpenStaffProfile } from '@/components/open-profile-button';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { formatHours } from '@/lib/format';
import { setShownScheduleDay } from '@/lib/profile-list';
import { slotDefaults, useNewSession } from '@/components/appointment-create';
import { useCan, useCanAny, useOwnSessionsOnly } from '@/lib/session';
import { ClinicRecurring, RecurringWeek, ShowingSelect } from '@/components/schedule/person-recurring';
import { DraftBar, DraftSessionSheet, DraftSwitch, draftsFor, unpublished, useDraftMode, useDraftsToCalendar, useDraftWeek, type DraftDefaults } from '@/components/schedule/draft-week';
import { useMedia, usePhone } from '@/lib/use-media';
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
function staffColumns(day: Date, sessions: CalendarSession[], dayClosed: readonly ClosedDay[]): TimeColumn[] {
  const byStaff = new Map<string, { name: string; sessions: CalendarSession[] }>();
  for (const s of sessions) {
    const key = s.staffId ?? 'unknown';
    const e = byStaff.get(key) ?? { name: s.staffId ? (s.staffName ?? 'Unnamed staff') : 'Unknown staff', sessions: [] };
    e.sessions.push(s);
    byStaff.set(key, e);
  }
  const cols = [...byStaff].sort(([ak, a], [bk, b]) => (ak === 'unknown' ? 1 : bk === 'unknown' ? -1 : a.name.localeCompare(b.name)));
  if (!cols.length) {
    return [
      {
        key: dayKey(day),
        label: format(day, 'EEEE, MMM d'),
        header: (
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="text-sm font-medium">{format(day, 'EEEE, MMM d')}</span>
            <ClosedDayBadges closed={dayClosed} />
          </span>
        ),
        sessions: [],
        highlight: isToday(day),
        day,
        closed: dayClosed,
      },
    ];
  }
  return cols.map(([key, c]) => ({
    key,
    staffId: key === 'unknown' ? undefined : key,
    label: c.name,
    header: (
      <span className="flex min-w-0 flex-col leading-tight">
        <span className="flex min-w-0 items-center gap-1">
          <span className="truncate text-xs font-medium text-foreground" title={c.name}>
            {c.name}
          </span>
          {key !== 'unknown' && <OpenStaffProfile staffId={key} name={c.name} />}
        </span>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {c.sessions.length} {c.sessions.length === 1 ? 'session' : 'sessions'}
        </span>
      </span>
    ),
    sessions: c.sessions,
    highlight: isToday(day),
    day,
    closed: dayClosed,
  }));
}

/** Hours of these sessions, in seconds; a timer still running adds none. */
const finishedSeconds = (sessions: readonly CalendarSession[]) =>
  sessions.reduce((sum, s) => sum + (s.endAt ? (sessionEnd(s).getTime() - new Date(s.startAt).getTime()) / 1000 : 0), 0);

/** Under a day's date on My calendar: "2 sessions · 3 h". */
function daySummary(sessions: readonly CalendarSession[] = []): string {
  const list = counted(sessions);
  return list.length ? `${list.length} ${list.length === 1 ? 'session' : 'sessions'} · ${formatHours(finishedSeconds(list))}` : 'No sessions';
}

const STEP_LABEL: Record<ScheduleView, string> = { day: 'day', week: 'week', month: 'month', agenda: 'month' };
const EMPTY_TITLE: Record<ScheduleView, string> = { day: 'No sessions this day', week: 'No sessions this week', month: 'No sessions this month', agenda: 'No sessions this month' };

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

/** Schedule: sessions by day, week, month or agenda. A click opens the appointment details, a drag changes it. */
export function SchedulePage() {
  const own = useOwnSessionsOnly();
  return (
    <CalendarPage>
      <ScheduleCalendar own={own} />
    </CalendarPage>
  );
}

/**
 * The Schedule body: toolbar, summary and the chosen view. With `staffId` or `clientId` (the Schedule
 * tab of a profile; a client's sessions are filtered in the browser) it shows only that person's
 * sessions, the Day view is a single column, and with `schedule.plan` the Draft switch adds their
 * sessions of the week's draft to the Day and Week views. The Recurring sessions choice, not on a profile
 * (it has a tab for them), shows the usual week instead. `own`: the reader sees only their own sessions (My calendar), so it is laid
 * out for one person: cards at every hour, times and places on them, and what is on now and next.
 */
export function ScheduleCalendar({ staffId, clientId, lastDay = null, own = false }: { staffId?: string; clientId?: string; lastDay?: string | null; own?: boolean }) {
  const allowed = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const [view, setViewState] = useState<ScheduleView>(readView);
  // Previous / Next on a profile keeps the week that was open; a notification opens its session's day.
  const carriedDay = useRouterState({ select: (s) => s.location.state.scheduleDay });
  const [date, setDate] = useState(() => (carriedDay ? new Date(`${carriedDay}T00:00:00`) : startOfDay(new Date())));
  // The same, with the calendar already open.
  const visit = useRouterState({ select: (s) => s.location.state.__TSR_key });
  useEffect(() => {
    if (carriedDay) setDate(new Date(`${carriedDay}T00:00:00`));
  }, [carriedDay, visit]);
  const [search, setSearch] = useState('');
  const filter = useCalendarFilter();
  const [openId, setOpenId] = useState<string | null>(null);
  /** Hour to scroll the Day view to, when opened from a Week hour block. */
  const [focusHour, setFocusHour] = useState<number | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  const single = !!staffId || !!clientId || own;
  /** The Schedule or My calendar, not the Schedule tab of a profile. */
  const page = !staffId && !clientId;
  const phone = usePhone();
  const wide = useMedia('(min-width: 1600px)');
  const canPlan = useCan('schedule.plan');
  const [showRecurring, setShowRecurring] = useState(false);
  useEffect(() => {
    if (!staffId && !clientId) return;
    setShownScheduleDay(dayKey(date));
    return () => setShownScheduleDay(null);
  }, [staffId, clientId, date]);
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

  const viewAsked = useRouterState({ select: (s) => !!s.location.state.scheduleViewAsked });
  const views = useCalendarViews({
    table: 'calendar_schedule',
    filter,
    modes: VIEWS,
    display: { mode: view },
    onDisplay: (d) => d.mode && setView(d.mode),
    enabled: allowed && page,
    keepMode: viewAsked,
    // Opened on one session's day: nothing may hide it.
    skipDefault: !!carriedDay,
  });

  const { from, to } = rangeFor(view, date);
  const query = useCalendar(staffId ? 'profile' : clientId ? 'client_profile' : 'schedule', from, to, allowed, staffId);
  const data = query.data;
  // The booking form picks clients by Clockify project id.
  const clientProject = clientId ? data?.clients.find((c) => c.id === clientId)?.projectId : undefined;
  const booking = useNewSession(staffId ? { staffId } : clientProject ? { clientId: clientProject } : {});

  // Draft mode on a profile (schedule.plan): this person's part of the week's draft.
  const draftsToCalendar = useDraftsToCalendar();
  const canDraft = canPlan && single && !own;
  // The usual week: one's own, or everyone's. A profile has a tab for theirs.
  const canRecurring = own || (canPlan && page);
  const recurring = canRecurring && showRecurring;
  const [draftMode, setDraftMode] = useDraftMode();
  const [onlyDrafts, setOnlyDrafts] = useState(false);
  const [onlyCheck, setOnlyCheck] = useState(false);
  const [draftSheet, setDraftSheet] = useState<DraftDefaults | null>(null);
  const draftOn = canDraft && draftMode;
  // A draft is a week: Month and Agenda keep to Clockify.
  const draftView = view === 'day' || view === 'week';
  const draftWeekStart = dayKey(weekStart(date));
  const draft = useDraftWeek(draftWeekStart, allowed && draftOn && draftView);
  const draftData = draftOn && draftView && draft.data?.weekStart === draftWeekStart ? draft.data : undefined;
  const edit = useSessionEdit(draftData);
  const person = useMemo<DraftPerson | undefined>(() => (staffId ? { kind: 'staff', id: staffId } : clientId ? { kind: 'client', id: clientId } : undefined), [staffId, clientId]);
  const drafts = useMemo(() => draftsToCalendar(draftsFor(unpublished(draftData), person)), [draftData, person, draftsToCalendar]);
  const addToDraft = !!draftData?.week && draftData.week.status !== 'ready';
  const addDraft = (date?: string, start?: string) => setDraftSheet({ staffId, clientId, date, start });
  const openSession = (id: string) => {
    if (drafts.some((d) => d.id === id)) edit.drafts?.edit(id);
    else if (edit.leave(id)) setOpenId(id);
  };

  // A client profile asks for the range and keeps that client's sessions (no client id in the query).
  const scoped = useMemo(() => {
    const mine = clientId ? (data?.sessions ?? []).filter((s) => s.clientId === clientId) : (data?.sessions ?? []);
    // With an unsaved move or copy; one given to someone else leaves this therapist's calendar.
    const booked = edit.apply(mine, from, to, data?.staff).filter((s) => !staffId || s.staffId === staffId);
    if (!draftData?.week) return booked;
    const planned = edit.apply(drafts, from, to, data?.staff, true).filter((s) => !staffId || s.staffId === staffId);
    if (onlyCheck && drafts.some((d) => d.warnings?.length)) return planned.filter((d) => d.warnings?.length || d.unsaved);
    // The switch isn't offered once everything of theirs is published.
    if (onlyDrafts && (draftData.week.status !== 'published' || drafts.length > 0)) return planned;
    return [...booked, ...planned].sort((a, b) => a.startAt.localeCompare(b.startAt));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, clientId, staffId, draftData, drafts, onlyCheck, onlyDrafts, edit.apply, from.getTime(), to.getTime()]);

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
      onOpenFilter: () => filter.openMenu(),
      onOpenAdvanced: () => filter.setAdvancedOpen(true),
      onOpenViews: page ? () => views.setOpen(true) : undefined,
      views: { d: () => setView('day'), w: () => setView('week'), m: () => setView('month'), a: () => setView('agenda') },
    },
    allowed && !recurring,
  );

  const sessions = useMemo(() => scoped.filter((s) => matchesCalendarFilter(s, filter.value) && matchesSearch(s, search.trim())), [scoped, filter.value, search]);
  const filterFields = useCalendarFilterFields(filter, scoped, data, { without: staffId || own ? ['staff'] : clientId ? ['client'] : undefined });
  const byDay = useMemo(() => sessionsByDay(sessions), [sessions]);
  // A client profile: "Left" after their last day, "Away" on their time off.
  const client = useMemo<ClientDays | undefined>(() => (clientId ? { lastDay, away: (data?.clientAway ?? []).filter((a) => a.clientId === clientId) } : undefined), [data, clientId, lastDay]);
  const disciplines = useMemo(() => data?.disciplines ?? [], [data]);
  const counts = counted(sessions);
  const seconds = finishedSeconds(counts);
  const narrowed = !!search.trim() || filter.active;
  const clearNarrowing = () => {
    setSearch('');
    filter.clear();
  };

  if (!allowed) return <NoAccess />;

  if (recurring) {
    const head = <ShowingSelect recurring onChange={setShowRecurring} />;
    if (!single) return <ClinicRecurring by="staff" showing={head} />;
    return (
      <>
        <CalendarHeader showing={head} />
        <RecurringWeek person={{ own: true }} head={phone ? head : undefined} />
      </>
    );
  }

  const closed = data?.closed ?? [];
  // Whose hours and time off are marked. An account linked to several Clockify users has no one set of hours.
  const me = own && data?.staff.length === 1 ? data.staff[0] : undefined;
  const hoursOf = staffId ?? me?.id;
  const dayColumn = (d: Date): TimeColumn => {
    const dayClosed = closedOnDay(closed, d);
    return {
      key: dayKey(d),
      label: format(d, 'EEEE, MMM d'),
      header: (
        <span className="flex min-w-0 flex-col items-center leading-tight">
          <span className="text-[11px] text-muted-foreground">{format(d, 'EEE')}</span>
          <span className={cn('text-sm font-medium', isToday(d) && 'text-primary')}>{format(d, 'MMM d')}</span>
          {own && <span className="max-w-full truncate text-[11px] font-normal text-muted-foreground tabular-nums">{daySummary(byDay.get(dayKey(d)))}</span>}
          <ClosedDayBadges closed={dayClosed} align="center" />
        </span>
      ),
      sessions: byDay.get(dayKey(d)) ?? [],
      highlight: isToday(d),
      day: d,
      staffId: hoursOf,
      client,
      closed: dayClosed,
    };
  };
  const dateClosed = closedOnDay(closed, date);
  const dateSessions = byDay.get(dayKey(date)) ?? [];
  const showDayBanner = view === 'day' && !single && dateSessions.length > 0 && dateClosed.length > 0;
  const columns: TimeColumn[] =
    view !== 'day'
      ? phone
        ? [dayColumn(selectedDay)]
        : week.map(dayColumn)
      : single
        ? [dayColumn(date)]
        : staffColumns(date, dateSessions, dateClosed);
  const agendaKeys = new Set(byDay.keys());
  if (!narrowed) {
    for (const c of closed) agendaKeys.add(c.date);
  }
  const agendaGroups = [...agendaKeys]
    .sort()
    .map((k) => ({ day: new Date(`${k}T00:00:00`), sessions: byDay.get(k) ?? [] }));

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
  else if (view === 'agenda' && agendaGroups.length === 0) body = <EmptyState icon={<CalendarX2 />} title={EMPTY_TITLE[view]}>Try another month.</EmptyState>;
  else if (view === 'agenda') body = <Agenda groups={agendaGroups} disciplines={disciplines} onOpen={openSession} selectedId={openId} client={client} closed={closed} own={own} />;
  else if (view === 'month') body = <MonthGrid days={Array.from({ length: 42 }, (_, i) => addDays(from, i))} month={date} byDay={byDay} disciplines={disciplines} onOpen={openSession} onOpenDay={openDay} selectedId={openId} staffId={hoursOf} client={client} closed={closed} />;
  else {
    const personField = clientId ? 'staff' : 'client';
    const timeGrid = (
      <TimeColumns
        // Remount per view and date, so it scrolls to the right hour each time.
        key={`${view}:${phone && view === 'week' ? dayKey(selectedDay) : dayKey(date)}:${focusHour ?? ''}`}
        columns={columns}
        disciplines={disciplines}
        fields={own ? ['time', 'client', 'service', 'place'] : view === 'day' ? ['time', personField, 'service', 'room'] : ['time', personField, 'service']}
        // One column for a staff profile's Day view: give it room (full width on phones).
        minColumnWidth={view === 'day' ? (single ? (phone ? 200 : 320) : 150) : 120}
        onOpen={openSession}
        selectedId={edit.selected ?? openId}
        emptyColumnHint={view === 'day' ? 'No sessions' : undefined}
        // Week: a day with more than 3 sessions at once shows hourly counts; a click opens the day there.
        maxLanes={view === 'week' && !own ? 3 : undefined}
        // My calendar: a therapist needs every name, so sessions at the same time are listed where two
        // cards side by side would cut the names short.
        stackLanes={own ? (phone ? 2 : view === 'day' ? 4 : wide ? 2 : 1) : undefined}
        hourHeight={own ? 64 : undefined}
        scrollToFirst={own}
        onBucketOpen={(c, hour) => openDay(c.day, hour)}
        scrollToHour={view === 'day' ? focusHour : undefined}
        onSlotOpen={
          addToDraft
            ? (c, minutes) => {
                if (!edit.leave()) return;
                const d = slotDefaults(c.day, minutes, c.staffId);
                addDraft(d.date, d.startTime);
              }
            : booking.openAt && ((c, minutes) => edit.leave() && booking.openAt!(slotDefaults(c.day, minutes, c.staffId)))
        }
        slotLabel={addToDraft ? 'Add a draft session' : 'New session'}
      />
    );
    body =
      phone && view === 'week' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <DayStrip days={week} selected={selectedDay} onSelect={setSelectedDay} hasSessions={new Set(byDay.keys())} closed={closed} />
          {timeGrid}
        </div>
      ) : showDayBanner ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <ClosedDayBanner closed={dateClosed} />
          {timeGrid}
        </div>
      ) : (
        timeGrid
      );
  }

  const showSummary = !!data && !query.isError && data.own?.linkedStaff !== 0;

  const showing = canRecurring && <ShowingSelect recurring={false} onChange={setShowRecurring} />;
  const status = showSummary && (
          <CalendarStatus
            disciplines={disciplines}
            only={own ? scoped : undefined}
            draft={!!draftData?.week}
            hours={view === 'day' || view === 'week'}
            summary={
              <>
                <HelpTarget help={CALENDAR_HELP.weekSummary}>
                  {scoped.length === 0 ? EMPTY_TITLE[view] : `${counts.length.toLocaleString()} ${counts.length === 1 ? 'session' : 'sessions'} · ${formatHours(seconds)}${cancelledNote(sessions)}`}
                  {sessions.some((s) => s.draft) && ` · ${sessions.filter((s) => s.draft && s.unsaved !== 'was').length} draft`}
                  {sessions.some((s) => s.warnings?.length) && ` · ${sessions.filter((s) => s.warnings?.length).length} to check`}
                  {narrowed && scoped.length > 0 && ' (filtered)'}
                </HelpTarget>
                {me && view === 'week' && !query.isPlaceholderData && <WeekHoursGoal seconds={finishedSeconds(counted(scoped))} min={me.minWeekHours} max={me.maxWeekHours} />}
              </>
            }
            marks={
              <>
                {(data.availability.length > 0 || data.timeOff.length > 0) && <AvailabilityLegend className={KEY_LIST} only={own ? data : undefined} />}
                {client && (client.lastDay || client.away.length > 0) && <ClientDaysLegend className={KEY_LIST} />}
                {closed.length > 0 && <ClosedDaysLegend />}
              </>
            }
          />
        );

  return (
    <>
      <div className={cn('flex min-h-0 flex-1 flex-col', page ? 'gap-2' : 'gap-3', own && '[--unavailable:var(--muted-foreground)]')}>
        {page && <CalendarHeader showing={showing}>{status}</CalendarHeader>}
        <CalendarToolbar
          nav={{ heading: headingFor(view, date), date, onDateChange: (d) => setDate(startOfDay(d)), onPrev: () => step(-1), onNext: () => step(1), onToday: goToday, stepLabel: STEP_LABEL[view] }}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search sessions"
          searchRef={searchRef}
          filter={<CalendarFilterButton filter={filter} fields={filterFields} shown={sessions.length === 1 ? '1 session' : `${sessions.length.toLocaleString()} sessions`} />}
          tools={
            <>
              <CalendarAdvancedFilter filter={filter} fields={filterFields} noun="sessions" count={(f) => scoped.filter((s) => matchesCalendarFilter(s, f) && matchesSearch(s, search.trim())).length} />
              {page && <CalendarViews views={views} />}
            </>
          }
          options={canDraft && <DraftSwitch on={draftMode} onChange={setDraftMode} />}
          showing={phone && showing}
          modes={<CalendarModes modes={VIEWS} value={view} onChange={setView} />}
          action={booking.button}
        />
        <CalendarFilterChips filter={filter} fields={filterFields} />
        {booking.sheet}
        {draftOn && draftView && (
          <DraftBar
            weekStart={draftWeekStart}
            query={draft}
            onlyDrafts={onlyDrafts}
            onOnlyDrafts={setOnlyDrafts}
            onlyCheck={onlyCheck}
            onOnlyCheck={setOnlyCheck}
            onAdd={() => addDraft(view === 'day' ? dayKey(date) : phone ? dayKey(selectedDay) : draftWeekStart)}
            person={person}
          />
        )}
        {draftOn && !draftView && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-sm text-muted-foreground">
            Drafts show in the Day and Week views.
            <Button size="sm" variant="outline" className="h-8" onClick={() => setView('week')}>
              Week view
            </Button>
          </div>
        )}
        <DraftSessionSheet weekStart={draftWeekStart} defaults={draftData ? draftSheet : null} clients={data?.clients ?? []} onClose={() => setDraftSheet(null)} />
        {data?.truncated && (
          <Alert>
            <TriangleAlert />
            <AlertTitle>Some sessions are not shown</AlertTitle>
            <AlertDescription>This range has more sessions than can be shown at once. Try a shorter range, such as a week.</AlertDescription>
          </Alert>
        )}
        {!page && status}
        {own && showSummary && !query.isPlaceholderData && (
          <NextUp sessions={scoped} disciplines={disciplines} from={from} to={to} rangeText={STEP_LABEL[view] === 'day' ? 'today' : `this ${STEP_LABEL[view]}`} onOpen={openSession} onLater={() => step(1)} laterText={`Next ${STEP_LABEL[view]}`} />
        )}
        <CalendarWithPane page={page} openId={openId} onClose={() => setOpenId(null)} onOpen={setOpenId} edit={edit}>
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
