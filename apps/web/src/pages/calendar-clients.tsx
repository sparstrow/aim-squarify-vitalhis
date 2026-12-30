import { useMemo, useRef, useState } from 'react';
import { useStoredSwitch } from '@/lib/stored-switch';
import { addDays, addWeeks, format, subWeeks } from 'date-fns';
import { CalendarSearch, Link2Off, SearchX, TriangleAlert, Users } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { setSlotFinderPrefill } from '@/lib/slot-finder';
import { APPOINTMENT_READ_PERMISSIONS, calendarRowMatches, CARE_STATUS_LABELS, matchesCalendarFilter, type CalendarSession, type ClientAway, type GoalState } from '@vitalhis/shared';
import { CalendarHeader, CalendarPage, CalendarStatus, CalendarToolbar, CalendarWithPane, KEY_LIST, ToolbarSwitch } from '@/components/calendar/calendar-chrome';
import { CalendarAdvancedFilter, CalendarFilterButton, CalendarFilterChips, CalendarViews, useCalendarFilter, useCalendarFilterFields, useCalendarViews } from '@/components/calendar/calendar-filter';
import { useSessionEdit } from '@/components/calendar/session-edit';
import { WeekMatrix, type MatrixRow } from '@/components/calendar/week-matrix';
import { ClientDaysLegend, type ClientDays } from '@/components/calendar/client-days';
import { ClosedDaysLegend } from '@/components/calendar/closed-days';
import { OpenClientProfile } from '@/components/open-profile-button';
import { useNewSession } from '@/components/appointment-create';
import { useAgreedSchedule } from '@/components/schedule/agreed-schedule';
import { GoalLines, useGoalProgress, useWeekGoals } from '@/components/schedule/goal-progress';
import { ClinicRecurring, ShowingSelect } from '@/components/schedule/person-recurring';
import { DraftBar, DraftSessionSheet, DraftSwitch, unpublished, useDraftMode, useDraftsToCalendar, useDraftWeek, type DraftDefaults } from '@/components/schedule/draft-week';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cancelledNote, counted, useCalendar, useCalendarKeys, weekDays, weekStart } from '@/lib/calendar';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { formatHours } from '@/lib/format';
import { useCan, useCanAny } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { cn } from '@/lib/utils';

const NO_CLIENT_ID = 'no-client';
const NO_SESSIONS: readonly CalendarSession[] = [];

/** "Dec 7 – 13, 2026", "Nov 30 – Dec 6, 2026" or "Dec 28, 2026 – Jan 3, 2027". */
function weekHeading(start: Date): string {
  const end = addDays(start, 6);
  if (start.getFullYear() !== end.getFullYear()) return `${format(start, 'MMM d, yyyy')} – ${format(end, 'MMM d, yyyy')}`;
  if (start.getMonth() !== end.getMonth()) return `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')}`;
  return `${format(start, 'MMM d')} – ${format(end, 'd, yyyy')}`;
}

