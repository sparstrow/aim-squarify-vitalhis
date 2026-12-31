import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GRANTS, NEVER_GRANTED } from '@vitalhis/shared';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { tagsFor, tagsSql } from '../src/lib/billing-tags.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** The Admin (no billing) role: no dollar values, nothing about billable, and no way to get either. */

const WS = 'ws-nobill';
const pw = 'password-1234';
const people = {
  owner: { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw },
  admin: { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw },
  office: { email: 'office@example.test', name: 'Office', role: 'admin_no_billing' as const, password: pw },
  sched: { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw },
};
const TAGS = [
  { id: 'g1', name: 'Cancellation - 24hr Notice (Non-Billable)' },
  { id: 'g2', name: 'Invoice: Non-Billable' },
  { id: 'g3', name: 'Coverage' },
  { id: 'g4', name: 'Dyad billable' },
];

const start = new Date(Date.now() - 2 * 86_400_000);
start.setUTCHours(15, 0, 0, 0);
const at = (h: number) => new Date(start.getTime() + h * 3_600_000).toISOString();

interface Stored extends EntryUpdate {
  id: string;
}

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  entries = new Map<string, Stored>();
  listWorkspaces = async () => [{ id: WS, name: 'Clinic' }];
  listCustomFields = async () => [];
  listProjectsForSync = async () => [];
  listProjects = async () => [{ id: 'p1', name: 'Alpha Client (AC)' }];
  listTasks = async () => [{ id: 't1', name: 'OT - Clinic' }];
  listTags = async () => TAGS;
  deleteEntry = async () => {};
  detailedReport = async () =>
    [...this.entries.values()].map((e) => ({
      _id: e.id,
      description: e.description,
      userId: 'u1',
      userName: 'Therapist One',
      projectId: 'p1',
      projectName: 'Alpha Client (AC)',
      taskId: 't1',
      taskName: 'OT - Clinic',
      billable: e.billable,
      timeInterval: { start: e.start, end: e.end, duration: (Date.parse(e.end) - Date.parse(e.start)) / 1000 },
      rate: 16000,
      amount: e.billable ? 16000 : 0,
      tags: e.tagIds.map((id) => ({ _id: id, name: TAGS.find((t) => t.id === id)!.name })),
      customFields: [],
    }));
  getEntry = async (_ws: string, id: string): Promise<ApiEntry> => {
    const e = this.entries.get(id)!;
    return { id, description: e.description, projectId: e.projectId, taskId: e.taskId, billable: e.billable, tagIds: e.tagIds, isLocked: false, timeInterval: { start: e.start, end: e.end }, customFieldValues: [] };
  };
  updateEntry = async (_ws: string, id: string, body: EntryUpdate) => void this.entries.set(id, { ...body, id });
  createEntry = async (ws: string, _userId: string, body: EntryUpdate) => {
    const id = `new${this.entries.size}`;
    this.entries.set(id, { ...body, id });
    return this.getEntry(ws, id);
  };
}

let t: TestCtx;
const fake = new FakeClockify();
const h: Record<keyof typeof people, Record<string, string>> = {} as never;
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const range = { from: at(-48), to: at(24) };
const query = (extra: object = {}, as = h.office) => req('POST', '/api/appointments/query', as, { ...range, page: 1, pageSize: 100, ...extra });
const rowId = async (clockifyId: string) => (await t.db.query(`SELECT id FROM clockify_time_entries WHERE clockify_id = $1`, [clockifyId])).rows[0].id as string;
const idOf = async (email: string) => (await t.db.query(`SELECT id FROM users WHERE email = $1`, [email])).rows[0].id as string;
const entry = (id: string, hour: number, billable: boolean, tagIds: string[]): Stored => ({
  id,
  description: '',
  projectId: 'p1',
  taskId: 't1',
  billable,
  tagIds,
  start: at(hour),
  end: at(hour + 1),
  customFields: [],
});
const filter = (field: string, values: string[], op = 'is') => ({ filter: { match: 'all', items: [{ field, op, values }] } });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, APP_URL: 'http://app.test' }, null, fake);
  // The tags these tests add: only setting tags can be added.
  await t.db.query(`UPDATE clinic_settings SET name_rules = jsonb_set(name_rules, '{settingTags,community}', '["Coverage"]')`);
  for (const [k, u] of Object.entries(people)) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[k as keyof typeof people] = await signIn(t, u.email, u.password);
  }
});
afterAll(async () => t?.close());

