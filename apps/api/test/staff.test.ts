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
