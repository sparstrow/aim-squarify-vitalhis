import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goalProgress, standingMinutesInWeek, type StandingSession } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { nextWeekday } from '../src/lib/agreed-schedule.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-standing';
const pw = 'password-1234';
const SCHEDULER = {
  email: 'sched@example.test',
  name: 'Sched',
  role: 'scheduler' as const,
  password: pw,
};
const ACCOUNTANT = {
  email: 'acct@example.test',
  name: 'Acct',
  role: 'accountant' as const,
  password: pw,
};
const STAFF = {
  email: 'staff@example.test',
  name: 'Staff',
  role: 'staff' as const,
  password: pw,
};

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let other: string;
let ot: string;
let speech: string;
let ann: string;
let bob: string;
let gone: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({
    method,
    url,
    headers,
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
// 2027-01-04 is a Monday; the checks run on the first date from then.
const row = (over: Record<string, unknown> = {}) => ({
  serviceId: ot,
  staffId: ann,
  weekday: 1,
  start: '09:00',
  minutes: 120,
  location: 'Brampton',
  room: null,
  startsOn: '2027-01-04',
  endsOn: null,
  ...over,
});
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const add = async (c: string, body: Record<string, unknown>) => {
  const res = await req('POST', `/api/clients/${c}/standing-sessions`, h.scheduler!, body);
  expect(res.statusCode).toBe(201);
  return res.json().standing as StandingSession[];
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, ACCOUNTANT, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const svc = async (name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  ot = await svc('OT - Clinic');
  speech = await svc('Speech Therapy');
  const cl = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!
      .id;
  client = await cl('p1', 'Client One');
  other = await cl('p2', 'Client Two');
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, ot]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [other, ot]);
  const st = async (u: string, name: string, active = true) =>
    (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, $2, $3, now(), $4) RETURNING id`,
        [WS, u, name, active],
      )
    ).rows[0]!.id;
  ann = await st('u-ann', 'Ann');
  bob = await st('u-bob', 'Bob');
  gone = await st('u-gone', 'Gone', false);
  // Ann works Mondays 9–5 at Brampton.
  const sched = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [ann])).rows[0]!.id;
  await t.db.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time) VALUES ($1, $2, 'Brampton', 1, '09:00', '17:00')`,
    [ann, sched],
  );
});
afterAll(async () => t?.close());

