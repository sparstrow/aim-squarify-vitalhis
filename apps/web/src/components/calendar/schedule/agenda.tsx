import { format } from 'date-fns';
import type { CalendarResponse, CalendarSession, ClosedDay } from '@vitalhis/shared';
import { awayText, clientDay, type ClientDays } from '@/components/calendar/client-days';
import { closedLabel, closedOnDay, closedTitle, hasClinicClosure } from '@/components/calendar/closed-days';
import { useSessionMenu } from '@/components/calendar/session-edit';
import { RecurringMark } from '@/components/series-scope';
import { SessionStatusBadge } from '@/components/session-status';
import { insteadText, outcomeText, outcomeTone } from '@/components/time-off-sessions/text';
import { counted, toneFor } from '@/lib/calendar';
import { formatDuration, formatTimeRange } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Sessions of the month as a list grouped by day, with sticky day headings (also lists closed days). */
export function Agenda({
  groups,
  disciplines,
  onOpen,
  selectedId,
  client,
  closed,
  own,
}: {
  groups: { day: Date; sessions: CalendarSession[] }[];
  disciplines: CalendarResponse['disciplines'];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  /** One client's agenda: a day they've left or are away is named in its heading. */
  client?: ClientDays;
  /** Clinic or location closures in the shown month. */
  closed?: readonly ClosedDay[];
  /** Only the reader's own sessions: their name isn't repeated on each. */
  own?: boolean;
}) {
  const openMenu = useSessionMenu();
  return (
    <div className="rounded-lg border bg-card md:min-h-0 md:flex-1 md:overflow-y-auto">
      {groups.map(({ day, sessions }) => {
        const status = clientDay(client, day);
        const dayClosed = closedOnDay(closed, day);
        const clinicClosed = hasClinicClosure(dayClosed);
        return (
        <section key={format(day, 'yyyy-MM-dd')} aria-label={format(day, 'EEEE, MMM d')}>
          <h2 className="sticky top-0 z-10 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-b bg-muted px-3 py-1.5 text-xs font-semibold">
            <span>
              {format(day, 'EEEE, MMM d')} · {counted(sessions).length} {counted(sessions).length === 1 ? 'session' : 'sessions'}
            </span>
            {dayClosed.map((c, i) => (
              <span
                key={`${c.date}-${c.location ?? 'all'}-${c.start ?? 'all'}-${i}`}
                title={closedTitle(c)}
                className={cn(
                  'rounded px-1.5 py-0.5 text-[11px] font-medium',
                  c.location === null ? 'bg-muted-foreground/15 text-foreground/85' : 'border border-border bg-background/80 text-muted-foreground',
                )}
              >
                {c.location === null ? `Clinic closed: ${closedLabel(c)}` : closedLabel(c)}
              </span>
            ))}
            {status && <span className="text-destructive"> · {status.left ? 'Left' : status.away.map(awayText).join(', ')}</span>}
          </h2>
          {sessions.length === 0 ? (
            <p className={cn('px-3 py-2 text-xs text-muted-foreground', clinicClosed && 'bg-closed')}>
              {clinicClosed ? 'Clinic closed. No sessions.' : 'No sessions.'}
            </p>
          ) : (
          <ul className={cn('divide-y', clinicClosed && 'bg-closed')}>
            {sessions.map((s) => {
              const place = [s.location, s.room].filter(Boolean).join(' · ');
              const kind = s.status?.kind ?? null;
              const cancelled = kind === 'cancelled' && !s.timeOff;
              const unconfirmed = kind === 'unconfirmed';
              const other = kind === 'other';
              const statusMark = s.timeOff ? s.status!.label : cancelled ? 'Cancelled' : unconfirmed ? 'To confirm' : other ? s.status!.label : null;
              return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  onContextMenu={(e) => openMenu(e, s, onOpen)}
                  aria-pressed={s.id === selectedId}
                  className={cn(
                    'flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:bg-muted/60 pointer-coarse:min-h-11',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                    s.id === selectedId && 'bg-muted',
                    cancelled && 'opacity-60',
                  )}
                >
                  <span className={cn('w-36 shrink-0 text-xs text-muted-foreground tabular-nums max-md:w-auto', cancelled && 'line-through')}>
                    {formatTimeRange(s.startAt, s.endAt)}
                    {s.endAt && <span className="block opacity-70 max-md:ml-1.5 max-md:inline-block">{formatDuration((Date.parse(s.endAt) - Date.parse(s.startAt)) / 1000)}</span>}
                  </span>
                  <span className={cn('size-2.5 shrink-0 rounded-full', toneFor(disciplines, s.disciplineId).dot)} aria-hidden="true" />
                  <span className={cn('min-w-0 break-words font-medium', cancelled && 'line-through')}>
                    {client ? (s.staffName ?? 'No therapist') : (s.clientName ?? 'No client')}
                  </span>
                  <RecurringMark kind={s.recurring} />
                  {statusMark && kind && <SessionStatusBadge status={{ label: statusMark, kind }} />}
                  {s.timeOff ? (
                    <span className={cn('text-xs font-medium', outcomeTone(s.timeOff))}>{outcomeText(s.timeOff, s.startAt)}</span>
                  ) : (
                    s.insteadOf && <span className="text-xs text-muted-foreground">{insteadText(s.insteadOf, s.startAt)}</span>
                  )}
                  <span className="min-w-0 break-words text-muted-foreground">{s.serviceName ?? 'No service'}</span>
                  {!client && !own && s.staffName && <span className="min-w-0 break-words text-muted-foreground">{s.staffName}</span>}
                  {place && <span className="min-w-0 break-words text-xs text-muted-foreground md:ml-auto">{place}</span>}
                </button>
              </li>
              );
            })}
          </ul>
          )}
        </section>
        );
      })}
    </div>
  );
}
