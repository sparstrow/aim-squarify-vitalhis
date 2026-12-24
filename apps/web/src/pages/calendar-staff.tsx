import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useStoredSwitch } from '@/lib/stored-switch';
import { addDays, format, startOfDay } from 'date-fns';
import { AlertTriangle, CalendarSearch, CalendarX2, Check, Link2Off, SearchX } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { setSlotFinderPrefill } from '@/lib/slot-finder';
import { weekHoursLabel, weekHoursStatus } from '@vitalhis/shared';
import { useNameRules } from '@/lib/clinic-settings';
import {
  APPOINTMENT_READ_PERMISSIONS,
  CALENDAR_SESSION_LIMIT,
  type CalendarSession,
} from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { CalendarHeader, CalendarToolbar, CalendarWithPane } from '@/components/calendar/calendar-chrome';
import { DisciplineLegend, type ChipField } from '@/components/calendar/session-chip';
import { AvailabilityLegend, AvailabilityProvider } from '@/components/calendar/availability';
import { ClosedDayBanner, ClosedDaysLegend, closedOnDay } from '@/components/calendar/closed-days';
import { TimeColumns, type TimeColumn } from '@/components/calendar/time-columns';
import { WeekMatrix, type MatrixRow } from '@/components/calendar/week-matrix';
import { slotDefaults, useNewSession } from '@/components/appointment-create';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { counted, dayKey, isToday, useCalendar, useCalendarKeys, weekDays, weekStart } from '@/lib/calendar';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { formatHours } from '@/lib/format';
import { useCan, useCanAny } from '@/lib/session';
import { OpenStaffProfile } from '@/components/calendar/open-profile-button';
import { PhoneMore } from '@/components/phone-more';
import { DraftBar, DraftSessionSheet, DraftSwitch, draftToCalendar, unpublished, useDraftMode, useDraftWeek, type DraftSheetState } from '@/components/schedule/draft-week';
import { cn } from '@/lib/utils';

type StaffMode = 'week' | 'day';

interface StaffRowData {
  id: string;
  name: string;
  active: boolean;
  /** Sessions shown (after the discipline filter). */
  sessions: CalendarSession[];
  /** Hours toward the weekly goal: every session, whatever the discipline filter. */
  goalSeconds: number;
  /** Weekly hours goal; null when not set (and for the unknown-staff row). */
  minWeekHours: number | null;
  maxWeekHours: number | null;
}

const MODE_KEY = 'vitalhis.calendar.staffMode';
const ALL = 'all';
const NONE = 'none';
const UNKNOWN_STAFF_ID = '__unknown__';
const UNKNOWN_STAFF_NAME = 'Unknown staff';

const WEEK_FIELDS: ChipField[] = ['time', 'client', 'service'];
const DAY_FIELDS: ChipField[] = ['time', 'client', 'service', 'room'];

const weekHeadingFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const dayHeadingFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });

function readStoredMode(): StaffMode {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    return raw === 'day' || raw === 'week' ? raw : 'week';
  } catch {
    return 'week';
  }
}

