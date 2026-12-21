import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, ServiceOptions } from '@vitalhis/shared';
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

describe('locations per service', () => {
  it('needs schedule.plan and checks the services and locations', async () => {
    expect((await req('PUT', `/api/clients/${client}/service-locations`, h.staff!, { enabled: true, locations: [] })).statusCode).toBe(403);
    expect((await put({ enabled: true, locations: [{ serviceId: notTaken, locationId: east }] })).statusCode).toBe(400);
    expect((await put({ enabled: true, locations: [{ serviceId: assist, locationId: east }] })).statusCode).toBe(400);
    expect((await put({ enabled: true, locations: [{ serviceId: aba, locationId: MISSING }] })).statusCode).toBe(404);
    expect((await put({ enabled: true, locations: [{ serviceId: aba, locationId: east }, { serviceId: aba, locationId: west }] })).statusCode).toBe(400);
  });

  it('is off by default, with nothing filled in or warned', async () => {
    const s = await schedule();
    expect(s.serviceLocations.enabled).toBe(false);
    expect(s.serviceLocations.options.map((o) => o.name)).toEqual(expect.arrayContaining(['East Clinic', 'West Clinic']));
    expect(warningsFor(s, ot)).toEqual([]);
    expect((await services()).services.every((x) => !x.usualLocation)).toBe(true);
  });

  it('fills in each service’s location and warns on a standing session somewhere else', async () => {
    const res = await put({ enabled: true, locations: [{ serviceId: aba, locationId: east }, { serviceId: ot, locationId: west }] });
    expect(res.statusCode).toBe(200);
    const s = res.json() as AgreedSchedule;
    expect(s.serviceLocations.services).toEqual([
      { serviceId: aba, locationId: east },
      { serviceId: ot, locationId: west },
    ]);
    expect(warningsFor(s, aba)).toEqual([]);
    expect(warningsFor(s, ot)).toEqual([{ kind: 'other_location', location: 'West Clinic' }]);
    expect((await lastAudit('client.service_locations_updated'))).toEqual({ entity_id: client, metadata: { enabled: true, serviceIds: [aba, ot] } });

    const list = (await services()).services;
    expect(list.map((x) => x.usualLocation ?? null)).toEqual([{ name: 'East Clinic', value: 'East' }, { name: 'West Clinic', value: 'West' }, null]);
    expect((await lastAudit('client.service_locations_viewed')).entity_id).toBe(client);
  });

  it('keeps the saved locations while switched off, and can clear one', async () => {
    const off = (await put({ enabled: false, locations: [] })).json() as AgreedSchedule;
    expect(off.serviceLocations.services).toHaveLength(2);
    expect(warningsFor(off, ot)).toEqual([]);
    expect((await services()).services.every((x) => !x.usualLocation)).toBe(true);

    const cleared = (await put({ enabled: true, locations: [{ serviceId: ot, locationId: null }] })).json() as AgreedSchedule;
    expect(cleared.serviceLocations.services).toEqual([{ serviceId: aba, locationId: east }]);
    expect(warningsFor(cleared, ot)).toEqual([]);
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
