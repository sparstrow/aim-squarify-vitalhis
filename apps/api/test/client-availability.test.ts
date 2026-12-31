import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, ClientAvailabilityPreview, DraftWeek, HoursOutside } from '@vitalhis/shared';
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

describe('a whole schedule at once', () => {
  let two: string;
  const put = (body: object, query = '', headers = h.scheduler!) => req('PUT', `/api/clients/${two}/availability/schedule${query}`, headers, body);
  const always = { startsOn: null, endsOn: null };
  const block = (weekday: number, start: string, end: string, setting: string | null = 'clinic', location: string | null = 'Main Clinic') => ({ weekday, start, end, setting, location });
  const rows = async () => (await t.db.query<{ id: string; weekday: number }>(`SELECT id, weekday FROM client_availability WHERE client_id = $1 AND deleted_at IS NULL ORDER BY weekday, start_time`, [two])).rows;
  const listed = async () => ((await req('GET', `/api/clients/${two}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule).availability.map(({ id: _, ...w }) => w);

  beforeAll(async () => {
    two = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p2', 'Client Two') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [two, service]);
    await t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 1, '10:00', 60, $4)`, [two, service, ann, W]);
    for (const [start, status] of [['10:00', null], ['14:00', null], ['10:00', 'Free Emergency Cancellation']] as const)
      await t.db.query(
        `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, session_status, raw, source_hash)
         VALUES ($1, gen_random_uuid()::text, 'p2', 'u-ann', 'OT - Clinic', ($2::date + $3::time) AT TIME ZONE $4, ($2::date + $3::time) AT TIME ZONE $4 + interval '1 hour', $5, '{}', 'h')`,
        [WS, W, start, t.config.timeZone, status],
      );
  });

  it('needs schedule.plan, and refuses bad times, dates and overlaps at one place', async () => {
    const ok = { replaces: null, ...always, windows: [block(1, '09:00', '12:00')] };
    expect((await put(ok, '', h.staff!)).statusCode).toBe(403);
    for (const bad of [
      { ...ok, windows: [block(1, '12:00', '09:00')] },
      { ...ok, windows: [block(1, '09:10', '12:00')] },
      { ...ok, windows: [block(1, '09:00', '12:00'), block(1, '11:00', '13:00', 'clinic', 'main clinic')] },
      { ...ok, startsOn: '2027-06-01', endsOn: '2027-05-01' },
    ])
      expect((await put(bad)).statusCode).toBe(400);
    expect((await put({ ...ok, replaces: always })).statusCode).toBe(404);
  });

  it('the preview lists the sessions left out by therapist, and saves nothing', async () => {
    const res = await put({ replaces: null, ...always, windows: [block(1, '13:00', '17:00')] }, '?preview=true');
    expect(res.statusCode).toBe(200);
    expect(res.json() as ClientAvailabilityPreview).toEqual({
      booked: 1,
      drafts: 0,
      standing: 1,
      sessions: [
        { kind: 'standing', date: W, start: '10:00', end: '11:00', staff: 'Ann', service: 'OT - Clinic', location: null },
        { kind: 'booked', date: W, start: '10:00', end: '11:00', staff: 'Ann', service: 'OT - Clinic', location: null },
      ],
    });
    expect(await rows()).toEqual([]);
    expect(await lastAudit('client.availability_previewed')).toEqual({ booked: 1, drafts: 0, standing: 1, listed: 2 });
    // Not checked by the clinic: nothing to ask about.
    await t.db.query(`UPDATE clinic_settings SET check_client_availability = false`);
    expect((await put({ replaces: null, ...always, windows: [block(1, '13:00', '17:00')] }, '?preview=true')).json()).toMatchObject({ booked: 0, standing: 0 });
    await t.db.query(`UPDATE clinic_settings SET check_client_availability = true`);
  });

  it('saves it, the same time at two places included, and flags what no longer fits', async () => {
    const res = await put({ replaces: null, ...always, windows: [block(1, '13:00', '17:00'), block(1, '13:00', '17:00', 'in_home', null), block(3, '15:00', '24:00')] });
    expect(res.statusCode).toBe(200);
    const saved = res.json() as AgreedSchedule & { outside: HoursOutside };
    expect(saved.outside).toEqual({ booked: 1, drafts: 0, standing: 1 });
    expect(saved.availability).toHaveLength(3);
    expect(saved.standing[0]!.warnings).toContainEqual({ kind: 'outside_availability' });
    expect(await lastAudit('client.availability_updated')).toEqual({ change: 'schedule', added: 3, removed: 0, kept: 0, datesChanged: false, outside: 2 });
  });

  it('keeps the times that stay, and moves them to new dates', async () => {
    const before = await rows();
    // The 2 PM one stops fitting; the 10 AM ones were already outside, so they aren't counted again.
    const res = await put({ replaces: always, ...always, windows: [block(3, '15:00', '24:00'), block(5, '09:00', '12:00')] });
    expect(res.json().outside).toEqual({ booked: 1, drafts: 0, standing: 0 });
    let now = await rows();
    expect(now.map((r) => r.weekday)).toEqual([3, 5]);
    expect(now[0]!.id).toBe(before.find((r) => r.weekday === 3)!.id);
    const term = { startsOn: W, endsOn: '2027-06-30' };
    expect((await put({ replaces: always, ...term, windows: [block(3, '15:00', '24:00'), block(5, '09:00', '12:00')] })).statusCode).toBe(200);
    expect((await rows()).map((r) => r.id)).toEqual(now.map((r) => r.id));
    expect((await listed()).every((w) => w.startsOn === W && w.endsOn === '2027-06-30')).toBe(true);
    now = await rows();

    // Another schedule leaves this one alone, and two can't share days.
    expect((await put({ replaces: null, startsOn: '2027-07-01', endsOn: null, windows: [block(2, '09:00', '12:00')] })).statusCode).toBe(200);
    const same = await put({ replaces: null, ...term, windows: [block(2, '09:00', '12:00')] });
    expect([same.statusCode, same.json().error.code]).toEqual([409, 'schedule_overlap']);
    expect((await put({ replaces: { startsOn: '2027-07-01', endsOn: null }, ...term, windows: [block(2, '09:00', '12:00')] })).statusCode).toBe(409);
    expect((await put({ replaces: null, ...always, windows: [block(2, '09:00', '12:00')] })).statusCode).toBe(409);
    expect(await rows()).toHaveLength(3);
  });

  it('one that already shares days can still be changed', async () => {
    // Added one time at a time, as the assistant does.
    expect((await req('POST', `/api/clients/${two}/availability`, h.scheduler!, { weekday: 6, start: '09:00', end: '12:00' })).statusCode).toBe(201);
    expect((await put({ replaces: always, ...always, windows: [block(6, '09:00', '13:00', null, null)] })).statusCode).toBe(200);
    expect((await put({ replaces: always, ...always, windows: [] })).statusCode).toBe(200);
  });

  it('no times deletes the schedule', async () => {
    expect((await put({ replaces: { startsOn: '2027-07-01', endsOn: null }, startsOn: '2027-07-01', endsOn: null, windows: [] })).statusCode).toBe(200);
    expect((await listed()).map((w) => w.weekday)).toEqual([3, 5]);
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
