import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { format } from 'date-fns';
import { AlertTriangle, CalendarDays, Link2Off, List, Repeat, SearchX, UserCog, UsersRound } from 'lucide-react';
import {
  WEEKDAYS,
  dayIntervals,
  isWarningNote,
  matchesCalendarFilter,
  minutesText,
  recurringWeek,
  scheduleOn,
  standingToCheckCount,
  type Availability,
  type CalendarFilterField,
  type CalendarResponse,
  type CalendarSession,
  type StandingListResponse,
  type StandingListRow,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { TimeColumns, type TimeColumn } from '@/components/calendar/time-columns';
import { FullDayButton } from '@/components/calendar/full-day';
import { dayStatus } from '@/components/calendar/availability';
import { scheduleRangeText } from '@/components/hours/week-hours';
import { availabilityQuery } from '@/components/staff-profile/availability';
import { DisciplineLegend, type ChipField } from '@/components/calendar/session-chip';
import { HelpTarget } from '@/components/help/help-target';
import { WeekMatrix, type MatrixRow } from '@/components/calendar/week-matrix';
import { CalendarHeader, CalendarToolbar, KEY_LIST, KeyButton } from '@/components/calendar/calendar-chrome';
import { CalendarAdvancedFilter, CalendarFilterButton, CalendarFilterChips, useCalendarFilter, useCalendarFilterFields } from '@/components/calendar/calendar-filter';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { OpenClientProfile, OpenStaffProfile } from '@/components/open-profile-button';
import { dayName, shortDate, StandingDetailsPane, StandingFormSheet, standingListKey, standingOptionsQuery, StandingRemoveDialog } from '@/components/standing-session-sheets';
import { standingTimeText, warningText, repeatsText } from '@/components/schedule/standing-sessions';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';
import { toneFor } from '@/lib/calendar';
import { formatHours } from '@/lib/format';
import { formatHm } from '@/lib/locations';
import { useCan } from '@/lib/session';
import { usePhone } from '@/lib/use-media';
import { TIGHT } from '@/components/data-table/tool-row';
import { cn } from '@/lib/utils';

/**
 * One therapist's or one client's recurring sessions on the Recurring sessions tab of their profile, as a
 * calendar or a list (a client's list is the one on their agreed schedule). The calendars read the Weekly recurring sessions list, and a
 * click opens the same details, edit and remove as that page. schedule.plan only.
 *
 * `own`: a therapist's own (My calendar and the page itself), to look at only. `ClinicRecurring` and
 * `RecurringMatrix` are the whole clinic's usual week, a row per therapist or client.
 */

export type RecurringPerson = { staffId: string } | { clientId: string } | { own: true };

const today = () => format(new Date(), 'yyyy-MM-dd');

export function personRecurringQuery(person: RecurringPerson) {
  return {
    queryKey: [...standingListKey, 'person', person],
    // One person's sessions always fit in the largest page.
    queryFn: () => api<StandingListResponse>('/standing-sessions/query', { method: 'POST', body: { ...('own' in person ? {} : person), tab: 'all', pageSize: 500 } }),
  };
}

const problemsOf = (s: StandingListRow) => s.warnings.filter((w) => !isWarningNote(w)).map(warningText);

/** "From Jan 4, 2027 · Until Feb 1, 2027", for one that hasn't started or has an end. */
function datesText(s: StandingListRow): string | null {
  const parts = [repeatsText(s), s.startsOn > today() && `From ${shortDate(s.startsOn)}`, s.endsOn && `Until ${shortDate(s.endsOn)}`].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** "3 recurring sessions a week · 4 h · 1 more starts later · 1 to check". */
function Totals({ rows }: { rows: readonly StandingListRow[] }) {
  const w = recurringWeek(rows, today());
  const toCheck = standingToCheckCount(w.current);
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      <HelpTarget help={SCHEDULE_HELP.personRecurring}>
        {w.running.length} {w.running.length === 1 ? 'recurring session' : 'recurring sessions'}{w.everyTwo ? ` (${w.everyTwo} every 2 weeks)` : ' a week'} · {formatHours(w.minutes * 60)}{w.everyTwo ? ' a week' : ''}
        {w.later > 0 && ` · ${w.later} more ${w.later === 1 ? 'starts' : 'start'} later`}
        {toCheck > 0 && <span className="font-medium text-amber-700 dark:text-amber-400"> · {toCheck} to check</span>}
      </HelpTarget>
    </p>
  );
}

/** The person's rows with the details pane beside them, and its edit and remove. */
function RecurringFrame({
  person,
  head,
  tools,
  children,
}: {
  person: RecurringPerson;
  head?: ReactNode;
  /** Beside the totals, once there are sessions. */
  tools?: (rows: StandingListRow[], disciplines: CalendarResponse['disciplines']) => ReactNode;
  children: (rows: StandingListRow[], openId: string | null, open: (id: string) => void, disciplines: CalendarResponse['disciplines']) => ReactNode;
}) {
  const own = 'own' in person;
  const allowed = useCan(own ? 'appointments.read_own' : 'schedule.plan');
  const query = useQuery({ ...personRecurringQuery(person), enabled: allowed });
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<StandingListRow | null>(null);
  const [removing, setRemoving] = useState<StandingListRow[]>([]);
  if (!allowed) return <NoAccess />;
  const rows = query.data?.rows ?? [];
  const current = recurringWeek(rows, today()).current;
  const openRow = current.find((r) => r.id === openId) ?? null;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {query.data ? <Totals rows={rows} /> : <Skeleton className="h-4 w-48" />}
        {query.data && current.length > 0 && tools?.(current, query.data.disciplines)}
        {head}
      </div>
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <div className="space-y-2" role="status" aria-label="Loading recurring sessions">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : query.data.own?.linkedStaff === 0 ? (
        <EmptyState icon={<Link2Off />} title="Your account isn’t linked to your name yet">
          Ask a clinic owner or admin to link your account to your name on the Staff page. Your recurring sessions will show here after that.
        </EmptyState>
      ) : current.length === 0 ? (
        <EmptyState
          icon={<Repeat />}
          title="No recurring sessions"
          action={own ? undefined :
            <Button asChild variant="outline" size="sm">
              <Link to="/standing-sessions">Weekly recurring sessions</Link>
            </Button>
          }
        >
          {own ? 'No recurring session is set up with you.' : 'staffId' in person ? 'No recurring session is set up with them.' : 'No recurring session is set up for them.'}
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children(current, openRow?.id ?? null, setOpenId, query.data.disciplines)}</div>
          {openRow && <StandingDetailsPane key={openRow.id} row={openRow} onClose={() => setOpenId(null)} {...(own ? {} : { onEdit: () => setEditing(openRow), onRemove: () => setRemoving([openRow]) })} />}
        </div>
      )}
      <StandingFormSheet target={editing && { row: editing }} onClose={() => setEditing(null)} />
      <StandingRemoveDialog open={removing.length > 0} rows={removing} onClose={() => setRemoving([])} />
    </div>
  );
}

