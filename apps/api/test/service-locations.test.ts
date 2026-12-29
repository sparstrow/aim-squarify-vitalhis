import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { locationToFill, type AgreedSchedule, type DraftWeek, type ServiceLocationPlans, type ServiceOptions } from '@vitalhis/shared';
import type { ClockifyClient } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'wslocations';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };
const MISSING = '00000000-0000-4000-8000-000000000000';

// Only the client's tasks are read from Clockify here.
const clockify = {
  listTasks: async () => [
    { id: 't1', name: 'ABA Direct - Clinic' },
    { id: 't2', name: 'OT - Clinic' },
    { id: 't3', name: 'Therapy Assistance' },
  ],
} as unknown as ClockifyClient;

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let aba: string;
let ot: string;
let assist: string;
let notTaken: string;
let therapist: string;
let east: string;
let west: string;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const put = (body: unknown) => req('PUT', `/api/clients/${client}/service-locations`, h.scheduler!, body);
const preview = (serviceId: string, locationId: string) => req('POST', `/api/clients/${client}/service-locations/preview`, h.scheduler!, { serviceId, locationId });
const schedule = async () => (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
const services = async () =>
  (await req('GET', `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p1`, h.scheduler!)).json() as ServiceOptions;
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const warningsFor = (s: AgreedSchedule, serviceId: string) => s.standing.find((x) => x.serviceId === serviceId)!.warnings.filter((w) => w.kind === 'other_location');

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, clockify);
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  const id = async (sql: string, values: unknown[]) => (await t.db.query<{ id: string }>(`${sql} RETURNING id`, values)).rows[0]!.id;
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const service = (name: string) => id(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client')`, [WS, name]);
  aba = await service('ABA Direct - Clinic');
  ot = await service('OT - Clinic');
  assist = await service('Therapy Assistance');
  notTaken = await service('Speech Therapy - Clinic');
  client = await id(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One')`, [WS]);
  for (const s of [aba, ot, assist]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, s]);
  east = await id(`INSERT INTO locations (name, clockify_value) VALUES ('East Clinic', 'East')`, []);
  west = await id(`INSERT INTO locations (name, clockify_value) VALUES ('West Clinic', 'West')`, []);
  therapist = await id(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, 'u1', 'Jordan', now(), true)`, [WS]);
  for (const [s, weekday, location] of [
    [aba, 1, 'East'],
    [ot, 2, 'East'],
  ] as const) {
    await t.db.query(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on)
       VALUES ($1, $2, $3, $4, '10:00', 60, $5, '2026-01-01')`,
      [client, s, therapist, weekday, location],
    );
  }
});

afterAll(async () => t?.close());

