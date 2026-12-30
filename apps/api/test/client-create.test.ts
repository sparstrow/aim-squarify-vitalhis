import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { plainClientName } from '@vitalhis/shared';
import { ClockifyError, createClockifyClient, type ClockifyClient, type ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-create';
const user = (role: 'owner' | 'admin_no_billing' | 'scheduler') => ({ email: `${role}@example.test`, name: role, role, password: `${role}-password-123` });
const task = (name: string, rateCents: number) => ({ name, active: true, rateCents, currency: 'CAD' });
const CARD = [task('Speech Therapy', 16000), task('OT - Clinic', 15000)];

let projects: ProjectForSync[] = [];
let made: { name: string; template: string }[] = [];
let fail: ClockifyError | null = null;
/** Runs while the sync is reading Clockify's project list. */
let duringList: (() => Promise<unknown>) | null = null;
const never = async (): Promise<never> => {
  throw new Error('not used');
};
const fake: ClockifyClient = {
  listWorkspaces: async () => [{ id: WS, name: 'Clinic' }],
  listCustomFields: async () => [],
  detailedReport: async () => [],
  listProjectsForSync: async () => {
    const listed = [...projects];
    await duringList?.();
    return listed;
  },
  getEntry: never,
  createEntry: never,
  updateEntry: async () => {},
  deleteEntry: async () => {},
  listProjects: async () => projects.map((p) => ({ id: p.id, name: p.name })),
  listTasks: async () => [],
  listTags: async () => [],
  createProjectFromTemplate: async (_ws, name, template) => {
    if (fail) throw fail;
    made.push({ name, template });
    const id = `new${made.length}`;
    projects.push({ id, name, archived: false, tasks: CARD });
    return { id };
  },
};

let t: TestCtx;
let owner: Record<string, string>;
const sync = () => runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
const group = async (name: string) => (await t.db.query(`SELECT id FROM price_groups WHERE name = $1`, [name])).rows[0].id as string;
const add = (payload: Record<string, unknown>, headers = owner) => t.app.inject({ method: 'POST', url: '/api/clients', headers, payload });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, fake);
  await createUser(t.db, user('owner'), { userId: null, via: 'cli' });
  await createUser(t.db, user('admin_no_billing'), { userId: null, via: 'cli' });
  await createUser(t.db, user('scheduler'), { userId: null, via: 'cli' });
  owner = await signIn(t, user('owner').email, user('owner').password);
  projects = [
    { id: 't1', name: 'Project Template - North', archived: false, template: true, tasks: CARD },
    { id: 't2', name: 'Project Template - Old', archived: false, template: false, tasks: [task('Speech Therapy', 14000)] },
    { id: 'p1', name: 'Ana Díaz (AD)', archived: false, tasks: CARD },
  ];
  await sync();
});
afterAll(async () => t?.close());