function writeStoredMode(mode: StaffMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

/** Total completed duration in seconds for a list of sessions; skips running timers (no endAt). */
function completedSeconds(sessions: CalendarSession[]): number {
  let seconds = 0;
  for (const s of counted(sessions)) {
    if (!s.endAt) continue;
    const diff = (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 1000;
    if (diff > 0) seconds += diff;
  }
  return seconds;
}

/**
 * Booked hours this week against the therapist's weekly hours goal: "20–30 h" with a tick inside
 * the range, "under" (grey) below it and "over" (amber) above it. Nothing when no goal is set.
 */
function WeekHoursGoal({ seconds, min, max }: { seconds: number; min: number | null; max: number | null }) {
  const label = weekHoursLabel(min, max);
  const status = weekHoursStatus(seconds / 3600, min, max);
  if (!label || !status) return null;
  return (
    <HelpTarget help={CALENDAR_HELP.weekHoursGoal} reveal="hover">
      <span
        className={cn(
          'inline-flex items-center gap-0.5 rounded px-1 text-[11px] leading-4',
          status === 'in' && 'text-emerald-700 dark:text-emerald-400',
          status === 'under' && 'bg-muted text-muted-foreground',
          status === 'over' && 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
        )}
      >
        {status === 'in' && <Check className="size-3" aria-hidden="true" />}
        <span>Goal {label}</span>
        {status !== 'in' && <span className="font-medium">· {status}</span>}
        <span className="sr-only">{status === 'in' ? ', met' : ''}</span>
      </span>
    </HelpTarget>
  );
}

function formatSessionSummary(sessions: CalendarSession[]): string {
  const count = counted(sessions).length;
  const noun = count === 1 ? 'session' : 'sessions';
  return `${count.toLocaleString()} ${noun} · ${formatHours(completedSeconds(sessions))}`;
}

/** Segmented Week / Day mode toggle for the Staff view toolbar. */
function ModeToggle({ value, onChange }: { value: StaffMode; onChange: (m: StaffMode) => void }) {
  const options: { id: StaffMode; label: string; keyHint: string }[] = [
    { id: 'week', label: 'Week', keyHint: 'W' },
    { id: 'day', label: 'Day', keyHint: 'D' },
  ];
  return (
    <div role="group" aria-label="View mode" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            title={`${opt.label} view (${opt.keyHint})`}
            onClick={() => onChange(opt.id)}
            className={cn(
              'h-7 rounded-md px-2.5 text-xs font-medium transition-colors duration-(--dur-fast) ease-(--ease-standard) pointer-coarse:h-9',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              active ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** Loading skeleton mirroring the active Week matrix or Day time columns. */
function StaffViewSkeleton({ mode }: { mode: StaffMode }) {
  if (mode === 'day') {
    const cols = 5;
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading staff schedule"
        className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-card"
      >
        <div
          className="grid"
          style={{ gridTemplateColumns: `3.5rem repeat(${cols}, minmax(150px, 1fr))` }}
        >
          <div className="h-12 border-r border-b bg-muted" />
          {Array.from({ length: cols }, (_, i) => (
            <div key={i} className="space-y-1.5 border-b border-l bg-muted px-2.5 py-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-2.5 w-16" />
            </div>
          ))}
          <div className="border-r bg-card">
            {Array.from({ length: 8 }, (_, h) => (
              <div key={h} className="flex h-12 items-start justify-end pr-2 pt-1">
                {h > 0 && <Skeleton className="h-2.5 w-7" />}
              </div>
            ))}
          </div>
          {Array.from({ length: cols }, (_, c) => (
            <div key={c} className="relative border-l">
              {Array.from({ length: 8 }, (_, h) => (
                <div key={h} className="h-12 border-b border-border/60" />
              ))}
              <Skeleton
                className="absolute inset-x-1.5 rounded-md"
                style={{ top: `${((c * 2) % 5) * 48 + 16}px`, height: '42px' }}
              />
              <Skeleton
                className="absolute inset-x-1.5 rounded-md"
                style={{ top: `${((c + 3) % 5) * 48 + 120}px`, height: '58px' }}
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff schedule"
      className="min-h-0 flex-1 overflow-hidden rounded-xl border bg-card"
    >
      <div
        className="grid"
        style={{ gridTemplateColumns: 'minmax(11rem, 14rem) repeat(7, minmax(8.5rem, 1fr))' }}
      >
        <div className="border-r border-b bg-muted px-3 py-3">
          <Skeleton className="h-3 w-12" />
        </div>
        {Array.from({ length: 7 }, (_, d) => (
          <div key={d} className="space-y-1 border-b border-l bg-muted px-2 py-2">
            <Skeleton className="h-3 w-8" />
            <Skeleton className="h-3 w-14" />
          </div>
        ))}
        {Array.from({ length: 6 }, (_, r) => (
          <div key={r} className="contents">
            <div className="space-y-1.5 border-r border-b px-3 py-3">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-20" />
            </div>
            {Array.from({ length: 7 }, (_, d) => (
              <div key={d} className="space-y-1.5 border-b border-l p-1.5">
                {(r + d) % 3 !== 0 && <Skeleton className="h-11 w-full rounded-md" />}
                {(r + d) % 4 === 1 && <Skeleton className="h-11 w-full rounded-md" />}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Staff view (`/calendar/staff`): per-therapist Week matrix and Day resource columns. */
export function StaffViewPage() {
  const rules = useNameRules();
  const canRead = useCanAny(APPOINTMENT_READ_PERMISSIONS);
  const canOpenStaff = useCan('staff.read');
  const [mode, setMode] = useState<StaffMode>(readStoredMode);
  const [date, setDate] = useState<Date>(() => new Date());
  const [search, setSearch] = useState('');
  // Off until the user turns it on; their last choice is remembered in this browser.
  const [onlyWithSessions, setOnlyWithSessions] = useStoredSwitch('vitalhis.calendar.onlyStaffWithSessions');
  const [openId, setOpenId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const booking = useNewSession();
  const onlyWithSessionsId = useId();
  const canPlan = useCan('schedule.plan');
  const [draftMode, setDraftMode] = useDraftMode();
  const [onlyDrafts, setOnlyDrafts] = useState(false);
  const [onlyCheck, setOnlyCheck] = useState(false);
  const [draftSheet, setDraftSheet] = useState<DraftSheetState | null>(null);
  const [discipline, setDiscipline] = useState(ALL);

  useEffect(() => {
    writeStoredMode(mode);
  }, [mode]);

  const days = useMemo(() => weekDays(date), [date]);
  const [from, to] = useMemo(() => {
    if (mode === 'week') {
      const start = weekStart(date);
      return [start, addDays(start, 7)] as const;
    }
    const day = startOfDay(date);
    return [day, addDays(day, 1)] as const;
  }, [mode, date]);

  const query = useCalendar('staff', from, to, canRead);

  // A new range closes the details pane: the open session may not be in it.
  const goTo = useCallback((d: Date) => {
    setDate(d);
    setOpenId(null);
    setDraftSheet(null);
  }, []);
  const goToday = useCallback(() => goTo(new Date()), [goTo]);
  const goPrev = useCallback(() => goTo(addDays(date, mode === 'week' ? -7 : -1)), [goTo, date, mode]);
  const goNext = useCallback(() => goTo(addDays(date, mode === 'week' ? 7 : 1)), [goTo, date, mode]);
  const focusSearch = useCallback(() => {
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  const keyHandlers = useMemo(
    () => ({
      onToday: goToday,
      onPrev: goPrev,
      onNext: goNext,
      onFocusSearch: focusSearch,
      views: {
        w: () => setMode('week'),
        d: () => setMode('day'),
      },
    }),
    [goToday, goPrev, goNext, focusSearch],
  );
  useCalendarKeys(keyHandlers, canRead);

  const data = query.data;
  const isOwn = Boolean(data?.own);
  const trimmedSearch = search.trim();
  const searchNeedle = trimmedSearch.toLowerCase();
  const targetDayKey = dayKey(date);
  const navigate = useNavigate();

  // Draft mode (schedule.plan): the week's draft sessions with those in Clockify; in Day mode, that day's.
  const draftWeekStart = format(weekStart(date), 'yyyy-MM-dd');
  const draftOn = canPlan && !isOwn && draftMode;
  const draft = useDraftWeek(draftWeekStart, canRead && draftOn);
  const draftData = draftOn && draft.data?.weekStart === draftWeekStart ? draft.data : undefined;
  const drafts = useMemo(
    () => unpublished(draftData).filter((s) => mode === 'week' || s.date === targetDayKey).map((d) => draftToCalendar(d, rules)),
    [draftData, mode, targetDayKey, rules],
  );
  // An empty cell: a draft session in draft mode (when the week has a draft), else a new session in Clockify.
  const addToDraft = !!draftData?.week && draftData.week.status !== 'ready';
  const openCell =
    addToDraft || booking.openAt
      ? (row: MatrixRow, day: Date) => {
          if (!row.staffId) return;
          const d = dayKey(day);
          if (addToDraft) setDraftSheet({ session: null, defaults: { staffId: row.staffId, date: d } });
          else booking.openAt!({ staffId: row.staffId, date: d, startTime: '09:00' });
        }
      : undefined;
  const openSession = useCallback(
    (id: string) => {
      const d = draftData?.sessions.find((s) => s.id === id);
      if (d) setDraftSheet({ session: d });
      else setOpenId(id);
    },
    [draftData],
  );

  // When switching Week → Day while the Day query loads, avoid stacking 7 days of placeholder data into 1 column.
  const clockifyInView = useMemo(() => {
    if (!data) return [];
    if (mode !== 'day' || !query.isPlaceholderData) return data.sessions;
    const distinctDays = new Set(data.sessions.map((s) => dayKey(s.startAt)));
    return distinctDays.size > 1 ? data.sessions.filter((s) => dayKey(s.startAt) === targetDayKey) : data.sessions;
  }, [data, mode, query.isPlaceholderData, targetDayKey]);
  const sessionsInView = useMemo(
    () =>
      !draftData?.week
        ? clockifyInView
        : onlyCheck && drafts.some((d) => d.warnings?.length)
          ? drafts.filter((d) => d.warnings?.length)
          : onlyDrafts
            ? drafts
            : [...clockifyInView, ...drafts],
    [clockifyInView, draftData, onlyDrafts, onlyCheck, drafts],
  );

  // Group sessions by staff id, plus an "Unknown staff" row when any session has staffId === null.
  const allStaffRows = useMemo<StaffRowData[]>(() => {
    if (!data) return [];
    const byStaff = new Map<string, CalendarSession[]>();
    const unknown: CalendarSession[] = [];
    const goalSeconds = new Map<string, number>();
    for (const s of sessionsInView) {
      if (s.staffId) goalSeconds.set(s.staffId, (goalSeconds.get(s.staffId) ?? 0) + completedSeconds([s]));
    }
    const shown = discipline === ALL ? sessionsInView : sessionsInView.filter((s) => (discipline === NONE ? s.disciplineId === null : s.disciplineId === discipline));
    for (const s of shown) {
      if (s.staffId === null) {
        unknown.push(s);
      } else {
        const list = byStaff.get(s.staffId);
        if (list) list.push(s);
        else byStaff.set(s.staffId, [s]);
      }
    }

    const rows: StaffRowData[] = data.staff.map((st) => ({
      id: st.id,
      name: st.name,
      active: st.active,
      sessions: byStaff.get(st.id) ?? [],
      goalSeconds: goalSeconds.get(st.id) ?? 0,
      minWeekHours: st.minWeekHours,
      maxWeekHours: st.maxWeekHours,
    }));

    // Defensive fallback if a session references a staffId absent from data.staff.
    const knownIds = new Set(data.staff.map((st) => st.id));
    for (const [staffId, sessions] of byStaff) {
      if (knownIds.has(staffId)) continue;
      rows.push({
        id: staffId,
        name: sessions[0]?.staffName ?? UNKNOWN_STAFF_NAME,
        active: false,
        sessions,
        goalSeconds: goalSeconds.get(staffId) ?? 0,
        minWeekHours: null,
        maxWeekHours: null,
      });
    }

    if (unknown.length > 0) {
      rows.push({
        id: UNKNOWN_STAFF_ID,
        name: UNKNOWN_STAFF_NAME,
        active: true,
        sessions: unknown,
        goalSeconds: 0,
        minWeekHours: null,
        maxWeekHours: null,
      });
    }
    return rows;
  }, [data, sessionsInView, discipline]);

  const effectiveOnlyWithSessions = !isOwn && onlyWithSessions;

  const visibleStaffRows = useMemo(() => {
    return allStaffRows.filter((row) => {
      if (effectiveOnlyWithSessions && row.sessions.length === 0) return false;
      if (searchNeedle && !row.name.toLowerCase().includes(searchNeedle)) return false;
      return true;
    });
  }, [allStaffRows, effectiveOnlyWithSessions, searchNeedle]);

  const visibleSessions = useMemo(
    () => visibleStaffRows.flatMap((r) => r.sessions),
    [visibleStaffRows],
  );

  const matrixRows = useMemo<MatrixRow[]>(
    () =>
      visibleStaffRows.map((row) => ({
        id: row.id,
        staffId: row.id === UNKNOWN_STAFF_ID ? undefined : row.id,
        addable: row.id !== UNKNOWN_STAFF_ID,
        label: row.name,
        sessions: row.sessions,
        action: canOpenStaff && row.id !== UNKNOWN_STAFF_ID ? <OpenStaffProfile staffId={row.id} name={row.name} /> : undefined,
        sub: (
          <span className="inline-flex flex-wrap items-center gap-1.5 tabular-nums">
            <span>{formatSessionSummary(row.sessions)}</span>
            <WeekHoursGoal seconds={row.goalSeconds} min={row.minWeekHours} max={row.maxWeekHours} />
            {!row.active && (
              <HelpTarget help={CALENDAR_HELP.inactive} reveal="hover">
                <Badge variant="outline" className="h-4 px-1.5 py-0 text-[10px] font-normal text-muted-foreground">
                  Inactive
                </Badge>
              </HelpTarget>
            )}
          </span>
        ),
      })),
    [visibleStaffRows, canOpenStaff],
  );

  const dayIsToday = isToday(date);
  const dayClosed = useMemo(() => closedOnDay(data?.closed, date), [data?.closed, date]);
  const timeColumns = useMemo<TimeColumn[]>(
    () =>
      visibleStaffRows.map((row) => ({
        key: row.id,
        staffId: row.id === UNKNOWN_STAFF_ID ? undefined : row.id,
        label: row.name,
        day: date,
        highlight: dayIsToday,
        sessions: row.sessions,
        closed: dayClosed,
        header: (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-semibold" title={row.name}>
                {row.name}
              </span>
              {!row.active && (
                <Badge variant="outline" className="h-4 shrink-0 px-1.5 py-0 text-[10px] font-normal text-muted-foreground">
                  Inactive
                </Badge>
              )}
              {canOpenStaff && row.id !== UNKNOWN_STAFF_ID && <OpenStaffProfile staffId={row.id} name={row.name} />}
            </div>
            <span className="block truncate text-[11px] font-normal text-muted-foreground tabular-nums">
              {formatSessionSummary(row.sessions)}
            </span>
          </div>
        ),
      })),
    [visibleStaffRows, date, dayIsToday, canOpenStaff, dayClosed],
  );

  if (!canRead) return <NoAccess />;

  const heading = mode === 'week' ? weekHeadingFmt.formatRange(days[0]!, days[6]!) : dayHeadingFmt.format(date);
  const rangeLabel = mode === 'week' ? 'this week' : 'this day';
  const unlinkedOwn = data?.own?.linkedStaff === 0;
  const isEmptyRange = Boolean(data && !query.isPlaceholderData && sessionsInView.length === 0);
  const isRefetching = Boolean(data && (query.isPlaceholderData || query.isFetching));

  return (
    <>
      <CalendarHeader
        description={
          mode === 'week'
            ? 'Each therapist’s sessions for the week, from Clockify. Click a session for details.'
            : 'Each therapist’s sessions for the day, from Clockify. Click a session for details.'
        }
      />

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <CalendarToolbar
          heading={heading}
          date={date}
          onDateChange={goTo}
          onPrev={goPrev}
          onNext={goNext}
          onToday={goToday}
          stepLabel={mode === 'week' ? 'week' : 'day'}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search staff"
          searchRef={searchRef}
        >
          <PhoneMore label="Options">
            {!isOwn && (
              <div className="flex items-center gap-2 pr-1">
                <Switch
                  id={onlyWithSessionsId}
                  size="sm"
                  checked={onlyWithSessions}
                  onCheckedChange={setOnlyWithSessions}
                />
                <HelpTarget help={CALENDAR_HELP.onlyStaff}>
                  <Label htmlFor={onlyWithSessionsId} className="cursor-pointer text-xs font-normal text-muted-foreground">
                    Only staff with sessions
                  </Label>
                </HelpTarget>
              </div>
            )}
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
              <HelpTarget help={CALENDAR_HELP.discipline} label="the discipline filter">
                <span className="sr-only">Discipline filter</span>
              </HelpTarget>
            </div>
            {canPlan && !isOwn && <DraftSwitch on={draftMode} onChange={setDraftMode} />}
            {canPlan && !isOwn && (
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => {
                  setSlotFinderPrefill({ date: targetDayKey });
                  void navigate({ to: '/slot-finder' });
                }}
              >
                <CalendarSearch aria-hidden="true" />
                Find someone
              </Button>
            )}
          </PhoneMore>
          <ModeToggle value={mode} onChange={setMode} />
          {booking.button}
        </CalendarToolbar>
        {booking.sheet}
        {draftOn && (
          <DraftBar
            weekStart={draftWeekStart}
            query={draft}
            onlyDrafts={onlyDrafts}
            onOnlyDrafts={setOnlyDrafts}
            onlyCheck={onlyCheck}
            onOnlyCheck={setOnlyCheck}
            onAdd={() => setDraftSheet({ session: null, defaults: { date: mode === 'day' ? targetDayKey : draftWeekStart } })}
          />
        )}
        <DraftSessionSheet weekStart={draftWeekStart} state={draftOn ? draftSheet : null} clients={data?.clients ?? []} onClose={() => setDraftSheet(null)} />

        {!unlinkedOwn && !query.isError && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            {data ? (
              <PhoneMore label="Key" className="max-md:order-last">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <DisciplineLegend disciplines={data.disciplines} draft={draftOn && !!draftData?.week} />
                  {(data.availability.length > 0 || data.timeOff.length > 0) && <AvailabilityLegend />}
                  {data.closed.length > 0 && <ClosedDaysLegend />}
                </div>
              </PhoneMore>
            ) : (
              <Skeleton className="h-3.5 w-56 max-md:hidden" />
            )}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums max-md:order-first max-md:ml-0 md:whitespace-nowrap" aria-live="polite">
              {data ? (
                <>
                  <HelpTarget help={CALENDAR_HELP.weekSummary}>
                    {formatSessionSummary(visibleSessions)} {rangeLabel}
                    {draftOn && visibleSessions.some((s) => s.draft) && ` · ${visibleSessions.filter((s) => s.draft).length} draft`}
                    {draftOn && visibleSessions.some((s) => s.warnings?.length) && ` · ${visibleSessions.filter((s) => s.warnings?.length).length} to check`}
                    {trimmedSearch || discipline !== ALL ? ' · filtered' : ''}
                  </HelpTarget>
                </>
              ) : (
                <Skeleton className="inline-block h-3.5 w-36 align-middle" />
              )}
            </span>
          </div>
        )}

        {data?.truncated && !unlinkedOwn && (
          <Alert className="py-2.5">
            <AlertTriangle className="text-warning" aria-hidden="true" />
            <AlertTitle>Showing the first {CALENDAR_SESSION_LIMIT.toLocaleString()} sessions</AlertTitle>
            <AlertDescription>
              {mode === 'week'
                ? 'More sessions exist in this week and were left out. Switch to Day view to see a smaller range.'
                : 'More sessions exist on this day and were left out.'}
            </AlertDescription>
          </Alert>
        )}

        {mode === 'day' && !unlinkedOwn && !query.isError && dayClosed.length > 0 && <ClosedDayBanner closed={dayClosed} />}

        {query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : unlinkedOwn ? (
          <EmptyState icon={<Link2Off />} title="Your account isn’t linked to Clockify yet">
            Ask a clinic owner or admin to link your account to your name on the Staff page. Your sessions will show here after that.
          </EmptyState>
        ) : (
          /* contain:size pins the grid to the remaining viewport height on md+ so only the matrix / time grid scrolls. */
          <div className="flex flex-1 flex-col max-md:min-h-0 md:min-h-80 md:[contain:size]">
            <CalendarWithPane openId={openId} onClose={() => setOpenId(null)} onOpen={setOpenId}>
              <AvailabilityProvider data={data}>
              {query.isPending ? (
                <StaffViewSkeleton mode={mode} />
              ) : visibleStaffRows.length === 0 ? (
                allStaffRows.length === 0 ? (
                  <EmptyState icon={<CalendarX2 />} title={`No sessions ${rangeLabel}`}>
                    No active staff or sessions were found in this range.
                  </EmptyState>
                ) : (
                  <EmptyState
                    icon={trimmedSearch || discipline !== ALL ? <SearchX /> : <CalendarX2 />}
                    title={trimmedSearch || discipline !== ALL ? 'No staff match' : `No sessions ${rangeLabel}`}
                    action={
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {trimmedSearch && (
                          <Button variant="outline" size="sm" onClick={() => setSearch('')}>
                            Clear search
                          </Button>
                        )}
                        {discipline !== ALL && (
                          <Button variant="outline" size="sm" onClick={() => setDiscipline(ALL)}>
                            All disciplines
                          </Button>
                        )}
                        {effectiveOnlyWithSessions && (
                          <Button variant="outline" size="sm" onClick={() => setOnlyWithSessions(false)}>
                            Show everyone
                          </Button>
                        )}
                      </div>
                    }
                  >
                    {trimmedSearch && effectiveOnlyWithSessions
                      ? 'No staff with sessions match your search in this range.'
                      : trimmedSearch
                        ? 'No staff match your search.'
                        : discipline !== ALL
                          ? 'No staff have sessions in this discipline in this range.'
                          : 'No staff match while “Only staff with sessions” is on.'}
                  </EmptyState>
                )
              ) : (
                <div
                  aria-busy={isRefetching || undefined}
                  className={cn(
                    'flex min-h-0 flex-1 flex-col gap-2 transition-opacity duration-(--dur-fast) ease-(--ease-standard)',
                    isRefetching && 'opacity-60',
                  )}
                >
                  {isEmptyRange && (
                    <div
                      role="status"
                      className="flex shrink-0 items-center gap-2 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
                    >
                      <CalendarX2 className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{mode === 'week' ? 'No sessions this week.' : 'No sessions this day.'}</span>
                    </div>
                  )}

                  {mode === 'week' ? (
                    <WeekMatrix
                      days={days}
                      rows={matrixRows}
                      rowHeaderLabel="Staff"
                      disciplines={data!.disciplines}
                      fields={WEEK_FIELDS}
                      onOpen={openSession}
                      selectedId={openId}
                      onCellOpen={openCell}
                      cellOpenLabel={addToDraft ? 'Add a draft session' : 'New session'}
                      closed={data!.closed}
                    />
                  ) : (
                    <TimeColumns
                      key={dayKey(date)}
                      columns={timeColumns}
                      disciplines={data!.disciplines}
                      fields={DAY_FIELDS}
                      onOpen={openSession}
                      selectedId={openId}
                      minColumnWidth={150}
                      emptyColumnHint="No sessions"
                      onSlotOpen={
                        addToDraft
                          ? (c, minutes) => {
                              const d = slotDefaults(c.day, minutes, c.staffId);
                              setDraftSheet({ session: null, defaults: { staffId: d.staffId, date: d.date, start: d.startTime } });
                            }
                          : booking.openAt && ((c, minutes) => booking.openAt!(slotDefaults(c.day, minutes, c.staffId)))
                      }
                    />
                  )}
                </div>
              )}
              </AvailabilityProvider>
            </CalendarWithPane>
          </div>
        )}
      </div>
    </>
  );
}
