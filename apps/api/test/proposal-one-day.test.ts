import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ClientProposalResponse, ScheduleProposal, TherapistPickResult } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/**
 * Recommend schedule with a therapist who is free every week except one day, only when nobody is free
 * every week; and what the proposal says about that day. Mia can come Mondays, 4 to 5 PM.
 */
const WS = 'ws-one-day';
const pw = 'password-1234';
const WEEK = '2027-02-01'; // a Monday; clinic time is UTC-5
const SECOND = '2027-02-08';
const THIRD = '2027-02-15';
const LATER = '2027-03-08'; // week 6: after the 4 weeks checked

let t: TestCtx;
let h: Record<string, string>;
let proposalId: string;
const id: Record<string, string> = {};
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const run = (sql: string, params: unknown[] = []) => t.db.query(sql, params);
const send = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => t.app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const proposalOf = (res: { statusCode: number; body: string; json: () => unknown }): ScheduleProposal => {
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.json() as ClientProposalResponse).proposal!;
};
const recommend = async () => proposalOf(await send('POST', `/api/proposals/${proposalId}/recommend`));
const view = async () => proposalOf(await send('GET', `/api/clients/${id.Mia}/proposal`));
const entry = (staff: string, client: string, day: string) =>
  one(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash, location)
     VALUES ($1, gen_random_uuid()::text, $2, $3, 'OT - Clinic', $4::timestamptz, $4::timestamptz + interval '1 hour', '{}', 'h', 'Main') RETURNING id`,
    [WS, `p-${client}`, `u-${staff}`, `${day}T16:00:00-05:00`],
  );
const standing = (client: string, staff: string, from = '2027-01-04') =>
  one(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) VALUES ($1, $2, $3, 1, '16:00', 60, 'Main', $4) RETURNING id`, [id[client], id.ot, id[staff], from]);
const off = (staff: string, day: string) => run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id[staff], day]);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  await createUser(t.db, { email: 'plans@example.test', name: 'Plans', role: 'scheduler', password: pw }, { userId: null, via: 'cli' });
  h = await signIn(t, 'plans@example.test', pw);
  await run(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  for (const c of ['Mia', 'Lee', 'Max']) {
    id[c] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, `p-${c}`, c]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[c], id.ot]);
  }
  await run(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, 60, '2027-01-01')`, [id.Mia, id.ot]);
  await run(`INSERT INTO client_availability (client_id, weekday, start_time, end_time, setting) VALUES ($1, 1, '16:00', '17:00', 'clinic')`, [id.Mia]);
  for (const s of ['Ann', 'Ben']) {
    id[s] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${s}`, s]);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[s], id.ot]);
    const schedule = await one(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [id[s]]);
    await run(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, 1, '09:00', '18:00')`, [id[s], schedule]);
  }
  // The family's own choice, so only something in the way puts Ben first.
  await run(`INSERT INTO client_service_staff (client_id, service_id, staff_id) VALUES ($1, $2, $3)`, [id.Mia, id.ot, id.Ann]);
  proposalId = proposalOf(await send('POST', `/api/clients/${id.Mia}/proposal`, { weekOf: WEEK })).id;
});
afterEach(async () => {
  await run(`DELETE FROM standing_sessions`);
  await run(`DELETE FROM clockify_time_entries`);
  await run(`DELETE FROM staff_time_off`);
  await run(`DELETE FROM clinic_holidays`);
});
afterAll(async () => t?.close());

describe('Recommend schedule: one single day in the way', () => {
  it('takes who is free every week first, even over a preferred therapist with one day to sort out', async () => {
    await entry('Ann', 'Lee', SECOND);
    const p = await recommend();
    expect(p.sessions).toMatchObject([{ staffName: 'Ben', weekly: 'free', inTheWay: [], sortDays: [] }]);
  });

  it('nobody free every week: the one with a single one-off, and the proposal says which', async () => {
    const lee = await entry('Ann', 'Lee', SECOND);
    await standing('Max', 'Ben');
    const p = await recommend();
    expect(p.sessions).toMatchObject([{ staffName: 'Ann', start: '16:00', weekly: 'sort', sortDays: [SECOND], inTheWay: [{ kind: 'booked', id: lee, clientName: 'Lee', date: SECOND, start: '16:00' }] }]);
    expect(p.goals).toMatchObject([{ met: true, note: null }]);
    const { rows } = await run(`SELECT metadata FROM audit_log WHERE action = 'proposal.recommended' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]).toEqual({ metadata: { version: 1, sessions: 1, goals: 1, goalsMet: 1, toSort: 1 } });
    // Reading it names another client: counted, never named.
    await view();
    const { rows: seen } = await run(`SELECT metadata FROM audit_log WHERE action = 'proposal.viewed' ORDER BY id DESC LIMIT 1`);
    expect(seen[0]).toEqual({ metadata: { version: 1, sessions: 1, clients: 1 } });
  });

  it('a day off counts as one day too; two single days don’t', async () => {
    await standing('Max', 'Ben');
    await off('Ann', SECOND);
    expect((await recommend()).sessions).toMatchObject([{ staffName: 'Ann', weekly: 'sort', sortDays: [SECOND], inTheWay: [], problems: [{ kind: 'time_off' }] }]);
    await entry('Ann', 'Lee', THIRD);
    const p = await recommend();
    expect(p.sessions).toEqual([]);
    expect(p.goals).toMatchObject([{ met: false, note: 'No therapist who offers this service is free in the times they can come.' }]);
  });

  it('sees sessions booked after the weeks checked, one-off and weekly', async () => {
    await entry('Ann', 'Lee', LATER);
    expect((await recommend()).sessions).toMatchObject([{ staffName: 'Ben', weekly: 'free' }]);
    await standing('Max', 'Ben', LATER);
    expect((await recommend()).sessions).toMatchObject([{ staffName: 'Ann', weekly: 'sort', problems: [], sortDays: [LATER] }]);
  });

  it('never someone with another client every week, also when it’s booked ahead', async () => {
    await standing('Max', 'Ben');
    await standing('Lee', 'Ann');
    await entry('Ann', 'Lee', SECOND);
    expect((await recommend()).sessions).toEqual([]);
  });

  it('a day the clinic is closed needs no sorting out', async () => {
    await standing('Max', 'Ben');
    await entry('Ann', 'Lee', SECOND);
    await run(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [SECOND]);
    expect((await recommend()).sessions).toMatchObject([{ staffName: 'Ann', weekly: 'free', sortDays: [] }]);
  });
});

