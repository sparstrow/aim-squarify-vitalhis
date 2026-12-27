import { useMemo, useRef, useState } from 'react';
import { useStoredSwitch } from '@/lib/stored-switch';
import { addDays, addWeeks, format, subWeeks } from 'date-fns';
import { CalendarSearch, Link2Off, TriangleAlert, Users } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { setSlotFinderPrefill } from '@/lib/slot-finder';
import { APPOINTMENT_READ_PERMISSIONS, CARE_STATUS_LABELS, type CalendarSession, type ClientAway } from '@vitalhis/shared';
import { CalendarHeader, CalendarToolbar, CalendarWithPane } from '@/components/calendar/calendar-chrome';
import { useSessionEdit } from '@/components/calendar/session-edit';
import { DisciplineLegend } from '@/components/calendar/session-chip';
import { WeekMatrix, type MatrixRow } from '@/components/calendar/week-matrix';
import type { ClientDays } from '@/components/calendar/client-days';
import { ClosedDaysLegend } from '@/components/calendar/closed-days';
import { OpenClientProfile } from '@/components/open-profile-button';
import { PhoneMore } from '@/components/phone-more';
import { useNewSession } from '@/components/appointment-create';
import { useAgreedSchedule } from '@/components/schedule/agreed-schedule';
import { GoalLines, useGoalProgress, useWeekGoals } from '@/components/schedule/goal-progress';
import { ClinicRecurring, ShowingSelect } from '@/components/schedule/person-recurring';
import { DraftBar, DraftSessionSheet, DraftSwitch, unpublished, useDraftMode, useDraftsToCalendar, useDraftWeek, type DraftDefaults } from '@/components/schedule/draft-week';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { counted, useCalendar, useCalendarKeys, weekDays, weekStart } from '@/lib/calendar';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { formatHours } from '@/lib/format';
import { useCan, useCanAny } from '@/lib/session';
import { cn } from '@/lib/utils';