describe('standing weekly sessions', () => {
  it('is for schedule.plan only', async () => {
    for (const r of ['accountant', 'staff']) {
      expect((await req('POST', `/api/clients/${client}/standing-sessions`, h[r]!, row())).statusCode).toBe(403);
    }
  });

  it('lists active therapists of the client’s workspace with the agreed schedule', async () => {
    const res = await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    expect(res.json().staff.map((s: { name: string }) => s.name)).toEqual(['Ann', 'Bob']);
    expect(res.json().projectId).toBe('p1');
  });

  it('adds one, checked on its next date with no warnings inside the therapist’s hours, and audits ids only', async () => {
    const list = await add(client, row());
    expect(list).toEqual([
      expect.objectContaining({
        serviceName: 'OT - Clinic',
        staffName: 'Ann',
        weekday: 1,
        start: '09:00',
        minutes: 120,
        location: 'Brampton',
        checkedOn: '2027-01-04',
        warnings: [],
      }),
    ]);
    const a = await lastAudit('client.standing_session_created');
    expect(a).toMatchObject({
      entity_id: client,
      metadata: { standingSessionId: list[0]!.id, serviceId: ot, staffId: ann },
    });
    expect(JSON.stringify(a.metadata)).not.toContain('Brampton');
    const view = await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!);
    expect(view.json().standing).toHaveLength(1);
    expect(await lastAudit('client.goals_viewed')).toMatchObject({
      metadata: { standingSessions: 1 },
    });
  });

  it('warns outside hours, at another location, with no hours, and on a clash; never blocks', async () => {
    let list = await add(client, row({ weekday: 1, start: '18:00', minutes: 60 }));
    expect(list.find((s) => s.start === '18:00')!.warnings).toEqual([{ kind: 'outside_hours', hours: [{ start: '09:00', end: '17:00' }] }]);

    list = await add(client, row({ weekday: 1, start: '13:00', minutes: 60, location: 'Mississauga' }));
    expect(list.find((s) => s.start === '13:00')!.warnings).toEqual([{ kind: 'wrong_location', locations: ['Brampton'] }]);

    list = await add(client, row({ staffId: bob, weekday: 3, start: '10:00', minutes: 60 }));
    expect(list.find((s) => s.staffId === bob)!.warnings).toEqual([{ kind: 'no_hours' }]);

    // Another client with Ann at the same Monday 9:00: both rows see the clash.
    const theirs = await add(other, row({ start: '10:00', minutes: 60 }));
    expect(theirs[0]!.warnings).toEqual([{ kind: 'therapist_clash', count: 1 }]);
    const mine = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json().standing as StandingSession[];
    expect(mine.find((s) => s.start === '09:00')!.warnings).toEqual([{ kind: 'therapist_clash', count: 1 }]);

    // The other client stopped: theirs is only a record, so neither row has a clash.
    const nine = async (of: string, start: string) => ((await req('GET', `/api/clients/${of}/agreed-schedule`, h.scheduler!)).json().standing as StandingSession[]).find((s) => s.start === start)!.warnings;
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE id = $1`, [other]);
    expect([await nine(client, '09:00'), await nine(other, '10:00')]).toEqual([[], []]);
    await t.db.query(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [other]);
    expect(await nine(client, '09:00')).toEqual([{ kind: 'therapist_clash', count: 1 }]);
  });

  it('warns about booking status and a last day inside the dates', async () => {
    await t.db.query(`UPDATE staff SET booking_status = 'no_new_clients', last_day = '2027-03-01' WHERE id = $1`, [ann]);
    await t.db.query(`UPDATE staff SET booking_status = 'not_bookable' WHERE id = $1`, [bob]);
    const list = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json().standing as StandingSession[];
    const nine = list.find((s) => s.start === '09:00')!;
    expect(nine.warnings).toEqual(expect.arrayContaining([{ kind: 'last_day', date: '2027-03-01' }, { kind: 'new_client' }]));
    expect(list.find((s) => s.staffId === bob)!.warnings).toEqual([{ kind: 'no_hours' }, { kind: 'not_bookable' }]);
    await t.db.query(`UPDATE staff SET booking_status = 'open', last_day = NULL WHERE id = ANY($1::uuid[])`, [[ann, bob]]);
  });

  it('warns when a standing session starts before the client’s start date, and gives the date to the form', async () => {
    await t.db.query(`UPDATE clients SET start_date = '2027-02-01' WHERE id = $1`, [client]);
    const res = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json();
    expect(res.clientStartDate).toBe('2027-02-01');
    for (const s of res.standing as StandingSession[]) expect(s.warnings).toContainEqual({ kind: 'before_client_start', date: '2027-02-01' });
    await t.db.query(`UPDATE clients SET start_date = '2027-01-04' WHERE id = $1`, [client]);
    const same = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json();
    for (const s of same.standing as StandingSession[]) expect(s.warnings.some((w) => w.kind === 'before_client_start')).toBe(false);
    await t.db.query(`UPDATE clients SET start_date = NULL WHERE id = $1`, [client]);
    expect((await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json().clientStartDate).toBeNull();
  });

  it('refuses a service not taken, an inactive or unknown therapist, a room without a location, and a session past midnight', async () => {
    const post = (body: Record<string, unknown>) => req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, body);
    expect((await post(row({ serviceId: speech }))).statusCode).toBe(400);
    expect((await post(row({ staffId: gone }))).statusCode).toBe(400);
    expect((await post(row({ staffId: '00000000-0000-4000-8000-000000000000' }))).statusCode).toBe(400);
    expect((await post(row({ location: null, room: 'Room 1' }))).statusCode).toBe(400);
    expect((await post(row({ start: '23:30', minutes: 60 }))).statusCode).toBe(400);
    for (const minutes of [0, 47, 725]) expect((await post(row({ minutes }))).statusCode).toBe(400);
    expect((await post(row({ start: '09:07' }))).statusCode).toBe(400);
  });

  it('edits (auditing the changed fields only) and removes (soft delete)', async () => {
    const list = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json().standing as StandingSession[];
    const target = list.find((s) => s.start === '18:00')!;
    const res = await req(
      'PUT',
      `/api/clients/${client}/standing-sessions/${target.id}`,
      h.scheduler!,
      row({ start: '15:00', minutes: 60, endsOn: '2027-06-30' }),
    );
    expect(res.statusCode).toBe(200);
    expect((res.json().standing as StandingSession[]).find((s) => s.id === target.id)).toMatchObject({ start: '15:00', endsOn: '2027-06-30', warnings: [] });
    expect(await lastAudit('client.standing_session_updated')).toMatchObject({
      metadata: { standingSessionId: target.id, changed: ['start', 'endsOn'] },
    });

    // Not this client's row.
    expect((await req('PUT', `/api/clients/${other}/standing-sessions/${target.id}`, h.scheduler!, row())).statusCode).toBe(404);

    const del = await req('DELETE', `/api/clients/${client}/standing-sessions/${target.id}`, h.scheduler!);
    expect(del.statusCode).toBe(200);
    expect((del.json().standing as StandingSession[]).some((s) => s.id === target.id)).toBe(false);
    expect((await t.db.query(`SELECT deleted_at FROM standing_sessions WHERE id = $1`, [target.id])).rows[0].deleted_at).not.toBeNull();
    expect((await req('DELETE', `/api/clients/${client}/standing-sessions/${target.id}`, h.scheduler!)).statusCode).toBe(404);
  });

  it('an ended standing session is not checked', async () => {
    const list = await add(
      client,
      row({
        weekday: 2,
        start: '09:00',
        startsOn: '2020-01-06',
        endsOn: '2020-06-30',
      }),
    );
    expect(list.find((s) => s.weekday === 2)).toMatchObject({
      checkedOn: null,
      warnings: [],
    });
  });
});

describe('standing sessions against the goal', () => {
  it('three 2 h OT sessions tick a 6 h goal; two give 4 of 6 h', () => {
    const s = (id: string, over: Partial<StandingSession> = {}) => ({
      serviceId: 'ot',
      minutes: 120,
      startsOn: '2027-01-04',
      endsOn: null,
      id,
      ...over,
    });
    const goal = { unit: 'hours' as const, amount: 6, sessionMinutes: 120 };
    const three = [s('a'), s('b'), s('c'), s('d', { serviceId: 'speech' }), s('e', { endsOn: '2026-12-31' })];
    expect(goalProgress(goal, standingMinutesInWeek(three, { services: [{ id: 'ot', name: 'OT' }] }, '2027-01-04', '2027-01-10')).status).toBe('met');
    expect(goalProgress(goal, standingMinutesInWeek(three.slice(1), { services: [{ id: 'ot', name: 'OT' }] }, '2027-01-04', '2027-01-10'))).toMatchObject({ status: 'short', booked: 4 });
  });

  it('finds the next date on a weekday', () => {
    expect(nextWeekday('2027-01-04', 1)).toBe('2027-01-04');
    expect(nextWeekday('2027-01-05', 1)).toBe('2027-01-11');
    expect(nextWeekday('2027-01-04', 7)).toBe('2027-01-10');
  });
});
