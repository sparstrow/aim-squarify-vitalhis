import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient } from '../src/clockify/client.ts';
import { syncStaff } from '../src/clockify/staff.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-staff';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: 'staff-password-123' };

let entries: Record<string, unknown>[] = [];
class FakeClockify implements ClockifyClient {
  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [];
  }
  async detailedReport() {
    return entries;
  }
  async listProjectsForSync() {
    return [];
  }
  getEntry = (): never => {
    throw new Error('not used');
  };
  updateEntry = async () => {};
  deleteEntry = async () => {};
  createEntry = async (): Promise<never> => {
    throw new Error("not used");
  };
  listProjects = async () => [];
  listTasks = async () => [];
  listTags = async () => [];
}

function entry(id: string, userId: string, userName: string, startMs: number, seconds = 3600) {
  return {
    _id: id,
    description: '',
    userId,
    userName,
    projectId: 'p1',
    projectName: 'Client (C)',
    taskId: 't1',
    taskName: 'Speech Therapy',
    billable: true,
    timeInterval: { start: new Date(startMs).toISOString(), end: new Date(startMs + seconds * 1000).toISOString(), duration: seconds },
    rate: 0,
    amount: 0,
    tags: [],
  };
}

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let staff: Record<string, string>;
const sync = () => runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
const list = async (headers = owner) => (await t.app.inject({ method: 'GET', url: '/api/staff', headers })).json().staff as {
  id: string;
  name: string;
  active: boolean;
  clockifyUserId: string;
  recentSessions: number;
  recentSeconds: number;
  lastSessionAt: string | null;
  nextSessionAt: string | null;
  services: { id: string; name: string }[];
}[];
const byUser = async (userId: string) => (await list()).find((s) => s.clockifyUserId === userId)!;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30' }, null, fake);
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  const now = Date.now();
  entries = [
    entry('e1', 'u-ana', 'Ana (SLP)', now - 3 * DAY),
    entry('e2', 'u-ana', 'Ana (SLP)', now - 1 * DAY, 1800),
    entry('e3', 'u-ana', 'Ana (SLP)', now + 2 * DAY),
    entry('e4', 'u-ben', 'Ben', now - 5 * DAY),
  ];
  await sync();
});
afterAll(async () => t?.close());

describe('staff sync', () => {
  it('creates one active staff member per Clockify user, with recent work and next session', async () => {
    const s = await list();
    expect(s.map((x) => x.name)).toEqual(['Ana (SLP)', 'Ben']);
    expect(s.every((x) => x.active)).toBe(true);
    const ana = await byUser('u-ana');
    expect(ana).toMatchObject({ recentSessions: 2, recentSeconds: 5400 });
    expect(ana.nextSessionAt).not.toBeNull();
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clockify.sync.succeeded' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ staff: 2, staffAdded: 2, staffRenamed: 0 });
  });

  it('follows a rename in Clockify, keeps the id and the active flag', async () => {
    const ben = await byUser('u-ben');
    await t.db.query(`UPDATE staff SET active = false WHERE id = $1`, [ben.id]);
    entries = entries.map((e) => (e.userId === 'u-ben' ? { ...e, userName: 'Benjamin (OTA)' } : e));
    await sync();
    const after = await byUser('u-ben');
    expect(after).toMatchObject({ id: ben.id, name: 'Benjamin (OTA)', active: false });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clockify.sync.succeeded' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ staffAdded: 0, staffRenamed: 1 });
  });

  it('never lets an older entry overwrite a newer name, and adds staff found only in old history', async () => {
    const old = new Date(Date.now() - 400 * DAY).toISOString();
    const r = await syncStaff(t.db, WS, [
      { clockify_user_id: 'u-ben', user_name: 'Ben', start_at: old },
      { clockify_user_id: 'u-cara', user_name: '  Cara  ', start_at: old },
      { clockify_user_id: null, user_name: 'Nobody', start_at: old },
    ]);
    expect(r).toEqual({ seen: 2, added: 1, renamed: 0 });
    expect((await byUser('u-ben')).name).toBe('Benjamin (OTA)');
    expect(await byUser('u-cara')).toMatchObject({ name: 'Cara', active: true, recentSessions: 0, lastSessionAt: old });
  });
});

