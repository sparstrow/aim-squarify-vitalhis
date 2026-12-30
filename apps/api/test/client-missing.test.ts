import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, ClientDetail, ClientsFacetsResponse, ClientsResponse } from '@vitalhis/shared';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-missing';
const pw = 'password-1234';
const ROLES = ['owner', 'scheduler', 'accountant'] as const;

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
let ot: string;
let staffId: string;
let leftId: string;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const query = async (body: Record<string, unknown>, who = 'owner') => {
  const res = await req('POST', '/api/clients/query', h[who]!, { tab: 'all', ...body });
  expect(res.statusCode).toBe(200);
  return (res.json() as ClientsResponse).clients;
};
const names = async (field: string, op: string, values: string[], who = 'owner') =>
  (await query({ filter: { match: 'all', items: [{ field, op, values }] } }, who)).map((c) => c.name);
const missing = async (name: string, who = 'owner') => ((await req('GET', `/api/clients/${id[name]}`, h[who]!)).json() as ClientDetail).missing;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const role of ROLES) {
    const email = `${role}@example.test`;
    await createUser(t.db, { email, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, email, pw);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const one = async (sql: string, params: unknown[]) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
  ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  staffId = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u1', 'Therapist One', now()) RETURNING id`, [WS]);
  leftId = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, 'u2', 'Therapist Two', now(), false) RETURNING id`, [WS]);
  const clinic = await one(`INSERT INTO locations (name, clockify_value) VALUES ('Main', 'Main Clinic') RETURNING id`, []);
  await one(`INSERT INTO locations (name, clockify_value) VALUES ('Annex', 'Annex') RETURNING id`, []);
  await one(`INSERT INTO rooms (location_id, name, clockify_value, capacity) VALUES ($1, 'Room 1', 'Room 1', 1) RETURNING id`, [clinic]);
  for (const [name, status] of [['Full', 'active'], ['Empty', 'active'], ['Ended', 'active'], ['Stopped', 'discharged']] as const)
    id[name] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $2, $3) RETURNING id`, [WS, name, status]);

  const today = clinicToday(t.config.timeZone);
  await t.db.query(`UPDATE clients SET gender = 'female', dyad = 'yes', session_days = 'stack', start_date = $2 WHERE id = $1`, [id.Full, today]);
  // Ended has everything planned, all of it over.
  for (const [name, end] of [['Full', null], ['Ended', '2020-02-01']] as const) {
    const c = id[name];
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source, ended_on, location_id) VALUES ($1, $2, 'user', $3, $4)`, [c, ot, end, end ? null : clinic]);
    await t.db.query(`INSERT INTO client_contacts (client_id, name, email) VALUES ($1, 'Parent', $2)`, [c, end ? null : 'parent@example.test']);
    await t.db.query(`INSERT INTO client_goals (client_id, service_id, unit, amount, starts_on, ends_on) VALUES ($1, $2, 'hours', 6, '2020-01-01', $3)`, [c, ot, end]);
    await t.db.query(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on, ends_on, location, room) SELECT $1, $2, $3, d, '09:00', 60, '2020-01-01', $4, 'Main Clinic', 'Room 1' FROM unnest(ARRAY[1, 3]) d`,
      [c, ot, staffId, end],
    );
    await t.db.query(`INSERT INTO client_service_staff (client_id, service_id, staff_id, ends_on) VALUES ($1, $2, $3, $4)`, [c, ot, staffId, end]);
    await t.db.query(`INSERT INTO client_availability (client_id, weekday, start_time, end_time, starts_on, ends_on) SELECT $1, d, '09:00', '12:00', '2020-01-01', $2 FROM unnest(ARRAY[5, 1]) d`, [c, end]);
  }
});
afterAll(async () => t?.close());

