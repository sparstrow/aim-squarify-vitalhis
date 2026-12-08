import { describe, expect, it } from 'vitest';
import { availabilityConflict, hoursCoverage, rangesOverlap, scheduleOn } from '@vitalhis/shared';

const fall = { startsOn: '2026-09-09', endsOn: '2026-12-31' };
const winter = { startsOn: '2027-01-01', endsOn: '2027-04-30' };
const ongoing = { startsOn: null, endsOn: null };

describe('dated availability schedules', () => {
  it('finds the schedule in effect on a day', () => {
    expect(scheduleOn([fall, winter], '2026-12-31')).toBe(fall);
    expect(scheduleOn([fall, winter], '2027-01-01')).toBe(winter);
    expect(scheduleOn([fall, winter], '2026-09-08')).toBeUndefined();
    expect(scheduleOn([ongoing], '1999-01-01')).toBe(ongoing);
  });

  it('detects overlapping dates, open ends included', () => {
    expect(rangesOverlap(fall, winter)).toBe(false);
    expect(rangesOverlap(fall, { startsOn: '2026-12-31', endsOn: null })).toBe(true);
    expect(rangesOverlap(ongoing, winter)).toBe(true);
    expect(rangesOverlap({ startsOn: null, endsOn: '2026-09-08' }, fall)).toBe(false);
  });

  it('says how far hours reach from today', () => {
    expect(hoursCoverage([], '2026-12-07')).toEqual({ state: 'none' });
    expect(hoursCoverage([ongoing], '2026-12-07')).toEqual({ state: 'ongoing' });
    expect(hoursCoverage([fall], '2026-12-07')).toEqual({ state: 'ends', lastDay: '2026-12-31' });
    // Back to back schedules chain: Fall then Winter, nothing after Apr 30.
    expect(hoursCoverage([fall, winter], '2026-12-07')).toEqual({ state: 'ends', lastDay: '2027-04-30' });
    expect(hoursCoverage([fall, { startsOn: '2027-01-01', endsOn: null }], '2026-12-07')).toEqual({ state: 'ongoing' });
    // Ishika: fall ended Nov 30, nothing for January.
    expect(hoursCoverage([{ startsOn: '2026-09-01', endsOn: '2026-11-30' }], '2026-12-07')).toEqual({ state: 'gap', lastDay: '2026-11-30', nextStart: null });
    expect(hoursCoverage([winter], '2026-12-07')).toEqual({ state: 'gap', lastDay: null, nextStart: '2027-01-01' });
  });

  it('checks a session against the schedule for its day', () => {
    const schedules = [
      { ...fall, blocks: [{ weekday: 4, start: '09:00', end: '19:00' }] },
      { ...winter, blocks: [{ weekday: 4, start: '10:00', end: '18:00' }] },
    ];
    // Thursday 6–7 PM: fine in December, outside hours in January.
    expect(availabilityConflict(schedules, [], { date: '2026-12-31', weekday: 4, startMin: 18 * 60, endMin: 19 * 60 })).toBeNull();
    expect(availabilityConflict(schedules, [], { date: '2027-01-07', weekday: 4, startMin: 18 * 60, endMin: 19 * 60 })).toEqual({
      kind: 'outside_hours',
      hours: [{ start: '10:00', end: '18:00' }],
    });
    // No schedule covers the day: nothing to check.
    expect(availabilityConflict(schedules, [], { date: '2027-05-06', weekday: 4, startMin: 0, endMin: 60 })).toBeNull();
  });
});