/** The therapist profile's Recurring sessions tab: their usual week, as a calendar or a list. */
export function TherapistRecurringTab({ staffId }: { staffId: string }) {
  const [layout, setLayout] = useRecurringLayout('calendar');
  const head = <RecurringLayoutSwitch value={layout} onChange={setLayout} />;
  return layout === 'calendar' ? <RecurringWeek person={{ staffId }} head={head} /> : <RecurringList person={{ staffId }} head={head} />;
}

export function RecurringList({ person, head }: { person: RecurringPerson; head?: ReactNode }) {
  return (
    <RecurringFrame person={person} head={head}>
      {(rows, openId, open) => (
        <Card className="max-w-4xl gap-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Repeat className="size-4 text-primary" aria-hidden="true" />
              <HelpTarget help={SCHEDULE_HELP.therapistRecurring}>Recurring sessions</HelpTarget>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 max-md:px-4">
            {WEEKDAYS.filter((d) => rows.some((r) => r.weekday === d)).map((d) => (
              <section key={d} className="space-y-1.5">
                <h3 className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">{dayName(d)}</h3>
                <ul className="space-y-2">
                  {rows
                    .filter((r) => r.weekday === d)
                    .map((s) => (
                      <li key={s.id} className={cn('flex items-start gap-1 rounded-lg border pr-2 transition-colors duration-(--dur-fast) hover:bg-muted/50', problemsOf(s).length && 'border-amber-500/50', openId === s.id && 'bg-accent')}>
                        <button type="button" onClick={() => open(s.id)} aria-pressed={openId === s.id} className="min-w-0 flex-1 space-y-0.5 rounded-lg p-3 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                          <span className="block text-sm font-medium tabular-nums">
                            {standingTimeText(s)}
                            <span className="font-normal text-muted-foreground"> · {minutesText(s.minutes)}</span>
                          </span>
                          <span className="block text-sm">
                            {s.clientName} <span className="text-muted-foreground">· {s.serviceName}</span>
                          </span>
                          <span className="block text-xs text-muted-foreground">{[s.location ?? 'No location', s.room ?? 'No room', datesText(s)].filter(Boolean).join(' · ')}</span>
                          {problemsOf(s).map((text) => (
                            <span key={text} className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                              {text}
                            </span>
                          ))}
                        </button>
                        <OpenClientProfile clientId={s.clientId} name={s.clientName} tab="recurring" className="mt-2.5" />
                      </li>
                    ))}
                </ul>
              </section>
            ))}
          </CardContent>
        </Card>
      )}
    </RecurringFrame>
  );
}