describe('where a client has each service', () => {
  it('needs schedule.plan and checks the services and locations', async () => {
    const one = [{ serviceId: aba, locationId: east }];
    expect((await req('PUT', `/api/clients/${client}/service-locations`, h.staff!, { locations: one })).statusCode).toBe(403);
    expect((await req('POST', `/api/clients/${client}/service-locations/preview`, h.staff!, one[0])).statusCode).toBe(403);
    expect((await put({ locations: [] })).statusCode).toBe(400);
    expect((await put({ locations: [{ serviceId: notTaken, locationId: east }] })).statusCode).toBe(400);
    expect((await put({ locations: [{ serviceId: assist, locationId: east }] })).statusCode).toBe(400);
    expect((await put({ locations: [{ serviceId: aba, locationId: MISSING }] })).statusCode).toBe(404);
    expect((await put({ locations: [...one, { serviceId: aba, locationId: west }] })).statusCode).toBe(400);
    expect((await preview(notTaken, east)).statusCode).toBe(400);
    expect((await preview(aba, MISSING)).statusCode).toBe(404);
  });

  it('has no answer at first: nothing is filled in or warned, and one is suggested from the recurring sessions', async () => {
    const s = await schedule();
    expect(s.serviceLocations.services).toEqual([]);
    expect(s.serviceLocations.suggested).toEqual([
      { serviceId: aba, locationId: east },
      { serviceId: ot, locationId: east },
    ]);
    expect(s.serviceLocations.options.map((o) => o.name)).toEqual(expect.arrayContaining(['East Clinic', 'West Clinic']));
    expect(s.missing.locationServiceIds.sort()).toEqual([aba, ot].sort());
    expect(warningsFor(s, ot)).toEqual([]);
    expect((await services()).services.every((x) => x.usualLocation === undefined)).toBe(true);

    // Recurring sessions at two places: nothing to go by.
    const other = (await t.db.query<{ id: string }>(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) VALUES ($1, $2, $3, 4, '10:00', 60, 'West', '2026-01-01') RETURNING id`,
      [client, aba, therapist],
    )).rows[0]!.id;
    expect((await schedule()).serviceLocations.suggested).toEqual([{ serviceId: ot, locationId: east }]);
    await t.db.query(`DELETE FROM standing_sessions WHERE id = $1`, [other]);
  });

  it('fills in each service’s location and warns on a recurring session somewhere else', async () => {
    const res = await put({ locations: [{ serviceId: aba, locationId: east }, { serviceId: ot, locationId: west }] });
    expect(res.statusCode).toBe(200);
    const s = res.json() as AgreedSchedule;
    expect(s.serviceLocations.services).toEqual([
      { serviceId: aba, locationId: east },
      { serviceId: ot, locationId: west },
    ]);
    expect(s.serviceLocations.suggested).toEqual([]);
    expect(s.missing.locationServiceIds).toEqual([]);
    expect(warningsFor(s, aba)).toEqual([]);
    expect(warningsFor(s, ot)).toEqual([{ kind: 'other_location', location: 'West Clinic' }]);
    expect(await lastAudit('client.service_locations_updated')).toEqual({ entity_id: client, metadata: { serviceIds: [aba, ot] } });

    const list = (await services()).services;
    expect(list.map((x) => x.usualLocation)).toEqual([{ name: 'East Clinic', value: 'East' }, { name: 'West Clinic', value: 'West' }, undefined]);
    expect((await lastAudit('client.service_locations_viewed')).entity_id).toBe(client);
  });

  it('keeps "No fixed location" apart from no answer, and a removed location is no answer', async () => {
    const s = (await put({ locations: [{ serviceId: ot, locationId: null }] })).json() as AgreedSchedule;
    expect(s.serviceLocations.services).toEqual([{ serviceId: aba, locationId: east }, { serviceId: ot, locationId: null }]);
    expect(s.missing.locationServiceIds).toEqual([]);
    expect(warningsFor(s, ot)).toEqual([]);
    expect((await services()).services.find((x) => x.name === 'OT - Clinic')!.usualLocation).toBeNull();

    await t.db.query(`UPDATE locations SET deleted_at = now() WHERE id = $1`, [east]);
    const gone = await schedule();
    expect(gone.serviceLocations.services).toEqual([{ serviceId: ot, locationId: null }]);
    expect(gone.missing.locationServiceIds).toEqual([aba]);
    await t.db.query(`UPDATE locations SET deleted_at = NULL WHERE id = $1`, [east]);
  });
});

describe('sessions still at another location', () => {
  const future = (days: number) => new Date(Date.now() + days * 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const book = async (key: string, start: Date, location: string | null, status: string | null = null, task = 'OT - Clinic') =>
    (await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, clockify_project_id, task_name, start_at, end_at, duration_seconds, location, session_status, raw, source_hash)
       VALUES ($1, $2, 'u1', 'p1', $3, $4, $4::timestamptz + interval '1 hour', 3600, $5, $6, '{}', $2) RETURNING id`,
      [WS, key, task, start, location, status],
    )).rows[0]!.id;
  const draft = async (weekStatus: string, week: Date, location: string, room: string | null = null) => {
    const monday = new Date(week);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const w = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, status, source) VALUES ($1, $2, 'empty') RETURNING id`, [iso(monday), weekStatus])).rows[0]!.id;
    const d = (await t.db.query<{ id: string }>(
      `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room) VALUES ($1, $2, $3, $4, $5, '10:00', 60, $6, $7) RETURNING id`,
      [w, client, ot, therapist, iso(monday), location, room],
    )).rows[0]!.id;
    return { id: d, week: iso(monday) };
  };
  let open: { id: string; week: string };
  let published: { id: string };
  let soon: string;
  let later: string;

  beforeAll(async () => {
    await put({ locations: [{ serviceId: ot, locationId: east }] });
    open = await draft('draft', future(21), 'East', 'Room 1');
    published = await draft('published', future(35), 'East');
    soon = await book('soon', new Date(Date.now() + 3_600_000), 'East');
    later = await book('later', future(10), null);
    await book('there', future(11), ' west ');
    await book('cancelled', future(12), 'East', 'Cancellation');
    await book('past', future(-3), 'East');
    await book('aba', future(13), 'East', null, 'ABA Direct - Clinic');
  });

  it('counts the recurring, draft and booked sessions still to come', async () => {
    const res = await preview(ot, west);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ standing: 1, drafts: 1, booked: 2, bookedSoon: 1, therapistElsewhere: 0 });
    expect(await lastAudit('client.service_locations_checked')).toEqual({ entity_id: client, metadata: { serviceId: ot, standing: 1, drafts: 1, booked: 2 } });
    expect((await preview(ot, east)).json()).toMatchObject({ standing: 0, drafts: 0, booked: 2 });
  });

  it('gives the booked ones to move only when the clinic’s sessions can carry a location', async () => {
    const p = (await preview(ot, west)).json() as ServiceLocationPlans;
    expect(p.canEditBooked ? p.bookedIds : [soon, later]).toEqual([soon, later]);
  });

  it('says when the therapist works somewhere else then', async () => {
    const sched = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [therapist])).rows[0]!.id;
    for (const d of [1, 2]) await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time) VALUES ($1, $2, 'East', $3, '09:00', '17:00')`, [therapist, sched, d]);
    // The recurring one (Tuesday) and the draft (Monday).
    expect(((await preview(ot, west)).json() as ServiceLocationPlans).therapistElsewhere).toBeGreaterThanOrEqual(2);
    await t.db.query(`DELETE FROM staff_availability WHERE schedule_id = $1`, [sched]);
    await t.db.query(`DELETE FROM staff_availability_schedules WHERE id = $1`, [sched]);
  });

  it('keeps them where they are unless asked, and flags them', async () => {
    const s = (await put({ locations: [{ serviceId: ot, locationId: west }] })).json() as AgreedSchedule;
    expect(warningsFor(s, ot)).toEqual([{ kind: 'other_location', location: 'West Clinic' }]);
    const week = (await req('GET', `/api/schedule/weeks/${open.week}`, h.scheduler!)).json() as DraftWeek;
    expect(week.sessions.find((x) => x.id === open.id)!.warnings).toContainEqual({ kind: 'other_location', location: 'West Clinic' });
    // Booked sessions too, in the list of what to check.
    const booked = (await req('POST', '/api/appointments/warnings/upcoming', h.scheduler!, { clientId: client })).json() as { sessions: { id: string; warnings: { kind: string }[] }[] };
    const flagged = booked.sessions.filter((x) => x.warnings.some((w) => w.kind === 'other_location')).map((x) => x.id);
    expect(flagged).toEqual(expect.arrayContaining([soon, later]));
  });

  it('moves the recurring and unpublished draft ones when asked, without their room', async () => {
    const s = (await put({ locations: [{ serviceId: ot, locationId: west }], move: true })).json() as AgreedSchedule;
    expect(s.standing.find((x) => x.serviceId === ot)).toMatchObject({ location: 'West', room: null });
    expect(s.standing.find((x) => x.serviceId === aba)!.location).toBe('East');
    expect(warningsFor(s, ot)).toEqual([]);
    const at = async (id: string) => (await t.db.query(`SELECT location, room FROM draft_sessions WHERE id = $1`, [id])).rows[0];
    expect(await at(open.id)).toEqual({ location: 'West', room: null });
    expect((await at(published.id)).location).toBe('East');
    expect(await lastAudit('client.service_locations_updated')).toEqual({ entity_id: client, metadata: { serviceIds: [], standingMoved: 1, draftsMoved: 1 } });
  });
});