describe('add a client', () => {
  it('offers only the price groups Clockify marks as templates', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/clients/templates', headers: owner });
    expect(res.json()).toEqual({ templates: [{ id: await group('North'), name: 'North' }] });
    expect((await add({ name: 'Someone New', priceGroupId: await group('Old') })).json().error.code).toBe('bad_choice');
    expect((await add({ name: 'Someone New', priceGroupId: await group('Custom rates') })).statusCode).toBe(400);
    expect(made).toEqual([]);
  });

  it('makes the project and saves the client with the group, prices and status New, without its name in the audit log', async () => {
    const res = await add({ name: '  Ben   Okoro (BO) ', priceGroupId: await group('North') });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ created: true, client: { name: 'Ben Okoro (BO)' } });
    expect(made).toEqual([{ name: 'Ben Okoro (BO)', template: 't1' }]);
    const id = res.json().client.id;
    const detail = (await t.app.inject({ method: 'GET', url: `/api/clients/${id}`, headers: owner })).json();
    expect(detail).toMatchObject({ careStatus: 'new', archived: false, rateMatch: 'template', priceGroup: { name: 'North' }, services: [] });
    expect(detail.rates.map((r: { rateCents: number }) => r.rateCents).sort()).toEqual([15000, 16000]);
    const { rows: prices } = await t.db.query(`SELECT 1 FROM service_prices WHERE client_id = $1`, [id]);
    expect(prices).toHaveLength(2);
    const { rows: audit } = await t.db.query(`SELECT entity_id, outcome, metadata FROM audit_log WHERE action = 'client.created'`);
    expect(audit).toEqual([{ entity_id: id, outcome: 'success', metadata: { similarNames: 0 } }]);

    await sync();
    const { rows } = await t.db.query(`SELECT id, deleted_at, rate_match, price_group_id FROM clients WHERE name = 'Ben Okoro (BO)'`);
    expect(rows).toEqual([{ id, deleted_at: null, rate_match: 'template', price_group_id: await group('North') }]);
  });

  it('refuses the same name, and asks first about nearly the same one', async () => {
    const priceGroupId = await group('North');
    expect((await add({ name: 'ana díaz (ad)', priceGroupId })).json().error.code).toBe('name_taken');
    const before = made.length;
    const ask = await add({ name: 'Ana Diaz', priceGroupId });
    expect(ask.statusCode).toBe(200);
    expect(ask.json()).toMatchObject({ created: false, similar: [{ name: 'Ana Díaz (AD)' }] });
    expect(made.length).toBe(before);
    expect((await add({ name: 'Ana Diaz', priceGroupId, confirmSimilar: true })).statusCode).toBe(201);
    expect(plainClientName('Ana  Díaz (AD)')).toBe('ana diaz');
  });

  it('refuses names that aren’t a client’s', async () => {
    const priceGroupId = await group('North');
    expect((await add({ name: 'Project Template - X', priceGroupId })).json().error.code).toBe('bad_name');
    expect((await add({ name: ' ', priceGroupId })).statusCode).toBe(400);
  });

  it('saves nothing when Clockify refuses or doesn’t answer', async () => {
    const count = async () => (await t.db.query(`SELECT count(*)::int AS n FROM clients`)).rows[0].n;
    const before = await count();
    for (const [err, status, code] of [
      [new ClockifyError('x', 400, 'name_taken'), 409, 'name_taken'],
      [new ClockifyError('x', null, 'unknown_outcome'), 502, 'unconfirmed'],
      [new ClockifyError('x', 403), 409, 'locked'],
    ] as const) {
      fail = err;
      const res = await add({ name: 'Cleo Marsh', priceGroupId: await group('North') });
      expect([res.statusCode, res.json().error.code]).toEqual([status, code]);
    }
    fail = null;
    expect(await count()).toBe(before);
  });

  it('lets an Admin (no billing) add one, without showing them any price', async () => {
    const headers = await signIn(t, user('admin_no_billing').email, user('admin_no_billing').password);
    const listed = await t.app.inject({ method: 'GET', url: '/api/clients/templates', headers });
    expect(listed.json()).toEqual({ templates: [{ id: await group('North'), name: 'North' }] });
    const res = await add({ name: 'Fay Moreno', priceGroupId: await group('North') }, headers);
    expect(res.statusCode).toBe(201);
    const id = res.json().client.id;
    const detail = (await t.app.inject({ method: 'GET', url: `/api/clients/${id}`, headers })).json();
    expect(detail).toMatchObject({ careStatus: 'new', priceGroup: null, rates: [] });
    expect((await t.app.inject({ method: 'PUT', url: `/api/clients/${id}/price-group`, headers, payload: { priceGroupId: null } })).statusCode).toBe(403);
  });

  it('needs Add clients', async () => {
    const headers = await signIn(t, user('scheduler').email, user('scheduler').password);
    expect((await add({ name: 'Dee Lang', priceGroupId: await group('North') }, headers)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/clients/templates', headers })).statusCode).toBe(403);
  });

  it('isn’t removed by a sync that read the project list just before', async () => {
    let id = '';
    duringList = async () => {
      id = (await add({ name: 'Eli Frost', priceGroupId: await group('North') })).json().client.id;
    };
    await sync();
    duringList = null;
    const { rows } = await t.db.query(`SELECT deleted_at, (SELECT count(*)::int FROM client_rates WHERE client_id = c.id AND deleted_at IS NULL) AS rates FROM clients c WHERE id = $1`, [id]);
    expect(rows).toEqual([{ deleted_at: null, rates: 2 }]);
  });
});

describe('Clockify call', () => {
  const client = (answers: [number, unknown][], calls: { url: string; body: unknown }[]) =>
    createClockifyClient({
      apiKey: 'k',
      apiUrl: 'https://c.test',
      reportsUrl: 'https://r.test',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
        const [status, body] = answers.shift()!;
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch,
    });
  const template = { id: 't1', name: 'Project Template - North', color: '#7CB342', template: true, archived: false };

  it('keeps the template’s colour', async () => {
    const calls: { url: string; body: unknown }[] = [];
    expect(await client([[200, template], [200, { id: 'n1', name: 'A' }]], calls).createProjectFromTemplate('w', 'A', 't1')).toEqual({ id: 'n1' });
    expect(calls[1]).toEqual({ url: 'https://c.test/workspaces/w/projects/from-template', body: { name: 'A', templateProjectId: 't1', color: '#7CB342' } });
  });

  it('never tries twice after a server error, and knows a taken name', async () => {
    const calls: { url: string; body: unknown }[] = [];
    await expect(client([[200, template], [500, {}]], calls).createProjectFromTemplate('w', 'A', 't1')).rejects.toMatchObject({ code: 'unknown_outcome' });
    expect(calls).toHaveLength(2);
    await expect(client([[200, template], [400, { message: 'A project for client  already exists.', code: 501 }]], []).createProjectFromTemplate('w', 'A', 't1')).rejects.toMatchObject({ code: 'name_taken' });
    await expect(client([[200, { ...template, template: false }]], []).createProjectFromTemplate('w', 'A', 't1')).rejects.toBeInstanceOf(ClockifyError);
  });
});
