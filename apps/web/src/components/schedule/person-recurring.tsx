import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { format } from 'date-fns';
import { AlertTriangle, Repeat } from 'lucide-react';
import {
  WEEKDAYS,
  isWarningNote,
  minutesText,
  recurringWeek,
  standingToCheckCount,
  type CalendarSession,
  type StandingListResponse,
  type StandingListRow,
} from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, NoAccess } from '@/components/states';
import { TimeColumns, type TimeColumn } from '@/components/calendar/time-columns';
import type { ChipField } from '@/components/calendar/session-chip';
import { HelpTarget } from '@/components/help/help-target';
import { OpenClientProfile } from '@/components/open-profile-button';
import { dayName, shortDate, StandingDetailsPane, StandingFormSheet, standingListKey, StandingRemoveDialog } from '@/components/standing-session-sheets';
import { standingTimeText, warningText } from '@/components/schedule/standing-sessions';
import { SCHEDULE_HELP } from '@/components/schedule/help';
import { api } from '@/lib/api';
import { toneFor } from '@/lib/calendar';
import { formatHours } from '@/lib/format';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';

/**
 * One therapist's or one client's recurring sessions on their profile: the therapist's own tab (a
 * week calendar or a list) and the usual week on a client's Schedule tab. Both read the Weekly
 * recurring sessions list, and a click opens the same details, edit and remove as that page.
 * schedule.plan only.
 */

export type RecurringPerson = { staffId: string } | { clientId: string };

const today = () => format(new Date(), 'yyyy-MM-dd');

export function personRecurringQuery(person: RecurringPerson) {
  return {
    queryKey: [...standingListKey, 'person', person],
    // One person's sessions always fit in the largest page.
    queryFn: () => api<StandingListResponse>('/standing-sessions/query', { method: 'POST', body: { ...person, tab: 'all', pageSize: 500 } }),
  };
}

const problemsOf = (s: StandingListRow) => s.warnings.filter((w) => !isWarningNote(w)).map(warningText);

/** "From Jan 4, 2027 · Until Feb 1, 2027", for one that hasn't started or has an end. */
function datesText(s: StandingListRow): string | null {
  const parts = [s.startsOn > today() && `From ${shortDate(s.startsOn)}`, s.endsOn && `Until ${shortDate(s.endsOn)}`].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** "3 recurring sessions a week · 4 h · 1 more starts later · 1 to check". */
function Totals({ rows }: { rows: readonly StandingListRow[] }) {
  const w = recurringWeek(rows, today());
  const toCheck = standingToCheckCount(w.current);
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite">
      <HelpTarget help={SCHEDULE_HELP.personRecurring}>
        {w.running.length} {w.running.length === 1 ? 'recurring session' : 'recurring sessions'} a week · {formatHours(w.minutes * 60)}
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
  children,
}: {
  person: RecurringPerson;
  head?: ReactNode;
  children: (rows: StandingListRow[], openId: string | null, open: (id: string) => void, disciplines: StandingListResponse['disciplines']) => ReactNode;
}) {
  const allowed = useCan('schedule.plan');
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        {query.data ? <Totals rows={rows} /> : <Skeleton className="h-4 w-48" />}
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
      ) : current.length === 0 ? (
        <EmptyState
          icon={<Repeat />}
          title="No recurring sessions"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/standing-sessions">Weekly recurring sessions</Link>
            </Button>
          }
        >
          {'staffId' in person ? 'No weekly session is set up with them.' : 'No weekly session is set up for them.'}
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children(current, openRow?.id ?? null, setOpenId, query.data.disciplines)}</div>
          {openRow && <StandingDetailsPane key={openRow.id} row={openRow} onClose={() => setOpenId(null)} onEdit={() => setEditing(openRow)} onRemove={() => setRemoving([openRow])} />}
        </div>
      )}
      <StandingFormSheet target={editing && { row: editing }} onClose={() => setEditing(null)} />
      <StandingRemoveDialog open={removing.length > 0} rows={removing} onClose={() => setRemoving([])} />
    </div>
  );
}

