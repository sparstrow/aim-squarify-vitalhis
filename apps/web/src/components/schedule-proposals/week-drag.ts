import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ProposalSession } from '@vitalhis/shared';

/** A place in the week: a weekday and a start, in minutes. */
export interface Spot {
  weekday: number;
  start: number;
}
export interface WeekDrag {
  session: ProposalSession;
  spot: Spot;
  /** Where the pointer is on the screen, for the checks shown beside it. */
  x: number;
  y: number;
}

/** Proposal sessions are on the quarter hour. */
const STEP = 15;
/** A mouse has to move this far before it's a drag, so a click still opens the session. */
const MOUSE_START_PX = 5;
/** On a touch screen: hold this long, so a swipe still scrolls. */
const HOLD_MS = 350;
const HOLD_SLOP_PX = 10;

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const sessionSpot = (s: Pick<ProposalSession, 'weekday' | 'start'>): Spot => ({ weekday: s.weekday, start: minutes(s.start) });
export const sameSpot = (a: Spot, b: Spot) => a.weekday === b.weekday && a.start === b.start;

/**
 * Hold and drag a session around the week. Day columns carry `data-day`; `from` and `to` are the minutes the
 * grid shows. `onDrop` is only called for another spot. Escape puts it back.
 */
export function useWeekDrag({ enabled, from, to, hourPx, onDrop }: { enabled: boolean; from: number; to: number; hourPx: number; onDrop: (session: ProposalSession, spot: Spot) => void }) {
  const [drag, setDrag] = useState<WeekDrag | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  /** The click that ends a drag isn't one that opens the session. */
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>, session: ProposalSession) => {
    dragged.current = false;
    if (!enabled || !e.isPrimary || e.button !== 0) return;
    stop.current?.();
    const touch = e.pointerType !== 'mouse';
    const pointer = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const grab = e.clientY - e.currentTarget.getBoundingClientRect().top;
    const length = minutes(session.end) - minutes(session.start);
    let last: WeekDrag | null = null;

    const at = (x: number, y: number): Spot | null => {
      const columns = [...(gridRef.current?.querySelectorAll<HTMLElement>('[data-day]') ?? [])];
      if (!columns.length) return null;
      const boxes = columns.map((c) => c.getBoundingClientRect());
      const i = boxes.findIndex((b) => x < b.right);
      const column = i < 0 ? columns.length - 1 : i;
      const raw = from + ((y - grab - boxes[column]!.top) / hourPx) * 60;
      return { weekday: Number(columns[column]!.dataset.day), start: Math.min(Math.max(Math.round(raw / STEP) * STEP, from), to - length) };
    };
    const show = (x: number, y: number) => {
      const spot = at(x, y);
      if (!spot) return;
      dragged.current = true;
      last = { session, spot, x, y };
      setDrag(last);
    };
    const hold = touch ? window.setTimeout(() => show(startX, startY), HOLD_MS) : undefined;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const far = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (last || (!touch && far >= MOUSE_START_PX)) show(ev.clientX, ev.clientY);
      else if (touch && far > HOLD_SLOP_PX) end();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      const dropped = last;
      end();
      if (dropped && !sameSpot(dropped.spot, sessionSpot(session))) onDrop(session, dropped.spot);
    };
    const cancel = (ev: PointerEvent) => ev.pointerId === pointer && end();
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !last) return;
      ev.preventDefault();
      end();
    };
    // Once it's held, the page doesn't scroll under it.
    const noScroll = (ev: TouchEvent) => last && ev.preventDefault();
    const noMenu = (ev: Event) => touch && ev.preventDefault();
    const end = () => {
      window.clearTimeout(hold);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('touchmove', noScroll);
      window.removeEventListener('contextmenu', noMenu);
      stop.current = null;
      setDrag(null);
      // The click comes right after; the next one, or Enter, opens the session again.
      window.setTimeout(() => (dragged.current = false), 50);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('touchmove', noScroll, { passive: false });
    window.addEventListener('contextmenu', noMenu);
    stop.current = end;
  };

  return { drag, gridRef, onPointerDown, wasDragged: () => dragged.current };
}
