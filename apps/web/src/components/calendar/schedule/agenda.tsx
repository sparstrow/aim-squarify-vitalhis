import { format } from 'date-fns';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { awayText, clientDay, type ClientDays } from '@/components/calendar/client-days';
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
    <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border bg-card">
      {groups.map(({ day, sessions }) => {
        const status = clientDay(client, day);
        return (
        <section key={format(day, 'yyyy-MM-dd')} aria-label={format(day, 'EEEE, MMM d')}>
          <h2 className="sticky top-0 z-10 border-b bg-muted px-3 py-1.5 text-xs font-semibold">
            {format(day, 'EEEE, MMM d')} · {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
            {status && <span className="text-destructive"> · {status.left ? 'Left' : status.away.map(awayText).join(', ')}</span>}
          </h2>
          <ul className="divide-y">
            {sessions.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  aria-pressed={s.id === selectedId}
                  className={cn(
                    'flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm transition-colors duration-(--dur-fast) ease-(--ease-standard) hover:bg-muted/60',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                    s.id === selectedId && 'bg-muted',
                  )}
                >
                  <span className="w-36 shrink-0 text-xs text-muted-foreground tabular-nums">{formatTimeRange(s.startAt, s.endAt)}</span>
                  <span className={cn('size-2.5 shrink-0 rounded-full', toneFor(disciplines, s.disciplineId).dot)} aria-hidden="true" />
                  <span className="min-w-0 font-medium">{s.clientName ?? 'No client'}</span>
                  <span className="min-w-0 text-muted-foreground">{s.serviceName ?? 'No service'}</span>
                  {s.staffName && <span className="min-w-0 text-muted-foreground">{s.staffName}</span>}
                  <span className="min-w-0 text-xs text-muted-foreground sm:ml-auto">{[s.location, s.room].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        );
      })}
    </div>
  );
}