/** The therapist's week as a list, day by day. */
function RecurringList({ rows, openId, open }: { rows: StandingListRow[]; openId: string | null; open: (id: string) => void }) {
  return (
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
                    <OpenClientProfile clientId={s.clientId} name={s.clientName} tab="agreed" className="mt-2.5" />
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </CardContent>
    </Card>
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

/** A column per weekday, no dates. */
function WeekCalendar({
  person,
  rows,
  openId,
  open,
  disciplines,
}: {
  person: RecurringPerson;
  rows: StandingListRow[];
  openId: string | null;
  open: (id: string) => void;
  disciplines: StandingListResponse['disciplines'];
}) {
  const fields: ChipField[] = ['time', 'staffId' in person ? 'client' : 'staff', 'service', 'room'];
  const sessions = rows.map(toCalendar);
  // Monday to Friday, and the weekend only when something is on it.
  const columns: TimeColumn[] = WEEKDAYS.filter((d) => d <= 5 || rows.some((r) => r.weekday === d)).map((d) => ({
    key: String(d),
    label: dayName(d),
    header: <span className="block text-center text-sm font-medium">{dayName(d)}</span>,
    sessions: sessions.filter((_, i) => rows[i]!.weekday === d),
    day: new Date(2024, 0, d),
  }));
  const used = disciplines.filter((d) => rows.some((r) => r.disciplineId === d.id));
  return (
    <div className="flex min-h-96 flex-1 flex-col gap-2">
      {used.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
          {used.map((d) => (
            <li key={d.id} className="flex items-center gap-1.5">
              <span className={cn('size-2.5 rounded-sm', toneFor(disciplines, d.id).dot)} aria-hidden="true" />
              {d.name}
            </li>
          ))}
        </ul>
      )}
      <TimeColumns columns={columns} disciplines={disciplines} fields={fields} onOpen={open} selectedId={openId} hourHeight={64} />
    </div>
  );
}

/** A client's Schedule tab, showing their usual week instead of what is booked. */
export function ClientRecurringWeek({ clientId, head }: { clientId: string; head: ReactNode }) {
  const person = { clientId };
  return (
    <RecurringFrame person={person} head={head}>
      {(rows, openId, open, disciplines) => <WeekCalendar person={person} rows={rows} openId={openId} open={open} disciplines={disciplines} />}
    </RecurringFrame>
  );
}

const LAYOUTS = [
  { id: 'calendar', label: 'Calendar' },
  { id: 'list', label: 'List' },
] as const;
type Layout = (typeof LAYOUTS)[number]['id'];

/** Where the Recurring sessions tab remembers its view (the view name only). */
const LAYOUT_KEY = 'vitalhis.recurring.view';

/** The remembered view; anything unexpected (or storage being unavailable) means Calendar. */
function readLayout(): Layout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'calendar';
  } catch {
    return 'calendar';
  }
}

/** The therapist profile's Recurring sessions tab: their usual week, as a calendar or a list. */
export function TherapistRecurringTab({ staffId }: { staffId: string }) {
  const [layout, setLayoutState] = useState<Layout>(readLayout);
  const setLayout = (next: Layout) => {
    setLayoutState(next);
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // Storage unavailable: the choice just isn't remembered.
    }
  };
  const person = { staffId };
  return (
    <RecurringFrame
      person={person}
      head={
        <span className="inline-flex items-center gap-1">
          <div role="group" aria-label="View recurring sessions as" className="inline-flex rounded-lg border bg-muted/50 p-0.5">
            {LAYOUTS.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={layout === l.id}
                onClick={() => setLayout(l.id)}
                className="h-7 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:h-9"
              >
                {l.label}
              </button>
            ))}
          </div>
          <HelpTarget help={SCHEDULE_HELP.therapistRecurring} label="recurring sessions views">
            {null}
          </HelpTarget>
        </span>
      }
    >
      {(rows, openId, open, disciplines) =>
        layout === 'list' ? <RecurringList rows={rows} openId={openId} open={open} /> : <WeekCalendar person={person} rows={rows} openId={openId} open={open} disciplines={disciplines} />
      }
    </RecurringFrame>
  );
}
