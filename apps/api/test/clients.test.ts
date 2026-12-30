import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES } from '@vitalhis/shared';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-clients';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: 'staff-password-123' };

const task = (name: string, active = true, rateCents: number | null = null) => ({ name, active, rateCents, currency: rateCents === null ? null : 'CAD' });
let projects: ProjectForSync[] = [];
/** Rate cards: "Project Template - X" projects are price groups, not clients. */
const TEMPLATES: ProjectForSync[] = [
  { id: 't-new', name: 'Project Template - Brampton', archived: false, tasks: [task('Speech Therapy', true, 16000), task('OT - Clinic', true, 16000), task('Admin Hours', true, 0)] },
  { id: 't-old', name: 'Project Template - Brampton 1.0', archived: false, tasks: [task('Speech Therapy', true, 15000), task('OT - Clinic', true, 15000)] },
];
const entries: Record<string, unknown>[] = [];

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  withTemplates = true;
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
    return projects.length && this.withTemplates ? [...projects, ...TEMPLATES] : projects;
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
    { id: 'p1', name: 'Alpha Client (AC)', archived: false, tasks: [task('Speech Therapy', true, 16000), task('OT  -  Clinic', true, 16000), task('Extra Fee', true, 3000)] },
    { id: 'p2', name: 'Beta Client (BC)', archived: false, tasks: [task('Speech Therapy', true, 17500), task('Retired Service', false)] },
    { id: 'p3', name: 'Old Client (OC)', archived: true, tasks: [task('Archived Only')] },
  ];
  const now = Date.now();
  entries.push(entry('e1', 'p1', now - 3 * DAY), entry('e2', 'p1', now - 1 * DAY), entry('e3', 'p1', now + 2 * DAY));
  await sync();
  // Synced clients start as New; these tests are about clients already in care.
  await t.db.query(`UPDATE clients SET care_status = 'active'`);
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
      { name: 'Admin Hours', active: true },
      { name: 'Archived Only', active: false },
      { name: 'Extra Fee', active: true },
      { name: 'OT - Clinic', active: true },
      { name: 'Retired Service', active: false },
      { name: 'Speech Therapy', active: true },
    ]);
  });

  it('turns template projects into price groups and suggests one per client', async () => {
    const { rows: groups } = await t.db.query(`SELECT name, kind FROM price_groups ORDER BY kind, name`);
    expect(groups).toEqual([
      { name: 'Custom rates', kind: 'custom' },
      { name: 'Brampton', kind: 'template' },
      { name: 'Brampton 1.0', kind: 'template' },
    ]);
    const { rows } = await t.db.query(
      `SELECT c.clockify_project_id AS p, c.rate_match, g.name AS suggested, c.price_group_id
         FROM clients c LEFT JOIN price_groups g ON g.id = c.suggested_price_group_id ORDER BY 1`,
    );
    // p1: same rates as Brampton on every shared service (its extra fee isn't compared). p2: differs. p3: no rates.
    expect(rows).toEqual([
      { p: 'p1', rate_match: 'template', suggested: 'Brampton', price_group_id: null },
      { p: 'p2', rate_match: 'custom', suggested: 'Custom rates', price_group_id: null },
      { p: 'p3', rate_match: 'none', suggested: null, price_group_id: null },
    ]);
    const { rows: rates } = await t.db.query(`SELECT count(*)::int AS n FROM client_rates WHERE deleted_at IS NULL`);
    expect(rates[0].n).toBe(4);
  });

  it('follows renames and removals, and keeps clients when Clockify returns nothing', async () => {
    projects = [
      { id: 'p1', name: 'Alpha Client (AC)', archived: false, tasks: [task('Speech Therapy', true, 16000), task('OT - Clinic', true, 16000), task('Extra Fee', true, 3000)] },
      { id: 'p2', name: 'Beta Renamed (BR)', archived: false, tasks: [task('Speech Therapy', true, 17500)] },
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

describe('price groups', () => {
  const groupId = async (name: string) => (await t.db.query(`SELECT id FROM price_groups WHERE name = $1`, [name])).rows[0].id as string;
  const putGroup = (id: string, priceGroupId: string | null, headers = owner) =>
    t.app.inject({ method: 'PUT', url: `/api/clients/${id}/price-group`, headers, payload: { priceGroupId } });

  it('reports the rate check and assigns suggestions to clients without a group', async () => {
    const before = (await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: owner })).json();
    expect(before.rateCheck).toMatchObject({ unassigned: 2, noSuggestion: 0, mismatched: 0 });
    expect(before.priceGroups.map((g: { name: string }) => g.name)).toEqual(['Brampton', 'Brampton 1.0', 'Custom rates']);
    const speech = before.services.find((s: { name: string }) => s.name === 'Speech Therapy');
    expect(speech.rates).toEqual({ [await groupId('Brampton')]: 16000, [await groupId('Brampton 1.0')]: 15000 });

    const res = await t.app.inject({ method: 'POST', url: '/api/clients/price-groups/assign-suggested', headers: owner });
    expect(res.json()).toEqual({ assigned: 2 });
    const { rows } = await t.db.query(`SELECT c.clockify_project_id AS p, g.name FROM clients c LEFT JOIN price_groups g ON g.id = c.price_group_id WHERE c.deleted_at IS NULL ORDER BY 1`);
    expect(rows).toEqual([
      { p: 'p1', name: 'Brampton' },
      { p: 'p2', name: 'Custom rates' },
      { p: 'p3', name: null },
    ]);
    const { rows: audit } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.price_groups_assigned' ORDER BY id DESC LIMIT 1`);
    expect(audit[0].metadata).toEqual({ assigned: 2 });
    // Run again: nothing left to assign.
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/price-groups/assign-suggested', headers: owner })).json()).toEqual({ assigned: 0 });
    const list = (await t.app.inject({ method: 'GET', url: '/api/price-groups', headers: owner })).json().priceGroups;
    expect(list.map((g: { name: string }) => g.name)).toEqual(['Brampton', 'Brampton 1.0', 'Custom rates']);
  });

  it('changes a client\'s group, flags a mismatch for review and validates the choice', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const res = await putGroup(alpha, await groupId('Brampton 1.0'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ priceGroup: { name: 'Brampton 1.0' }, suggestedPriceGroup: { name: 'Brampton' }, rateMatch: 'template' });
    // Rates are compared with the group they're on.
    const speech = res.json().rates.find((r: { serviceName: string }) => r.serviceName === 'Speech Therapy');
    expect(speech).toMatchObject({ rateCents: 16000, groupRateCents: 15000 });

    const review = (await query({ priceGroup: 'review' })).json();
    expect(review.clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    const catalog = (await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: owner })).json();
    expect(catalog.rateCheck.mismatched).toBe(1);

    expect((await putGroup(alpha, '00000000-0000-4000-8000-000000000000')).statusCode).toBe(400);
    expect((await putGroup(alpha, await groupId('Brampton'))).statusCode).toBe(200);
    expect((await query({ priceGroup: 'review' })).json().total).toBe(0);
    expect((await query({ priceGroup: await groupId('Brampton') })).json().total).toBe(1);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [alpha]);
    expect(rows[0].metadata).toEqual({ changed: ['priceGroup'] });
  });

  it('marks a service internal and keeps the multi-select list to client services', async () => {
    const admin = await serviceId('Admin Hours');
    const res = await t.app.inject({ method: 'PATCH', url: `/api/services/${admin}`, headers: owner, payload: { kind: 'internal' } });
    expect(res.json()).toEqual({ id: admin, kind: 'internal', disciplineId: null, dyadAllowed: false });
    const list = (await t.app.inject({ method: 'GET', url: '/api/services', headers: owner })).json().services;
    expect(list.find((s: { id: string }) => s.id === admin).kind).toBe('internal');
    expect((await t.app.inject({ method: 'PATCH', url: `/api/services/${admin}`, headers: owner, payload: { kind: 'other' } })).statusCode).toBe(400);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'service.updated' AND entity_id = $1`, [admin]);
    expect(rows.map((r) => r.metadata)).toEqual([{ changed: ['kind'], kind: 'internal' }]);
  });

  it('counts sessions in last week (Monday to Sunday, clinic time zone)', async () => {
    const c = (await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: owner })).json();
    const from = new Date(`${c.lastWeek.from}T12:00:00Z`);
    const to = new Date(`${c.lastWeek.to}T12:00:00Z`);
    expect(from.getUTCDay()).toBe(1);
    expect((to.getTime() - from.getTime()) / DAY).toBe(6);
    const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: t.config.timeZone });
    const expected = entries.filter((e) => {
      const d = localDay.format(new Date((e.timeInterval as { start: string }).start));
      return d >= c.lastWeek.from && d <= c.lastWeek.to;
    }).length;
    expect(c.services.find((s: { name: string }) => s.name === 'Speech Therapy').sessionsLastWeek).toBe(expected);
  });

  it('bulk-sets the type of services and audits each one', async () => {
    const ids = [await serviceId('Admin Hours'), await serviceId('Extra Fee')];
    const bulk = (payload: Record<string, unknown>, headers = owner) => t.app.inject({ method: 'POST', url: '/api/services/bulk-update', headers, payload });
    expect((await bulk({ ids, kind: 'internal' })).json()).toEqual({ updated: 1, unchanged: 1 });
    const { rows } = await t.db.query(`SELECT name, kind FROM services WHERE id = ANY($1::uuid[]) ORDER BY name`, [ids]);
    expect(rows).toEqual([
      { name: 'Admin Hours', kind: 'internal' },
      { name: 'Extra Fee', kind: 'internal' },
    ]);
    const { rows: audit } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'services.bulk_updated' ORDER BY id DESC LIMIT 1`);
    expect(audit[0].metadata).toEqual({ requested: 2, updated: 1, kind: 'internal' });
    expect((await bulk({ ids: [...ids, '00000000-0000-4000-8000-000000000000'], kind: 'client' })).statusCode).toBe(404);
    expect((await bulk({ ids: [], kind: 'client' })).statusCode).toBe(400);
    expect((await bulk({ ids, kind: 'client' }, staff)).statusCode).toBe(403);
    // Put Extra Fee back for the tests after this one.
    await bulk({ ids: [ids[1]], kind: 'client' });
  });

  it('refuses staff', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    expect((await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: staff })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/price-groups/assign-suggested', headers: staff })).statusCode).toBe(403);
    expect((await putGroup(alpha, null, staff)).statusCode).toBe(403);
    const admin = await serviceId('Admin Hours');
    expect((await t.app.inject({ method: 'PATCH', url: `/api/services/${admin}`, headers: staff, payload: { kind: 'client' } })).statusCode).toBe(403);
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
    // Alpha has sessions, so the sync added Speech Therapy to it; the other active client has none.
    expect((await query({ service: 'none' })).json().total).toBe(1);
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
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 AND metadata->'changed' @> '["services"]' AND NOT metadata ? 'via' ORDER BY id`, [alpha]);
    // Speech Therapy was already there (the sync added it from Alpha's sessions).
    expect(rows.map((r) => r.metadata)).toEqual([
      { changed: ['services'], added: 1, removed: 0 },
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

  it('gives this week’s sessions in clinic time, marks cancelled ones and leaves out therapist time off', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const rows = async () => (await t.app.inject({ method: 'GET', url: `/api/clients/${alpha}`, headers: owner })).json().thisWeek;
    const { rows: saved } = await t.db.query<{ clockify_id: string; start_at: Date; end_at: Date }>(`SELECT clockify_id, start_at, end_at FROM clockify_time_entries WHERE clockify_project_id = 'p1'`);
    const move = (id: string, sql: string, status: string | null) =>
      t.db.query(`UPDATE clockify_time_entries SET start_at = (${sql})::timestamp AT TIME ZONE $2, end_at = ((${sql})::timestamp AT TIME ZONE $2) + interval '90 minutes', session_status = $3 WHERE clockify_id = $1`, [id, t.config.timeZone, status]);
    const monday = `date_trunc('week', now() AT TIME ZONE $2)`;
    try {
      // The first and last minutes of the week count; the Sunday before doesn't.
      await move('e1', monday, null);
      await move('e2', `${monday} + interval '6 days 22 hours'`, 'Cancellation - Late');
      await move('e3', `${monday} - interval '1 minute'`, null);
      expect(await rows()).toEqual([
        { serviceName: 'Speech Therapy', minutes: 90, cancelled: false },
        { serviceName: 'Speech Therapy', minutes: 90, cancelled: true },
      ]);
      await move('e1', monday, DEFAULT_NAME_RULES.therapistOffStatus);
      expect(await rows()).toHaveLength(1);

      // A cancelled session, or one the therapist is off for, isn't the next one going ahead.
      const next = async () => (await t.app.inject({ method: 'GET', url: `/api/clients/${alpha}`, headers: owner })).json().nextGoingAheadAt;
      const inDays = (n: number) => `date_trunc('day', now() AT TIME ZONE $2) + interval '${n} days'`;
      await move('e1', inDays(2), 'Cancellation - Late');
      await move('e2', inDays(3), DEFAULT_NAME_RULES.therapistOffStatus);
      expect(await next()).toBeNull();
      await move('e3', inDays(4), null);
      expect(await next()).toBe((await t.db.query(`SELECT start_at FROM clockify_time_entries WHERE clockify_id = 'e3'`)).rows[0].start_at.toISOString());
    } finally {
      for (const s of saved) await t.db.query(`UPDATE clockify_time_entries SET start_at = $2, end_at = $3, session_status = NULL WHERE clockify_id = $1`, [s.clockify_id, s.start_at, s.end_at]);
    }
  });

  it('lists the services catalogue', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/services', headers: owner });
    expect(res.json().services.map((s: { name: string }) => s.name)).toContain('Speech Therapy');
  });

  it('gives the ids of a list in the same order as the list, and only ids', async () => {
    const order = (payload: Record<string, unknown>, headers = owner) => t.app.inject({ method: 'POST', url: '/api/clients/order', headers, payload });
    for (const q of [
      {},
      { tab: 'all' },
      { tab: 'all', sort: { key: 'name', dir: 'desc' } },
      { tab: 'all', sort: { key: 'nextSession', dir: 'asc' } },
      { tab: 'all', groupBy: 'archived' },
      { tab: 'all', groupBy: 'priceGroup' },
      { tab: 'all', search: 'Beta' },
      { tab: 'all', filter: { match: 'all', items: [{ field: 'lastSession', op: 'is_empty' }] } },
    ]) {
      const res = await order(q);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ids: (await query(q)).json().clients.map((c: { id: string }) => c.id) });
    }
    await order({ tab: 'all', search: 'Beta' });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ count: 1, idsOnly: true, tab: 'all', filterFields: [], searched: true });
    expect((await order({}, staff)).statusCode).toBe(403);
    expect((await order({}, CSRF)).statusCode).toBe(401);
  });

  it('lists every client’s name and status for the profile switcher, and nothing else', async () => {
    const names = (headers: Record<string, string>) => t.app.inject({ method: 'GET', url: '/api/clients/names', headers });
    const res = await names(owner);
    expect(res.statusCode).toBe(200);
    const all = (await query({ tab: 'all' })).json().clients as { id: string; name: string; careStatus: string; archived: boolean }[];
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect(res.json().clients.sort(byId)).toEqual(all.map(({ id, name, careStatus, archived }) => ({ id, name, careStatus, archived })).sort(byId));
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.viewed' AND metadata->>'view' = 'names' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ view: 'names', count: all.length });
    expect((await names(staff)).statusCode).toBe(403);
    expect((await names(CSRF)).statusCode).toBe(401);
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

describe('clients table toolkit: filter tree, tabs, grouping, sorting, facets, audit', () => {
  const groupId = async (name: string) => (await t.db.query(`SELECT id FROM price_groups WHERE name = $1`, [name])).rows[0].id as string;
  const putGroup = (id: string, priceGroupId: string | null, headers = owner) =>
    t.app.inject({ method: 'PUT', url: `/api/clients/${id}/price-group`, headers, payload: { priceGroupId } });

  it('returns tabCounts across the filtered set minus the active tab', async () => {
    const active = (await query({ tab: 'active' })).json();
    const counts = (active: number, archived: number) => ({ active, new: 0, on_hold: 0, discharged: 0, archived, all: active + archived });
    expect(active.tabCounts).toEqual(counts(2, 1));
    expect(active.total).toBe(2);

    const archived = (await query({ tab: 'archived' })).json();
    expect(archived.tabCounts).toEqual(counts(2, 1));
    expect(archived.total).toBe(1);
    expect(archived.clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)']);

    // Filter narrows tabCounts across all tabs
    const filtered = (
      await query({
        tab: 'active',
        filter: { match: 'all', items: [{ field: 'name', op: 'contains', values: ['Client'] }] },
      })
    ).json();
    // Alpha Client (active) + Old Client (archived); Beta Renamed excluded
    expect(filtered.tabCounts).toEqual(counts(1, 1));
    expect(filtered.total).toBe(1);
    expect(filtered.clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
  });

  it('sorts and filters the parent, status, price group and services columns', async () => {
    const id = (await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE name = 'Alpha Client (AC)'`)).rows[0]!.id;
    await t.db.query(`INSERT INTO client_contacts (client_id, relationship, name, email) VALUES ($1, 'mother', 'Zelda Parent', 'zelda@example.test')`, [id]);
    const names = async (body: Record<string, unknown>) => (await query({ tab: 'all', ...body })).json().clients.map((c: { name: string }) => c.name) as string[];
    const where = (field: string, values: string[], op = 'contains') => ({ filter: { match: 'all', items: [{ field, op, values }] } });
    expect(await names(where('parentName', ['zeld']))).toEqual(['Alpha Client (AC)']);
    expect(await names(where('parentEmail', ['ZELDA@'], 'contains'))).toEqual(['Alpha Client (AC)']);
    expect(await names(where('parentName', ['zeld'], 'not_contains'))).not.toContain('Alpha Client (AC)');
    expect(await names(where('parentName', [], 'is_not_empty'))).toEqual(['Alpha Client (AC)']);
    for (const key of ['parentName', 'parentEmail']) expect((await names({ sort: { key, dir: 'asc' } }))[0]).toBe('Alpha Client (AC)');
    const all = await names({});
    for (const key of ['careStatus', 'priceGroup', 'services']) expect(await names({ sort: { key, dir: 'desc' } })).toHaveLength(all.length);
    await t.db.query(`DELETE FROM client_contacts WHERE client_id = $1`, [id]);
  });

  it('filters by name, service (EXISTS + empty), priceGroup, rateMatch, priceCheck, dates, and nested groups', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const speech = await serviceId('Speech Therapy');
    const ot = await serviceId('OT - Clinic');
    const brampton = await groupId('Brampton');
    const bramptonOld = await groupId('Brampton 1.0');
    const custom = await groupId('Custom rates');

    // Service EXISTS: Alpha has [Speech, OT], Beta has [Speech], Old Client has none.
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is', values: [ot] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is', values: [''] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is', values: [ot, ''] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)', 'Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is_not', values: [ot] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Beta Renamed (BR)', 'Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is_not', values: [speech, ''] }] } })).json().total).toBe(0);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is_empty', values: [] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'service', op: 'is_not_empty', values: [] }] } })).json().total).toBe(2);

    // Price group: Alpha = Brampton, Beta = Custom rates, Old = null
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is', values: [brampton] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is', values: [''] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is', values: [custom, ''] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Beta Renamed (BR)', 'Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is_not', values: [brampton] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Beta Renamed (BR)', 'Old Client (OC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is_empty', values: [] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)']);

    // Rate match: Alpha = template, Beta = custom, Old = none
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'rateMatch', op: 'is', values: ['template', 'custom'] }] } })).json().total).toBe(2);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'rateMatch', op: 'is_not', values: ['none'] }] } })).json().total).toBe(2);

    // Price check: temporarily put Alpha on Brampton 1.0 (mismatch); Old has no price group -> both need review
    await putGroup(alpha, bramptonOld);
    try {
      expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceCheck', op: 'is', values: ['needs_review'] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)', 'Old Client (OC)']);
      expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'priceCheck', op: 'is_not', values: ['needs_review'] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Beta Renamed (BR)']);
    } finally {
      await putGroup(alpha, brampton);
    }

    // Dates (lastSession & nextSession in clinic timezone): only Alpha has sessions (past & future)
    const alphaRow = (await query({ tab: 'active', filter: { match: 'all', items: [{ field: 'name', op: 'is', values: ['Alpha Client (AC)'] }] } })).json().clients[0];
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: t.config.timeZone });
    const lastDay = fmt.format(new Date(alphaRow.lastSessionAt));
    const nextDay = fmt.format(new Date(alphaRow.nextSessionAt));

    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'lastSession', op: 'is', values: [lastDay] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'lastSession', op: 'is_empty', values: [] }] } })).json().total).toBe(2);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'nextSession', op: 'is', values: [nextDay] }] } })).json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'nextSession', op: 'is_not_empty', values: [] }] } })).json().total).toBe(1);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'lastSession', op: 'between', values: ['2000-01-01', '2099-12-31'] }] } })).json().total).toBe(1);

    // Nested group + match=any: (rateMatch is custom) OR (service is empty AND name contains 'Old')
    const nested = (
      await query({
        tab: 'all',
        filter: {
          match: 'any',
          items: [
            { field: 'rateMatch', op: 'is', values: ['custom'] },
            {
              match: 'all',
              conditions: [
                { field: 'service', op: 'is_empty', values: [] },
                { field: 'name', op: 'contains', values: ['old'] },
              ],
            },
          ],
        },
      })
    ).json();
    expect(nested.clients.map((c: { name: string }) => c.name)).toEqual(['Beta Renamed (BR)', 'Old Client (OC)']);

    // Validation & SQL injection safety
    expect((await query({ filter: { match: 'all', items: [{ field: 'unknown_col', op: 'is', values: ['x'] }] } })).statusCode).toBe(400);
    const badUuid = await query({ filter: { match: 'all', items: [{ field: 'service', op: 'is', values: ['SecretNotAUuid'] }] } });
    expect(badUuid.statusCode).toBe(400);
    expect(badUuid.body).not.toContain('SecretNotAUuid');
    expect((await query({ filter: { match: 'all', items: [{ field: 'priceCheck', op: 'is', values: ['bogus'] }] } })).statusCode).toBe(400);
    expect((await query({ filter: { match: 'all', items: [{ field: 'rateMatch', op: 'is', values: ['bogus'] }] } })).statusCode).toBe(400);

    const inj = await query({ filter: { match: 'all', items: [{ field: 'name', op: 'contains', values: ["'; DROP TABLE clients; --"] }] } });
    expect(inj.statusCode).toBe(200);
    expect(inj.json().total).toBe(0);
    expect((await query({ tab: 'all' })).json().total).toBe(3);
  });

  it('groups by priceGroup, rateMatch, and archived with whole-set totals and supports sorting', async () => {
    const byGroup = (await query({ tab: 'all', groupBy: 'priceGroup' })).json();
    expect(byGroup.groups).toEqual([
      { key: 'Brampton', count: 1 },
      { key: 'Custom rates', count: 1 },
      { key: null, count: 1 },
    ]);
    expect(byGroup.clients.map((c: { priceGroup: { name: string } | null }) => c.priceGroup?.name ?? null)).toEqual([
      'Brampton',
      'Custom rates',
      null,
    ]);
    // Page 2 is empty, but groups still has the whole filtered set totals
    const page2 = (await query({ tab: 'all', groupBy: 'priceGroup', page: 2 })).json();
    expect(page2.clients).toHaveLength(0);
    expect(page2.groups).toEqual(byGroup.groups);

    const byRate = (await query({ tab: 'all', groupBy: 'rateMatch' })).json();
    expect(byRate.groups).toEqual([
      { key: 'template', count: 1 },
      { key: 'custom', count: 1 },
      { key: 'none', count: 1 },
    ]);

    const byArchived = (await query({ tab: 'all', groupBy: 'archived' })).json();
    expect(byArchived.groups).toEqual([
      { key: 'false', count: 2 },
      { key: 'true', count: 1 },
    ]);

    // Sorting: name desc, lastSession desc (nulls last), nextSession asc (nulls last)
    const nameDesc = (await query({ tab: 'all', sort: { key: 'name', dir: 'desc' } })).json();
    expect(nameDesc.clients.map((c: { name: string }) => c.name)).toEqual(['Old Client (OC)', 'Beta Renamed (BR)', 'Alpha Client (AC)']);

    const lastDesc = (await query({ tab: 'all', sort: { key: 'lastSession', dir: 'desc' } })).json();
    expect(lastDesc.clients[0].name).toBe('Alpha Client (AC)');

    const nextAsc = (await query({ tab: 'all', sort: { key: 'nextSession', dir: 'asc' } })).json();
    expect(nextAsc.clients[0].name).toBe('Alpha Client (AC)');
  });

  it('audits tab, groupBy, filterFields, and conditionCount on clients.viewed without filter values', async () => {
    await query({
      tab: 'all',
      groupBy: 'priceGroup',
      filter: {
        match: 'all',
        items: [
          { field: 'name', op: 'contains', values: ['Alpha Client'] },
          { field: 'rateMatch', op: 'is', values: ['template'] },
        ],
      },
    });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({
      tab: 'all',
      groupBy: 'priceGroup',
      filterFields: ['name', 'rateMatch'],
      conditionCount: 2,
    });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Alpha|template/i);
  });

  it('returns clients facets with counts, audits counts only without names, and enforces permissions', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/clients/facets', headers: owner, payload: {} });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(JSON.stringify(body)).not.toMatch(/Alpha Client|Beta Renamed|Old Client/i);

    const speech = await serviceId('Speech Therapy');
    const brampton = await groupId('Brampton');
    expect(body.service.find((o: { value: string | null }) => o.value === speech)).toMatchObject({ label: 'Speech Therapy', count: 2 });
    expect(body.service.find((o: { value: string | null }) => o.value === null)).toEqual({ value: null, label: 'No services', count: 1 });
    expect(body.priceGroup.find((o: { value: string | null }) => o.value === brampton)).toEqual({ value: brampton, label: 'Brampton', count: 1 });
    expect(body.priceGroup.find((o: { value: string | null }) => o.value === null)).toEqual({ value: null, label: 'Not assigned', count: 1 });
    expect(body.priceCheck).toEqual([{ value: 'needs_review', label: 'Needs review', count: 1 }]);

    // Active tab scopes counts to non-archived clients
    const activeFacets = (await t.app.inject({ method: 'POST', url: '/api/clients/facets', headers: owner, payload: { tab: 'active' } })).json();
    expect(activeFacets.service.find((o: { value: string | null }) => o.value === null)).toEqual({ value: null, label: 'No services', count: 0 });
    expect(activeFacets.priceGroup.find((o: { value: string | null }) => o.value === null)).toEqual({ value: null, label: 'Not assigned', count: 0 });

    // Audit metadata has counts only (no names of any kind)
    const { rows } = await t.db.query(`SELECT actor_email, metadata FROM audit_log WHERE action = 'clients.facets_viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].actor_email).toBe(OWNER.email);
    expect(Object.keys(rows[0].metadata).sort()).toEqual(['priceGroups', 'services']);
    expect(typeof rows[0].metadata.services).toBe('number');
    expect(typeof rows[0].metadata.priceGroups).toBe('number');
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Alpha|Beta|Brampton|Speech/i);

    // Permissions
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/facets', headers: staff, payload: {} })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/facets', headers: CSRF, payload: {} })).statusCode).toBe(401);
  });
});

describe('client care status', () => {
  const putStatus = (id: string, careStatus: unknown, headers = owner) =>
    t.app.inject({ method: 'PUT', url: `/api/clients/${id}/care-status`, headers, payload: { careStatus } });
  const auditCount = async (id: string) =>
    (await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'client.updated' AND entity_id = $1`, [id])).rows[0].n as number;

  it('defaults to active, changes, filters, groups, counts and audits field names only', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const all = (await query({ tab: 'all' })).json();
    expect(all.clients.every((c: { careStatus: string }) => c.careStatus === 'active')).toBe(true);

    const res = await putStatus(alpha, 'on_hold');
    expect(res.statusCode).toBe(200);
    expect(res.json().careStatus).toBe('on_hold');
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [alpha]);
    expect(rows[0].metadata).toEqual({ changed: ['careStatus'] });

    // Setting the same status again changes nothing and writes no audit event.
    const before = await auditCount(alpha);
    expect((await putStatus(alpha, 'on_hold')).statusCode).toBe(200);
    expect(await auditCount(alpha)).toBe(before);

    const onHold = (await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'careStatus', op: 'is', values: ['on_hold'] }] } })).json();
    expect(onHold.clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    const notOnHold = (await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'careStatus', op: 'is_not', values: ['on_hold'] }] } })).json();
    expect(notOnHold.total).toBe(all.total - 1);
    const bad = await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'careStatus', op: 'is', values: ['gone'] }] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain('gone');

    const grouped = (await query({ tab: 'all', groupBy: 'careStatus' })).json();
    expect(grouped.groups).toEqual([
      { key: 'active', count: all.total - 1 },
      { key: 'on_hold', count: 1 },
    ]);

    const facets = (await t.app.inject({ method: 'POST', url: '/api/clients/facets', headers: owner, payload: {} })).json();
    expect(facets.careStatus).toEqual([
      { value: 'new', label: 'New', count: 0 },
      { value: 'active', label: 'Active', count: all.total - 1 },
      { value: 'on_hold', label: 'On hold', count: 1 },
      { value: 'discharged', label: 'Stopped service', count: 0 },
    ]);

    expect((await putStatus(alpha, 'discharged')).json().careStatus).toBe('discharged');
    // Each status has its own tab, and leaves Active.
    const stopped = (await query({ tab: 'discharged' })).json();
    expect(stopped.clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    expect(stopped.tabCounts).toMatchObject({ discharged: 1, on_hold: 0, all: all.total });
    expect((await query({ tab: 'active' })).json().clients.map((c: { name: string }) => c.name)).not.toContain('Alpha Client (AC)');
    expect((await query({ tab: 'on_hold' })).json().total).toBe(0);
    expect((await putStatus(alpha, 'active')).json().careStatus).toBe('active');
  });

  it('rejects unknown statuses, unknown clients, staff and missing CSRF', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const bad = await putStatus(alpha, 'paused');
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain('paused');
    expect((await putStatus('00000000-0000-4000-8000-000000000000', 'on_hold')).statusCode).toBe(404);
    expect((await putStatus(alpha, 'on_hold', staff)).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _, ...noCsrf } = owner;
    expect((await putStatus(alpha, 'on_hold', noCsrf)).statusCode).toBe(403);
    expect((await query({ tab: 'all', filter: { match: 'all', items: [{ field: 'careStatus', op: 'is', values: ['on_hold'] }] } })).json().total).toBe(0);
  });
});

