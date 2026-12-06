import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalendarResponse, CalendarSession } from '@vitalhis/shared';
import { sessionEnd } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { SessionChip, type ChipField } from './session-chip';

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
    const targetHour = showsToday ? Math.max(startHour, now.getHours() - 1) : Math.max(startHour, 8);
    scrollRef.current.scrollTop = (targetHour - startHour) * hourHeight;
  }, [columns, startHour, hourHeight, now]);

  const gridTemplate = `3.5rem repeat(${columns.length}, minmax(${minColumnWidth}px, 1fr))`;
  const nowTop = ((minutesOfDay(now) - startHour * 60) / 60) * hourHeight;

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card" role="grid" aria-label="Sessions by time">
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
          const showNow = c.highlight && nowTop >= 0 && nowTop <= bodyHeight;
          return (
            <div key={c.key} role="gridcell" aria-label={`${c.label}: ${c.sessions.length} ${c.sessions.length === 1 ? 'session' : 'sessions'}`} className={cn('relative border-l', c.highlight && 'bg-primary/[0.03]')} style={{ height: bodyHeight }}>
              {hours.map((h) => (
                <div key={h} className="border-b border-border/60" style={{ height: hourHeight }} aria-hidden="true" />
              ))}
              {!c.sessions.length && emptyColumnHint && (
                <span className="pointer-events-none absolute inset-x-0 top-3 text-center text-[11px] text-muted-foreground/70">{emptyColumnHint}</span>
              )}
              {placed.map((p) => (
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