describe('the day to sort out on a proposal', () => {
  it('goes once somebody else has that session', async () => {
    await standing('Max', 'Ben');
    const lee = await entry('Ann', 'Lee', SECOND);
    expect((await recommend()).sessions).toMatchObject([{ staffName: 'Ann', weekly: 'sort' }]);
    await run(`UPDATE clockify_time_entries SET clockify_user_id = 'u-Ben' WHERE id = $1`, [lee]);
    expect((await view()).sessions).toMatchObject([{ staffName: 'Ann', weekly: 'free', inTheWay: [], sortDays: [] }]);
  });

  it('when accepting: only from the start date', async () => {
    await standing('Max', 'Ben');
    await entry('Ann', 'Lee', WEEK);
    expect((await recommend()).sessions).toMatchObject([{ staffName: 'Ann', weekly: 'sort', sortDays: [WEEK] }]);
    proposalOf(await send('POST', `/api/proposals/${proposalId}/propose`));
    const check = async (startDate: string) => proposalOf(await send('POST', `/api/proposals/${proposalId}/accept-check`, { startDate })).sessions;
    expect(await check(WEEK)).toMatchObject([{ weekly: 'sort', sortDays: [WEEK] }]);
    // From the Tuesday, that Monday is over.
    expect(await check('2027-02-02')).toMatchObject([{ weekly: 'free', problems: [], sortDays: [] }]);
  });
});

describe('the recurring session form', () => {
  it('a weekly session with a last day: what comes after isn’t in its way', async () => {
    await entry('Ann', 'Lee', LATER);
    const who = async (until: string | null) => {
      const res = await send('POST', '/api/therapist-picker', { dates: [WEEK, SECOND], start: '16:00', end: '17:00', clientId: id.Mia, serviceId: id.ot, weekly: true, until });
      const r = res.json<TherapistPickResult>();
      return { until: r.bookedUntil, ann: r.candidates.find((c) => c.name === 'Ann')!.weekly };
    };
    expect((await who(null)).ann).toBe('sort');
    expect(await who('2027-03-01')).toEqual({ until: '2027-03-01', ann: 'free' });
  });

  it('with one week checked, one session is a single day, not every week', async () => {
    await entry('Ann', 'Lee', WEEK);
    await standing('Max', 'Ben');
    const res = await send('POST', '/api/therapist-picker', { dates: [WEEK], start: '16:00', end: '17:00', clientId: id.Mia, serviceId: id.ot, weekly: true });
    const r = res.json<TherapistPickResult>();
    expect(Object.fromEntries(r.candidates.map((c) => [c.name, c.weekly]))).toEqual({ Ann: 'sort', Ben: 'busy' });
  });
});
