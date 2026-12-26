import { useEffect, useState } from 'react';
import { differenceInCalendarDays, format } from 'date-fns';
import { ArrowRight } from 'lucide-react';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { HelpTarget } from '@/components/help/help-target';
import { CALENDAR_HELP } from '@/components/calendar/help';
import { describeSession } from '@/components/calendar/session-chip';
import { counted, toneFor } from '@/lib/calendar';
import { formatTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/** "today at 4:00 PM", "tomorrow at 9:00 AM", "Mon, Dec 28 at 4:00 PM". */
function whenText(startAt: string, now: Date): string {
  const days = differenceInCalendarDays(new Date(startAt), now);
  return `${days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : format(new Date(startAt), 'EEE, MMM d')} at ${formatTime(startAt)}`;
}

/** What is on now (every session under way) and what comes next (every session at the next start time). */
function nowAndNext(sessions: readonly CalendarSession[], now: Date): { current: CalendarSession[]; next: CalendarSession[] } {
  const t = now.getTime();
  const live = counted(sessions).filter((s) => s.status?.kind !== 'cancelled');
  const starts = (s: CalendarSession) => new Date(s.startAt).getTime();
  const later = live.filter((s) => starts(s) > t);
  const first = Math.min(...later.map(starts));
  return {
    current: live.filter((s) => starts(s) <= t && (!s.endAt || new Date(s.endAt).getTime() > t)),
    next: later.filter((s) => starts(s) === first),
  };
}

function Line({ label, when, sessions, disciplines, onOpen, strong }: { label: string; when: string; sessions: CalendarSession[]; disciplines: CalendarResponse['disciplines']; onOpen: (id: string) => void; strong?: boolean }) {
  const place = [...new Set(sessions.map((s) => [s.location, s.room].filter(Boolean).join(' · ')).filter(Boolean))];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-semibold', strong ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary')}>{label}</span>
      <span className="font-medium tabular-nums">{when}</span>
      {sessions.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => onOpen(s.id)}
          title={describeSession(s)}
          className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border bg-background px-2 py-0.5 text-xs transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-9"
        >
          <span className={cn('size-2 shrink-0 rounded-full', toneFor(disciplines, s.disciplineId).dot)} aria-hidden="true" />
          <span className="truncate">{s.clientName ?? s.serviceName ?? 'No client'}</span>
        </button>
      ))}
      {place.length === 1 && <span className="min-w-0 truncate text-xs text-muted-foreground">{place[0]}</span>}
    </div>
  );
}

/**
 * My calendar: the session under way and the next one, from the dates on screen. Nothing when those
 * dates don't include today: looking at another week isn't about what comes next.
 */
export function NextUp({
  sessions,
  disciplines,
  from,
  to,
  rangeText,
  onOpen,
  onLater,
  laterText,
}: {
  sessions: CalendarSession[];
  disciplines: CalendarResponse['disciplines'];
  /** The dates shown, `to` exclusive. */
  from: Date;
  to: Date;
  /** "today", "this week". */
  rangeText: string;
  onOpen: (id: string) => void;
  /** Go to the next range, when nothing is left in this one. */
  onLater: () => void;
  laterText: string;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (now < from || now >= to) return null;
  const { current, next } = nowAndNext(sessions, now);
  const ends = current.map((s) => s.endAt);
  const until = ends.length && ends.every((e) => e !== null) && new Set(ends).size === 1 ? `Until ${formatTime(ends[0]!)}` : 'In session';
  return (
    <section aria-label="Now and next" className="relative flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card py-2 pr-10 pl-3 text-sm">
      {current.length > 0 && <Line label="Now" strong when={until} sessions={current} disciplines={disciplines} onOpen={onOpen} />}
      {next.length > 0 ? (
        <Line label="Next" when={whenText(next[0]!.startAt, now)} sessions={next} disciplines={disciplines} onOpen={onOpen} />
      ) : (
        <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
          No {sessions.length ? 'more ' : ''}sessions {rangeText}.
          <Button variant="link" size="sm" className="h-auto p-0" onClick={onLater}>
            {laterText}
            <ArrowRight aria-hidden="true" />
          </Button>
        </span>
      )}
      <span className="absolute top-2 right-2 inline-flex">
        <HelpTarget help={CALENDAR_HELP.upNext} label="now and next">
          {null}
        </HelpTarget>
      </span>
    </section>
  );
}