/** A recurring session as a calendar card on a made-up week: only the weekday and time are real. */
function toCalendar(s: StandingListRow): CalendarSession {
  // January 1, 2024 was a Monday.
  const start = new Date(2024, 0, s.weekday, Number(s.start.slice(0, 2)), Number(s.start.slice(3, 5)));
  return {
    id: s.id,
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + s.minutes * 60_000).toISOString(),
    clientId: s.clientId,
    clientName: s.clientName,
    serviceName: s.serviceName,
    disciplineId: s.disciplineId ?? null,
    staffId: s.staffId,
    staffName: s.staffName,
    location: s.location,
    room: s.room,
    status: null,
    setting: null,
    warnings: problemsOf(s),
    note: datesText(s) ?? undefined,
  };
}

/** Which colour is which discipline, for the ones shown. */
function ColourKey({ rows, disciplines }: { rows: readonly StandingListRow[]; disciplines: CalendarResponse['disciplines'] }) {
  const used = disciplines.filter((d) => rows.some((r) => r.disciplineId === d.id));
  if (!used.length) return null;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
      {used.map((d) => (
        <li key={d.id} className="flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-sm', toneFor(disciplines, d.id).dot)} aria-hidden="true" />
          {d.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * A therapist's weekly hours for their usual week: the ones in effect today, else the next to start
 * (as their Availability tab opens). `next` is the day other hours take over, when that's known.
 */
function useUsualHours(staffId: string | null) {
  const allowed = useCan('staff.read') && !!staffId;
  const query = useQuery({ ...availabilityQuery(staffId ?? ''), enabled: allowed });
  const schedules: Availability['schedules'] = query.data?.schedules ?? [];
  const now = today();
  const later = schedules.filter((s) => (s.startsOn ?? '') > now && s.blocks.length).sort((a, b) => a.startsOn!.localeCompare(b.startsOn!));
  const current = scheduleOn(schedules, now);
  const shown = current?.blocks.length ? current : later[0];
  return { allowed, query, shown, next: later.find((s) => s !== shown)?.startsOn ?? null };
}

/** Under a day's name: when they work that day, and where. */
function DayHoursText({ blocks }: { blocks: Availability['schedules'][number]['blocks'] }) {
  if (!blocks.length) return <span className="block text-center text-[11px] text-muted-foreground">Not working</span>;
  return [...blocks]
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((b) => (
      <span key={`${b.start}-${b.location}`} className="block text-center text-[11px] leading-tight font-normal text-muted-foreground">
        <span className="tabular-nums">
          {formatHm(b.start)} – {formatHm(b.end)}
        </span>
        {b.location && <span className="block truncate">{b.location}</span>}
      </span>
    ));
}

/** Above a therapist's usual week: what the hatching is, and which of their hours it shows. */
function HoursLine({ staffId, hours }: { staffId: string; hours: ReturnType<typeof useUsualHours> }) {
  const { query, shown, next } = hours;
  if (query.isError)
    return (
      <p className="flex items-center gap-2 text-xs text-destructive" role="alert">
        Working hours didn’t load.
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </p>
    );
  if (!query.data) return <Skeleton className="h-4 w-56" />;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {shown && <span className="size-3.5 rounded-sm border border-[color-mix(in_oklab,var(--unavailable,var(--destructive))_30%,transparent)] bg-unavailable" aria-hidden="true" />}
      <HelpTarget help={SCHEDULE_HELP.recurringHours}>
        {shown ? 'Hatched: not working' : 'No weekly hours set, so none are shown'}
        {shown && (shown.startsOn || shown.endsOn) && ` · Hours: ${scheduleRangeText(shown)}`}
        {next && ` · New hours from ${shortDate(next)}`}
      </HelpTarget>
      <Link to="/staff/$staffId" params={{ staffId }} search={{ tab: 'availability' }} className="font-medium text-primary underline-offset-4 hover:underline">
        Availability
      </Link>
    </p>
  );
}

/** One person's usual week: a column per weekday, no dates. A therapist's is marked with their hours. */
export function RecurringWeek({ person, head }: { person: RecurringPerson; head?: ReactNode }) {
  const fields: ChipField[] = ['time', 'clientId' in person ? 'staff' : 'client', 'service', 'room'];
  const staffId = 'staffId' in person ? person.staffId : null;
  const hours = useUsualHours(staffId);
  const blocks = hours.shown?.blocks ?? [];
  // The hours as if they had no dates: this week has none.
  const usual = { schedules: [{ startsOn: null, endsOn: null, blocks }], timeOff: [], employment: null, settings: [] };
  return (
    <RecurringFrame
      person={person}
      head={head}
      tools={(rows, disciplines) => (
        <>
          <ColourKey rows={rows} disciplines={disciplines} />
          <div className="ml-auto flex">
            <FullDayButton />
          </div>
        </>
      )}
    >
      {(rows, openId, open, disciplines) => {
        const sessions = rows.map(toCalendar);
        // Monday to Friday, and the weekend only when something is on it or they work then.
        const columns: TimeColumn[] = WEEKDAYS.filter((d) => d <= 5 || rows.some((r) => r.weekday === d) || blocks.some((b) => b.weekday === d)).map((d) => {
          const day = new Date(2024, 0, d);
          const worked = blocks.filter((b) => b.weekday === d);
          return {
            key: String(d),
            label: dayName(d),
            header: (
              <>
                <span className="block text-center text-sm font-medium">{dayName(d)}</span>
                {blocks.length > 0 && <DayHoursText blocks={worked} />}
              </>
            ),
            sessions: sessions.filter((_, i) => rows[i]!.weekday === d),
            day,
            status: blocks.length ? dayStatus(usual, day) : null,
            include: dayIntervals(worked, d),
          };
        });
        return (
          <div className="flex min-h-90 flex-1 flex-col gap-2 md:[contain:size]">
            {staffId && hours.allowed && <HoursLine staffId={staffId} hours={hours} />}
            <TimeColumns columns={columns} disciplines={disciplines} fields={fields} onOpen={open} selectedId={openId} hourHeight={64} />
          </div>
        );
      }}
    </RecurringFrame>
  );
}

export type RecurringBy = 'staff' | 'client';

/** The Calendar's Key, with only what a usual week can show: it has no dates, so no time off or closed days. */
export function RecurringKey({ rows, disciplines }: { rows: readonly StandingListRow[]; disciplines: CalendarResponse['disciplines'] }) {
  return (
    <KeyButton
      variant="outline"
      className="h-8"
      colours={<DisciplineLegend part="colours" disciplines={disciplines} only={rows.map(toCalendar)} className={KEY_LIST} />}
      marks={
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="size-3 rounded-sm border-2 border-destructive" aria-hidden="true" />
          <HelpTarget help={SCHEDULE_HELP.recurringOutline}>Something to check</HelpTarget>
        </p>
      }
    />
  );
}

/** The whole clinic's usual week: a row per therapist or client, a column per weekday, no dates. */
export function RecurringMatrix({ rows, by, disciplines, onOpen, selectedId }: { rows: readonly StandingListRow[]; by: RecurringBy; disciplines: CalendarResponse['disciplines']; onOpen: (id: string) => void; selectedId: string | null }) {
  const people = new Map<string, MatrixRow & { minutes: number }>();
  for (const s of rows) {
    const [id, name] = by === 'staff' ? [s.staffId, s.staffName] : [s.clientId, s.clientName];
    const row: MatrixRow & { minutes: number } = people.get(id) ?? { id, label: name, sessions: [], minutes: 0, action: by === 'staff' ? <OpenStaffProfile staffId={id} name={name} /> : <OpenClientProfile clientId={id} name={name} tab="recurring" /> };
    row.sessions.push(toCalendar(s));
    row.minutes += s.minutes;
    people.set(id, row);
  }
  const list = [...people.values()].sort((a, b) => a.label.localeCompare(b.label)).map((r) => ({ ...r, sub: `${r.sessions.length} a week · ${formatHours(r.minutes * 60)}` }));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <WeekMatrix
        days={WEEKDAYS.filter((d) => d <= 5 || rows.some((r) => r.weekday === d)).map((d) => new Date(2024, 0, d))}
        rows={list}
        rowHeaderLabel={by === 'staff' ? 'Therapist' : 'Client'}
        disciplines={disciplines}
        fields={['time', by === 'staff' ? 'client' : 'staff', 'service', 'room']}
        onOpen={onOpen}
        selectedId={selectedId}
        undated
      />
    </div>
  );
}

/** What a recurring session doesn't have. */
const NO_RECURRING_FIELDS: CalendarFilterField[] = ['type', 'status', 'setting'];

/** The Calendar pages' "Recurring sessions": everyone's usual week, with a search. schedule.plan only. */
export function ClinicRecurring({ by: start, showing }: { by: RecurringBy; showing: ReactNode }) {
  const phone = usePhone();
  const [by, setBy] = useState(start);
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<StandingListRow | null>(null);
  const [removing, setRemoving] = useState<StandingListRow[]>([]);
  const query = useQuery({
    queryKey: [...standingListKey, 'clinic'],
    queryFn: () => api<StandingListResponse>('/standing-sessions/query', { method: 'POST', body: { tab: 'current', pageSize: 500 } }),
  });
  const filter = useCalendarFilter();
  const words = search.trim().toLowerCase();
  const all = query.data?.rows ?? [];
  const cards = useMemo(() => (query.data?.rows ?? []).map(toCalendar), [query.data]);
  const people = useQuery(standingOptionsQuery);
  const disciplines = query.data?.disciplines;
  const lists = useMemo(() => disciplines && { disciplines, staff: people.data?.staff, clients: people.data?.clients }, [disciplines, people.data]);
  const filterFields = useCalendarFilterFields(filter, cards, lists, { without: NO_RECURRING_FIELDS });
  const rows = all.filter((r, i) => matchesCalendarFilter(cards[i]!, filter.value) && (!words || [r.clientName, r.staffName, r.serviceName].some((x) => x.toLowerCase().includes(words))));
  const narrowed = !!words || filter.active;
  const openRow = rows.find((r) => r.id === openId) ?? null;
  const more = (query.data?.summary.count ?? 0) - all.length;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <CalendarHeader showing={showing}>
        {query.data ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
            <Totals rows={rows} />
            <ColourKey rows={rows} disciplines={query.data.disciplines} />
          </div>
        ) : (
          <Skeleton className="h-4 w-48" />
        )}
      </CalendarHeader>
      <CalendarToolbar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search recurring sessions"
        filter={<CalendarFilterButton filter={filter} fields={filterFields} shown={rows.length === 1 ? '1 recurring session' : `${rows.length} recurring sessions`} />}
        tools={<CalendarAdvancedFilter filter={filter} fields={filterFields} noun="recurring sessions" count={(f) => cards.filter((c) => matchesCalendarFilter(c, f)).length} />}
        showing={phone && showing}
        modes={<RecurringBySelect by={by} onChange={setBy} />}
      />
      <CalendarFilterChips filter={filter} fields={filterFields} />
      {more > 0 && <p className="text-xs text-muted-foreground">{more} more aren’t shown. Use Filter on Weekly recurring sessions to narrow the list.</p>}
      {query.isError ? (
        <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
      ) : !query.data ? (
        <Skeleton className="h-96 w-full" />
      ) : !rows.length ? (
        <EmptyState
          icon={narrowed ? <SearchX /> : <Repeat />}
          title={narrowed ? 'No recurring sessions match' : 'No recurring sessions yet'}
          action={
            narrowed && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch('');
                  filter.clear();
                }}
              >
                Clear search and filters
              </Button>
            )
          }
        >
          {narrowed ? 'Nothing matches the search or filters.' : 'Add them on Weekly recurring sessions, or on the Recurring sessions tab of a client’s profile.'}
        </EmptyState>
      ) : (
        <div className="flex flex-1 gap-3 max-md:min-h-80 md:min-h-64 md:[contain:size]">
          <RecurringMatrix rows={rows} by={by} disciplines={query.data.disciplines} onOpen={setOpenId} selectedId={openRow?.id ?? null} />
          {openRow && <StandingDetailsPane key={openRow.id} row={openRow} onClose={() => setOpenId(null)} onEdit={() => setEditing(openRow)} onRemove={() => setRemoving([openRow])} />}
        </div>
      )}
      <StandingFormSheet target={editing && { row: editing }} onClose={() => setEditing(null)} />
      <StandingRemoveDialog open={removing.length > 0} rows={removing} onClose={() => setRemoving([])} />
    </div>
  );
}

