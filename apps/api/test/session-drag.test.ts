import { describe, expect, it } from 'vitest';
import { dragTimes, type DragTarget } from '@vitalhis/shared';

const at = (time: string, day = '2026-03-04') => new Date(`${day}T${time}:00`);
const was = { start: at('10:00'), end: at('11:00') };
const target = (moved: number | null, day = '2026-03-04'): DragTarget => ({ day, moved, from: 8 * 60, to: 18 * 60 });

describe('dragging a session on a calendar', () => {
  it('moves it to the quarter hour, keeping its length', () => {
    expect(dragTimes(was, 'move', target(50))).toEqual({ start: at('10:45'), end: at('11:45') });
    expect(dragTimes(was, 'move', target(-65))).toEqual({ start: at('09:00'), end: at('10:00') });
  });

  it('moves it to another day at the same time, also where days have no hours', () => {
    const friday = { start: at('10:00', '2026-03-06'), end: at('11:00', '2026-03-06') };
    expect(dragTimes(was, 'move', target(0, '2026-03-06'))).toEqual(friday);
    expect(dragTimes(was, 'move', target(null, '2026-03-06'))).toEqual(friday);
  });

  it('keeps an odd time until it is really moved', () => {
    const odd = { start: at('10:05'), end: at('10:50') };
    expect(dragTimes(odd, 'move', target(5))).toEqual(odd);
    expect(dragTimes(odd, 'move', target(5, '2026-03-05')).start).toEqual(at('10:05', '2026-03-05'));
    expect(dragTimes(odd, 'move', target(20))).toEqual({ start: at('10:30'), end: at('11:15') });
  });

  it('stays inside the hours shown', () => {
    expect(dragTimes(was, 'move', target(-600)).start).toEqual(at('08:00'));
    expect(dragTimes(was, 'move', target(600)).end).toEqual(at('18:00'));
  });

  it('makes it longer or shorter from either end, never under a quarter hour', () => {
    expect(dragTimes(was, 'end', target(30))).toEqual({ start: was.start, end: at('11:30') });
    expect(dragTimes(was, 'end', target(-300))).toEqual({ start: was.start, end: at('10:15') });
    expect(dragTimes(was, 'end', target(600)).end).toEqual(at('18:00'));
    expect(dragTimes(was, 'start', target(-30))).toEqual({ start: at('09:30'), end: was.end });
    expect(dragTimes(was, 'start', target(300))).toEqual({ start: at('10:45'), end: was.end });
  });

  it('keeps its own day when an edge is dragged over another one', () => {
    expect(dragTimes(was, 'end', target(30, '2026-03-06')).end).toEqual(at('11:30'));
  });

  it('keeps its length across a clock change', () => {
    const moved = dragTimes(was, 'move', target(0, '2026-03-08'));
    expect(moved.end.getTime() - moved.start.getTime()).toBe(3_600_000);
    expect(moved.start.getHours()).toBe(10);
  });
});