describe('clients bulk edit', () => {
  const bulk = (payload: Record<string, unknown>, headers = owner) => t.app.inject({ method: 'POST', url: '/api/clients/bulk-update', headers, payload });
  const groupId = async (name: string) => (await t.db.query(`SELECT id FROM price_groups WHERE name = $1`, [name])).rows[0].id as string;
  const state = async (id: string) =>
    (
      await t.db.query(
        `SELECT c.care_status, c.price_group_id,
                coalesce(array_agg(s.name ORDER BY s.name) FILTER (WHERE s.id IS NOT NULL), '{}') AS services
           FROM clients c
           LEFT JOIN client_services cs ON cs.client_id = c.id AND cs.deleted_at IS NULL
           LEFT JOIN services s ON s.id = cs.service_id
          WHERE c.id = $1 GROUP BY c.id`,
        [id],
      )
    ).rows[0];

  it('sets status and price group, adds and removes services, skips unchanged clients, audits ids and counts', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const old = await clientId('Old Client (OC)');
    const brampton = await groupId('Brampton');
    const speech = await serviceId('Speech Therapy');
    const before = await state(alpha);

    const res = await bulk({ ids: [alpha, old, alpha], changes: { careStatus: 'on_hold', priceGroupId: brampton, services: { mode: 'add', serviceIds: [speech] } } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ updated: 2, unchanged: 0, flagged: 0 });
    expect(await state(old)).toMatchObject({ care_status: 'on_hold', price_group_id: brampton, services: ['Speech Therapy'] });
    expect((await state(alpha)).care_status).toBe('on_hold');

    const { rows: perClient } = await t.db.query(
      `SELECT entity_id, metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = ANY($1::text[]) ORDER BY id DESC LIMIT 2`,
      [[alpha, old]],
    );
    const oldAudit = perClient.find((r) => r.entity_id === old)!;
    expect(oldAudit.metadata).toEqual({ changed: ['careStatus', 'priceGroup', 'services'], via: 'bulk', added: 1, removed: 0 });
    const { rows: summary } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'clients.bulk_updated' ORDER BY id DESC LIMIT 1`);
    expect(summary[0].metadata).toEqual({ requested: 2, updated: 2, fields: ['careStatus', 'priceGroup', 'services'] });

    // Same again: nothing to change.
    expect((await bulk({ ids: [alpha, old], changes: { careStatus: 'on_hold' } })).json()).toEqual({ updated: 0, unchanged: 2, flagged: 0 });

    // Remove the service and clear the group; back to active.
    const undo = await bulk({ ids: [old], changes: { careStatus: 'active', priceGroupId: null, services: { mode: 'remove', serviceIds: [speech] } } });
    expect(undo.json()).toEqual({ updated: 1, unchanged: 0, flagged: 0 });
    expect(await state(old)).toMatchObject({ care_status: 'active', price_group_id: null, services: [] });
    await bulk({
      ids: [alpha],
      changes: {
        careStatus: 'active',
        priceGroupId: before.price_group_id,
        ...(before.services.includes('Speech Therapy') ? {} : { services: { mode: 'remove', serviceIds: [speech] } }),
      },
    });
    expect(await state(alpha)).toEqual(before);
  });

  it('changes nothing when a choice or client is bad, and refuses staff and empty edits', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const missing = '00000000-0000-4000-8000-000000000000';
    const before = await state(alpha);
    expect((await bulk({ ids: [alpha], changes: { careStatus: 'discharged', priceGroupId: missing } })).statusCode).toBe(400);
    expect((await bulk({ ids: [alpha], changes: { careStatus: 'discharged', services: { mode: 'add', serviceIds: [await serviceId('Retired Service')] } } })).statusCode).toBe(400);
    expect((await bulk({ ids: [alpha, missing], changes: { careStatus: 'discharged' } })).statusCode).toBe(404);
    expect(await state(alpha)).toEqual(before);

    expect((await bulk({ ids: [alpha], changes: {} })).statusCode).toBe(400);
    expect((await bulk({ ids: [], changes: { careStatus: 'active' } })).statusCode).toBe(400);
    expect((await bulk({ ids: [alpha], changes: { careStatus: 'on_hold' } }, staff)).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _, ...noCsrf } = owner;
    expect((await bulk({ ids: [alpha], changes: { careStatus: 'on_hold' } }, noCsrf)).statusCode).toBe(403);
    expect(await state(alpha)).toEqual(before);
  });
});

describe('new clients', () => {
  it('a client the sync creates starts as New', async () => {
    projects = [...projects, { id: 'p-new', name: 'New Arrival (NA)', archived: false, tasks: [task('Speech Therapy')] }];
    await sync();
    const { rows } = await t.db.query(`SELECT care_status FROM clients WHERE clockify_project_id = 'p-new'`);
    expect(rows[0].care_status).toBe('new');
  });
});
