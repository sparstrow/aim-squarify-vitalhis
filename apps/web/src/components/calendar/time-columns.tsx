import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { fittedHours, fullDayHours, type CalendarResponse, type CalendarSession, type ClosedDay, type MinuteSpan } from '@vitalhis/shared';
import { sessionEnd, toneFor } from '@/lib/calendar';
import { cn } from '@/lib/utils';
import { SessionChip, type ChipField } from './session-chip';
import { DayStatusOverlay, UnavailableOverlay, type DayStatus } from './availability';
import { clientDay, ClientDayLabels, ClientDayOverlay, type ClientDays } from './client-days';
import { closedAccessibleText, ClosedDayOverlay } from './closed-days';
import { useFullDay } from './full-day';
import { dropTarget, useCalendarEdit, useSlotMenu } from './session-edit';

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
  /** On a week with no dates: hatch from this instead of looking the day up. */
  status?: DayStatus | null;
  /** Hours to keep on screen besides the sessions' (the hours someone works). */
  include?: readonly MinuteSpan[];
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
  /** Which overlap cluster of the column it is in. */
  cluster: number;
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
  let clusterNo = 0;
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) {
      placed.push({
        s: c.item.s,
        top: ((c.item.a - startMin) / 60) * hourHeight,
        height: Math.max(18, ((c.item.b - c.item.a) / 60) * hourHeight - 2),
        lane: c.lane,
        lanes,
        cluster: clusterNo,
      });
    }
    clusterNo++;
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

/** Start and end in minutes after midnight; past midnight counts as the end of the day. */
function minuteSpan(s: CalendarSession): MinuteSpan {
  const a = new Date(s.startAt);
  const b = sessionEnd(s);
  return [minutesOfDay(a), b.getDate() !== a.getDate() ? 24 * 60 : minutesOfDay(b)];
}

/** The least and most an hour is squeezed or stretched to when the hours are fitted to the screen. */
const MIN_HOUR = 40;
const MAX_HOUR = 80;
/** My calendar's cards say more, so they need more. */
const MIN_HOUR_STACKED = 48;

/**
 * The least height of an hour: sessions listed under each other need a line each, up to the height
 * they have on a full day.
 */
function leastHour(columns: readonly TimeColumn[], hourHeight: number, stackLanes?: number): number {
  if (stackLanes === undefined) return MIN_HOUR;
  let least = MIN_HOUR_STACKED;
  for (const c of columns) {
    const clusters = new Map<number, Placed[]>();
    // At 60 an hour, a pixel is a minute.
    for (const p of packColumn(c.sessions, 0, 24, 60)) if (p.lanes > stackLanes) clusters.set(p.cluster, [...(clusters.get(p.cluster) ?? []), p]);
    for (const list of clusters.values()) {
      const minutes = Math.max(...list.map((p) => p.top + p.height)) - Math.min(...list.map((p) => p.top));
      least = Math.max(least, Math.ceil((list.length * (STACK_ROW + 2) * 60) / minutes));
    }
  }
  return Math.min(least, Math.max(hourHeight, MIN_HOUR_STACKED));
}

/** Sessions out of sight above or below, and where the nearest of them starts (minutes after midnight). */
interface Hidden {
  count: number;
  first: number;
}
/** So much of a card has to show for it to be seen: its first line. */
const SEEN = 16;

/** The part of the screen `el` is shown in: inside everything around it that scrolls or cuts off. */
function clipBottom(el: HTMLElement): number {
  let bottom = Math.min(window.innerHeight, el.getBoundingClientRect().top + el.clientHeight);
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (getComputedStyle(p).overflowY !== 'visible') bottom = Math.min(bottom, p.getBoundingClientRect().bottom);
  }
  return bottom;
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
const timeLabel = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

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

/** The least height of a card in a {@link SessionStack}, and of a line of its text once there's room for more than one. */
const STACK_ROW = 22;
const STACK_LINE = 14;

/**
 * Sessions at the same time as one list, over the time they take up: a full-width card each, so every
 * client's name can be read where cards side by side would be too thin.
 */
function SessionStack({ placed, disciplines, fields, onOpen, selectedId }: { placed: Placed[]; disciplines: CalendarResponse['disciplines']; fields: ChipField[]; onOpen: (id: string) => void; selectedId?: string | null }) {
  const top = Math.min(...placed.map((p) => p.top));
  const height = Math.max(...placed.map((p) => p.top + p.height)) - top;
  const lines = Math.floor((height / placed.length - 8) / STACK_LINE);
  const tall = lines >= 2;
  return (
    <div role="group" aria-label={`${placed.length} sessions at the same time`} className="absolute inset-x-0.5 z-[1] flex flex-col gap-0.5 overflow-y-auto" style={{ top: top + 1, height }}>
      {placed.map((p) => (
        <SessionChip
          key={p.s.id}
          session={p.s}
          disciplines={disciplines}
          fields={tall ? fields.slice(0, lines) : ['time', 'client']}
          onOpen={onOpen}
          selected={p.s.id === selectedId}
          compact={!tall}
          className={cn('flex-1 focus-visible:ring-inset', tall && 'flex flex-col justify-start py-0.5 *:shrink-0')}
          style={{ minHeight: STACK_ROW }}
        />
      ))}
    </div>
  );
}

