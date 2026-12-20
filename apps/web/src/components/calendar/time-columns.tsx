import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalendarResponse, CalendarSession, ClosedDay } from '@vitalhis/shared';
import { sessionEnd, toneFor } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { SessionChip, type ChipField } from './session-chip';
import { UnavailableOverlay } from './availability';
import { clientDay, ClientDayLabels, ClientDayOverlay, type ClientDays } from './client-days';
import { closedAccessibleText, ClosedDayOverlay } from './closed-days';

export interface TimeColumn {
  key: string;
  /** Header cell content (day name + date, or a staff name). */
  header: ReactNode;
  /** Accessible name for the column, e.g. "Monday, Dec 7" or a staff name. */
  label: string;
  sessions: CalendarSession[];
  /** Highlight (today). */
  highlight?: boolean;
  /** The day this column shows, for the "now" line. */
  day: Date;
  /** One person's column: hatch the hours they can't work and mark their time off. */
  staffId?: string;
  /** One client's column: mark the days they've left and their time off. */
  client?: ClientDays;
  /** Clinic or location closures on this column's day. */
  closed?: readonly ClosedDay[];
}

interface Placed {
  s: CalendarSession;
  top: number;
  height: number;
  /** 0-based lane and lane count in its overlap cluster. */
  lane: number;
  lanes: number;
}

const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();

/**
 * Lay out one column's sessions: overlapping sessions share the width side by side.
 * Sessions are clipped to the visible hours.
 */
export function packColumn(sessions: CalendarSession[], startHour: number, endHour: number, hourHeight: number): Placed[] {
  const startMin = startHour * 60;
  const endMin = endHour * 60;
  const items = sessions
    .map((s) => {
      const st = new Date(s.startAt);
      const en = sessionEnd(s);
      const a = Math.max(startMin, minutesOfDay(st));
      // Past midnight counts as the end of the day.
      const b = Math.min(endMin, en.getDate() !== st.getDate() ? 24 * 60 : minutesOfDay(en));
      return { s, a, b: Math.max(b, a + 15) };
    })
    .sort((x, y) => x.a - y.a || y.b - x.b);

  const placed: Placed[] = [];
  let cluster: { item: (typeof items)[number]; lane: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) {
      placed.push({
        s: c.item.s,
        top: ((c.item.a - startMin) / 60) * hourHeight,
        height: Math.max(18, ((c.item.b - c.item.a) / 60) * hourHeight - 2),
        lane: c.lane,
        lanes,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };
  for (const item of items) {
    if (cluster.length && item.a >= clusterEnd) flush();
    const laneEnds: number[] = [];
    for (const c of cluster) laneEnds[c.lane] = Math.max(laneEnds[c.lane] ?? -1, c.item.b);
    let lane = laneEnds.findIndex((end) => end <= item.a);
    if (lane < 0) lane = laneEnds.length;
    cluster.push({ item, lane });
    clusterEnd = Math.max(clusterEnd, item.b);
  }
  if (cluster.length) flush();
  return placed;
}

/** Visible hours: 7:00–20:00 by default, widened to fit any session in the data. */
export function hourSpan(sessions: CalendarSession[], defaultStart = 7, defaultEnd = 20): [number, number] {
  let start = defaultStart;
  let end = defaultEnd;
  for (const s of sessions) {
    const st = new Date(s.startAt);
    const en = sessionEnd(s);
    start = Math.min(start, st.getHours());
    end = Math.max(end, en.getDate() !== st.getDate() ? 24 : Math.ceil((en.getHours() * 60 + en.getMinutes()) / 60));
  }
  return [start, Math.min(24, Math.max(end, start + 1))];
}

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const hourLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });

/**
 * A crowded column summarised by hour: one block per hour that has sessions starting in it, with the
 * count and a bar split by discipline. Clicking a block calls `onOpen(hour)` (e.g. open that day).
 */
