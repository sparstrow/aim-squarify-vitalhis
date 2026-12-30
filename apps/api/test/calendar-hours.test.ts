import { describe, expect, it } from 'vitest';
import { fittedHours, fullDayHours, type MinuteSpan } from '@vitalhis/shared';

const s = (from: number, to: number): MinuteSpan => [from * 60, to * 60];

describe('the hours a calendar opens on', () => {
  it('are the ones with sessions, and a free hour on both sides', () => {
    expect(fittedHours([s(9, 12), s(15, 16)])).toEqual([8, 17]);
    expect(fittedHours([s(9.5, 12), s(17, 18.25)])).toEqual([8, 20]);
  });

  it('leave out the free hours when the screen has no room for them, never a session', () => {
    expect(fittedHours([s(8, 18)], 11)).toEqual([7, 18]);
    expect(fittedHours([s(8, 18)], 10)).toEqual([8, 18]);
    expect(fittedHours([s(8, 18)], 4)).toEqual([8, 18]);
  });

  it('are at least 8, so one session isn’t stretched over the screen', () => {
    expect(fittedHours([s(9, 10)])).toEqual([8, 16]);
    expect(fittedHours([s(18, 19)])).toEqual([12, 20]);
    expect(fittedHours([s(22, 23)])).toEqual([16, 24]);
  });

  it('stay inside the day', () => {
    expect(fittedHours([s(0, 1), s(23, 24)])).toEqual([0, 24]);
  });

  it('are the full day when nothing is booked', () => {
    expect(fittedHours([])).toEqual([7, 20]);
  });

  it('Full day is 7 AM to 8 PM, wider only for a session outside it', () => {
    expect(fullDayHours([s(9, 12)])).toEqual([7, 20]);
    expect(fullDayHours([s(6.5, 8), s(20, 21.5)])).toEqual([6, 22]);
  });
});
