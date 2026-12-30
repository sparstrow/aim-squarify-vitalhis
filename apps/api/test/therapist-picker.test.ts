import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SessionCoverResult, TherapistPickResult } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { createApiKey } from '../src/auth/api-keys.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/**
 * The smart therapist picker: everybody for the session in the form, best first, what a busy one has
 * then, and who could cover that. The session is Kim's on Tuesday, 10 to 11.
 */
const WS = 'ws-picker';
const pw = 'password-1234';
const MON = '2027-02-01'; // clinic time is UTC-5
const TUE = '2027-02-02';
const NEXT = '2027-02-09';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const run = (sql: string, params: unknown[] = []) => t.db.query(sql, params);
const send = (url: string, payload: object, as = 'scheduler') => t.app.inject({ method: 'POST', url, headers: h[as]!, payload });
const pick = async (more: object = {}, as = 'scheduler') => {
  const res = await send('/api/therapist-picker', { dates: [TUE], start: '10:00', end: '11:00', clientId: id.Kim, serviceId: id.aba, location: 'Main', ...more }, as);
  expect(res.statusCode, res.body).toBe(200);
  const r = res.json<TherapistPickResult>();
  return { ...r, of: (name: string) => r.candidates.find((c) => c.name === name)!, names: r.candidates.map((c) => c.name) };
};
const cover = async (more: object, as = 'scheduler') => {
  const res = await send('/api/therapist-picker/cover', { dates: [TUE], ...more }, as);
  expect(res.statusCode, res.body).toBe(200);
  const r = res.json<SessionCoverResult>();
  return { ...r, of: (name: string) => r.candidates.find((c) => c.name === name) };
};
const entry = (staff: string, client: string | null, start: string, minutes = 60, more: { service?: string; type?: string } = {}) =>
  one(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash, location)
     VALUES ($1, gen_random_uuid()::text, $2, $3, $4, $5::timestamptz, $5::timestamptz + make_interval(mins => $6), '{}', 'h', 'Main') RETURNING id`,
    [WS, client && `p-${client}`, `u-${staff}`, more.service ?? 'ABA Direct - Clinic', `${start}-05:00`, minutes],
  );
const standing = (client: string, staff: string, start = '10:00') =>
  one(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) VALUES ($1, $2, $3, 2, $4, 60, 'Main', '2027-01-04') RETURNING id`, [id[client], id.aba, id[staff], start]);