describe('what a form fills in', () => {
  it('takes the service’s answer, then where the therapist works, else leaves it', () => {
    expect(locationToFill({ name: 'East Clinic', value: 'East' }, 'West')).toBe('East');
    expect(locationToFill(null, 'West')).toBe('');
    expect(locationToFill(undefined, 'West')).toBe('West');
    expect(locationToFill(undefined, null)).toBeUndefined();
  });
});

describe('services for a client and therapist', () => {
  it('lists which services the client takes and the therapist offers, and audits the client read', async () => {
    const before = await services();
    expect(before.clientTakes?.sort()).toEqual(['t1', 't2', 't3']);
    expect(before.staffOffers).toBeNull();
    expect(await lastAudit('client.services_viewed')).toEqual({ entity_id: client, metadata: { services: 3 } });

    // A therapist with none recorded doesn't narrow.
    const none = (await req('GET', `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p1&staffId=${therapist}`, h.scheduler!)).json() as ServiceOptions;
    expect(none.staffOffers).toBeNull();

    for (const s of [aba, notTaken]) await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [therapist, s]);
    const withStaff = (await req('GET', `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p1&staffId=${therapist}`, h.scheduler!)).json() as ServiceOptions;
    // Only the ones on the client's Clockify project: "Speech Therapy - Clinic" isn't there.
    expect(withStaff.staffOffers).toEqual(['t1']);
    expect(withStaff.services.map((s) => s.id)).toEqual(['t1', 't2', 't3']);

    // A client we have no record of: nothing to narrow by.
    const unknown = (await req('GET', `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p404`, h.scheduler!)).json() as ServiceOptions;
    expect(unknown.clientTakes).toBeNull();
  });

  it('needs appointments edit or create rights', async () => {
    expect((await req('GET', `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p1`, h.staff!)).statusCode).toBe(403);
  });
});
