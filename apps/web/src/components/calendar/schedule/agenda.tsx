import { format } from 'date-fns';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { awayText, clientDay, type ClientDays } from '@/components/calendar/client-days';
import { SessionStatusBadge } from '@/components/session-status';
import { toneFor } from '@/lib/calendar';
import { formatTimeRange } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Sessions of the month as a list grouped by day (only days that have sessions), with sticky day headings. */
export function Agenda({
  groups,
  disciplines,
  onOpen,
  selectedId,
  client,
}: {
  groups: { day: Date; sessions: CalendarSession[] }[];
  disciplines: CalendarResponse['disciplines'];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  /** One client's agenda: a day they've left or are away is named in its heading. */
  client?: ClientDays;
}) {
  return (
    <div className="rounded-lg border bg-card md:min-h-0 md:flex-1 md:overflow-y-auto">
      {groups.map(({ day, sessions }) => {
        const status = clientDay(client, day);
        return (
        <section key={format(day, 'yyyy-MM-dd')} aria-label={format(day, 'EEEE, MMM d')}>
          <h2 className="sticky top-0 z-10 border-b bg-muted px-3 py-1.5 text-xs font-semibold">
            {format(day, 'EEEE, MMM d')} · {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
            {status && <span className="text-destructive"> · {status.left ? 'Left' : status.away.map(awayText).join(', ')}</span>}
          </h2>
          <ul className="divide-y">
            {sessions.map((s) => {
              const place = [s.location, s.room].filter(Boolean).join(' · ');
              const kind = s.status?.kind ?? null;
              const cancelled = kind === 'cancelled';
              const unconfirmed = kind === 'unconfirmed';
              const other = kind === 'other';
              const statusMark = cancelled ? 'Cancelled' : unconfirmed ? 'To confirm' : other ? s.status!.label : null;
              return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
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
                  </span>
                  <span className={cn('size-2.5 shrink-0 rounded-full', toneFor(disciplines, s.disciplineId).dot)} aria-hidden="true" />
                  <span className={cn('min-w-0 break-words font-medium', cancelled && 'line-through')}>{s.clientName ?? 'No client'}</span>
                  {statusMark && kind && <SessionStatusBadge status={{ label: statusMark, kind }} />}
                  <span className="min-w-0 break-words text-muted-foreground">{s.serviceName ?? 'No service'}</span>
                  {s.staffName && <span className="min-w-0 break-words text-muted-foreground">{s.staffName}</span>}
                  {place && <span className="min-w-0 break-words text-xs text-muted-foreground md:ml-auto">{place}</span>}
                </button>
              </li>
              );
            })}
          </ul>
        </section>
        );
      })}
    </div>
  );
}