describe('staff API', () => {
  it('sets one member inactive and back, auditing the change only when it changes', async () => {
    const ana = await byUser('u-ana');
    const res = await t.app.inject({ method: 'PATCH', url: `/api/staff/${ana.id}`, headers: owner, payload: { active: false } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: ana.id, active: false });
    const count = async () => (await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'staff.updated' AND entity_id = $1`, [ana.id])).rows[0].n;
    const n = await count();
    await t.app.inject({ method: 'PATCH', url: `/api/staff/${ana.id}`, headers: owner, payload: { active: false } });
    expect(await count()).toBe(n);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [ana.id]);
    expect(rows[0].metadata).toEqual({ changed: ['active'], active: false });
    await t.app.inject({ method: 'PATCH', url: `/api/staff/${ana.id}`, headers: owner, payload: { active: true } });
    expect((await byUser('u-ana')).active).toBe(true);
  });

  it('bulk-updates in one transaction and skips unchanged', async () => {
    const all = await list();
    const ids = all.map((s) => s.id);
    const res = await t.app.inject({ method: 'POST', url: '/api/staff/bulk-update', headers: owner, payload: { ids, active: false } });
    expect(res.json()).toEqual({ updated: all.filter((s) => s.active).length, unchanged: all.filter((s) => !s.active).length });
    expect((await list()).every((s) => !s.active)).toBe(true);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.bulk_updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ requested: ids.length, active: false });

    const missing = '00000000-0000-4000-8000-000000000000';
    const bad = await t.app.inject({ method: 'POST', url: '/api/staff/bulk-update', headers: owner, payload: { ids: [ids[0], missing], active: true } });
    expect(bad.statusCode).toBe(404);
    expect((await list()).every((s) => !s.active)).toBe(true);
    await t.app.inject({ method: 'POST', url: '/api/staff/bulk-update', headers: owner, payload: { ids, active: true } });
  });

  it('refuses the staff role, anonymous users, missing CSRF and bad input', async () => {
    const ana = await byUser('u-ana');
    expect((await t.app.inject({ method: 'GET', url: '/api/staff', headers: staff })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/staff', headers: CSRF })).statusCode).toBe(401);
    const { 'x-vitalhis-csrf': _, ...noCsrf } = owner;
    expect((await t.app.inject({ method: 'PATCH', url: `/api/staff/${ana.id}`, headers: noCsrf, payload: { active: false } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PATCH', url: `/api/staff/${ana.id}`, headers: staff, payload: { active: false } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PATCH', url: `/api/staff/${ana.id}`, headers: owner, payload: { active: 'no' } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'PATCH', url: '/api/staff/00000000-0000-4000-8000-000000000000', headers: owner, payload: { active: false } })).statusCode).toBe(404);
  });

  it('lets the staff table have saved views', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/table-views', headers: owner, payload: { table: 'staff', name: 'Mine', isDefault: false, config: {} } });
    expect(res.statusCode).toBe(201);
  });
});

describe('linking staff to app accounts', () => {
  const range = () => ({ from: new Date(Date.now() - 20 * DAY).toISOString(), to: new Date(Date.now() + 20 * DAY).toISOString() });
  const query = (headers: Record<string, string>) =>
    t.app.inject({ method: 'POST', url: '/api/appointments/query', headers, payload: { ...range(), page: 1, pageSize: 100 } });
  const link = (staffId: string, userId: string | null, headers = owner) =>
    t.app.inject({ method: 'PUT', url: `/api/staff/${staffId}/user`, headers, payload: { userId } });
  const staffUserId = async () =>
    (await t.db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [STAFF.email])).rows[0]!.id;

  it('shows an unlinked staff account no sessions, and says it is not linked', async () => {
    const res = await query(staff);
    expect(res.statusCode).toBe(200);
    expect(res.json().appointments).toEqual([]);
    expect(res.json().own).toEqual({ linkedStaff: 0 });
    // Owners see everything and get no `own`.
    const all = (await query(owner)).json();
    expect(all.appointments.length).toBeGreaterThan(0);
    expect(all.own).toBeUndefined();
  });

  it('lists linkable accounts for owners only', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/staff/linkable-users', headers: owner });
    expect(res.statusCode).toBe(200);
    expect(res.json().users.map((u: { email: string }) => u.email).sort()).toEqual([OWNER.email, STAFF.email]);
    expect((await t.app.inject({ method: 'GET', url: '/api/staff/linkable-users', headers: staff })).statusCode).toBe(403);
  });

  it('links a staff member, audits it, and the account then sees only those sessions without amounts', async () => {
    const ana = await byUser('u-ana');
    const userId = await staffUserId();
    const res = await link(ana.id, userId);
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toEqual({ id: userId, name: STAFF.name });

    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [ana.id]);
    expect(rows[0].metadata).toEqual({ changed: ['user'], userId, previousUserId: null });

    const body = (await query(staff)).json();
    expect(body.own).toEqual({ linkedStaff: 1 });
    expect(body.appointments.length).toBeGreaterThan(0);
    expect(new Set(body.appointments.map((a: { staffName: string }) => a.staffName))).toEqual(new Set([ana.name]));
    expect(body.appointments.every((a: { amountCents: number | null }) => a.amountCents === null)).toBe(true);
    expect(body.summary.billableAmountCents).toBe(0);

    const facets = (await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: staff, payload: range() })).json();
    expect(facets.staff.map((f: { value: string }) => f.value)).toEqual([ana.name]);

    // One of Ana's sessions opens; Ben's reads as not found.
    const own = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_user_id = 'u-ana' LIMIT 1`)).rows[0]!.id;
    const other = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_user_id = 'u-ben' LIMIT 1`)).rows[0]!.id;
    const detail = await t.app.inject({ method: 'GET', url: `/api/appointments/${own}`, headers: staff });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().amountCents).toBeNull();
    expect((await t.app.inject({ method: 'GET', url: `/api/appointments/${other}`, headers: staff })).statusCode).toBe(404);

    // Still can't edit, see clients or the staff list.
    expect((await t.app.inject({ method: 'PATCH', url: `/api/appointments/${own}`, headers: staff, payload: {} })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/query', headers: staff, payload: {} })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/staff', headers: staff })).statusCode).toBe(403);
  });

  it('unlinks, and the account sees nothing again; relinking the same value is a no-op', async () => {
    const ana = await byUser('u-ana');
    const before = (await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'staff.updated'`)).rows[0].n;
    expect((await link(ana.id, await staffUserId())).statusCode).toBe(200);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'staff.updated'`)).rows[0].n).toBe(before);

    expect((await link(ana.id, null)).json().user).toBeNull();
    expect((await query(staff)).json()).toMatchObject({ appointments: [], own: { linkedStaff: 0 } });
  });

  it('refuses the staff role, unknown accounts and bad input', async () => {
    const ana = await byUser('u-ana');
    expect((await link(ana.id, await staffUserId(), staff)).statusCode).toBe(403);
    expect((await link(ana.id, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'PUT', url: `/api/staff/${ana.id}/user`, headers: owner, payload: { userId: 'x' } })).statusCode).toBe(400);
  });
});

describe('services offered and the fill from the report', () => {
  let slp: string;
  let ot: string;
  let fee: string;
  let internal: string;
  let clientId: string;
  const svc = async (name: string, kind = 'client') =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, $3) RETURNING id`, [WS, name, kind])).rows[0]!.id;
  const put = (staffId: string, serviceIds: string[], headers = owner) =>
    t.app.inject({ method: 'PUT', url: `/api/staff/${staffId}/services`, headers, payload: { serviceIds } });

  beforeAll(async () => {
    slp = await svc('Speech Therapy - Clinic');
    ot = await svc('Occupational Therapy - Clinic');
    fee = await svc('Cancellation Fee - SLP');
    internal = await svc('Admin Hours', 'internal');
    clientId = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client (C)') RETURNING id`, [WS])).rows[0]!.id;
  });

  it('sets and clears the services a staff member offers, auditing counts only', async () => {
    const ben = await byUser('u-ben');
    const res = await put(ben.id, [slp, ot]);
    expect(res.statusCode).toBe(200);
    expect(res.json().services.map((s: { name: string }) => s.name)).toEqual(['Occupational Therapy - Clinic', 'Speech Therapy - Clinic']);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [ben.id]);
    expect(rows[0].metadata).toEqual({ changed: ['services'], added: 2, removed: 0 });

    expect((await put(ben.id, [ot])).json().services.map((s: { id: string }) => s.id)).toEqual([ot]);
    expect((await byUser('u-ben')).services).toHaveLength(1);
    expect((await put(ben.id, [])).json().services).toEqual([]);
  });

  it('refuses internal services, unknown ids and the staff role', async () => {
    const ben = await byUser('u-ben');
    expect((await put(ben.id, [internal])).statusCode).toBe(400);
    expect((await put(ben.id, ['00000000-0000-4000-8000-000000000000'])).statusCode).toBe(400);
    expect((await put(ben.id, [slp], staff)).statusCode).toBe(403);
  });

  it('fills clients and staff from report entries, skipping fees, internal time and services removed by hand', async () => {
    const { fillServicesFromReport } = await import('../src/clockify/services-fill.ts');
    // Ben had OT and it was removed on purpose (above): the fill must not bring it back.
    const sightings = [
      { project_id: 'p1', user_id: 'u-ana', task_name: 'Speech Therapy - Clinic' },
      { project_id: 'p1', user_id: 'u-ana', task_name: 'speech therapy - clinic ' },
      { project_id: 'p1', user_id: 'u-ben', task_name: 'Occupational Therapy - Clinic' },
      { project_id: 'p1', user_id: 'u-ana', task_name: 'Cancellation Fee - SLP' },
      { project_id: 'p1', user_id: 'u-ana', task_name: 'Admin Hours' },
      { project_id: 'p-gone', user_id: 'u-nobody', task_name: 'Old Renamed Task' },
    ];
    const r = await fillServicesFromReport(t.db, WS, sightings, 'test');
    expect(r).toEqual({ entries: 6, matched: 3, fees: 1, unmatchedNames: 2, clients: { updated: 1, added: 2 }, staff: { updated: 1, added: 1 } });

    const clientServices = (await t.db.query(`SELECT service_id FROM client_services WHERE client_id = $1 AND deleted_at IS NULL ORDER BY service_id`, [clientId])).rows.map((x) => x.service_id);
    expect(clientServices.sort()).toEqual([slp, ot].sort());
    expect(clientServices).not.toContain(fee);
    expect((await byUser('u-ana')).services.map((s) => s.id)).toEqual([slp]);
    expect((await byUser('u-ben')).services).toEqual([]);

    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'services.filled_from_report' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ via: 'test', clientsUpdated: 1, clientServicesAdded: 2, staffUpdated: 1, staffServicesAdded: 1 });
    const clientAudit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1`, [clientId])).rows[0].metadata;
    expect(clientAudit).toEqual({ changed: ['services'], added: 2, removed: 0, via: 'report' });

    // Running it again adds nothing.
    const again = await fillServicesFromReport(t.db, WS, sightings, 'test');
    expect(again.clients.added + again.staff.added).toBe(0);
  });
});

describe('staff details pane sessions', () => {
  it('returns recent and upcoming sessions and audits the read without names', async () => {
    const ana = await byUser('u-ana');
    const res = await t.app.inject({ method: 'GET', url: `/api/staff/${ana.id}/sessions`, headers: owner });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.recent.length).toBeGreaterThan(0);
    expect(body.upcoming).toHaveLength(1);
    expect(body.recent[0]).toMatchObject({ clientName: 'Client (C)', serviceName: 'Speech Therapy' });
    expect(new Date(body.recent[0].startAt) >= new Date(body.recent.at(-1).startAt)).toBe(true);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.sessions_viewed' AND entity_id = $1`, [ana.id]);
    expect(rows[0].metadata).toEqual({ recent: body.recent.length, upcoming: 1 });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Client/);
  });

  it('refuses the staff role and unknown ids', async () => {
    const ana = await byUser('u-ana');
    expect((await t.app.inject({ method: 'GET', url: `/api/staff/${ana.id}/sessions`, headers: staff })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/staff/00000000-0000-4000-8000-000000000000/sessions', headers: owner })).statusCode).toBe(404);
  });
});
