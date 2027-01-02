import { describe, expect, it } from 'vitest';
import {
  calendarFilterOptions,
  calendarRowMatches,
  emptyFilterTree,
  matchesCalendarFilter,
  setQuickFilterValues,
  type CalendarFilter,
  type CalendarFilterField,
  type CalendarFilterValues,
  type CalendarSession,
  type GoalState,
} from '@vitalhis/shared';

const session = (over: Partial<CalendarSession>): CalendarSession => ({
  id: 's',
  startAt: '2026-03-02T15:00:00.000Z',
  endAt: '2026-03-02T16:00:00.000Z',
  clientId: 'c-1',
  clientName: 'Alpha Client',
  serviceName: 'Speech Therapy - Clinic',
  disciplineId: 'd-speech',
  staffId: 't-1',
  staffName: 'Ana',
  location: 'North',
  room: '2',
  status: { label: 'Scheduled', kind: 'scheduled' },
  setting: 'clinic',
  type: 'standing',
  ...over,
});
const filterOf = (values: Partial<Record<CalendarFilterField, string[]>>): CalendarFilter =>
  Object.entries(values).reduce((f, [field, v]) => setQuickFilterValues(f, field as CalendarFilterField, v), emptyFilterTree<CalendarFilterField>());

const plain = session({ id: 'plain' });
const cancelled = session({ id: 'cancelled', location: 'South', status: { label: 'Late Cancellation', kind: 'cancelled' }, type: 'one_time' });
const bare = session({ id: 'bare', location: null, room: null, status: null, setting: null, type: undefined, disciplineId: null, serviceName: null, staffId: null, staffName: null, clientId: null, clientName: null });
const draft = session({ id: 'draft', status: null, draft: true, room: '10', setting: 'in_home', type: undefined });
const all = [plain, cancelled, bare, draft];
const data = {
  disciplines: [{ id: 'd-aba', name: 'ABA' }, { id: 'd-speech', name: 'Speech' }],
  staff: [{ id: 't-1', name: 'Ana' }, { id: 't-2', name: 'Bob' }],
  clients: [{ id: 'c-1', name: 'Alpha Client' }, { id: 'c-2', name: 'Beta Client' }],
};
const every: CalendarFilterValues = {
  location: ['East', 'North'],
  room: ['1'],
  service: ['Assessment'],
  status: [{ label: 'No Show', kind: 'other' }, { label: 'Scheduled', kind: 'scheduled' }],
};
const matching = (values: Parameters<typeof filterOf>[0]) => all.filter((s) => matchesCalendarFilter(s, filterOf(values))).map((s) => s.id);

describe('the calendar filter', () => {
  it('shows everything with nothing ticked', () => {
    expect(matching({})).toEqual(['plain', 'cancelled', 'bare', 'draft']);
  });

  it('narrows by location, session type, status and setting', () => {
    expect(matching({ location: ['South'] })).toEqual(['cancelled']);
    expect(matching({ type: ['standing'] })).toEqual(['plain']);
    expect(matching({ status: ['Late Cancellation'] })).toEqual(['cancelled']);
    expect(matching({ setting: ['in_home'] })).toEqual(['draft']);
  });

  it('takes any ticked value of a field, and every field together', () => {
    expect(matching({ location: ['North', 'South'] })).toEqual(['plain', 'cancelled', 'draft']);
    expect(matching({ location: ['North', 'South'], type: ['one_time'] })).toEqual(['cancelled']);
    expect(matching({ location: ['North'], type: ['one_time'] })).toEqual([]);
  });

  it('finds what is not set, and calls a draft a draft', () => {
    expect(matching({ location: [''] })).toEqual(['bare']);
    expect(matching({ status: [''] })).toEqual(['bare']);
    expect(matching({ status: ['Draft'] })).toEqual(['draft']);
  });

  it('leaves the weekly goal to the client rows', () => {
    expect(matching({ goal: ['off'] })).toEqual(['plain', 'cancelled', 'bare', 'draft']);
  });
});

describe('the advanced calendar filter', () => {
  const matching = (f: CalendarFilter, goalOf?: (id: string | null) => GoalState | undefined) => all.filter((s) => matchesCalendarFilter(s, f, goalOf)).map((s) => s.id);
  const south = { field: 'location' as const, op: 'is' as const, values: ['South'] };
  const home = { field: 'setting' as const, op: 'is' as const, values: ['in_home'] };

  it('takes any rule, or all of them', () => {
    expect(matching({ match: 'any', items: [south, home] })).toEqual(['cancelled', 'draft']);
    expect(matching({ match: 'all', items: [south, home] })).toEqual([]);
  });

  it('leaves out, looks inside and finds what is empty', () => {
    expect(matching({ match: 'all', items: [{ field: 'location', op: 'is_not', values: ['South'] }] })).toEqual(['plain', 'bare', 'draft']);
    expect(matching({ match: 'all', items: [{ field: 'service', op: 'contains', values: ['speech'] }] })).toEqual(['plain', 'cancelled', 'draft']);
    expect(matching({ match: 'all', items: [{ field: 'room', op: 'is_empty', values: [] }] })).toEqual(['bare']);
  });

  it('combines a group with the other rules', () => {
    expect(matching({ match: 'all', items: [{ field: 'location', op: 'is_not', values: ['South'] }, { match: 'any', conditions: [home, { field: 'type', op: 'is', values: ['standing'] }] }] })).toEqual(['plain', 'draft']);
  });

  it('knows the weekly goal of the client only where goals are shown', () => {
    const f: CalendarFilter = { match: 'any', items: [south, { field: 'goal', op: 'is', values: ['off'] }] };
    expect(matching(f)).toEqual(['cancelled']);
    expect(matching(f, (id) => (id === 'c-1' ? 'off' : undefined))).toEqual(['plain', 'cancelled', 'draft']);
  });
});