/**
 * An hour gutter and side-by-side columns of positioned sessions, with a red "now" line in today's
 * column. Used by Schedule (Day / Week: columns = days) and Staff view (Day: columns = staff).
 * It shows the hours that have sessions, as tall as the space allows; Full day (`useFullDay`) shows
 * 7 AM to 8 PM at `hourHeight` and opens at 8:00 (or now). Scrolls inside its own box; the header row
 * stays put. Sessions still out of sight are counted on a button that goes to them.
 */
export function TimeColumns({
  columns,
  disciplines,
  fields,
  onOpen,
  selectedId,
  hourHeight: baseHeight = 48,
  minColumnWidth = 120,
  emptyColumnHint,
  maxLanes,
  onBucketOpen,
  scrollToHour,
  scrollToFirst,
  stackLanes,
  onSlotOpen,
  slotLabel = 'New session',
}: {
  columns: TimeColumn[];
  disciplines: CalendarResponse['disciplines'];
  fields: ChipField[];
  onOpen: (id: string) => void;
  selectedId?: string | null;
  /** Of an hour on a full day. */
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
  /** Open scrolled to this hour (instead of the first session, or now / 8:00 on a full day). */
  scrollToHour?: number;
  /** Open scrolled to the earliest session shown (one person's calendar) instead of now / 8:00. */
  scrollToFirst?: boolean;
  /** Sessions needing more side-by-side lanes than this are listed under each other instead. */
  stackLanes?: number;
  /** Clicking empty space in a column: that column, at the quarter hour clicked (minutes after midnight). */
  onSlotOpen?: (column: TimeColumn, minutes: number) => void;
  /** What that does, for the right-click menu ("New session", "Add a draft session"). */
  slotLabel?: string;
}) {
  const all = useMemo(() => columns.flatMap((c) => c.sessions), [columns]);
  const edit = useCalendarEdit();
  const openSlotMenu = useSlotMenu();
  const fullDay = useFullDay();
  const scrollRef = useRef<HTMLDivElement>(null);
  const cornerRef = useRef<HTMLDivElement>(null);
  /** Height there is for the hours, under the header row; 0 until measured. */
  const [space, setSpace] = useState(0);
  useLayoutEffect(() => {
    const box = scrollRef.current!;
    const corner = cornerRef.current!;
    const measure = () => setSpace(box.clientHeight - corner.offsetHeight);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    watch.observe(corner);
    return () => watch.disconnect();
  }, []);
  const spans = useMemo(() => all.map(minuteSpan), [all]);
  const fitSpans = useMemo(() => [...spans, ...columns.flatMap((c) => c.include ?? [])], [spans, columns]);
  // With nothing booked there is nothing to fit.
  const fitted = !fullDay && all.length > 0;
  const least = useMemo(() => leastHour(columns, baseHeight, stackLanes), [columns, baseHeight, stackLanes]);
  const span = useMemo(() => (fitted ? fittedHours(fitSpans, Math.floor(space / least)) : fullDayHours(fitSpans)), [fitted, fitSpans, space, least]);
  const height = fitted ? Math.max(least, Math.min(MAX_HOUR, Math.floor((space / (span[1] - span[0])) * 10) / 10)) : baseHeight;
  // The hours shown stay put during a drag: the grid would slide away under the pointer.
  const shownRef = useRef({ span, height });
  if (!edit?.dragging) shownRef.current = { span, height };
  const [startHour, endHour] = shownRef.current.span;
  const hourHeight = shownRef.current.height;
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const bodyHeight = hours.length * hourHeight;
  const now = useNow();
  const scrolledRef = useRef(false);
  const scrolledFirstRef = useRef(false);

  // Switched to or from Full day: back to the first session.
  const wasFullDay = useRef(fullDay);
  useEffect(() => {
    if (wasFullDay.current === fullDay || !scrollRef.current) return;
    wasFullDay.current = fullDay;
    const first = Math.min(...spans.map((s) => s[0]));
    scrollRef.current.scrollTop = fullDay && spans.length ? ((first - 30) / 60 - startHour) * hourHeight : 0;
  }, [fullDay, spans, startHour, hourHeight]);

  useEffect(() => {
    if (fitted || !scrollToFirst || scrolledFirstRef.current || !all.length || !scrollRef.current) return;
    // Once there are sessions: a range still loading has none yet.
    scrolledFirstRef.current = scrolledRef.current = true;
    const first = Math.min(...all.map((s) => minutesOfDay(new Date(s.startAt))));
    scrollRef.current.scrollTop = ((first - 30) / 60 - startHour) * hourHeight;
  }, [fitted, scrollToFirst, all, startHour, hourHeight]);

  useEffect(() => {
    if (scrolledRef.current || !scrollRef.current || !space) return;
    scrolledRef.current = true;
    // Fitted hours start at the first session.
    if (fitted && scrollToHour === undefined) return;
    const showsToday = columns.some((c) => c.highlight);
    const targetHour = scrollToHour ?? (showsToday ? Math.max(startHour, now.getHours() - 1) : Math.max(startHour, 8));
    scrollRef.current.scrollTop = (targetHour - startHour) * hourHeight;
  }, [columns, startHour, hourHeight, now, scrollToHour, fitted, space]);

  const [hidden, setHidden] = useState<{ above: Hidden | null; below: Hidden | null }>({ above: null, below: null });
  const aboveRef = useRef<HTMLSpanElement>(null);
  const belowRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    let frame = 0;
    const look = () => {
      frame = 0;
      // From the top of the first hour, in pixels.
      const from = box.scrollTop;
      const bottom = clipBottom(box) - box.getBoundingClientRect().top - (cornerRef.current?.offsetHeight ?? 0) + from;
      const y = (minutes: number) => (minutes / 60 - startHour) * hourHeight;
      const shown = all.map((s, i) => ({ s, span: spans[i]! })).filter(({ s }) => s.unsaved !== 'was');
      const above = shown.filter(({ span: [, b] }) => y(b) < from + SEEN).map(({ span: [a] }) => a);
      // With the whole calendar below the screen it isn't what is being looked at.
      const below = bottom > from ? shown.filter(({ span: [a] }) => y(a) + SEEN > bottom).map(({ span: [a] }) => a) : [];
      const next = {
        above: above.length ? { count: above.length, first: Math.max(...above) } : null,
        below: below.length ? { count: below.length, first: Math.min(...below) } : null,
      };
      const same = (p: Hidden | null, q: Hidden | null) => p?.count === q?.count && p?.first === q?.first;
      setHidden((was) => (same(was.above, next.above) && same(was.below, next.below) ? was : next));
    };
    const soon = () => {
      frame ||= requestAnimationFrame(look);
    };
    look();
    // Capture: the page around it scrolls too.
    window.addEventListener('scroll', soon, true);
    window.addEventListener('resize', soon);
    const watch = new ResizeObserver(soon);
    watch.observe(box);
    // What is above the calendar can grow and push it down.
    if (box.parentElement?.parentElement) watch.observe(box.parentElement.parentElement);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', soon, true);
      window.removeEventListener('resize', soon);
      watch.disconnect();
    };
  }, [all, spans, startHour, hourHeight]);

  /** The quarter hour of hour `h` that was clicked. */
  const slotAt = (h: number, e: MouseEvent) => h * 60 + Math.min(45, Math.floor((e.nativeEvent.offsetY / hourHeight) * 4) * 15);
  const gridTemplate = `3.5rem repeat(${columns.length}, minmax(${minColumnWidth}px, 1fr))`;
  const nowTop = ((minutesOfDay(now) - startHour * 60) / 60) * hourHeight;

  const at = (minutes: number) => (minutes % 60 ? timeLabel : hourLabel).format(new Date(2000, 0, 1, 0, minutes));
  const goTo = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });

  return (
    <div className="relative flex min-h-0 flex-1 flex-col max-md:flex-none">
      <div ref={scrollRef} data-drag-scroll className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card max-md:h-[70dvh] max-md:flex-none" role="grid" aria-label="Sessions by time">
        <div className="grid" style={{ gridTemplateColumns: gridTemplate, minWidth: `calc(3.5rem + ${columns.length * minColumnWidth}px)` }}>
          {/* Header row */}
          <div ref={cornerRef} className="sticky top-0 left-0 z-30 border-r border-b bg-muted" />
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
                <span className={cn('absolute right-1.5 bg-card px-0.5', h === startHour ? 'top-0.5' : '-top-1.5')}>{hourLabel.format(new Date(2000, 0, 1, h))}</span>
              </div>
            ))}
            {hidden.above && <span ref={aboveRef} className="absolute left-0" style={{ top: (hidden.above.first / 60 - startHour) * hourHeight }} />}
            {hidden.below && <span ref={belowRef} className="absolute left-0" style={{ top: (hidden.below.first / 60 - startHour) * hourHeight }} />}
          </div>

          {/* Columns */}
          {columns.map((c) => {
            // An unsaved change lies over the others, so nothing jumps aside while it's dragged.
            const waiting = packColumn(c.sessions.filter((s) => s.unsaved === 'new'), startHour, endHour, hourHeight);
            const placed = packColumn(c.sessions.filter((s) => s.unsaved !== 'new'), startHour, endHour, hourHeight);
            const stacks = new Map<number, Placed[]>();
            if (stackLanes !== undefined) for (const p of placed) if (p.lanes > stackLanes) stacks.set(p.cluster, [...(stacks.get(p.cluster) ?? []), p]);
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
                {...dropTarget(c.day, c.staffId, { start: startHour, end: endHour, height: hourHeight })}
              >
                {hours.map((h) => (
                  <div
                    key={h}
                    className={cn('border-b border-border/60', onSlotOpen && 'cursor-pointer transition-colors duration-(--dur-fast) hover:bg-primary/[0.04]')}
                    style={{ height: hourHeight }}
                    aria-hidden="true"
                    title={onSlotOpen ? 'Book a session here' : undefined}
                    onClick={onSlotOpen && ((e) => onSlotOpen(c, slotAt(h, e)))}
                    onContextMenu={
                      onSlotOpen &&
                      ((e) => {
                        const minutes = slotAt(h, e);
                        openSlotMenu(e, `${slotLabel} at ${timeLabel.format(new Date(2000, 0, 1, 0, minutes))}`, () => onSlotOpen(c, minutes));
                      })
                    }
                  />
                ))}
                <ClosedDayOverlay closed={c.closed} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />
                {c.staffId && <UnavailableOverlay staffId={c.staffId} day={c.day} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />}
                {c.status && <DayStatusOverlay status={c.status} startHour={startHour} endHour={endHour} hourHeight={hourHeight} />}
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
                {!crowded && [...stacks].map(([n, list]) => <SessionStack key={n} placed={list} disciplines={disciplines} fields={fields} onOpen={onOpen} selectedId={selectedId} />)}
                {!crowded && placed.filter((p) => !stacks.has(p.cluster)).map((p) => (
                  <SessionChip
                    key={p.s.id}
                    session={p.s}
                    disciplines={disciplines}
                    fields={fields}
                    onOpen={onOpen}
                    selected={p.s.id === selectedId}
                    compact={p.height < 34}
                    edges
                    className={cn('absolute z-[1] flex flex-col justify-start *:shrink-0 hover:z-[2] focus-visible:z-[2]', p.height < 66 && 'py-0.5')}
                    style={{
                      top: p.top + 1,
                      height: p.height,
                      left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`,
                      width: `calc(${100 / p.lanes}% - 4px)`,
                    }}
                  />
                ))}
                {waiting.map((p) => (
                  <SessionChip
                    key={p.s.id}
                    session={p.s}
                    disciplines={disciplines}
                    fields={fields}
                    onOpen={onOpen}
                    compact={p.height < 34}
                    edges
                    className={cn('absolute z-[4] flex flex-col justify-start *:shrink-0', p.height < 66 && 'py-0.5')}
                    style={{
                      top: p.top + 1,
                      height: p.height,
                      // What it lies over stays readable at the side.
                      left: placed.some((o) => o.top < p.top + p.height && p.top < o.top + o.height) ? '25%' : '2px',
                      right: '2px',
                      width: 'auto',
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
      {hidden.above && !edit?.dragging && (
        <div className="pointer-events-none absolute inset-x-0 z-30 flex justify-center" style={{ top: (cornerRef.current?.offsetHeight ?? 0) + 8 }}>
          <MoreButton hidden={hidden.above} side="above" at={at} onClick={() => goTo(aboveRef.current)} />
        </div>
      )}
      {hidden.below && !edit?.dragging && (
        // Sticks to the bottom of the screen while the calendar goes on below it.
        <div className="pointer-events-none sticky bottom-0 z-30 flex h-0 items-end justify-center">
          <MoreButton hidden={hidden.below} side="below" at={at} onClick={() => goTo(belowRef.current)} />
        </div>
      )}
    </div>
  );
}

/** "1 more below, 3 PM": sessions out of sight, and a click to get there. */
function MoreButton({ hidden, side, at, onClick }: { hidden: Hidden; side: 'above' | 'below'; at: (minutes: number) => string; onClick: () => void }) {
  const Icon = side === 'above' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'pointer-events-auto flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-warning/60 bg-background px-3 text-xs font-medium text-warning shadow-md transition-colors duration-(--dur-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:h-11',
        side === 'below' && 'mb-3',
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {hidden.count} more {side}, {hidden.count === 1 ? '' : side === 'below' ? 'from ' : 'up to '}
      {at(hidden.first)}
    </button>
  );
}
