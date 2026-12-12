import { describe, expect, it } from 'vitest';
import { availabilityConflict, employmentOn, hoursCoverage, rangesOverlap, scheduleOn, weekHoursLabel, weekHoursStatus, workLocationAt } from '@vitalhis/shared';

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

  it('checks the location of the hours, when the session has one', () => {
    // Komal: Brampton mornings, Mississauga afternoons on Mondays; any location on Tuesdays.
    const schedules = [
      {
        ...ongoing,
        blocks: [
          { weekday: 1, start: '09:00', end: '12:00', location: 'Brampton' },
          { weekday: 1, start: '12:00', end: '17:00', location: 'Mississauga' },
          { weekday: 2, start: '09:00', end: '17:00', location: null },
        ],
      },
    ];
    const mon = (a: number, b: number) => ({ date: '2026-12-07', weekday: 1, startMin: a * 60, endMin: b * 60 });
    expect(availabilityConflict(schedules, [], mon(10, 11), 'brampton ')).toBeNull();
    expect(availabilityConflict(schedules, [], mon(10, 11), 'Mississauga')).toEqual({ kind: 'wrong_location', locations: ['Brampton'] });
    // Across both blocks: either location is fine.
    expect(availabilityConflict(schedules, [], mon(11, 13), 'Mississauga')).toBeNull();
    // No location given, or a day with "any location" hours: nothing to check.
    expect(availabilityConflict(schedules, [], mon(10, 11), null)).toBeNull();
    expect(availabilityConflict(schedules, [], { date: '2026-12-08', weekday: 2, startMin: 600, endMin: 660 }, 'Oakville')).toBeNull();
    // Outside the hours still wins.
    expect(availabilityConflict(schedules, [], mon(18, 19), 'Brampton')).toMatchObject({ kind: 'outside_hours' });

    expect(workLocationAt(schedules, mon(10, 11))).toBe('Brampton');
    expect(workLocationAt(schedules, mon(13, 14))).toBe('Mississauga');
    expect(workLocationAt(schedules, mon(18, 19))).toBeNull();
  });

  it('flags days before their first day and after their last, ahead of everything else', () => {
    const e = { startsOn: '2026-12-01', lastDay: '2026-12-17' };
    expect(employmentOn(e, '2026-11-30')).toBe('before_start');
    expect(employmentOn(e, '2026-12-01')).toBeNull();
    expect(employmentOn(e, '2026-12-17')).toBeNull();
    expect(employmentOn(e, '2026-12-18')).toBe('after_last_day');
    expect(employmentOn(null, '2030-01-01')).toBeNull();
    const span = { date: '2026-12-18', weekday: 5, startMin: 600, endMin: 660 };
    const off = [{ startsOn: '2026-12-18', endsOn: '2026-12-18', hours: [], status: 'approved' as const }];
    expect(availabilityConflict([], off, span, null, e)).toEqual({ kind: 'not_employed', when: 'after_last_day', date: '2026-12-17' });
    expect(availabilityConflict([], [], { ...span, date: '2026-11-02' }, null, e)).toEqual({ kind: 'not_employed', when: 'before_start', date: '2026-12-01' });
    expect(availabilityConflict([], [], { ...span, date: '2026-12-10' }, null, e)).toBeNull();
  });
});

describe('weekly hours goal', () => {
  it('says whether booked hours are inside, under or over the range', () => {
    expect(weekHoursStatus(18.5, 20, 30)).toBe('under');
    expect(weekHoursStatus(20, 20, 30)).toBe('in');
    expect(weekHoursStatus(30, 20, 30)).toBe('in');
    expect(weekHoursStatus(30.5, 20, 30)).toBe('over');
    expect(weekHoursStatus(50, 20, null)).toBe('in');
    expect(weekHoursStatus(7, null, 6)).toBe('over');
    expect(weekHoursStatus(7, null, null)).toBeNull();
  });

  it('labels the range', () => {
    expect(weekHoursLabel(20, 30)).toBe('20–30 h');
    expect(weekHoursLabel(20, 20)).toBe('20 h');
    expect(weekHoursLabel(20, null)).toBe('at least 20 h');
    expect(weekHoursLabel(null, 6)).toBe('up to 6 h');
    expect(weekHoursLabel(null, null)).toBeNull();
  });
});