/** Total hours of finished sessions; running timers have no end yet and are skipped. */
function seconds(sessions: CalendarSession[]): number {
  return counted(sessions).reduce((sum, s) => (s.endAt ? sum + (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 1000 : sum), 0);
}

const countLabel = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Client view: a week of sessions with one row per client. Click a session for details, drag it to change it. */
export function ClientViewPage() {
  const [showRecurring, setShowRecurring] = useState(false);
  const draftsToCalendar = useDraftsToCalendar();
  const allowed = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const [date, setDate] = useState(() => new Date());
  const [search, setSearch] = useState('');
  // Off until the user turns it on; their last choice is remembered in this browser.
  const [onlyWithSessions, setOnlyWithSessions] = useStoredSwitch('vitalhis.calendar.onlyClientsWithSessions');
  const filter = useCalendarFilter();
  const views = useCalendarViews({
    table: 'calendar_clients',
    filter,
    display: { onlyWithSessions },
    onDisplay: (d) => {
      if (d.onlyWithSessions !== undefined) setOnlyWithSessions(d.onlyWithSessions);
    },
    enabled: allowed,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const booking = useNewSession();
  const canPlan = useCan('schedule.plan');
  const canOpenClient = useCan('clients.read');
  const phone = usePhone();
  const navigate = useNavigate();
  const [draftMode, setDraftMode] = useDraftMode();
  const [onlyDrafts, setOnlyDrafts] = useState(false);
  const [onlyCheck, setOnlyCheck] = useState(false);
  const [draftSheet, setDraftSheet] = useState<DraftDefaults | null>(null);

  const start = weekStart(date);
  const days = weekDays(start);
  const from = format(start, 'yyyy-MM-dd');
  const to = format(addDays(start, 6), 'yyyy-MM-dd');
  const query = useCalendar('clients', start, addDays(start, 7), allowed);
  const data = query.data;
  const weekGoals = useWeekGoals(from, allowed && canPlan);
  // Draft mode (schedule.plan): this week's draft sessions shown with those in Clockify.
  const draftOn = canPlan && draftMode;
  const draft = useDraftWeek(from, allowed && draftOn);
  const draftData = draftOn && draft.data?.weekStart === from ? draft.data : undefined;
  const edit = useSessionEdit(draftData);
  const { apply } = edit;
  const drafts = useMemo(() => draftsToCalendar(unpublished(draftData)), [draftData, draftsToCalendar]);
  // With an unsaved move or copy where it would go.
  const planned = useMemo(() => apply(drafts, new Date(`${from}T00:00:00`), addDays(new Date(`${from}T00:00:00`), 7), data?.staff, true), [data, drafts, apply, from]);
  const withDrafts = useMemo(() => (data ? [...apply(data.sessions, new Date(`${from}T00:00:00`), addDays(new Date(`${from}T00:00:00`), 7), data.staff), ...planned] : undefined), [data, planned, apply, from]);
  const viewSessions = useMemo(
    () => (!draftData?.week ? withDrafts : onlyCheck && drafts.some((d) => d.warnings?.length) ? planned.filter((d) => d.warnings?.length || d.unsaved) : onlyDrafts ? planned : withDrafts),
    [onlyDrafts, onlyCheck, draftData, drafts, planned, withDrafts],
  );
  // Against all the client's sessions that week (drafts too), whatever the filters show.
  const goalsByClient = useGoalProgress(weekGoals.data?.goals, withDrafts, from, to);
  const agreed = useAgreedSchedule({ defaultFrom: from });
  // An empty cell: a draft session in draft mode (when the week has a draft), else a new session in Clockify.
  const addToDraft = !!draftData?.week && draftData.week.status !== 'ready';
  const openCell =
    addToDraft || booking.openAt
      ? (row: MatrixRow, day: Date) => {
          if (!edit.leave()) return;
          const date = format(day, 'yyyy-MM-dd');
          if (addToDraft) setDraftSheet({ clientId: row.id, date });
          else booking.openAt!({ clientId: data?.clients.find((c) => c.id === row.id)?.projectId, date, startTime: '09:00' });
        }
      : undefined;
  const openSession = (id: string) => {
    if (drafts.some((d) => d.id === id)) edit.drafts?.edit(id);
    else if (edit.leave(id)) setOpenId(id);
  };
  const linked = !(data?.own?.linkedStaff === 0);

  const step = (d: Date) => {
    setDate(d);
    setOpenId(null);
    setDraftSheet(null);
  };
  useCalendarKeys(
    {
      onToday: () => step(new Date()),
      onPrev: () => step(subWeeks(date, 1)),
      onNext: () => step(addWeeks(date, 1)),
      onFocusSearch: () => searchRef.current?.focus(),
      onOpenFilter: () => filter.openMenu(),
      onOpenAdvanced: () => filter.setAdvancedOpen(true),
      onOpenViews: () => views.setOpen(true),
      // Already a week view; D / M / A open the Schedule.
      views: { w: () => {} },
    },
    allowed,
  );

  const rows = useMemo(() => {
    if (!data || !viewSessions) return [] as MatrixRow[];
    const goalOf = (clientId: string | null): GoalState | undefined => {
      if (!clientId) return undefined;
      const goals = goalsByClient.get(clientId) ?? [];
      return !goals.length ? 'none' : goals.some((i) => i.progress.status !== 'met') ? 'off' : 'met';
    };
    const sessions = viewSessions.filter((s) => matchesCalendarFilter(s, filter.value, canPlan ? goalOf : undefined));
    const byClient = new Map<string, CalendarSession[]>();
    const noClient: CalendarSession[] = [];
    for (const s of sessions) {
      if (!s.clientId) noClient.push(s);
      else byClient.set(s.clientId, [...(byClient.get(s.clientId) ?? []), s]);
    }
    const q = search.trim().toLowerCase();
    const sub = (list: CalendarSession[], status?: 'new' | 'on_hold' | 'discharged') => (
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="tabular-nums">
          {countLabel(counted(list).length, 'session', 'sessions')} · {formatHours(seconds(list))}
        </span>
        {status && (
          <HelpTarget help={CALENDAR_HELP.careStatus} reveal="hover">
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
              {CARE_STATUS_LABELS[status]}
            </Badge>
          </HelpTarget>
        )}
      </span>
    );
    const goalsOn = canPlan;
    const awayByClient = new Map<string, ClientAway[]>();
    for (const a of data.clientAway) awayByClient.set(a.clientId, [...(awayByClient.get(a.clientId) ?? []), a]);
    const all: MatrixRow[] = data.clients
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .filter((c) => calendarRowMatches(filter.value, { kind: 'client', id: c.id, shown: byClient.get(c.id)?.length ?? 0, goal: goalsOn ? goalOf(c.id) : undefined }))
      .map((c) => {
        const list = byClient.get(c.id) ?? [];
        const items = goalsByClient.get(c.id) ?? [];
        return {
          id: c.id,
          label: c.name,
          action: canOpenClient ? <OpenClientProfile clientId={c.id} name={c.name} /> : undefined,
          sub: (
            <>
              {sub(list, c.careStatus === 'active' ? undefined : c.careStatus)}
              {goalsOn && <GoalLines items={items} away={awayByClient.has(c.id)} onOpen={() => agreed.open({ id: c.id, name: c.name })} />}
              {goalsOn && items.some((i) => i.progress.status !== 'met') && (
                <button
                  type="button"
                  onClick={() => {
                    // The client goes in memory, never the URL.
                    setSlotFinderPrefill({ date: from, clientId: c.id });
                    void navigate({ to: '/slot-finder' });
                  }}
                  className="mt-1 inline-flex items-center gap-1 rounded text-[11px] text-muted-foreground/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9"
                >
                  <CalendarSearch className="size-3" aria-hidden="true" />
                  Find a therapist
                </button>
              )}
            </>
          ),
          sessions: list,
          client: { lastDay: c.lastDay, away: awayByClient.get(c.id) ?? [] },
        };
      });
    if (noClient.length && (!q || 'no client'.includes(q)) && calendarRowMatches(filter.value, { kind: 'client', id: '', shown: noClient.length })) all.push({ id: NO_CLIENT_ID, label: 'No client', sub: sub(noClient), sessions: noClient });
    // Listed with no sessions too: a goal this week (the one to book), time off, or a last day this week.
    const marked = (c?: ClientDays) => !!c && (c.away.length > 0 || (!!c.lastDay && c.lastDay >= from && c.lastDay < to));
    return onlyWithSessions ? all.filter((r) => r.sessions.length || marked(r.client) || (goalsOn && goalsByClient.has(r.id))) : all;
  }, [data, viewSessions, filter.value, search, onlyWithSessions, canPlan, canOpenClient, goalsByClient, agreed.open, from, to, navigate]);

  const filterFields = useCalendarFilterFields(filter, viewSessions ?? NO_SESSIONS, data, { rows: 'client', goals: canPlan });

  if (!allowed) return <NoAccess />;

  const shownSessions = rows.flatMap((r) => r.sessions);
  const filtered = search.trim() !== '' || filter.active;
  const offGoal = canPlan ? rows.filter((r) => goalsByClient.get(r.id)?.some((i) => i.progress.status !== 'met')).length : 0;
  const clearNarrowing = () => {
    setSearch('');
    filter.clear();
  };

  const body = () => {
    if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
    if (!data) return <Skeleton className="min-h-0 flex-1 rounded-xl max-md:min-h-60" aria-label="Loading sessions" />;
    if (!linked) {
      return (
        <EmptyState icon={<Link2Off />} title="Your account isn’t linked to Clockify yet">
          Ask a clinic owner or admin to link your account to your name on the Staff page. Your sessions will show here after that.
        </EmptyState>
      );
    }
    if (!rows.length) {
      if (filtered) {
        return (
          <EmptyState icon={<SearchX />} title="No clients match" action={<Button variant="outline" size="sm" onClick={clearNarrowing}>Clear search and filters</Button>}>
            Nobody matches the search or filters this week.
          </EmptyState>
        );
      }
      return (
        <EmptyState
          icon={<Users />}
          title="No sessions this week"
          action={
            onlyWithSessions && data.clients.length > 0 ? (
              <Button variant="outline" size="sm" onClick={() => setOnlyWithSessions(false)}>
                Show all clients in care
              </Button>
            ) : undefined
          }
        >
          Sessions synced from Clockify for the week shown will appear here.
        </EmptyState>
      );
    }
    return (
      <div className={cn('flex min-h-0 flex-1 flex-col transition-opacity duration-(--dur-fast) ease-(--ease-standard)', query.isPlaceholderData && 'opacity-60')} aria-busy={query.isPlaceholderData}>
        <WeekMatrix days={days} rows={rows} rowHeaderLabel="Client" disciplines={data.disciplines} fields={['time', 'service', 'staff']}
          onOpen={openSession}
          selectedId={edit.selected ?? openId}
          onCellOpen={openCell}
          cellOpenLabel={addToDraft ? 'Add a draft session' : 'New session'}
          closed={data.closed}
        />
      </div>
    );
  };

  if (canPlan && showRecurring) {
    return (
      <CalendarPage>
        <ClinicRecurring by="client" showing={<ShowingSelect recurring onChange={setShowRecurring} />} />
      </CalendarPage>
    );
  }
  const draftSwitch = canPlan && <DraftSwitch on={draftMode} onChange={setDraftMode} />;
  const showing = canPlan && <ShowingSelect recurring={false} onChange={setShowRecurring} />;
  return (
    <CalendarPage>
      <CalendarHeader
        showing={
          canPlan && (
            <>
              {showing}
              {draftSwitch}
            </>
          )
        }
      >
        {!query.isError && (
          <CalendarStatus
            disciplines={data?.disciplines ?? []}
            draft={draftOn && !!draftData?.week}
            summary={
              data &&
              (linked ? (
                <HelpTarget help={CALENDAR_HELP.clientSummary}>
                  {countLabel(rows.length, 'client', 'clients')} · {countLabel(counted(shownSessions).length, 'session', 'sessions')} · {formatHours(seconds(shownSessions))}
                  {cancelledNote(shownSessions)}
                  {draftOn && drafts.length > 0 && ` · ${countLabel(shownSessions.filter((s) => s.draft && s.unsaved !== 'was').length, 'draft', 'drafts')}`}
                  {draftOn && shownSessions.some((s) => s.warnings?.length) && ` · ${shownSessions.filter((s) => s.warnings?.length).length} to check`}
                  {offGoal > 0 && ` · ${countLabel(offGoal, 'goal not met', 'goals not met')}`}
                  {filtered && ' (filtered)'}
                </HelpTarget>
              ) : (
                <span />
              ))
            }
            marks={
              data && (
                <>
                  <ClientDaysLegend className={KEY_LIST} />
                  {data.closed.length > 0 && <ClosedDaysLegend />}
                </>
              )
            }
          />
        )}
      </CalendarHeader>
      <CalendarToolbar
        nav={{ heading: weekHeading(start), date, onDateChange: step, onPrev: () => step(subWeeks(date, 1)), onNext: () => step(addWeeks(date, 1)), onToday: () => step(new Date()), stepLabel: 'week' }}
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search clients"
        searchRef={searchRef}
        filter={<CalendarFilterButton filter={filter} fields={filterFields} shown={countLabel(rows.length, 'client', 'clients')} />}
        tools={
          <>
            <CalendarAdvancedFilter filter={filter} fields={filterFields} noun="clients" />
            <CalendarViews views={views} />
          </>
        }
        options={
          <>
            <ToolbarSwitch label="Only clients with sessions" help={CALENDAR_HELP.onlyClients} checked={onlyWithSessions} onChange={setOnlyWithSessions} />
            {phone && draftSwitch}
          </>
        }
        showing={phone && showing}
        action={booking.button}
      />
      <CalendarFilterChips filter={filter} fields={filterFields} />
      {booking.sheet}
      {agreed.sheet}
      {draftOn && (
        <DraftBar listBy="client" weekStart={from} query={draft} onlyDrafts={onlyDrafts} onOnlyDrafts={setOnlyDrafts} onlyCheck={onlyCheck} onOnlyCheck={setOnlyCheck} onAdd={() => setDraftSheet({ date: from })} />
      )}
      <DraftSessionSheet weekStart={from} defaults={draftOn ? draftSheet : null} clients={data?.clients ?? []} onClose={() => setDraftSheet(null)} />

      {data?.truncated && (
        <Alert>
          <TriangleAlert />
          <AlertDescription>This week has more sessions than can be shown, so some are left out.</AlertDescription>
        </Alert>
      )}

      <CalendarWithPane page openId={openId} onClose={() => setOpenId(null)} onOpen={setOpenId} edit={edit}>
        {body()}
      </CalendarWithPane>
    </CalendarPage>
  );
}