beforeEach(async () => {
  fake.entries.clear();
  for (const e of [entry('e1', 0, false, ['g1']), entry('e2', 2, true, ['g2', 'g3']), entry('e3', 4, true, ['g2'])]) fake.entries.set(e.id, e);
  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
});

describe('what the role holds', () => {
  it('is everything an Admin has except billing; the other roles keep seeing billable', async () => {
    const perms = (await req('GET', '/api/auth/session', h.office)).json().user.permissions as string[];
    expect(perms).toEqual(DEFAULT_GRANTS.admin.filter((p) => !NEVER_GRANTED.admin_no_billing!.includes(p)));
    for (const r of ['scheduler', 'staff', 'accountant', 'admin'] as const) expect(DEFAULT_GRANTS[r]).toContain('billing.status');
    expect((await query({}, h.sched)).json().appointments.every((a: { billable: unknown }) => typeof a.billable === 'boolean')).toBe(true);
  });

  it('can’t be given billing by anyone, and a stray row in the database does nothing', async () => {
    const res = await req('PUT', '/api/roles', h.owner, { grants: { admin_no_billing: [...DEFAULT_GRANTS.admin_no_billing, 'billing.read'] } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('never_granted');
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('admin_no_billing', 'billing.read')`);
    expect((await req('GET', '/api/auth/session', h.office)).json().user.permissions).not.toContain('billing.read');
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'admin_no_billing' AND permission = 'billing.read'`);
  });
});

describe('sessions', () => {
  it('come without amounts, billable, or tag names that say it', async () => {
    const body = (await query()).json();
    expect(body.appointments).toHaveLength(3);
    for (const a of body.appointments) expect(a).toMatchObject({ billable: null, amountCents: null });
    expect(body.summary.billableAmountCents).toBe(0);
    // Billable hours would say which sessions are billable.
    expect(body.summary.billableSeconds).toBeNull();
    expect(body.tabCounts).toEqual({ all: 3, billable: 0, non_billable: 0 });
    expect(body.appointments.map((a: { tags: string[] }) => a.tags)).toEqual([[], ['Coverage'], ['Cancellation - 24hr Notice']]);

    const one = (await req('GET', `/api/appointments/${await rowId('e2')}`, h.office)).json();
    expect(one).toMatchObject({ billable: null, amountCents: null, tags: ['Coverage'], tagIds: ['g3'] });
    expect(JSON.stringify((await req('POST', '/api/calendar/query', h.office, { from: at(-24), to: at(24) })).json())).not.toMatch(/billable|amount/i);
    const options = (await req('GET', `/api/appointments/edit-options?workspaceId=${WS}`, h.office)).json();
    expect(options.tags.map((x: { name: string }) => x.name)).toEqual(['Cancellation - 24hr Notice', 'Coverage', 'Dyad']);
  });

  it('can’t be narrowed, grouped or exported by billable or amount', async () => {
    for (const extra of [{ tab: 'billable' }, { tab: 'non_billable' }, { groupBy: 'billable' }, filter('billable', ['true']), filter('amount', ['1'], 'gt')]) {
      const res = await query(extra);
      expect(res.statusCode, JSON.stringify(extra)).toBe(403);
      expect(res.json().error.code).toBe('billing_only');
    }
    // Sorting by either falls back to newest first.
    for (const key of ['billable', 'amount'])
      expect((await query({ sort: { key, dir: 'asc' } })).json().appointments.map((a: { startAt: string }) => a.startAt)).toEqual([at(4), at(2), at(0)]);
    const q = { scope: 'all', query: range };
    for (const c of ['billable', 'amount']) expect((await req('POST', '/api/appointments/export', h.office, { ...q, columns: ['client', c] })).statusCode).toBe(403);
    expect((await req('POST', '/api/appointments/export', h.office, { ...q, columns: ['client', 'tags'] })).statusCode).toBe(200);
  });

  it('filter by tag with the names this person sees', async () => {
    const tags = (await req('POST', '/api/appointments/facets', h.office, range)).json().tags;
    expect(tags).toEqual(expect.arrayContaining([{ value: 'Cancellation - 24hr Notice', count: 1 }, { value: 'Coverage', count: 1 }, { value: null, count: 1 }]));
    expect(tags).toHaveLength(3);
    const starts = async (f: object) => (await query(f)).json().appointments.map((a: { startAt: string }) => a.startAt);
    expect(await starts(filter('tags', ['Cancellation - 24hr Notice']))).toEqual([at(0)]);
    expect(await starts(filter('tags', [], 'is_empty'))).toEqual([at(4)]);
    // The hidden name doesn't work as a way to ask.
    expect(await starts(filter('tags', ['Invoice: Non-Billable']))).toEqual([]);
    // The app's and the database's versions of the rule agree.
    const names = [...TAGS.map((x) => x.name), 'NONBILLABLE', 'Late (non billable) change', 'Unbillable'];
    const { rows } = await t.db.query(`SELECT ${tagsSql(false)} AS tags FROM (SELECT $1::text[] AS tags) e`, [names]);
    expect(rows[0].tags).toEqual(['Cancellation - 24hr Notice', 'Coverage', 'Dyad', 'Late change']);
    expect(tagsFor(names, false)).toEqual(rows[0].tags);
  });

  it('can be edited and booked; billable and hidden tags stay as they were', async () => {
    const edit = { projectId: 'p1', taskId: 't1', start: at(2), end: at(3.5), tagIds: ['g3'], location: null, room: null };
    const id = await rowId('e2');
    expect((await req('PATCH', `/api/appointments/${id}`, h.office, { ...edit, billable: false })).json().error.code).toBe('billing_only');
    const res = await req('PATCH', `/api/appointments/${id}`, h.office, edit);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ billable: null, amountCents: null, tags: ['Coverage'] });
    expect(fake.entries.get('e2')).toMatchObject({ billable: true, end: at(3.5) });
    expect([...fake.entries.get('e2')!.tagIds].sort()).toEqual(['g2', 'g3']);

    const nonBillable = await rowId('e1');
    expect((await req('POST', '/api/appointments/bulk-update', h.office, { ids: [nonBillable], changes: { billable: true } })).statusCode).toBe(403);
    const bulk = await req('POST', '/api/appointments/bulk-update', h.office, { ids: [await rowId('e3')], changes: { tags: { mode: 'replace', tagIds: ['g3'] } } });
    expect(bulk.json()).toMatchObject({ updated: 1 });
    expect([...fake.entries.get('e3')!.tagIds].sort()).toEqual(['g2', 'g3']);

    const staffId = (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0].id;
    const booking = { staffId, projectId: 'p1', taskId: 't1', tagIds: [], location: null, room: null, sessions: [{ start: at(10), end: at(11) }] };
    expect((await req('POST', '/api/appointments', h.office, { ...booking, billable: false })).statusCode).toBe(403);
    expect((await req('POST', '/api/appointments', h.office, booking)).json()).toMatchObject({ created: 1 });
    expect([...fake.entries.values()].at(-1)).toMatchObject({ billable: true, start: at(10) });
  });
});

