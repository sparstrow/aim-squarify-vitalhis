/**
 * Dragging a session on a calendar: where it lands. Times are wall-clock times in the browser's zone
 * (the clinic's). Nothing here saves: the result fills in the form beside the calendar.
 */

/** Dragged times land on the quarter hour, like a click on an empty slot. */
export const DRAG_STEP_MINUTES = 15;

/** Move the whole session, or only its start or end. */
export type DragMode = 'move' | 'start' | 'end';
export interface SessionTimes {
  start: Date;
  end: Date;
}
export interface DragTarget {
  /** The day under the pointer, YYYY-MM-DD. */
  day: string;
  /** How far the pointer moved up or down, in minutes; null where the calendar shows days without hours. */
  moved: number | null;
  /** The hours shown, in minutes after midnight: the session stays inside them. */
  from: number;
  to: number;
}

const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();
const at = (day: string, minutes: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 0, minutes);
};
/** On the quarter hour; a session at an odd time keeps it until it's really moved. */
const snap = (was: number, moved: number) => (Math.abs(moved) < DRAG_STEP_MINUTES / 2 ? was : Math.round((was + moved) / DRAG_STEP_MINUTES) * DRAG_STEP_MINUTES);
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

export function dragTimes(was: SessionTimes, mode: DragMode, target: DragTarget): SessionTimes {
  const length = (was.end.getTime() - was.start.getTime()) / 60_000;
  const start = minutesOfDay(was.start);
  const moved = target.moved ?? 0;
  if (mode === 'move') {
    const next = snap(start, moved);
    // One longer than the hours shown starts at the first of them.
    const kept = next === start ? start : clamp(next, target.from, Math.max(target.from, target.to - length));
    const s = at(target.day, kept);
    return { start: s, end: new Date(s.getTime() + length * 60_000) };
  }
  const day = `${was.start.getFullYear()}-${String(was.start.getMonth() + 1).padStart(2, '0')}-${String(was.start.getDate()).padStart(2, '0')}`;
  if (mode === 'end') {
    const end = snap(start + length, moved);
    return end === start + length ? was : { start: was.start, end: at(day, clamp(end, start + DRAG_STEP_MINUTES, Math.max(target.to, start + DRAG_STEP_MINUTES))) };
  }
  const next = snap(start, moved);
  return next === start ? was : { start: at(day, clamp(next, Math.min(target.from, start), Math.max(start, start + length - DRAG_STEP_MINUTES))), end: was.end };
}