describe('missing information on clients', () => {
  const ALL = ['services', 'contact', 'gender', 'startDate', 'goal', 'standing', 'availability', 'dyad', 'sessionDays'];

  it('lists what scheduling needs and isn’t there, on the table and the profile', async () => {
    const rows = await query({});
    const by = Object.fromEntries(rows.map((c) => [c.name, c]));
    expect(by.Full!.missing).toEqual([]);
    expect(by.Full!.plan).toEqual({ goals: [{ name: 'OT - Clinic', unit: 'hours', amount: 6, everyWeeks: 1 }], standing: 2, standingEveryTwo: 0, availability: [1, 5] });
    expect(by.Empty!.missing).toEqual(ALL);
    expect(by.Empty!.plan).toEqual({ goals: [], standing: 0, standingEveryTwo: 0, availability: [] });
    // What has ended doesn't count, and neither does a parent without an email.
    expect(by.Ended!.missing).toEqual(ALL);
    expect(by.Ended!.plan).toEqual({ goals: [], standing: 0, standingEveryTwo: 0, availability: [] });
    expect(by.Stopped!.missing).toEqual([]);
    expect(await missing('Empty')).toEqual(ALL);
  });

  it('asks for a start date only before the first session, and for where they have each service', async () => {
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, clockify_project_id, start_at, end_at, duration_seconds, raw, source_hash)
       VALUES ($1, 'e1', 'u1', 'Ended', now() - interval '2 days', now() - interval '47 hours', 3600, '{}', 'h')`,
      [WS],
    );
    expect(await missing('Ended')).not.toContain('startDate');
    expect(await missing('Full')).toEqual([]);
    const answer = (location: string | null, nowhere = false) => t.db.query(`UPDATE client_services SET location_id = (SELECT id FROM locations WHERE name = $2), no_fixed_location = $3 WHERE client_id = $1`, [id.Full, location, nowhere]);
    await answer(null);
    expect(await missing('Full')).toEqual(['serviceLocation']);
    expect(await plan('Full')).toEqual({ ...NONE, locationServiceIds: [ot] });
    expect(await missing('Full', 'accountant')).toEqual([]);
    // Named for the home: nobody asks where.
    await t.db.query(`UPDATE services SET name = 'OT - In home' WHERE id = $1`, [ot]);
    expect(await missing('Full')).toEqual([]);
    await t.db.query(`UPDATE services SET name = 'OT - Clinic' WHERE id = $1`, [ot]);
    await answer(null, true);
    expect(await missing('Full')).toEqual([]);
    await answer('Main');
  });

  /** What the agreed schedule says is missing, beside the profile's list. */
  const plan = async (name: string) => ((await req('GET', `/api/clients/${id[name]}/agreed-schedule`, h.owner!)).json() as AgreedSchedule).missing;
  const NONE = { therapistServiceIds: [], locationServiceIds: [], locationStandingIds: [], roomStandingIds: [] };

  it('asks for the location and room of a recurring session', async () => {
    const { rows } = await t.db.query<{ id: string }>(`SELECT id FROM standing_sessions WHERE client_id = $1 ORDER BY weekday`, [id.Full]);
    const first = rows[0]!.id;
    const place = (location: string | null, room: string | null) => t.db.query(`UPDATE standing_sessions SET location = $2, room = $3 WHERE id = $1`, [first, location, room]);
    expect(await plan('Full')).toEqual(NONE);
    await place(null, null);
    expect(await missing('Full')).toEqual(['standingLocation', 'standingRoom']);
    expect(await plan('Full')).toEqual({ ...NONE, locationStandingIds: [first], roomStandingIds: [first] });
    expect(await names('missing', 'is', ['standingLocation'])).toEqual(['Full']);
    expect(await missing('Full', 'accountant')).toEqual([]);
    await place('Main Clinic', null);
    expect(await missing('Full')).toEqual(['standingRoom']);
    // A location with no rooms to pick from.
    await place('Annex', null);
    expect(await missing('Full')).toEqual([]);
    // Ended ones don't count.
    await place(null, null);
    await t.db.query(`UPDATE standing_sessions SET ends_on = '2020-02-01' WHERE id = $1`, [first]);
    expect(await missing('Full')).toEqual([]);
    // Nor does one that ends before its next date: over, though its Until date is still to come.
    const today = clinicToday(t.config.timeZone);
    const { weekday: was } = (await t.db.query<{ weekday: number }>(`SELECT weekday FROM standing_sessions WHERE id = $1`, [first])).rows[0]!;
    const ends = (inDays: number) => t.db.query(`UPDATE standing_sessions SET weekday = EXTRACT(ISODOW FROM $2::date + 3), ends_on = $2::date + $3::int WHERE id = $1`, [first, today, inDays]);
    await ends(2);
    expect(await missing('Full')).toEqual([]);
    expect(await plan('Full')).toEqual(NONE);
    await ends(3);
    expect(await missing('Full')).toEqual(['standingLocation', 'standingRoom']);
    await t.db.query(`UPDATE standing_sessions SET ends_on = NULL, weekday = $2 WHERE id = $1`, [first, was]);
    // In-home and online sessions have no clinic room, and the assistant goes where the session is.
    for (const name of ['OT - In home', 'OT - Online', 'Therapy Assistance']) {
      await t.db.query(`UPDATE services SET name = $2 WHERE id = $1`, [ot, name]);
      expect(await missing('Full'), name).toEqual([]);
    }
    await t.db.query(`UPDATE services SET name = 'OT - Clinic' WHERE id = $1`, [ot]);
    await place('Main Clinic', 'Room 1');
  });

  it('asks for a therapist for each service they take', async () => {
    const set = (staff: string, keep: boolean, endsOn: string | null = null) =>
      t.db.query(`UPDATE client_service_staff SET staff_id = $2, keep = $3, ends_on = $4 WHERE client_id = $1`, [id.Full, staff, keep, endsOn]);
    await set(staffId, false, '2020-02-01');
    expect(await missing('Full')).toEqual(['serviceTherapist']);
    expect(await plan('Full')).toEqual({ ...NONE, therapistServiceIds: [ot] });
    expect(await missing('Full', 'accountant')).toEqual([]);
    // A preferred one who left is nobody; a kept one who left needs a replacement, and isn't asked for twice.
    await set(leftId, false);
    expect(await missing('Full')).toEqual(['serviceTherapist']);
    await set(leftId, true);
    expect(await missing('Full')).toEqual(['therapistLeft']);
    // The assistant's service has no therapist of its own.
    await set(staffId, false, '2020-02-01');
    await t.db.query(`UPDATE services SET name = 'Therapy Assistance' WHERE id = $1`, [ot]);
    expect(await missing('Full')).toEqual([]);
    await t.db.query(`UPDATE services SET name = 'OT - Clinic' WHERE id = $1`, [ot]);
    await set(staffId, false);
    expect(await missing('Full')).toEqual([]);
  });

  it('drops an item once it is saved', async () => {
    const res = await req('PUT', `/api/clients/${id.Empty}/dyad`, h.owner!, { dyad: 'no_parents' });
    expect((res.json() as ClientDetail).missing).not.toContain('dyad');
    await req('PUT', `/api/clients/${id.Empty}/dyad`, h.owner!, { dyad: null });
  });

  it('filters by each field, sorts by how much is missing and counts for the filter', async () => {
    expect(await names('missing', 'is', ['dyad', 'goal'])).toEqual(['Empty', 'Ended']);
    expect(await names('missing', 'is_empty', [])).toEqual(['Full', 'Stopped']);
    expect(await names('missing', 'is_not_empty', [])).toEqual(['Empty', 'Ended']);
    expect(await names('dyad', 'is', ['yes'])).toEqual(['Full']);
    expect(await names('dyad', 'is', ['not_set'])).toEqual(['Empty', 'Ended', 'Stopped']);
    expect(await names('sessionDays', 'is', ['stack'])).toEqual(['Full']);
    for (const f of ['goal', 'standing', 'availability']) {
      expect(await names(f, 'is', ['set'])).toEqual(['Full']);
      expect(await names(f, 'is', ['not_set'])).toEqual(['Empty', 'Ended', 'Stopped']);
    }
    expect(await names('startDate', 'is_not_empty', [])).toEqual(['Full']);
    expect((await query({ sort: { key: 'missing', dir: 'desc' } })).map((c) => c.name)).toEqual(['Empty', 'Ended', 'Full', 'Stopped']);
    for (const key of ['gender', 'startDate', 'goal', 'standing']) expect((await query({ sort: { key, dir: 'asc' } }))[0]!.name).toBe('Full');

    const f = (await req('POST', '/api/clients/facets', h.owner!, { tab: 'all' })).json() as ClientsFacetsResponse;
    expect(f.missing.find((o) => o.value === 'goal')).toMatchObject({ label: 'Goal', count: 2 });
    expect(f.dyad.map((o) => [o.value, o.count])).toEqual([['yes', 1], ['no_parents', 0], ['no_clinician', 0], ['not_set', 3]]);
    expect(f.standing.map((o) => o.count)).toEqual([1, 3]);
  });

  it('refuses a value it doesn’t know', async () => {
    for (const [field, value] of [['missing', 'shoe size'], ['dyad', 'maybe'], ['goal', 'yes']]) {
      const res = await req('POST', '/api/clients/query', h.owner!, { filter: { match: 'all', items: [{ field, op: 'is', values: [value] }] } });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(value);
    }
  });

  it('keeps goals, standing sessions and availability to schedule.plan', async () => {
    const rows = await query({}, 'accountant');
    expect(rows.every((c) => c.plan === null)).toBe(true);
    expect(rows.find((c) => c.name === 'Empty')!.missing).toEqual(['services', 'contact', 'gender', 'startDate', 'dyad', 'sessionDays']);
    expect(await missing('Empty', 'accountant')).not.toContain('goal');
    const f = (await req('POST', '/api/clients/facets', h.accountant!, { tab: 'all' })).json() as ClientsFacetsResponse;
    expect([f.goal, f.standing, f.availability]).toEqual([[], [], []]);
    expect(f.missing.map((o) => o.value)).not.toContain('goal');

    const blocked = [
      { sort: { key: 'standing', dir: 'asc' } },
      { filter: { match: 'all', items: [{ field: 'availability', op: 'is', values: ['set'] }] } },
      { filter: { match: 'all', items: [{ match: 'any', conditions: [{ field: 'missing', op: 'is', values: ['goal'] }] }] } },
    ];
    for (const body of blocked) {
      for (const url of ['/api/clients/query', '/api/clients/order']) {
        const res = await req('POST', url, h.accountant!, body);
        expect(res.statusCode, `${url} ${JSON.stringify(body)}`).toBe(403);
      }
    }
    expect((await req('POST', '/api/clients/order', h.scheduler!, blocked[2])).statusCode).toBe(200);
  });

  it('exports the new columns, and audits only their names', async () => {
    const body = { scope: 'page', columns: ['name', 'missing', 'dyad', 'goal', 'standing', 'gender', 'startDate', 'availability', 'sessionDays'], ids: [id.Full, id.Empty] };
    const res = await req('POST', '/api/clients/export', h.owner!, body);
    expect(res.statusCode).toBe(200);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.exported' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ count: 2, scope: 'page', columns: body.columns });
    // With the export permission but not schedule.plan, only those columns are refused.
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('accountant', 'data.export') ON CONFLICT DO NOTHING`);
    expect((await req('POST', '/api/clients/export', h.accountant!, body)).statusCode).toBe(403);
    expect((await req('POST', '/api/clients/export', h.accountant!, { ...body, columns: ['name', 'missing', 'dyad'] })).statusCode).toBe(200);
  });
});