export function RecurringBySelect({ by, onChange }: { by: RecurringBy; onChange: (by: RecurringBy) => void }) {
  return (
    <Select value={by} onValueChange={(v) => onChange(v as RecurringBy)}>
      <SelectTrigger size="sm" className="h-8 text-xs" aria-label="A row for each">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="staff">By therapist</SelectItem>
        <SelectItem value="client">By client</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** On a calendar: what is booked, or the usual week. */
export function ShowingSelect({ recurring, onChange }: { recurring: boolean; onChange: (recurring: boolean) => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Select value={recurring ? 'recurring' : 'booked'} onValueChange={(v) => onChange(v === 'recurring')}>
        <SelectTrigger size="sm" className="h-8 text-xs" aria-label="What the calendar shows">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="booked">Booked sessions</SelectItem>
          <SelectItem value="recurring">Recurring sessions</SelectItem>
        </SelectContent>
      </Select>
      <HelpTarget help={CALENDAR_HELP.showing} label="what the calendar shows">
        {null}
      </HelpTarget>
    </span>
  );
}

export type RecurringLayout = 'list' | 'calendar';
const LAYOUT_KEY = 'vitalhis.standing.layout';

/** List or calendar on the Weekly recurring sessions page, kept in the browser (a display choice, no data). */
export function useRecurringLayout(fallback: RecurringLayout): [RecurringLayout, (next: RecurringLayout) => void] {
  const [layout, setLayout] = useState<RecurringLayout>(() => {
    try {
      const v = localStorage.getItem(LAYOUT_KEY);
      return v === 'list' || v === 'calendar' ? v : fallback;
    } catch {
      return fallback;
    }
  });
  return [
    layout,
    (next) => {
      setLayout(next);
      try {
        localStorage.setItem(LAYOUT_KEY, next);
      } catch {
        // Storage unavailable: the choice just isn't remembered.
      }
    },
  ];
}

export function RecurringLayoutSwitch({ value, onChange }: { value: RecurringLayout; onChange: (next: RecurringLayout) => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span role="group" aria-label="Show as" className="flex rounded-md border p-0.5">
        {([['list', 'List', List], ['calendar', 'Calendar', CalendarDays]] as const).map(([key, label, Icon]) => (
          <Button key={key} type="button" size="sm" variant={value === key ? 'secondary' : 'ghost'} className="h-7 gap-1.5 text-xs" aria-pressed={value === key} onClick={() => onChange(key)}>
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
          </Button>
        ))}
      </span>
      <HelpTarget help={SCHEDULE_HELP.recurringLayout} label="List or Calendar">
        {null}
      </HelpTarget>
    </span>
  );
}

const BY_KEY = 'vitalhis.standing.by';

/** A row per therapist or per client in that page's calendar, kept in the browser like the layout. */
export function useRecurringBy(): [RecurringBy, (next: RecurringBy) => void] {
  const [by, setBy] = useState<RecurringBy>(() => {
    try {
      return localStorage.getItem(BY_KEY) === 'client' ? 'client' : 'staff';
    } catch {
      return 'staff';
    }
  });
  return [
    by,
    (next) => {
      setBy(next);
      try {
        localStorage.setItem(BY_KEY, next);
      } catch {
        // Storage unavailable: the choice just isn't remembered.
      }
    },
  ];
}

/** The Weekly recurring sessions page: a list, or the clinic's usual week by therapist or by client. */
export function RecurringViewSwitch({ value, onChange }: { value: 'list' | RecurringBy; onChange: (next: 'list' | RecurringBy) => void }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span role="group" aria-label="Show as" className="flex rounded-md border p-0.5">
        {([['list', '', 'List', List], ['staff', 'By ', 'therapist', UserCog], ['client', 'By ', 'client', UsersRound]] as const).map(([key, by, label, Icon]) => (
          <Button key={key} type="button" size="sm" variant={value === key ? 'secondary' : 'ghost'} className="h-7 gap-1.5 px-2.5 text-xs" aria-pressed={value === key} title={by + label} onClick={() => onChange(key)}>
            <Icon className="size-3.5" aria-hidden="true" />
            <span className={cn("in-[[data-tight~='5']]:capitalize", TIGHT.view)}>
              <span className={cn('whitespace-pre', TIGHT.last)}>{by}</span>
              {label}
            </span>
          </Button>
        ))}
      </span>
      <HelpTarget help={SCHEDULE_HELP.recurringViews} label="List, By therapist or By client">
        {null}
      </HelpTarget>
    </span>
  );
}

/** Weekly recurring sessions for someone who sees only their own: their usual week, to look at. */
export function MyRecurring() {
  const [layout, setLayout] = useRecurringLayout('calendar');
  const head = <RecurringLayoutSwitch value={layout} onChange={setLayout} />;
  return layout === 'calendar' ? <RecurringWeek person={{ own: true }} head={head} /> : <RecurringList person={{ own: true }} head={head} />;
}