const ALL = 'all';
const NONE = 'none';
const NO_CLIENT_ID = 'no-client';
/** Goal filter (with schedule.plan): every client, those not on their goal, those with no goal. */
type GoalFilter = 'all' | 'off' | 'none';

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
  const [discipline, setDiscipline] = useState(ALL);
  const [openId, setOpenId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const booking = useNewSession();
  const canPlan = useCan('schedule.plan');
  const canOpenClient = useCan('clients.read');
  const [goalFilter, setGoalFilter] = useState<GoalFilter>('all');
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
      // Already a week view; D / M / A open the Schedule.
      views: { w: () => {} },
    },
    allowed,
  );

  const rows = useMemo(() => {
    if (!data || !viewSessions) return [] as MatrixRow[];
    const sessions = viewSessions.filter((s) => discipline === ALL || (discipline === NONE ? s.disciplineId === null : s.disciplineId === discipline));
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
      .filter((c) => {
        if (!goalsOn || goalFilter === 'all') return true;
        const items = goalsByClient.get(c.id) ?? [];
        return goalFilter === 'none' ? items.length === 0 : items.some((i) => i.progress.status !== 'met');
      })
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
    if (noClient.length && (!q || 'no client'.includes(q)) && (!goalsOn || goalFilter === 'all')) all.push({ id: NO_CLIENT_ID, label: 'No client', sub: sub(noClient), sessions: noClient });
    // Listed with no sessions too: a goal this week (the one to book), time off, or a last day this week.
    const marked = (c?: ClientDays) => !!c && (c.away.length > 0 || (!!c.lastDay && c.lastDay >= from && c.lastDay < to));
    return onlyWithSessions ? all.filter((r) => r.sessions.length || marked(r.client) || (goalsOn && goalsByClient.has(r.id))) : all;
  }, [data, viewSessions, discipline, search, onlyWithSessions, canPlan, canOpenClient, goalFilter, goalsByClient, agreed.open, from, to, navigate]);

  if (!allowed) return <NoAccess />;

  const shownSessions = rows.flatMap((r) => r.sessions);
  const filtered = search.trim() !== '' || discipline !== ALL || goalFilter !== 'all';
  const offGoal = canPlan ? rows.filter((r) => goalsByClient.get(r.id)?.some((i) => i.progress.status !== 'met')).length : 0;
  const clearSearch = () => setSearch('');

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
      if (goalFilter !== 'all' && canPlan) {
        return (
          <EmptyState icon={<Users />} title={goalFilter === 'off' ? 'Every goal is met' : 'Every client has a goal'} action={<Button variant="outline" size="sm" onClick={() => setGoalFilter('all')}>Show all clients</Button>}>
            {goalFilter === 'off' ? 'No client shown is short of or over their weekly goal this week.' : 'Every client shown has a weekly goal this week.'}
          </EmptyState>
        );
      }
      if (search.trim()) {
        return (
          <EmptyState icon={<Users />} title="No clients match" action={<Button variant="outline" size="sm" onClick={clearSearch}>Clear search</Button>}>
            Nothing in this week matches that name. Try a different spelling.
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
          {discipline !== ALL ? 'No sessions in this discipline for the week shown.' : 'Sessions synced from Clockify for the week shown will appear here.'}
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
      <>
        <CalendarHeader description="Each client’s usual week, from the recurring sessions. Click one for details." />
        <ClinicRecurring by="client" head={<ShowingSelect recurring onChange={setShowRecurring} />} />
      </>
    );
  }
  return (
    <>
      <CalendarHeader description="Each client’s sessions for the week, from Clockify. Click a session for details." />
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <CalendarToolbar
          heading={weekHeading(start)}
          date={date}
          onDateChange={step}
          onPrev={() => step(subWeeks(date, 1))}
          onNext={() => step(addWeeks(date, 1))}
          onToday={() => step(new Date())}
          stepLabel="week"
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search clients"
          searchRef={searchRef}
        >
          {canPlan && <ShowingSelect recurring={false} onChange={setShowRecurring} />}
          <PhoneMore label="Options">
            <div className="flex items-center gap-1 max-md:w-full md:contents">
              <Select value={discipline} onValueChange={setDiscipline}>
                <SelectTrigger size="sm" className="h-8 w-40 text-xs max-md:flex-1" aria-label="Discipline">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All disciplines</SelectItem>
                  {data?.disciplines.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={NONE}>No discipline</SelectItem>
                </SelectContent>
              </Select>
              <HelpTarget help={CALENDAR_HELP.discipline} label="the discipline filter"><span className="sr-only">Discipline filter</span></HelpTarget>
            </div>
            {canPlan && (
              <div className="flex items-center gap-1 max-md:w-full md:contents">
                <Select value={goalFilter} onValueChange={(v) => setGoalFilter(v as GoalFilter)}>
                  <SelectTrigger size="sm" className="h-8 w-40 text-xs max-md:flex-1" aria-label="Goals">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All goals</SelectItem>
                    <SelectItem value="off">Goal not met</SelectItem>
                    <SelectItem value="none">No goal</SelectItem>
                  </SelectContent>
                </Select>
                <HelpTarget help={CALENDAR_HELP.goalsFilter} label="the goals filter"><span className="sr-only">Goals filter</span></HelpTarget>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Switch id="only-with-sessions" checked={onlyWithSessions} onCheckedChange={setOnlyWithSessions} />
              <HelpTarget help={CALENDAR_HELP.onlyClients}>
                <Label htmlFor="only-with-sessions" className="text-xs font-normal">
                  Only clients with sessions
                </Label>
              </HelpTarget>
            </div>
            {canPlan && <DraftSwitch on={draftMode} onChange={setDraftMode} />}
          </PhoneMore>
          {booking.button}
        </CalendarToolbar>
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

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 md:gap-y-1">
          <PhoneMore label="Key" className="max-md:order-last">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <DisciplineLegend disciplines={data?.disciplines ?? []} draft={draftOn && !!draftData?.week} />
              {data && data.closed.length > 0 && <ClosedDaysLegend />}
            </div>
          </PhoneMore>
          {data && linked && (
            <p className="text-xs text-muted-foreground tabular-nums max-md:order-first" aria-live="polite">
              <HelpTarget help={CALENDAR_HELP.clientSummary}>
                {countLabel(rows.length, 'client', 'clients')} · {countLabel(counted(shownSessions).length, 'session', 'sessions')} · {formatHours(seconds(shownSessions))} this week
                {draftOn && drafts.length > 0 && ` · ${countLabel(shownSessions.filter((s) => s.draft && s.unsaved !== 'was').length, 'draft', 'drafts')}`}
                {draftOn && shownSessions.some((s) => s.warnings?.length) && ` · ${shownSessions.filter((s) => s.warnings?.length).length} to check`}
                {offGoal > 0 && ` · ${countLabel(offGoal, 'goal not met', 'goals not met')}`}
                {filtered && ' (filtered)'}
              </HelpTarget>
            </p>
          )}
        </div>

        <CalendarWithPane openId={openId} onClose={() => setOpenId(null)} onOpen={setOpenId} edit={edit}>
          {body()}
        </CalendarWithPane>
      </div>
    </>
  );
}
