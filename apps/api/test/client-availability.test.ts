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

  it('refuses the same time twice, but not one that differs', async () => {
    const same = { weekday: 1, start: '09:00', end: '12:00', setting: 'clinic', location: 'main clinic' };
    const url = `/api/clients/${client}/availability`;
    const twice = await req('POST', url, h.scheduler!, same);
    expect(twice.statusCode).toBe(409);
    expect(twice.json().error.code).toBe('already_listed');
    // Saving one unchanged is fine; changing another into it isn't.
    expect((await req('PUT', `${url}/${mon}`, h.scheduler!, { ...same, location: 'Main Clinic' })).statusCode).toBe(200);
    const res = await req('POST', url, h.scheduler!, { ...same, startsOn: '2027-06-01' });
    expect(res.statusCode).toBe(201);
    const dated = (res.json() as AgreedSchedule).availability.find((x) => x.startsOn === '2027-06-01')!.id;
    expect((await req('PUT', `${url}/${dated}`, h.scheduler!, same)).statusCode).toBe(409);
    expect((await req('DELETE', `${url}/${dated}`, h.scheduler!)).statusCode).toBe(200);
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

describe('therapists per service', () => {
  const put = (headers: Record<string, string>, rows: unknown[]) => req('PUT', `/api/clients/${client}/service-staff`, headers, { rows });
  let cy: string;
  let speech: string;

  beforeAll(async () => {
    // Ann offers OT; Cy offers nothing; Speech is a service the client doesn't take.
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2), ($3, $2)`, [ann, service, bob]);
    cy = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-cy', 'Cy', now()) RETURNING id`, [WS])).rows[0]!.id;
    speech = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Speech - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [cy, speech]);
  });

  it('needs schedule.plan, and only real choices', async () => {
    expect((await put(h.staff!, [])).statusCode).toBe(403);
    const row = { serviceId: service, staffId: ann, keep: false, note: null };
    // Not a service the client takes, not offered by that therapist, the same pair twice.
    expect((await put(h.scheduler!, [{ ...row, serviceId: speech, staffId: cy }])).json().error.code).toBe('service_not_taken');
    expect((await put(h.scheduler!, [{ ...row, staffId: cy }])).json().error.code).toBe('bad_choice');
    expect((await put(h.scheduler!, [row, row])).statusCode).toBe(400);
    expect((await put(h.scheduler!, [{ ...row, keep: 'yes' }])).statusCode).toBe(400);
  });

  it('saves the whole set, preferred and kept, and audits without a note', async () => {
    let res = await put(h.scheduler!, [
      { serviceId: service, staffId: ann, keep: true, note: 'Family asked for her' },
      { serviceId: service, staffId: bob, keep: false, note: null },
    ]);
    expect(res.statusCode).toBe(200);
    expect((res.json() as AgreedSchedule).serviceStaff).toMatchObject([
      { serviceId: service, staffId: ann, keep: true, note: 'Family asked for her' },
      { serviceId: service, staffId: bob, keep: false, note: null },
    ]);
    expect(await lastAudit('client.service_staff_updated')).toEqual({ added: 2, removed: 0, changed: 0, kept: 1 });
    const detail = (await req('GET', `/api/clients/${client}`, h.scheduler!)).json();
    expect(detail.flags).toMatchObject({ keepTherapist: true, keptStaff: [{ id: ann, name: 'Ann' }] });

    // Changing the keep switch and dropping Bob.
    res = await put(h.scheduler!, [{ serviceId: service, staffId: ann, keep: false, note: null }]);
    expect((res.json() as AgreedSchedule).serviceStaff).toMatchObject([{ serviceId: service, staffId: ann, keep: false, note: null, startsOn: null, endsOn: null }]);
    expect(await lastAudit('client.service_staff_updated')).toEqual({ added: 0, removed: 1, changed: 1, kept: 0 });
    expect((await req('GET', `/api/clients/${client}`, h.scheduler!)).json().flags).toMatchObject({ keepTherapist: false, keptStaff: [] });
  });

  it('refuses someone on the avoid list, but lets an existing one stay', async () => {
    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [bob, client]);
    const res = await put(h.scheduler!, [
      { serviceId: service, staffId: ann, keep: false, note: null },
      { serviceId: service, staffId: bob, keep: false, note: null },
    ]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('client_excluded');
    expect((await put(h.scheduler!, [])).statusCode).toBe(200);
  });

  it('lets someone listed stay after they stop offering it, and forgets a removed service', async () => {
    const row = { serviceId: service, staffId: ann, keep: true, note: null };
    expect((await put(h.scheduler!, [row])).statusCode).toBe(200);
    await t.db.query(`UPDATE staff_services SET deleted_at = now() WHERE staff_id = $1`, [ann]);
    expect((await put(h.scheduler!, [{ ...row, note: 'Still the one' }])).statusCode).toBe(200);
    await t.db.query(`UPDATE staff_services SET deleted_at = NULL WHERE staff_id = $1`, [ann]);

    // Without the service, nobody is kept for it any more.
    await t.db.query(`UPDATE client_services SET deleted_at = now() WHERE client_id = $1`, [client]);
    expect((await req('GET', `/api/clients/${client}`, h.scheduler!)).json().flags).toMatchObject({ keepTherapist: false, keptStaff: [] });
    expect(((await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule).serviceStaff).toEqual([]);
    await t.db.query(`UPDATE client_services SET deleted_at = NULL WHERE client_id = $1`, [client]);
    expect((await put(h.scheduler!, [])).statusCode).toBe(200);
  });

  it('lists who offers each service, even one the client doesn’t take yet', async () => {
    const s = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
    expect(s.staff.find((x) => x.id === ann)!.serviceIds).toEqual([service]);
    expect(s.staff.find((x) => x.id === cy)!.serviceIds).toEqual([speech]);
  });
});