describe('rows of the Staff and Client view', () => {
  const row = (over: Partial<Parameters<typeof calendarRowMatches>[1]>) => ({ kind: 'staff' as const, id: 't-1', shown: 0, ...over });

  it('stay when nothing is ticked, sessions or not', () => {
    expect(calendarRowMatches(filterOf({}), row({}))).toBe(true);
  });

  it('need a session that matches', () => {
    const f = filterOf({ location: ['North'] });
    expect(calendarRowMatches(f, row({ shown: 0 }))).toBe(false);
    expect(calendarRowMatches(f, row({ shown: 2 }))).toBe(true);
  });

  it('stay when picked by name, even with an empty week', () => {
    const f = filterOf({ staff: ['t-1'] });
    expect(calendarRowMatches(f, row({ shown: 0 }))).toBe(true);
    expect(calendarRowMatches(f, row({ id: 't-2', shown: 3 }))).toBe(false);
    // The same filter on the Client view is about the sessions.
    expect(calendarRowMatches(f, row({ kind: 'client', id: 'c-1', shown: 0 }))).toBe(false);
  });

  it('follow the weekly goal', () => {
    const f = filterOf({ goal: ['off', 'none'] });
    const client = (goal?: 'met' | 'off' | 'none') => row({ kind: 'client', id: 'c-1', goal });
    expect([client('met'), client('off'), client('none'), client()].map((r) => calendarRowMatches(f, r))).toEqual([false, true, true, false]);
  });
});

describe('rows with an advanced filter', () => {
  const row = (over: Partial<Parameters<typeof calendarRowMatches>[1]>) => ({ kind: 'staff' as const, id: 't-1', shown: 0, ...over });

  it('leave out a person by name, and keep the others with an empty week', () => {
    const f: CalendarFilter = { match: 'all', items: [{ field: 'staff', op: 'is_not', values: ['t-1'] }] };
    expect([row({}), row({ id: 't-2' })].map((r) => calendarRowMatches(f, r))).toEqual([false, true]);
  });

  it('need a session for a rule about sessions, "is not" too', () => {
    const f: CalendarFilter = { match: 'all', items: [{ field: 'location', op: 'is_not', values: ['South'] }] };
    expect([row({}), row({ shown: 1 })].map((r) => calendarRowMatches(f, r))).toEqual([false, true]);
  });

  it('stay for either rule with Any', () => {
    const f: CalendarFilter = { match: 'any', items: [{ field: 'staff', op: 'is', values: ['t-1'] }, { match: 'all', conditions: [{ field: 'location', op: 'is', values: ['South'] }] }] };
    expect([row({}), row({ id: 't-2' }), row({ id: 't-2', shown: 1 })].map((r) => calendarRowMatches(f, r))).toEqual([true, false, true]);
  });
});

describe('what the calendar filter offers', () => {
  it('lists the values in the dates shown with their counts, not set last', () => {
    const o = calendarFilterOptions(all, data, filterOf({}), every);
    expect(o.location).toEqual([
      { value: 'East', label: 'East', count: 0 },
      { value: 'North', label: 'North', count: 2 },
      { value: 'South', label: 'South', count: 1 },
      { value: '', label: 'Not set', count: 1 },
    ]);
    expect(o.type.map((x) => x.label)).toEqual(['Recurring', 'One-time', 'Coverage', 'Not set']);
    expect(o.status.map((x) => x.label)).toEqual(['Draft', 'Scheduled', 'Late Cancellation', 'No Show', 'Not set']);
    expect(o.room.map((x) => x.label)).toEqual(['1', '2', '10', 'Not set']);
    expect(o.service).toContainEqual({ value: 'Assessment', label: 'Assessment', count: 0 });
  });

  it('lists everyone, also with no session in the dates', () => {
    expect(calendarFilterOptions(all, data, filterOf({}), every).staff).toEqual([
      { value: 't-1', label: 'Ana', count: 3 },
      { value: 't-2', label: 'Bob', count: 0 },
      { value: '', label: 'No staff', count: 1 },
    ]);
    expect(calendarFilterOptions([], data, filterOf({}), every).client.map((x) => x.label)).toEqual(['Alpha Client', 'Beta Client']);
  });

  it('keeps a ticked value listed when the dates change', () => {
    const o = calendarFilterOptions([plain], data, filterOf({ location: ['South'], client: ['c-2'], staff: ['t-9'] }), every);
    expect(o.location).toContainEqual({ value: 'South', label: 'South', count: 0 });
    expect(o.client).toContainEqual({ value: 'c-2', label: 'Beta Client', count: 0 });
    expect(o.staff).toContainEqual({ value: 't-9', label: 'Not in these dates', count: 0 });
    // Inside a group too.
    const grouped = calendarFilterOptions([plain], data, { match: 'all', items: [{ match: 'any', conditions: [{ field: 'location', op: 'is_not', values: ['South'] }] }] }, every);
    expect(grouped.location).toContainEqual({ value: 'South', label: 'South', count: 0 });
  });
});