function HourBuckets({
  column,
  startHour,
  hourHeight,
  disciplines,
  onOpen,
}: {
  column: TimeColumn;
  startHour: number;
  hourHeight: number;
  disciplines: CalendarResponse['disciplines'];
  onOpen?: (hour: number) => void;
}) {
  const buckets = new Map<number, CalendarSession[]>();
  for (const s of column.sessions) {
    const h = Math.max(startHour, new Date(s.startAt).getHours());
    buckets.set(h, [...(buckets.get(h) ?? []), s]);
  }
  return [...buckets].map(([hour, list]) => {
    const perTone = new Map<string, { dot: string; n: number }>();
    for (const s of list) {
      const key = s.disciplineId ?? 'none';
      const e = perTone.get(key) ?? { dot: toneFor(disciplines, s.disciplineId).dot, n: 0 };
      e.n++;
      perTone.set(key, e);
    }
    const label = `${column.label}, ${hourLabel.format(new Date(2000, 0, 1, hour))}: ${list.length} ${list.length === 1 ? 'session' : 'sessions'}`;
    return (
      <button
        key={hour}
        type="button"
        onClick={() => onOpen?.(hour)}
        disabled={!onOpen}
        title={onOpen ? `${label}. Open the day` : label}
        aria-label={onOpen ? `${label}. Open the day` : label}
        className="absolute inset-x-1 z-[1] flex flex-col justify-between gap-1 overflow-hidden rounded-md border bg-background px-2 py-1 text-left text-[11px] shadow-xs transition-[background-color,transform] duration-(--dur-instant) ease-(--ease-standard) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none enabled:active:scale-[0.98]"
        style={{ top: (hour - startHour) * hourHeight + 2, height: hourHeight - 4 }}
      >
        <span className="truncate font-medium tabular-nums">
          {list.length} {list.length === 1 ? 'session' : 'sessions'}
        </span>
        <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
          {[...perTone.values()].map((t, i) => (
            <span key={i} className={t.dot} style={{ width: `${(t.n / list.length) * 100}%` }} />
          ))}
        </span>
      </button>
    );
  });
}

/**
 * An hour gutter and side-by-side columns of positioned sessions, with a red "now" line in today's
 * column. Used by Schedule (Day / Week: columns = days) and Staff view (Day: columns = staff).
 * Scrolls inside its own box; the header row stays put. Scrolls to 8:00 (or now) on first show.
 */