describe('giving itself access', () => {
  it('can’t open Roles & access or the Users page at all (Settings access is Owner and Admin only)', async () => {
    const put = (role: 'scheduler' | 'accountant', perms: readonly string[]) => req('PUT', '/api/roles', h.office, { grants: { [role]: perms } });
    expect((await put('scheduler', [...DEFAULT_GRANTS.scheduler, 'billing.read'])).statusCode).toBe(403);
    expect((await put('scheduler', [...DEFAULT_GRANTS.scheduler, 'audit.read'])).statusCode).toBe(403);
    expect((await req('POST', '/api/users', h.office, { name: 'New One', email: 'new-one@example.test', role: 'scheduler' })).statusCode).toBe(403);
    expect((await req('GET', '/api/users', h.office)).statusCode).toBe(403);
  });

  it('can’t invite any role that sees something it doesn’t, billable included', async () => {
    const staffId = (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0].id;
    const invite = (role: string, as = h.office) => req('POST', `/api/staff/${staffId}/invite`, as, { email: 'x@example.test', role });
    for (const role of ['admin', 'accountant', 'scheduler', 'staff']) {
      const res = await invite(role);
      expect(res.statusCode, role).toBe(403);
      expect(res.json().error.code).toBe('more_access');
    }
    expect((await invite('admin_no_billing')).statusCode).toBe(201);
    // An Admin sees everything these roles do.
    for (const role of ['accountant', 'scheduler', 'staff']) expect((await invite(role, h.admin)).statusCode, role).toBe(201);

    // Once therapists no longer see billable, it can invite them (own sessions only is covered by seeing all).
    const without = DEFAULT_GRANTS.staff.filter((p) => p !== 'billing.status');
    expect((await req('PUT', '/api/roles', h.owner, { grants: { staff: without } })).statusCode).toBe(200);
    expect((await invite('staff')).statusCode).toBe(201);
    await req('PUT', '/api/roles', h.owner, { grants: { staff: [...DEFAULT_GRANTS.staff] } });
  });

  it('can’t move an account to a role that sees more, but can still turn it off', async () => {
    const staffId = (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0].id;
    const mate = await createUser(t.db, { email: 'mate@example.test', name: 'Mate', role: 'admin_no_billing', password: pw }, { userId: null, via: 'cli' });
    await t.db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [staffId, mate]);
    const account = (body: object) => req('PATCH', `/api/staff/${staffId}/account`, h.office, body);
    expect((await account({ role: 'scheduler' })).json().error.code).toBe('more_access');
    await t.db.query(`UPDATE users SET role = 'scheduler' WHERE id = $1`, [mate]);
    expect((await account({ isActive: false })).statusCode).toBe(200);
    await t.db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [mate]);
    expect((await account({ isActive: true })).json().error.code).toBe('billing_only');
    await t.db.query(`UPDATE staff SET user_id = NULL WHERE id = $1`, [staffId]);
  });

  it('follows what the role holds now, not its name', async () => {
    expect((await req('PUT', '/api/roles', h.owner, { grants: { scheduler: [...DEFAULT_GRANTS.scheduler, 'billing.read'] } })).statusCode).toBe(200);
    const staffId = (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0].id;
    expect((await req('POST', `/api/staff/${staffId}/invite`, h.office, { email: 'later@example.test', role: 'scheduler' })).statusCode).toBe(403);
    await req('PUT', '/api/roles', h.owner, { grants: { scheduler: [...DEFAULT_GRANTS.scheduler] } });
  });

  it('gets no rates, price groups or their changes', async () => {
    expect((await req('GET', '/api/price-groups', h.office)).statusCode).toBe(403);
    expect((await req('POST', '/api/clients/price-groups/assign-suggested', h.office, {})).statusCode).toBe(403);
    const services = (await req('GET', '/api/services/catalog', h.office)).json();
    expect(services.priceGroups).toEqual([]);
    expect(JSON.stringify(services)).not.toContain('16000');
  });
});
