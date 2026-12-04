import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-clients';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: 'staff-password-123' };

const task = (name: string, active = true) => ({ name, active });
let projects: ProjectForSync[] = [];
const entries: Record<string, unknown>[] = [];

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
    return projects;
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

function entry(id: string, projectId: string, startMs: number) {
  const start = new Date(startMs);
  return {
    _id: id,
    description: '',
    userId: 'u1',
    userName: 'Therapist One',
    projectId,
    projectName: projectId,
    taskId: 't1',
    taskName: 'Speech Therapy',
    billable: true,
    timeInterval: { start: start.toISOString(), end: new Date(startMs + 3600_000).toISOString(), duration: 3600 },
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
const query = (payload: Record<string, unknown> = {}, headers = owner) => t.app.inject({ method: 'POST', url: '/api/clients/query', headers, payload });
const clientId = async (name: string) => (await t.db.query(`SELECT id FROM clients WHERE name = $1`, [name])).rows[0].id as string;
const serviceId = async (name: string) => (await t.db.query(`SELECT id FROM services WHERE name = $1`, [name])).rows[0].id as string;
const putServices = (id: string, serviceIds: string[], headers = owner) =>
  t.app.inject({ method: 'PUT', url: `/api/clients/${id}/services`, headers, payload: { serviceIds } });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30' }, null, fake);
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  projects = [
    { id: 'p1', name: 'Alpha Client (AC)', archived: false, tasks: [task('Speech Therapy'), task('OT  -  Clinic')] },
    { id: 'p2', name: 'Beta Client (BC)', archived: false, tasks: [task('Speech Therapy'), task('Retired Service', false)] },
    { id: 'p3', name: 'Old Client (OC)', archived: true, tasks: [task('Archived Only')] },
  ];
  const now = Date.now();
  entries.push(entry('e1', 'p1', now - 3 * DAY), entry('e2', 'p1', now - 1 * DAY), entry('e3', 'p1', now + 2 * DAY));
  await sync();
});
afterAll(async () => t?.close());

describe('sync', () => {
  it('creates clients from projects and services from task names', async () => {
    const { rows } = await t.db.query(`SELECT clockify_project_id, name, archived, deleted_at FROM clients ORDER BY clockify_project_id`);
    expect(rows).toMatchObject([
      { clockify_project_id: 'p1', name: 'Alpha Client (AC)', archived: false, deleted_at: null },
      { clockify_project_id: 'p2', archived: false },
      { clockify_project_id: 'p3', archived: true },
    ]);
    const { rows: services } = await t.db.query(`SELECT name, active FROM services ORDER BY name`);
    expect(services).toEqual([
      { name: 'Archived Only', active: false },
      { name: 'OT - Clinic', active: true },
      { name: 'Retired Service', active: false },
      { name: 'Speech Therapy', active: true },
    ]);
  });

  it('follows renames and removals, and keeps clients when Clockify returns nothing', async () => {
    projects = [
      { id: 'p1', name: 'Alpha Client (AC)', archived: false, tasks: [task('Speech Therapy'), task('OT - Clinic')] },
      { id: 'p2', name: 'Beta Renamed (BR)', archived: false, tasks: [task('Speech Therapy')] },
      { id: 'p3', name: 'Old Client (OC)', archived: true, tasks: [task('Archived Only')] },
      { id: 'p4', name: 'Gone Soon (GS)', archived: false, tasks: [] },
    ];
    await sync();
    projects = projects.filter((p) => p.id !== 'p4');
    await sync();
    const { rows } = await t.db.query(`SELECT clockify_project_id, name, deleted_at IS NOT NULL AS gone FROM clients ORDER BY clockify_project_id`);
    expect(rows.map((r) => [r.clockify_project_id, r.gone])).toEqual([
      ['p1', false],
      ['p2', false],
      ['p3', false],
      ['p4', true],
    ]);
    expect(rows[1].name).toBe('Beta Renamed (BR)');

    const saved = projects;
    projects = [];
    await sync();
    projects = saved;
    const { rows: left } = await t.db.query(`SELECT count(*)::int AS n FROM clients WHERE deleted_at IS NULL`);
    expect(left[0].n).toBe(3);
  });
});