export function TimeColumns({
  columns,
  disciplines,
  fields,
  onOpen,
  selectedId,
  hourHeight = 48,
  minColumnWidth = 120,
  emptyColumnHint,
  maxLanes,
  onBucketOpen,
  scrollToHour,
  onSlotOpen,
}: {
  columns: TimeColumn[];
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  hourHeight?: number;
  minColumnWidth?: number;
  /** Shown faintly in a column with no sessions (e.g. "No sessions"). */
  emptyColumnHint?: string;
  /**
   * A column needing more side-by-side lanes than this is shown as hourly counts instead of
   * unreadably thin cards. Omit to always show cards.
   */
  maxLanes?: number;
  /** Clicking an hourly count block. */
  onBucketOpen?: (column: TimeColumn, hour: number) => void;
  /** Open scrolled to this hour (instead of now / 8:00). */
  scrollToHour?: number;
  /** Clicking empty space in a column: that column, at the quarter hour clicked (minutes after midnight). */
  onSlotOpen?: (column: TimeColumn, minutes: number) => void;
}) {
  const all = useMemo(() => columns.flatMap((c) => c.sessions), [columns]);
  const [startHour, endHour] = useMemo(() => hourSpan(all), [all]);
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const bodyHeight = hours.length * hourHeight;
  const now = useNow();
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolledRef = useRef(false);

  useEffect(() => {
    if (scrolledRef.current || !scrollRef.current) return;
    scrolledRef.current = true;
    const showsToday = columns.some((c) => c.highlight);
    const targetHour = scrollToHour ?? (showsToday ? Math.max(startHour, now.getHours() - 1) : Math.max(startHour, 8));
    scrollRef.current.scrollTop = (targetHour - startHour) * hourHeight;
  }, [columns, startHour, hourHeight, now, scrollToHour]);

  const gridTemplate = `3.5rem repeat(${columns.length}, minmax(${minColumnWidth}px, 1fr))`;
  const nowTop = ((minutesOfDay(now) - startHour * 60) / 60) * hourHeight;

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card max-md:h-[70dvh] max-md:flex-none" role="grid" aria-label="Sessions by time">
      <div className="grid" style={{ gridTemplateColumns: gridTemplate, minWidth: `calc(3.5rem + ${columns.length * minColumnWidth}px)` }}>
        {/* Header row */}
        <div className="sticky top-0 left-0 z-30 border-r border-b bg-muted" />
        {columns.map((c) => (
          <div
            key={c.key}
            role="columnheader"
            className={cn('sticky top-0 z-20 min-w-0 border-b border-l bg-muted px-2 py-1.5 text-xs', c.highlight && 'text-primary')}
          >
            {c.header}
            {/* In the header, which stays put: the hatched hours below may be scrolled away. */}
            {c.client && <div className="text-center"><ClientDayLabels status={clientDay(c.client, c.day)} /></div>}
          </div>
        ))}

        {/* Hour gutter */}
        <div className="sticky left-0 z-10 border-r bg-card" style={{ height: bodyHeight }}>
          {hours.map((h) => (
            <div key={h} className="relative text-right text-[10px] text-muted-foreground" style={{ height: hourHeight }}>
              <span className="absolute -top-1.5 right-1.5 bg-card px-0.5">{h === startHour ? '' : hourLabel.format(new Date(2000, 0, 1, h))}</span>
            </div>
          ))}
        </div>

        {/* Columns */}
        {columns.map((c) => {
          const placed = packColumn(c.sessions, startHour, endHour, hourHeight);
          const crowded = maxLanes !== undefined && placed.some((p) => p.lanes > maxLanes);
          const showNow = c.highlight && nowTop >= 0 && nowTop <= bodyHeight;
          const closedNote = closedAccessibleText(c.closed);
          return (
            <div
              key={c.key}
              role="gridcell"
              aria-label={`${c.label}${closedNote ? `, ${closedNote}` : ''}: ${c.sessions.length} ${c.sessions.length === 1 ? 'session' : 'sessions'}`}
              className={cn('relative border-l', c.highlight && 'bg-primary/[0.03]')}
              style={{ height: bodyHeight }}
            >
              {hours.map((h) => (
                <div
                  key={h}
                  className={cn('border-b border-border/60', onSlotOpen && 'cursor-pointer transition-colors duration-(--dur-fast) hover:bg-primary/[0.04]')}
                  style={{ height: hourHeight }}
                  aria-hidden="true"
                  title={onSlotOpen ? 'Book a session here' : undefined}
                  onClick={onSlotOpen && ((e) => onSlotOpen(c, h * 60 + Math.min(45, Math.floor((e.nativeEvent.offsetY / hourHeight) * 4) * 15)))}
                />
              ))}
              <ClosedDayOverlay closed={c.closed} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />
              {c.staffId && <UnavailableOverlay staffId={c.staffId} day={c.day} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />}
              {c.client && <ClientDayOverlay client={c.client} day={c.day} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />}
              {!c.sessions.length && emptyColumnHint && (
                <span className="pointer-events-none absolute inset-x-0 top-3 text-center text-[11px] text-muted-foreground/70">{emptyColumnHint}</span>
              )}
              {crowded && (
                <HourBuckets
                  column={c}
                  startHour={startHour}
                  hourHeight={hourHeight}
                  disciplines={disciplines}
                  onOpen={onBucketOpen && ((h) => onBucketOpen(c, h))}
                />
              )}
              {!crowded && placed.map((p) => (
                <SessionChip
                  key={p.s.id}
                  session={p.s}
                  disciplines={disciplines}
                  fields={fields}
                  onOpen={onOpen}
                  selected={p.s.id === selectedId}
                  compact={p.height < 34}
                  className="absolute z-[1] hover:z-[2] focus-visible:z-[2]"
                  style={{
                    top: p.top + 1,
                    height: p.height,
                    left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`,
                    width: `calc(${100 / p.lanes}% - 4px)`,
                  }}
                />
              ))}
              {showNow && (
                <div className="pointer-events-none absolute inset-x-0 z-[3] h-0.5 bg-red-500" style={{ top: nowTop }} aria-hidden="true">
                  <span className="absolute -top-1 -left-1 size-2.5 rounded-full bg-red-500" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
