import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, DraftWeek } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-availability';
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
let bob: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;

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
  const st = async (u: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!.id;
  ann = await st('u-ann', 'Ann');
  bob = await st('u-bob', 'Bob');
  // Standing: Monday 10:00 and Wednesday 16:00, from the week of Mar 1.
  for (const [weekday, start] of [
    [1, '10:00'],
    [3, '16:00'],
  ] as const) {
    const res = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: service,
      staffId: ann,
      weekday,
      start,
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

describe('when the client can come', () => {
  let mon: string;

  it('needs schedule.plan, and validates the times and dates', async () => {
    const body = { weekday: 1, start: '09:00', end: '12:00' };
    expect((await req('POST', `/api/clients/${client}/availability`, h.staff!, body)).statusCode).toBe(403);
    for (const bad of [
      { ...body, end: '08:00' },
      { ...body, start: '09:10' },
      { ...body, weekday: 8 },
      { ...body, setting: 'moon' },
      { ...body, startsOn: '2027-06-01', endsOn: '2027-05-01' },
    ]) {
      expect((await req('POST', `/api/clients/${client}/availability`, h.scheduler!, bad)).statusCode).toBe(400);
    }
    expect((await req('POST', `/api/clients/00000000-0000-4000-8000-000000000000/availability`, h.scheduler!, body)).statusCode).toBe(404);
  });

  it('adds windows, listed on the agreed schedule, audited with ids only', async () => {
    let res = await req('POST', `/api/clients/${client}/availability`, h.scheduler!, { weekday: 1, start: '09:00', end: '12:00', setting: 'clinic', location: 'Main Clinic' });
    expect(res.statusCode).toBe(201);
    let s = res.json() as AgreedSchedule;
    mon = s.availability[0]!.id;
    expect(await lastAudit('client.availability_updated')).toEqual({ change: 'created', availabilityId: mon });
    res = await req('POST', `/api/clients/${client}/availability`, h.scheduler!, { weekday: 3, start: '15:00', end: '24:00', startsOn: W });
    s = res.json() as AgreedSchedule;
    expect(s.availability).toEqual([
      { id: mon, weekday: 1, start: '09:00', end: '12:00', setting: 'clinic', location: 'Main Clinic', startsOn: null, endsOn: null },
      { id: expect.any(String), weekday: 3, start: '15:00', end: '24:00', setting: null, location: null, startsOn: W, endsOn: null },
    ]);
  });

  it('warns on standing and draft sessions outside it', async () => {
    let s = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
    expect(s.standing.every((x) => !x.warnings.some((w) => w.kind === 'outside_availability'))).toBe(true);
    // Move Monday's window to the afternoon: the 10:00 standing session is now outside it.
    const res = await req('PUT', `/api/clients/${client}/availability/${mon}`, h.scheduler!, { weekday: 1, start: '13:00', end: '17:00', setting: 'clinic', location: 'Main Clinic' });
    expect(res.statusCode).toBe(200);
    expect(await lastAudit('client.availability_updated')).toEqual({ change: 'updated', availabilityId: mon });
    s = res.json() as AgreedSchedule;
    expect(s.standing.find((x) => x.weekday === 1)!.warnings).toContainEqual({ kind: 'outside_availability' });
    expect(s.standing.find((x) => x.weekday === 3)!.warnings).not.toContainEqual({ kind: 'outside_availability' });

    const week = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'standing' });
    expect(week.statusCode).toBe(201);
    const d = week.json() as DraftWeek;
    expect(d.sessions.find((x) => x.start === '10:00')!.warnings).toContainEqual({ kind: 'outside_availability' });
    expect(d.sessions.find((x) => x.start === '16:00')!.warnings).not.toContainEqual({ kind: 'outside_availability' });
  });

  it('tells the booking form (yes or no only)', async () => {
    const res = await req('POST', '/api/staff-availability/check-many', h.scheduler!, {
      staffId: ann,
      projectId: 'p1',
      sessions: [
        { start: '2027-03-01T15:00:00Z', end: '2027-03-01T16:00:00Z' }, // Mon 10:00: outside
        { start: '2027-03-01T19:00:00Z', end: '2027-03-01T20:00:00Z' }, // Mon 14:00: inside
        { start: '2027-03-02T19:00:00Z', end: '2027-03-02T20:00:00Z' }, // Tue: no window that day
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().results.map((r: { outsideAvailability: boolean }) => r.outsideAvailability)).toEqual([true, false, true]);
    const none = await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId: ann, sessions: [{ start: '2027-03-01T15:00:00Z', end: '2027-03-01T16:00:00Z' }] });
    expect(none.json().results[0].outsideAvailability).toBe(false);
  });

  it('removes a window', async () => {
    const res = await req('DELETE', `/api/clients/${client}/availability/${mon}`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    expect((res.json() as AgreedSchedule).availability.map((w) => w.weekday)).toEqual([3]);
    expect(await lastAudit('client.availability_updated')).toEqual({ change: 'deleted', availabilityId: mon });
    expect((await req('DELETE', `/api/clients/${client}/availability/${mon}`, h.scheduler!)).statusCode).toBe(404);
  });
});

describe('preferred therapists', () => {
  it('adds and removes one; not someone on the avoid list, not twice', async () => {
    expect((await req('POST', `/api/clients/${client}/preferred-staff`, h.staff!, { staffId: ann })).statusCode).toBe(403);
    let res = await req('POST', `/api/clients/${client}/preferred-staff`, h.scheduler!, { staffId: ann, note: 'Family asked for her' });
    expect(res.statusCode).toBe(201);
    expect((res.json() as AgreedSchedule).preferred).toEqual([{ staffId: ann, note: 'Family asked for her' }]);
    expect(await lastAudit('client.preferred_staff_added')).toEqual({ staffId: ann, note: true });
    expect((await req('POST', `/api/clients/${client}/preferred-staff`, h.scheduler!, { staffId: ann })).statusCode).toBe(409);

    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [bob, client]);
    res = await req('POST', `/api/clients/${client}/preferred-staff`, h.scheduler!, { staffId: bob });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('client_excluded');

    res = await req('DELETE', `/api/clients/${client}/preferred-staff/${ann}`, h.scheduler!);
    expect((res.json() as AgreedSchedule).preferred).toEqual([]);
    expect(await lastAudit('client.preferred_staff_removed')).toEqual({ staffId: ann });
  });
});