describe('clients API', () => {
  it('lists active clients with last and next session, and audits without names', async () => {
    const res = await query();
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.total).toBe(2);
    expect(body.clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)', 'Beta Renamed (BR)']);
    const alpha = body.clients[0];
    expect(new Date(alpha.lastSessionAt).getTime()).toBeLessThan(Date.now());
    expect(new Date(alpha.nextSessionAt).getTime()).toBeGreaterThan(Date.now());
    expect(body.clients[1].lastSessionAt).toBeNull();

    await query({ search: 'alpha' });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ count: 1, searched: true, status: 'active' });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/alpha/i);
  });

  it('filters by status, search and service', async () => {
    expect((await query({ status: 'archived' })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)']);
    expect((await query({ status: 'all' })).json().total).toBe(3);
    expect((await query({ search: '100%_' })).json().total).toBe(0);
    expect((await query({ service: 'none' })).json().total).toBe(2);
  });

  it('saves services, validates picks and audits counts only', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const speech = await serviceId('Speech Therapy');
    const ot = await serviceId('OT - Clinic');
    const retired = await serviceId('Retired Service');

    const res = await putServices(alpha, [speech, ot]);
    expect(res.statusCode).toBe(200);
    expect(res.json().services.map((s: { name: string }) => s.name)).toEqual(['OT - Clinic', 'Speech Therapy']);
    expect((await query({ service: speech })).json().clients.map((c: { id: string }) => c.id)).toEqual([alpha]);
    expect((await query({ service: 'none' })).json().total).toBe(1);

    // An inactive service can't be newly picked; an unknown id is refused.
    expect((await putServices(alpha, [speech, retired])).statusCode).toBe(400);
    expect((await putServices(alpha, ['00000000-0000-4000-8000-000000000000'])).statusCode).toBe(400);

    // Remove one, then add it back.
    expect((await putServices(alpha, [speech])).json().services).toHaveLength(1);
    expect((await putServices(alpha, [speech, ot])).json().services).toHaveLength(2);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 ORDER BY id`, [alpha]);
    expect(rows.map((r) => r.metadata)).toEqual([
      { changed: ['services'], added: 2, removed: 0 },
      { changed: ['services'], added: 0, removed: 1 },
      { changed: ['services'], added: 1, removed: 0 },
    ]);
  });

  it('keeps a service that went inactive after it was picked', async () => {
    const beta = await clientId('Beta Renamed (BR)');
    const speech = await serviceId('Speech Therapy');
    expect((await putServices(beta, [speech])).statusCode).toBe(200);
    await t.db.query(`UPDATE services SET active = false WHERE id = $1`, [speech]);
    try {
      expect((await putServices(beta, [speech])).statusCode).toBe(200);
    } finally {
      await t.db.query(`UPDATE services SET active = true WHERE id = $1`, [speech]);
    }
  });

  it('returns details with recent sessions and audits the view', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const res = await t.app.inject({ method: 'GET', url: `/api/clients/${alpha}`, headers: owner });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sessionsLastYear).toBe(2);
    expect(body.recentSessions).toHaveLength(2);
    expect(body.recentSessions[0]).toMatchObject({ serviceName: 'Speech Therapy', staffName: 'Therapist One' });
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'client.viewed' AND entity_id = $1`, [alpha]);
    expect(rows[0].n).toBe(1);

    const gone = await clientId('Gone Soon (GS)');
    expect((await t.app.inject({ method: 'GET', url: `/api/clients/${gone}`, headers: owner })).statusCode).toBe(404);
  });

  it('lists the services catalogue', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/services', headers: owner });
    expect(res.json().services.map((s: { name: string }) => s.name)).toContain('Speech Therapy');
  });

  it('refuses staff, anonymous users and missing CSRF', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    expect((await query({}, staff)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/services', headers: staff })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/query', headers: CSRF, payload: {} })).statusCode).toBe(401);
    const { 'x-vitalhis-csrf': _, ...noCsrf } = owner;
    expect((await putServices(alpha, [], noCsrf)).statusCode).toBe(403);
  });
});
