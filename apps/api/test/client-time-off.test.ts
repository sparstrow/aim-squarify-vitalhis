import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, CalendarResponse, DraftWeek } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-away';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-03-01 is a Monday; clinic time is America/Toronto (UTC-5).
const W = '2027-03-01';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let service: string;
let ann: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;
const addOff = async (body: Record<string, unknown>) => {
  const res = await req('POST', `/api/clients/${client}/time-off`, h.scheduler!, body);
  expect(res.statusCode).toBe(201);
  return res.json() as AgreedSchedule;
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  service = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
  client = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One') RETURNING id`, [WS])).rows[0]!.id;
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, service]);
  ann = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS])).rows[0]!.id;
  // Standing: Monday 10:00 and Wednesday 10:00, from the week of Mar 1.
  for (const weekday of [1, 3]) {
    const res = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: service,
      staffId: ann,
      weekday,
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
      startsOn: W,
      endsOn: null,
    });
    expect(res.statusCode).toBe(201);
  }
});
afterAll(async () => t?.close());

describe('client time off', () => {
  let wedOff: string;
  let monAfternoon: string;

  it('needs schedule.plan, and validates the dates and times', async () => {
    const body = { startsOn: '2027-03-03', endsOn: '2027-03-03', reason: 'vacation' };
    expect((await req('POST', `/api/clients/${client}/time-off`, h.staff!, body)).statusCode).toBe(403);
    for (const bad of [
      { ...body, endsOn: '2027-03-02' },
      { ...body, start: '13:00' },
      { ...body, endsOn: '2027-03-04', start: '13:00', end: '15:00' },
      { ...body, start: '15:00', end: '13:00' },
      { ...body, reason: 'surgery' },
      { ...body, note: 'x'.repeat(201) },
    ]) {
      expect((await req('POST', `/api/clients/${client}/time-off`, h.scheduler!, bad)).statusCode).toBe(400);
    }
    expect((await req('POST', `/api/clients/00000000-0000-0000-0000-000000000000/time-off`, h.scheduler!, body)).statusCode).toBe(404);
  });

  it('adds whole-day and part-day time off, audited with ids and counts only', async () => {
    let s = await addOff({ startsOn: '2027-03-03', endsOn: '2027-03-03', reason: 'vacation', note: 'Family trip' });
    wedOff = s.timeOff[0]!.id;
    expect(await lastAudit('client.time_off_created')).toEqual({ timeOffId: wedOff, days: 1, partDay: false });
    s = await addOff({ startsOn: W, endsOn: W, start: '13:00', end: '24:00', reason: 'school' });
    monAfternoon = s.timeOff.find((x) => x.start)!.id;
    expect(await lastAudit('client.time_off_created')).toEqual({ timeOffId: monAfternoon, days: 1, partDay: true });
    expect(s.timeOff).toEqual([
      { id: monAfternoon, startsOn: W, endsOn: W, start: '13:00', end: '24:00', reason: 'school', note: null },
      { id: wedOff, startsOn: '2027-03-03', endsOn: '2027-03-03', start: null, end: null, reason: 'vacation', note: 'Family trip' },
    ]);
    // Past time off isn't listed.
    s = await addOff({ startsOn: '2026-01-05', endsOn: '2026-01-06', reason: 'sick' });
    expect(s.timeOff).toHaveLength(2);
    expect((await t.db.query(`SELECT metadata FROM audit_log WHERE action LIKE 'client.time_off%'`)).rows.every((r) => !JSON.stringify(r.metadata).includes('Family'))).toBe(true);
  });

  it('warns on the standing session it hits (next date)', async () => {
    const res = await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!);
    const s = res.json() as AgreedSchedule;
    const wed = s.standing.find((x) => x.weekday === 3)!;
    const mon = s.standing.find((x) => x.weekday === 1)!;
    // Told in time: it will show as cancelled, so there's nothing to do.
    expect(wed.warnings).toContainEqual({ kind: 'client_away', reason: 'vacation', marked: true });
    // Monday 10:00 is before the afternoon off.
    expect(mon.warnings.some((w) => w.kind === 'client_away')).toBe(false);
    expect(await lastAudit('client.goals_viewed')).toMatchObject({ timeOff: 2 });
  });

  it('keeps standing sessions in time off in a new draft, as cancelled, and warns on draft sessions that fall in it', async () => {
    const created = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'standing' });
    expect(created.statusCode).toBe(201);
    const week = created.json() as DraftWeek;
    expect(week).toMatchObject({ away: 0, clientAway: 1 });
    expect(week.sessions.map((x) => x.date)).toEqual([W, '2027-03-03']);
    expect(week.sessions[1]!.warnings).toEqual([{ kind: 'client_away', reason: 'vacation', marked: true }]);
    expect(await lastAudit('schedule.week_created')).toMatchObject({ sessions: 2, away: 0, clientAway: 1 });

    const add = await req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, {
      clientId: client,
      serviceId: service,
      staffId: ann,
      date: W,
      start: '14:00',
      minutes: 60,
      location: null,
      room: null,
    });
    const d = add.json() as DraftWeek;
    expect(d.sessions.find((x) => x.start === '14:00')!.warnings).toContainEqual({ kind: 'client_away', reason: 'school' });
    expect(d.sessions.find((x) => x.start === '10:00')!.warnings.some((w) => w.kind === 'client_away')).toBe(false);
  });

  it('tells the booking form when the client is away (yes or no only)', async () => {
    const res = await req('POST', '/api/staff-availability/check-many', h.scheduler!, {
      staffId: ann,
      projectId: 'p1',
      sessions: [
        { start: '2027-03-03T15:00:00Z', end: '2027-03-03T16:00:00Z' },
        { start: '2027-03-01T15:00:00Z', end: '2027-03-01T16:00:00Z' },
        { start: '2027-03-01T19:00:00Z', end: '2027-03-01T20:00:00Z' },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().results.map((r: { clientAway: boolean }) => r.clientAway)).toEqual([true, false, true]);
    // No client given: nothing to check.
    const none = await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId: ann, sessions: [{ start: '2027-03-03T15:00:00Z', end: '2027-03-03T16:00:00Z' }] });
    expect(none.json().results[0].clientAway).toBe(false);
  });

  it('shows the calendar the away dates without the reason or note', async () => {
    const res = await req('POST', '/api/calendar/query', h.scheduler!, { from: '2027-03-01T05:00:00Z', to: '2027-03-08T05:00:00Z', view: 'clients' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as CalendarResponse;
    expect(body.clientAway).toEqual([
      { clientId: client, startsOn: W, endsOn: W, start: '13:00', end: '24:00' },
      { clientId: client, startsOn: '2027-03-03', endsOn: '2027-03-03', start: null, end: null },
    ]);
  });

  it('gives the calendar each client’s last day, and lists someone who left that week with no sessions', async () => {
    const week = { from: '2027-03-01T05:00:00Z', to: '2027-03-08T05:00:00Z', view: 'clients' };
    const listed = async () => ((await req('POST', '/api/calendar/query', h.scheduler!, week)).json() as CalendarResponse).clients;
    expect((await listed())[0]!.lastDay).toBeNull();
    // Once they're stopped service they're only listed for the range their last day is in.
    await t.db.query(`UPDATE clients SET care_status = 'discharged', last_day = '2027-03-03' WHERE id = $1`, [client]);
    expect((await listed()).map((c) => [c.id, c.lastDay])).toEqual([[client, '2027-03-03']]);
    await t.db.query(`UPDATE clients SET last_day = '2027-02-10' WHERE id = $1`, [client]);
    expect(await listed()).toEqual([]);
    await t.db.query(`UPDATE clients SET care_status = 'active', last_day = NULL WHERE id = $1`, [client]);
  });

  it('changes and removes time off', async () => {
    const put = await req('PUT', `/api/clients/${client}/time-off/${wedOff}`, h.scheduler!, { startsOn: '2027-03-03', endsOn: '2027-03-05', reason: 'sick', note: null });
    expect(put.statusCode).toBe(200);
    expect((put.json() as AgreedSchedule).timeOff.find((x) => x.id === wedOff)).toMatchObject({ endsOn: '2027-03-05', reason: 'sick', note: null });
    expect(await lastAudit('client.time_off_updated')).toEqual({ timeOffId: wedOff, changed: ['endsOn', 'reason', 'note'] });
    expect((await req('PUT', `/api/clients/${client}/time-off/${wedOff}`, h.staff!, { startsOn: '2027-03-03', endsOn: '2027-03-05', reason: 'sick' })).statusCode).toBe(403);

    const del = await req('DELETE', `/api/clients/${client}/time-off/${monAfternoon}`, h.scheduler!);
    expect(del.statusCode).toBe(200);
    expect((del.json() as AgreedSchedule).timeOff.map((x) => x.id)).toEqual([wedOff]);
    expect(await lastAudit('client.time_off_deleted')).toEqual({ timeOffId: monAfternoon });
    expect((await req('DELETE', `/api/clients/${client}/time-off/${monAfternoon}`, h.scheduler!)).statusCode).toBe(404);
    // Soft delete: the row stays for the audit trail.
    expect((await t.db.query(`SELECT deleted_at FROM client_time_off WHERE id = $1`, [monAfternoon])).rows[0].deleted_at).not.toBeNull();
  });
});