const draft = async (client: string, staff: string, standingId: string | null = null, date = TUE) => {
  const { rows } = await run(`SELECT id FROM schedule_weeks WHERE week_start = $1`, [MON]);
  const week = (rows[0] as { id: string } | undefined)?.id ?? (await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'standing') RETURNING id`, [MON]));
  return one(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, standing_session_id) VALUES ($1, $2, $3, $4, $5, '10:00', 60, 'Main', $6) RETURNING id`, [week, id[client], id.aba, id[staff], date, standingId]);
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const role of ['scheduler', 'accountant', 'staff'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  await run(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.aba = await one(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'ABA Direct - Clinic', 'client', true) RETURNING id`, [WS]);
  for (const c of ['Kim', 'Lee', 'Max']) {
    id[c] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, `p-${c}`, c]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[c], id.aba]);
  }
  for (const s of ['Ann', 'Bea', 'Cal', 'Dov']) {
    id[s] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${s}`, s]);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[s], id.aba]);
    const schedule = await one(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [id[s]]);
    for (const d of [1, 2, 3, 4, 5]) await run(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, $3, '09:00', '17:00')`, [id[s], schedule, d]);
  }
});
afterEach(async () => {
  await run(`DELETE FROM draft_sessions`);
  await run(`DELETE FROM schedule_weeks`);
  await run(`DELETE FROM standing_sessions`);
  await run(`DELETE FROM clockify_time_entries`);
  await run(`DELETE FROM staff_time_off`);
  await run(`UPDATE clients SET dyad = NULL`);
  await run(`UPDATE staff SET max_week_hours = NULL`);
});
afterAll(async () => t?.close());

describe('who can take the session in the form', () => {
  it('is for people who book, change or plan sessions, and checks the times', async () => {
    const body = { dates: [TUE], start: '10:00', end: '11:00' };
    expect((await send('/api/therapist-picker', body, 'staff')).statusCode).toBe(403);
    expect((await send('/api/therapist-picker/cover', { kind: 'booked', id: id.Kim, dates: [TUE] }, 'staff')).statusCode).toBe(403);
    expect((await send('/api/therapist-picker', body, 'accountant')).statusCode).toBe(200);
    expect((await send('/api/therapist-picker', { ...body, end: '10:00' })).statusCode).toBe(400);
    expect((await send('/api/therapist-picker', { ...body, dates: [] })).statusCode).toBe(400);
  });

  it('lists everybody: free first, then busy or away, each with why', async () => {
    await entry('Ann', 'Lee', `${TUE}T10:30:00`);
    await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id.Bea, TUE]);
    await run(`UPDATE staff SET max_week_hours = 0.5 WHERE id = $1`, [id.Cal]);
    const r = await pick();
    // Cal is there, only over their hours: before the two who aren't free.
    expect(r.names).toEqual(['Dov', 'Cal', expect.any(String), expect.any(String)]);
    expect(r.of('Dov')).toMatchObject({ group: 'fits', sessions: [], problems: [] });
    expect(r.of('Bea').problems).toMatchObject([{ kind: 'time_off', status: 'approved' }]);
    expect(r.of('Ann')).toMatchObject({ group: 'almost', sessions: [{ kind: 'booked', clientName: 'Lee', start: '10:30', end: '11:30', date: TUE }] });
    const { rows } = await run(`SELECT entity_id, metadata FROM audit_log WHERE action = 'slot_finder.therapists_viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]).toEqual({ entity_id: id.Kim, metadata: { days: 1, fits: 1, almost: 3, clients: 1 } });
  });

  it('puts who can never take it after who only can’t then', async () => {
    await run(`DELETE FROM staff_services WHERE staff_id = $1`, [id.Dov]);
    try {
      // Bea is booked one week and away the next: two things in the way, but she does this service.
      await entry('Bea', 'Lee', `${TUE}T10:00:00`);
      await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id.Bea, NEXT]);
      const r = await pick({ dates: [TUE, NEXT] });
      expect(r.of('Bea').group).toBe('cant');
      expect(r.names.slice(-2)).toEqual(['Bea', 'Dov']);
    } finally {
      await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id.Dov, id.aba]);
    }
  });

  it('works before a client or service is picked, to the minute, and finds them by project and name', async () => {
    const bare = await pick({ clientId: null, serviceId: null, start: '10:07', end: '10:52' });
    expect(bare).toMatchObject({ clientChecked: false, serviceChecked: false });
    expect(bare.of('Ann').group).toBe('fits');
    const named = await pick({ clientId: undefined, serviceId: undefined, projectId: 'p-Kim', serviceName: 'ABA Direct - Clinic' });
    expect(named).toMatchObject({ clientChecked: true, serviceChecked: true });
  });

  it('a session being changed is in nobody’s way and adds no hours', async () => {
    const mine = await entry('Ann', 'Kim', `${TUE}T10:00:00`);
    await run(`UPDATE staff SET max_week_hours = 1 WHERE id = $1`, [id.Ann]);
    expect((await pick()).of('Ann').group).toBe('cant');
    expect((await pick({ entryId: mine })).of('Ann')).toMatchObject({ group: 'fits', weekHours: 0 });

    const row = await standing('Kim', 'Bea');
    await entry('Bea', 'Kim', `${NEXT}T10:00:00`);
    expect((await pick({ dates: [TUE, NEXT] })).of('Bea').problems).toMatchObject([{ kind: 'booked', dates: [NEXT] }]);
    expect((await pick({ dates: [TUE, NEXT], standingId: row })).of('Bea').group).toBe('fits');
  });

  it('counts drafts, as sessions and hours, for people who plan schedules only', async () => {
    const d = await draft('Lee', 'Ann');
    const r = await pick();
    expect(r.of('Ann')).toMatchObject({ group: 'almost', weekHours: 1, sessions: [{ kind: 'draft', id: d, weekStart: MON, clientName: 'Lee' }] });
    expect((await pick({ draftId: d })).of('Ann')).toMatchObject({ group: 'fits', weekHours: 0 });
    expect((await pick({}, 'accountant')).of('Ann')).toMatchObject({ group: 'fits', weekHours: 0 });
    expect((await send('/api/therapist-picker/cover', { kind: 'draft', id: d, dates: [TUE] }, 'accountant')).statusCode).toBe(404);
    // Clockify has it already: once is enough.
    await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    expect((await pick()).of('Ann')).toMatchObject({ weekHours: 1, sessions: [{ kind: 'booked' }] });
  });

  it('a recurring session somebody else has that day no longer keeps its therapist busy', async () => {
    const row = await standing('Lee', 'Ann');
    expect((await pick()).of('Ann').sessions).toMatchObject([{ kind: 'recurring', id: row, clientName: 'Lee' }]);
    await entry('Bea', 'Lee', `${TUE}T10:00:00`);
    const r = await pick({ dates: [TUE, NEXT] });
    expect(r.of('Ann').problems).toMatchObject([{ kind: 'booked', dates: [NEXT] }]);
    // A second session that day, at another time, isn't it.
    await run(`DELETE FROM clockify_time_entries`);
    await entry('Bea', 'Lee', `${TUE}T14:00:00`);
    expect((await pick()).of('Ann').group).toBe('almost');
    // Moved to another day of the draft week.
    await run(`DELETE FROM clockify_time_entries`);
    await draft('Lee', 'Ann', row, '2027-02-04');
    expect((await pick()).of('Ann').group).toBe('fits');
  });

  it('a recurring session booked and then deleted keeps nobody busy that week only', async () => {
    const row = await standing('Lee', 'Ann');
    const booked = await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    const made = await draft('Lee', 'Ann', row);
    await run(`UPDATE draft_sessions SET clockify_entry_id = (SELECT clockify_id FROM clockify_time_entries WHERE id = $2) WHERE id = $1`, [made, booked]);
    await run(`UPDATE schedule_weeks SET status = 'published'`);
    expect((await pick()).of('Ann').sessions).toMatchObject([{ kind: 'booked' }]);
    await run(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = $1`, [booked]);
    expect((await pick()).of('Ann')).toMatchObject({ group: 'fits', sessions: [] });
    // The weeks after are still theirs.
    const r = await pick({ dates: [TUE, NEXT] });
    expect(r.of('Ann').problems).toMatchObject([{ kind: 'booked', dates: [NEXT] }]);
    // Something else booked for them then still counts.
    await entry('Ann', 'Max', `${TUE}T10:00:00`);
    expect((await pick()).of('Ann').sessions).toMatchObject([{ kind: 'booked', clientName: 'Max' }]);
  });

  it('a client who stopped keeps nobody busy, with a recurring session or a draft', async () => {
    await standing('Lee', 'Ann');
    await draft('Lee', 'Bea');
    const groups = async (dates = [TUE]) => {
      const r = await pick({ dates });
      return [r.of('Ann').group, r.of('Bea').group];
    };
    expect(await groups()).toEqual(['almost', 'almost']);
    try {
      await run(`UPDATE clients SET care_status = 'discharged' WHERE id = $1`, [id.Lee]);
      expect(await groups()).toEqual(['fits', 'fits']);
      // With a last day: busy up to it, free after.
      await run(`UPDATE clients SET care_status = 'active', last_day = $2 WHERE id = $1`, [id.Lee, TUE]);
      expect(await groups()).toEqual(['almost', 'almost']);
      expect((await pick({ dates: [TUE, NEXT] })).of('Ann').problems).toMatchObject([{ kind: 'booked', dates: [TUE] }]);
      // Only that service ended.
      await run(`UPDATE clients SET last_day = NULL WHERE id = $1`, [id.Lee]);
      await run(`UPDATE client_services SET ended_on = $2 WHERE client_id = $1`, [id.Lee, MON]);
      expect((await pick()).of('Ann').group).toBe('fits');
    } finally {
      await run(`UPDATE clients SET care_status = 'active', last_day = NULL WHERE id = $1`, [id.Lee]);
      await run(`UPDATE client_services SET ended_on = NULL WHERE client_id = $1`, [id.Lee]);
    }
    expect(await groups()).toEqual(['almost', 'almost']);
  });

  it.each(['Cancellation - More than 24hr Notice (Non-Billable)', 'Cancellation - Less than 24hr Notice (Billable)'])('a session with the status %s keeps nobody busy', async (status) => {
    await standing('Lee', 'Ann');
    const booked = await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    expect((await pick()).of('Ann').group).toBe('almost');
    await run(`UPDATE clockify_time_entries SET session_status = $2 WHERE id = $1`, [booked, status]);
    expect((await pick()).of('Ann')).toMatchObject({ group: 'fits', sessions: [] });
  });

  it('puts a possible dyad before the ones who are only busy, and says who said no', async () => {
    await run(`UPDATE clients SET dyad = 'yes' WHERE id = ANY($1::uuid[])`, [[id.Kim, id.Max]]);
    await run(`UPDATE clients SET dyad = 'no_parents' WHERE id = $1`, [id.Lee]);
    await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    await entry('Bea', 'Max', `${TUE}T10:00:00`);
    const r = await pick();
    expect(r.names).toEqual(['Cal', 'Dov', 'Bea', 'Ann']);
    expect(r.of('Bea')).toMatchObject({ dyadWith: { clientName: 'Max' }, dyadRefused: [] });
    expect(r.of('Ann')).toMatchObject({ dyadRefused: ['parents'] });
    expect(r.of('Ann').dyadWith).toBeUndefined();
  });
});

describe('for a session that repeats every week', () => {
  const week = (n: number) => new Date(Date.parse(`${TUE}T12:00:00Z`) + n * 7 * 86_400_000).toISOString().slice(0, 10);
  const weekly = (more: object = {}, as?: string) => pick({ dates: [0, 1, 2, 3].map(week), weekly: true, ...more }, as);

  it('tells who is free for good from who only has single days to sort out, and who has a weekly session', async () => {
    const row = await standing('Lee', 'Ann');
    // Already booked from it for some weeks: still one weekly session, not three.
    for (const n of [0, 1, 7]) await entry('Ann', 'Lee', `${week(n)}T10:00:00`);
    const once = await entry('Bea', 'Max', `${NEXT}T10:30:00`);
    await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id.Bea, week(2)]);
    const r = await weekly();
    expect(r.of('Ann')).toMatchObject({ weekly: 'busy', sessions: [{ kind: 'recurring', id: row, clientName: 'Lee', date: TUE, until: null }] });
    expect(r.of('Ann').sessions).toHaveLength(1);
    // Two kinds of things in the way, but single days only.
    expect(r.of('Bea')).toMatchObject({ weekly: 'sort', group: 'cant', fitsDays: 2, sessions: [{ kind: 'booked', id: once, date: NEXT }] });
    expect(r.names).toEqual(['Cal', 'Dov', 'Bea', 'Ann']);
    expect(r.of('Cal').weekly).toBe('free');
  });

  it('looks for sessions booked after the weeks checked, up to 26 weeks', async () => {
    const far = await entry('Ann', 'Lee', '2027-03-09T10:00:00');
    const r = await weekly();
    expect(r.bookedUntil).toBe(week(25));
    expect(r.of('Ann')).toMatchObject({ weekly: 'sort', problems: [], sessions: [{ kind: 'booked', id: far, date: '2027-03-09' }] });
    // Not asked for a weekly session: only the days asked.
    const days = await pick({ dates: [0, 1, 2, 3].map(week) });
    expect(days.of('Ann').sessions).toEqual([]);
    expect(days.of('Ann')).not.toHaveProperty('weekly');
    expect(days).not.toHaveProperty('bookedUntil');
  });

  it('a session every week without a recurring one, one that starts later and one that ends', async () => {
    for (const n of [0, 1, 2, 3]) await entry('Ann', 'Lee', `${week(n)}T10:00:00`);
    const later = await standing('Max', 'Bea');
    await run(`UPDATE standing_sessions SET starts_on = '2027-03-02' WHERE id = $1`, [later]);
    const ending = await standing('Max', 'Cal');
    await run(`UPDATE standing_sessions SET ends_on = $2 WHERE id = $1`, [ending, NEXT]);
    const r = await weekly();
    expect(r.of('Ann').weekly).toBe('busy');
    expect(r.of('Bea')).toMatchObject({ weekly: 'busy', sessions: [{ kind: 'recurring', id: later, date: '2027-03-02' }] });
    expect(r.of('Cal')).toMatchObject({ weekly: 'busy', sessions: [{ kind: 'recurring', until: NEXT }] });
  });

  it('covering another therapist’s recurring session is a single day', async () => {
    await standing('Lee', 'Ann');
    const cover = await entry('Bea', 'Lee', `${TUE}T10:00:00`);
    const r = await weekly();
    expect(r.of('Bea')).toMatchObject({ weekly: 'sort', sessions: [{ kind: 'booked', id: cover }] });
    expect(r.of('Ann').weekly).toBe('busy');
  });

  it('drafts count for people who plan: a recurring one’s own, and a one-off', async () => {
    const row = await standing('Lee', 'Ann');
    await draft('Lee', 'Ann', row);
    const d = await draft('Max', 'Bea');
    const r = await weekly();
    expect(r.of('Ann').sessions).toMatchObject([{ kind: 'recurring', id: row }]);
    expect(r.of('Bea')).toMatchObject({ weekly: 'sort', sessions: [{ kind: 'draft', id: d }] });
    expect((await weekly({}, 'accountant')).of('Bea').weekly).toBe('free');
  });

  it('what lasts has no weekly answer: hours, or not offering the service', async () => {
    await run(`UPDATE staff_availability SET end_time = '10:30' WHERE staff_id = $1 AND weekday = 2`, [id.Dov]);
    try {
      const r = await weekly();
      expect(r.of('Dov')).toMatchObject({ weekly: null, group: 'almost' });
      expect(r.names.at(-1)).toBe('Dov');
    } finally {
      await run(`UPDATE staff_availability SET end_time = '17:00' WHERE staff_id = $1 AND weekday = 2`, [id.Dov]);
    }
  });
});

describe('who could cover the session a busy therapist has', () => {
  it('everybody else, best first, with a straight swap when the form’s session moves away', async () => {
    const theirs = await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    const mine = await entry('Bea', 'Kim', `${TUE}T10:00:00`);
    await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id.Cal, TUE]);
    const r = await cover({ kind: 'booked', id: theirs });
    expect(r.session).toMatchObject({ clientName: 'Lee', staffName: 'Ann', start: '10:00', end: '11:00', date: TUE });
    expect(r.candidates[0]).toMatchObject({ name: 'Dov', group: 'fits' });
    expect(r.candidates.slice(1).map((c) => [c.name, c.group]).sort()).toEqual([['Bea', 'almost'], ['Cal', 'almost']]);
    // Kim's session moves to Ann, so Bea is free for Lee's.
    expect((await cover({ kind: 'booked', id: theirs, ignore: { entryId: mine } })).of('Bea')).toMatchObject({ group: 'fits', sessions: [] });
    const { rows } = await run(`SELECT entity_id, metadata FROM audit_log WHERE action = 'slot_finder.cover_viewed' ORDER BY id LIMIT 1`);
    expect(rows[0]).toEqual({ entity_id: id.Lee, metadata: { days: 1, fits: 1, almost: 2, clients: 1 } });
  });

  it('counts a dyad: somebody who could have both clients', async () => {
    await run(`UPDATE clients SET dyad = 'yes'`);
    const theirs = await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    await entry('Bea', 'Max', `${TUE}T10:00:00`);
    expect((await cover({ kind: 'booked', id: theirs })).of('Bea')).toMatchObject({ group: 'almost', dyadWith: { clientName: 'Max' } });
  });

  it('works for a draft and for a recurring session, week by week', async () => {
    const d = await draft('Lee', 'Ann');
    expect(await cover({ kind: 'draft', id: d })).toMatchObject({ session: { weekStart: MON, staffName: 'Ann' }, cantCount: 0 });
    const row = await standing('Max', 'Dov');
    await entry('Bea', 'Lee', `${NEXT}T10:00:00`);
    const r = await cover({ kind: 'recurring', id: row, dates: [TUE, NEXT] });
    expect(r.dates).toEqual([TUE, NEXT]);
    expect(r.of('Cal')).toMatchObject({ group: 'fits', fitsDays: 2 });
    expect(r.of('Bea')).toMatchObject({ group: 'almost', fitsDays: 1 });
  });

  it('is gone when the session is, and says when the family keeps their therapist', async () => {
    expect((await send('/api/therapist-picker/cover', { kind: 'booked', id: id.Kim, dates: [TUE] })).statusCode).toBe(404);
    const theirs = await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    await run(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = $1`, [theirs]);
    expect((await send('/api/therapist-picker/cover', { kind: 'booked', id: theirs, dates: [TUE] })).statusCode).toBe(404);
  });
});

describe('the assistant', () => {
  it('can ask who can take a session, and gets the same order and reasons', async () => {
    await createUser(t.db, { email: 'helper@example.test', name: 'Helper', role: 'assistant', password: pw }, { userId: null, via: 'cli' });
    const { key } = await createApiKey(t.db, { email: 'helper@example.test', name: 'Helper' });
    const ask = async (args: object) => {
      const res = await t.app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${key}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'find_therapists', arguments: args } } });
      const { result } = res.json();
      expect(result.isError, res.body).toBeFalsy();
      return JSON.parse(result.content[0].text) as { therapists: { name: string }[]; serviceNotChecked?: true };
    };
    await run(`UPDATE clients SET dyad = 'yes' WHERE id = ANY($1::uuid[])`, [[id.Kim, id.Lee]]);
    const theirs = await entry('Ann', 'Lee', `${TUE}T10:00:00`);
    const slot = { dates: [TUE], start: '10:00', end: '11:00', clientId: id.Kim, location: 'Main' };
    const r = await ask({ ...slot, serviceId: id.aba });
    expect(r.therapists.map((x) => x.name)).toEqual((await pick()).names);
    expect(r.therapists.find((x) => x.name === 'Ann')).toMatchObject({ group: 'almost', dyadWith: 'Lee', problems: [{ kind: 'booked' }], sessionsThen: [{ sessionId: theirs, client: 'Lee', start: '10:00', end: '11:00' }] });
    expect((await ask({ ...slot, sessionId: theirs })).therapists.find((x) => x.name === 'Ann')).toMatchObject({ group: 'fits' });
    expect(await ask(slot)).toMatchObject({ serviceNotChecked: true });
    // A new client's weekly slot: whose sessions are weekly, and whose are one-offs.
    const row = await standing('Max', 'Bea');
    const weekly = await ask({ ...slot, serviceId: id.aba, dates: [TUE, NEXT], weekly: true });
    expect(weekly).toMatchObject({ bookedSessionsCheckedUntil: '2027-07-27' });
    expect(weekly.therapists.find((x) => x.name === 'Ann')).toMatchObject({ everyWeek: 'sort', sessionsThen: [{ sessionId: theirs }] });
    expect(weekly.therapists.find((x) => x.name === 'Bea')).toMatchObject({ everyWeek: 'busy', sessionsThen: [{ recurring: true, client: 'Max' }] });
    expect(row).toBeTruthy();
  });
});
