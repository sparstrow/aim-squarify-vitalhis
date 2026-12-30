import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { ClockifyError, createClockifyClient, type ClockifyClient } from '../src/clockify/client.ts';
import { runClockifySync, syncWorkspace } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-main';
const WS2 = 'ws-second';
const DAY = 86_400_000;
const LOC = 'cf-location';
const ROOM = 'cf-room';
const withLocation = (value: unknown, room?: unknown) => ({
  customFields: [{ customFieldId: 'cf-other', value: 'Brampton' }, { customFieldId: LOC, value }, ...(room === undefined ? [] : [{ customFieldId: ROOM, value: room }])],
});

function entry(id: string, startIso: string, over: Record<string, unknown> = {}) {
  const start = new Date(startIso);
  return {
    _id: id,
    description: '',
    userId: 'u1',
    userName: 'Therapist One',
    projectId: 'p1',
    projectName: 'Client Alpha (CA)',
    taskId: 't1',
    taskName: 'Speech Therapy - Clinic',
    billable: true,
    timeInterval: { start: start.toISOString(), end: new Date(start.getTime() + 3600_000).toISOString(), duration: 3600 },
    rate: 16000,
    amount: 16000,
    tags: [{ _id: 'tag1', name: 'in-person' }],
    ...over,
  };
}

/** In-memory Clockify: entries per workspace, filtered by start like the real report. */
class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  entries = new Map<string, Record<string, unknown>[]>();
  fail: Error | null = null;
  async listWorkspaces() {
    return [
      { id: WS, name: 'Main Clinic' },
      { id: WS2, name: 'Second Clinic' },
    ];
  }
  async listCustomFields() {
    return [
      { id: LOC, name: 'Location', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
      { id: ROOM, name: 'Room no.', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
    ];
  }
  // Editing is tested in appointment-edit.test.ts.
  getEntry = (): never => {
    throw new Error('not used');
  };
  updateEntry = async () => {};
  listProjects = async () => [];
  listTasks = async () => [];
  listTags = async () => [];
  deleteEntry = async () => {};
  createEntry = async (): Promise<never> => {
    throw new Error("not used");
  };
  listProjectsForSync = async () => [];
  async detailedReport(ws: string, start: Date, end: Date) {
    if (this.fail) throw this.fail;
    return (this.entries.get(ws) ?? []).filter((e) => {
      const s = new Date((e.timeInterval as { start: string }).start).getTime();
      // Pass malformed entries through, as Clockify would.
      return Number.isNaN(s) || (s >= start.getTime() && s < end.getTime());
    });
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const syncRequests: string[] = [];
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: 'staff-password-123' };

const now = Date.now();
const iso = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
const sync = (opts: { from?: Date; to?: Date } = {}) =>
  runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual', ...opts });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'test-key', CLOCKIFY_WORKSPACE_IDS: `${WS},${WS2}`, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30', CLOCKIFY_LOCATION_FIELD_ID: LOC, CLOCKIFY_ROOM_FIELD_ID: ROOM }, {
    requestClockifySync: async (userId) => void syncRequests.push(userId),
  });
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
});
afterAll(async () => t?.close());

describe('sync', () => {
  beforeEach(() => {
    fake.fail = null;
  });

  it('inserts new entries and records the run', async () => {
    fake.entries.set(WS, [entry('e1', iso(1)), entry('e2', iso(2), { billable: false, amount: 0 }), entry('e3', iso(3))]);
    fake.entries.set(WS2, [entry('x1', iso(1.5), { projectName: 'Client Beta (CB)', amount: 9000, rate: 9000 })]);
    const results = await sync();
    expect(results).toMatchObject([
      { workspaceId: WS, status: 'succeeded', fetched: 3, inserted: 3, updated: 0, removed: 0 },
      { workspaceId: WS2, status: 'succeeded', fetched: 1, inserted: 1 },
    ]);
    const { rows } = await t.db.query(`SELECT * FROM clockify_time_entries WHERE clockify_id = 'e1'`);
    expect(rows[0]).toMatchObject({
      workspace_id: WS,
      project_name: 'Client Alpha (CA)',
      task_name: 'Speech Therapy - Clinic',
      user_name: 'Therapist One',
      duration_seconds: 3600,
      billable: true,
      amount_cents: '16000',
      currency: 'CAD',
      tags: ['in-person'],
    });
    const { rows: ws } = await t.db.query(`SELECT name FROM clockify_workspaces WHERE id = $1`, [WS]);
    expect(ws[0].name).toBe('Main Clinic');
    const { rows: runs } = await t.db.query(`SELECT status, inserted_count FROM clockify_sync_runs WHERE workspace_id = $1 ORDER BY id DESC LIMIT 1`, [WS]);
    expect(runs[0]).toEqual({ status: 'succeeded', inserted_count: 3 });
  });

  it('does nothing when nothing changed', async () => {
    const [r] = await sync();
    expect(r).toMatchObject({ fetched: 3, inserted: 0, updated: 0, removed: 0 });
  });

  it('picks up edits and deletions, and restores an entry that comes back', async () => {
    const e2 = entry('e2', iso(2), { billable: false, amount: 0 });
    fake.entries.set(WS, [entry('e1', iso(1), { taskName: 'OT - Clinic' }), entry('e3', iso(3))]);
    expect((await sync())[0]).toMatchObject({ updated: 1, removed: 1 });
    const { rows } = await t.db.query(`SELECT clockify_id, task_name, deleted_in_source_at IS NOT NULL AS gone FROM clockify_time_entries WHERE workspace_id = $1 ORDER BY clockify_id`, [WS]);
    expect(rows).toEqual([
      { clockify_id: 'e1', task_name: 'OT - Clinic', gone: false },
      { clockify_id: 'e2', task_name: 'Speech Therapy - Clinic', gone: true },
      { clockify_id: 'e3', task_name: 'Speech Therapy - Clinic', gone: false },
    ]);
    fake.entries.set(WS, [entry('e1', iso(1), { taskName: 'OT - Clinic' }), e2, entry('e3', iso(3))]);
    expect((await sync())[0]).toMatchObject({ inserted: 0, updated: 1, removed: 0 });
  });

  it('only treats entries inside the window as removed', async () => {
    fake.entries.set(WS, [...fake.entries.get(WS)!, entry('old', iso(90))]);
    await sync({ from: new Date(now - 100 * DAY) });
    fake.entries.set(WS, fake.entries.get(WS)!.filter((e) => e._id !== 'old'));
    expect((await sync())[0]!.removed).toBe(0); // 30-day window doesn't reach 90 days back
    const { rows } = await t.db.query(`SELECT deleted_in_source_at FROM clockify_time_entries WHERE clockify_id = 'old'`);
    expect(rows[0].deleted_in_source_at).toBeNull();
  });

  it('keeps malformed entries from being marked removed', async () => {
    const good = fake.entries.get(WS)!;
    fake.entries.set(WS, [...good.filter((e) => e._id !== 'e3'), { _id: 'e3', timeInterval: { start: 'not-a-date' } }]);
    const [r] = await sync();
    expect(r).toMatchObject({ status: 'succeeded', removed: 0 });
    const { rows } = await t.db.query(`SELECT error FROM clockify_sync_runs WHERE workspace_id = $1 ORDER BY id DESC LIMIT 1`, [WS]);
    expect(rows[0].error).toMatch(/1 entry was skipped/);
    fake.entries.set(WS, good);
  });

  it('records a failure without touching data, and without leaking details', async () => {
    fake.fail = new ClockifyError('Clockify rejected the API key. Check CLOCKIFY_API_KEY.', 401);
    const [r] = await sync();
    expect(r).toMatchObject({ status: 'failed', error: 'Clockify rejected the API key. Check CLOCKIFY_API_KEY.' });
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM clockify_time_entries WHERE deleted_in_source_at IS NOT NULL AND workspace_id = $1`, [WS]);
    expect(rows[0].n).toBe(0);
    const { rows: a } = await t.db.query(`SELECT outcome FROM audit_log WHERE action = 'clockify.sync.failed' ORDER BY id DESC LIMIT 1`);
    expect(a[0].outcome).toBe('failure');

    fake.fail = new Error('socket hang up at 10.0.0.5 with body {"name":"Client Alpha"}');
    const [r2] = await sync();
    expect(r2!.error).not.toMatch(/Client Alpha|10\.0\.0\.5/);
  });

  it('skips a workspace that is already syncing', async () => {
    const other = new pg.Client({ connectionString: t.config.database.url });
    await other.connect();
    await other.query('SELECT pg_advisory_lock(hashtext($1))', [`clockify-sync:${WS}`]);
    try {
      const [r] = await sync();
      expect(r!.status).toBe('skipped');
    } finally {
      await other.end();
    }
  });
});

describe('appointments API', () => {
  const range = { from: new Date(now - 30 * DAY).toISOString(), to: new Date(now + DAY).toISOString() };
  const query = async (headers: Record<string, string>, body: Record<string, unknown> = {}) =>
    t.app.inject({ method: 'POST', url: '/api/appointments/query', headers, payload: { ...range, ...body } });

  it('lists synced sessions newest first, with totals, excluding removed ones', async () => {
    fake.entries.set(WS, [entry('e1', iso(1)), entry('e3', iso(3))]); // e2 removed in Clockify
    await sync();
    const res = await query(await signIn(t, OWNER.email, OWNER.password));
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.appointments.map((a: { clientName: string }) => a.clientName)).toEqual(['Client Alpha (CA)', 'Client Beta (CB)', 'Client Alpha (CA)']);
    expect(body.appointments[0]).toMatchObject({ serviceName: 'Speech Therapy - Clinic', staffName: 'Therapist One', durationSeconds: 3600, amountCents: 16000, billable: true, tags: ['in-person'] });
    expect(body.appointments[0]).not.toHaveProperty('description');
    expect(body.summary).toEqual({ count: 3, totalSeconds: 10800, billableSeconds: 10800, billableAmountCents: 41000, currency: 'CAD' });
  });

  it('filters by search text, and pages by number', async () => {
    const h = await signIn(t, OWNER.email, OWNER.password);
    expect((await query(h, { search: 'beta' })).json().summary.count).toBe(1);
    expect((await query(h, { search: '100%' })).json().summary.count).toBe(0);

    const p1 = (await query(h, { pageSize: 100 })).json();
    expect(p1).toMatchObject({ page: 1, pageSize: 100, summary: { count: 3 } });
    expect(p1.appointments).toHaveLength(3);
    const p2 = (await query(h, { page: 2 })).json();
    expect(p2.appointments).toHaveLength(0);
    expect(p2.summary.count).toBe(3); // totals on every page, for the page count
    expect((await query(h, { pageSize: 50 })).statusCode).toBe(400);
    expect((await query(h, { page: 0 })).statusCode).toBe(400);
  });

  it('audits every read without storing the search text', async () => {
    const h = await signIn(t, OWNER.email, OWNER.password);
    await query(h, { search: 'Alpha' });
    const { rows } = await t.db.query(`SELECT actor_email, metadata FROM audit_log WHERE action = 'appointments.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].actor_email).toBe(OWNER.email);
    expect(rows[0].metadata.hasSearch).toBe(true);
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/alpha/i);
  });

  it('shows unlinked staff no sessions, and refuses them syncing', async () => {
    const h = await signIn(t, STAFF.email, STAFF.password);
    const res = await query(h);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ appointments: [], own: { linkedStaff: 0 } });
    expect((await t.app.inject({ method: 'POST', url: '/api/clockify/sync', headers: h })).statusCode).toBe(403);
  });

  it('rejects an inverted date range', async () => {
    const res = await query(await signIn(t, OWNER.email, OWNER.password), { from: range.to, to: range.from });
    expect(res.statusCode).toBe(400);
  });

  it('reports sync status per workspace', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/clockify/sync-status', headers: await signIn(t, OWNER.email, OWNER.password) });
    const body = res.json();
    expect(body.configured).toBe(true);
    expect(body.workspaces.map((w: { name: string }) => w.name)).toEqual(['Main Clinic', 'Second Clinic']);
    expect(body.workspaces[0].lastRun.status).toBe('succeeded');
    expect(body.workspaces[0].lastSuccessAt).not.toBeNull();
  });

  it('queues a manual sync for owners', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/clockify/sync', headers: await signIn(t, OWNER.email, OWNER.password) });
    expect(res.statusCode).toBe(202);
    expect(syncRequests).toHaveLength(1);
  });
});

describe('location and room', () => {
  const range = { from: new Date(now - 30 * DAY).toISOString(), to: new Date(now + DAY).toISOString() };
  const locationOf = async (id: string) =>
    (await t.db.query(`SELECT location FROM clockify_time_entries WHERE clockify_id = $1`, [id])).rows[0].location;
  const roomOf = async (id: string) => (await t.db.query(`SELECT room FROM clockify_time_entries WHERE clockify_id = $1`, [id])).rows[0].room;

  it('reads the location from the configured custom field, tidied, and empty as not set', async () => {
    fake.entries.set(WS, [
      entry('l1', iso(1), withLocation('  Mississauga ', ' Room  2 ')),
      entry('l2', iso(2), withLocation('brampton', 'room 1')),
      entry('l3', iso(3), withLocation('Brampton', 'Room 1')),
      entry('l4', iso(4), withLocation('   ')),
      entry('l5', iso(5), withLocation(null)),
      entry('l6', iso(6)),
      entry('l7', iso(7), withLocation('Main   Street')),
    ]);
    fake.entries.set(WS2, []);
    await sync();
    expect(await locationOf('l1')).toBe('Mississauga');
    expect(await locationOf('l2')).toBe('brampton');
    expect(await locationOf('l4')).toBeNull();
    expect(await locationOf('l5')).toBeNull();
    expect(await locationOf('l6')).toBeNull(); // no custom fields at all; other fields are ignored
    expect(await locationOf('l7')).toBe('Main Street');
    expect(await roomOf('l1')).toBe('Room 2');
    expect(await roomOf('l2')).toBe('room 1');
    expect(await roomOf('l4')).toBeNull();
  });

  it('picks up a location filled in later in Clockify', async () => {
    fake.entries.set(WS, fake.entries.get(WS)!.map((e) => (e._id === 'l5' ? { ...e, ...withLocation('Brampton') } : e)));
    expect((await sync())[0]).toMatchObject({ updated: 1 });
    expect(await locationOf('l5')).toBe('Brampton');
  });

  it('lists locations and rooms case-insensitively with counts, and filters by one or by not set', async () => {
    const h = await signIn(t, OWNER.email, OWNER.password);
    const res = await t.app.inject({ method: 'GET', url: '/api/appointments/filter-options', headers: h });
    expect(res.json().room).toEqual({ enabled: true, values: [{ name: 'Room 1', count: 2 }, { name: 'Room 2', count: 1 }], notSetCount: 5 });
    expect(res.json().location).toEqual({
      enabled: true,
      values: [
        { name: 'Brampton', count: 3 },
        { name: 'Main Street', count: 1 },
        { name: 'Mississauga', count: 1 },
      ],
      notSetCount: 3, // l4, l6 and the 90-day-old entry: counts are all-time, not the date range
    });
    const query = (body: Record<string, unknown>) =>
      t.app.inject({ method: 'POST', url: '/api/appointments/query', headers: h, payload: { ...range, ...body } });
    const brampton = (await query({ location: 'BRAMPTON' })).json();
    expect(brampton.summary.count).toBe(3);
    expect(brampton.appointments.every((a: { location: string }) => a.location.toLowerCase() === 'brampton')).toBe(true);
    const notSet = (await query({ location: null })).json();
    expect(notSet.appointments.map((a: { location: null }) => a.location)).toEqual([null, null]);
    expect((await query({})).json().summary.count).toBe(7);
    expect((await query({ location: '' })).statusCode).toBe(400);
    const room1 = (await query({ room: 'ROOM 1' })).json();
    expect(room1.appointments.map((a: { room: string }) => a.room)).toEqual(['room 1', 'Room 1']);
    expect((await query({ room: null, location: 'Brampton' })).json().summary.count).toBe(1); // l5
    expect((await query({ room: 'Room 2', location: 'Brampton' })).json().summary.count).toBe(0);
  });

  it('records the filter kinds in the audit, not the names', async () => {
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointments.viewed' ORDER BY id DESC LIMIT 3`);
    expect(rows.map((r) => [r.metadata.location, r.metadata.room])).toEqual([['one', 'one'], ['one', 'not_set'], ['all', 'one']]);
    expect(JSON.stringify(rows.map((r) => r.metadata))).not.toMatch(/brampton|room \d/i);
  });

  it('re-derives every location when the field changes', async () => {
    const deps = { db: t.db, config: { ...t.config, clockify: { ...t.config.clockify, locationFieldId: 'cf-other' } }, client: fake };
    await syncWorkspace(deps, WS, { from: new Date(now - 2 * DAY), to: new Date(now) }, { trigger: 'cli' });
    expect(await locationOf('l6')).toBeNull();
    expect(await locationOf('l7')).toBe('Brampton'); // outside the synced window, still re-derived
    await sync(); // back to the configured field
    expect(await locationOf('l7')).toBe('Main Street');
  });

  it('gives unlinked staff no location or room values', async () => {
    const h = await signIn(t, STAFF.email, STAFF.password);
    const res = await t.app.inject({ method: 'GET', url: '/api/appointments/filter-options', headers: h });
    expect(res.statusCode).toBe(200);
    expect(res.json().location.values).toEqual([]);
  });
});

describe('Clockify client', () => {
  it('pages through the detailed report and retries on rate limits', async () => {
    const calls: { page: number; start: string; end: string }[] = [];
    let limited = false;
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (!limited) {
        limited = true;
        return new Response('slow down', { status: 429, headers: { 'retry-after': '0.01' } });
      }
      calls.push({ page: body.detailedFilter.page, start: body.dateRangeStart, end: body.dateRangeEnd });
      const n = body.detailedFilter.page === 1 ? 1000 : 3;
      return Response.json({ timeentries: Array.from({ length: n }, (_, i) => ({ _id: `${body.detailedFilter.page}-${i}` })) });
    }) as typeof fetch;
    const client = createClockifyClient({ apiKey: 'k', apiUrl: 'https://api.test', reportsUrl: 'https://reports.test', fetch: fakeFetch });
    const out = await client.detailedReport('ws', new Date('2026-01-01T00:00:00Z'), new Date('2026-02-01T00:00:00Z'));
    expect(out).toHaveLength(1003);
    expect(calls.map((c) => c.page)).toEqual([1, 2]);
    expect(calls[0]!.end).toBe('2026-01-31T23:59:59.999Z');
  });

  it('turns HTTP errors into safe messages', async () => {
    const client = createClockifyClient({
      apiKey: 'k',
      apiUrl: 'https://api.test',
      reportsUrl: 'https://reports.test',
      fetch: (async () => new Response('{"message":"secret detail"}', { status: 401 })) as typeof fetch,
    });
    await expect(client.listWorkspaces()).rejects.toThrow('Clockify rejected the API key. Check CLOCKIFY_API_KEY.');
  });
});

describe('not configured', () => {
  it('refuses a manual sync with a clear message', async () => {
    const t2 = await setup();
    try {
      await createUser(t2.db, OWNER, { userId: null, via: 'cli' });
      const res = await t2.app.inject({ method: 'POST', url: '/api/clockify/sync', headers: await signIn(t2, OWNER.email, OWNER.password) });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('not_configured');
      const opts = await t2.app.inject({ method: 'GET', url: '/api/appointments/filter-options', headers: await signIn(t2, OWNER.email, OWNER.password) });
      const off = { enabled: false, values: [], notSetCount: 0 };
      expect(opts.json()).toEqual({ location: off, room: off });
    } finally {
      await t2.close();
    }
  });
});

describe('Clockify date snapping', () => {
  /**
   * The real report API turns the requested instants into calendar dates (UTC)
   * and then returns whole days in the workspace's time zone (here UTC-5).
   */
  class SnappingClockify extends FakeClockify {
    override async detailedReport(ws: string, start: Date, end: Date) {
      const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      const offset = 5 * 3600_000;
      const effStart = day(start) + offset;
      const effEnd = day(new Date(end.getTime())) + DAY + offset;
      return (this.entries.get(ws) ?? []).filter((e) => {
        const s = new Date((e.timeInterval as { start: string }).start).getTime();
        return s >= effStart && s < effEnd;
      });
    }
  }

  it('never marks entries near the window edges as removed', async () => {
    const ws = 'ws-tz';
    await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'TZ') ON CONFLICT DO NOTHING`, [ws]);
    const snapping = new SnappingClockify();
    // 03:00 UTC is the previous evening in UTC-5; a window starting at 02:00 UTC
    // used to miss it and wrongly flag it as deleted.
    snapping.entries.set(ws, [entry('edge-1', '2026-06-10T03:00:00Z'), entry('mid-1', '2026-06-15T15:00:00Z')]);
    const deps = { db: t.db, config: t.config, client: snapping };
    const wide = await syncWorkspace(deps, ws, { from: new Date('2026-06-01T00:00:00Z'), to: new Date('2026-06-30T00:00:00Z') }, { trigger: 'cli' });
    expect(wide).toMatchObject({ inserted: 2 });
    const narrow = await syncWorkspace(deps, ws, { from: new Date('2026-06-10T02:00:00Z'), to: new Date('2026-06-20T00:00:00Z') }, { trigger: 'cli' });
    expect(narrow).toMatchObject({ status: 'succeeded', removed: 0, fetched: 2 });
  });
});

describe('Clockify plan limits and response quirks', () => {
  /** Like a plan that refuses report ranges longer than 10 days. */
  class ShortRangeClockify extends FakeClockify {
    requests = 0;
    override async detailedReport(ws: string, start: Date, end: Date) {
      this.requests++;
      if (end.getTime() - start.getTime() > 10 * DAY) {
        throw new ClockifyError("Clockify's plan for this workspace doesn't allow this date range.", 400, 'plan_date_range');
      }
      return super.detailedReport(ws, start, end);
    }
  }

  it('splits ranges the plan refuses, without losing or wrongly removing entries', async () => {
    const ws = 'ws-free';
    await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Free plan') ON CONFLICT DO NOTHING`, [ws]);
    const client = new ShortRangeClockify();
    client.entries.set(ws, [entry('f-1', iso(2)), entry('f-2', iso(12)), entry('f-3', iso(25)), entry('f-4', iso(39))]);
    const window = { from: new Date(now - 40 * DAY), to: new Date(now + DAY) };
    const r = await syncWorkspace({ db: t.db, config: t.config, client }, ws, window, { trigger: 'cli' });
    expect(r).toMatchObject({ status: 'succeeded', fetched: 4, inserted: 4, removed: 0 });
    expect(client.requests).toBeGreaterThan(2);
  });

  it('ignores key-order differences between calls', async () => {
    const ws = 'ws-order';
    await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Order') ON CONFLICT DO NOTHING`, [ws]);
    const window = { from: new Date(now - 5 * DAY), to: new Date(now + DAY) };
    const original = entry('o-1', iso(1), { customFields: [{ customFieldId: 'a', value: null }, { customFieldId: 'b', value: 'X' }] });
    const client = new FakeClockify();
    client.entries.set(ws, [original]);
    await syncWorkspace({ db: t.db, config: t.config, client }, ws, window, { trigger: 'cli' });
    // Same values: keys reversed at every level, array items reversed.
    const reverse = (v: unknown): unknown =>
      Array.isArray(v)
        ? [...v].reverse().map(reverse)
        : v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverse(x)]))
          : v;
    client.entries.set(ws, [reverse({ ...original, customFields: [{ customFieldId: 'a', value: null }, { customFieldId: 'b', value: 'X' }] }) as Record<string, unknown>]);
    const r = await syncWorkspace({ db: t.db, config: t.config, client }, ws, window, { trigger: 'cli' });
    expect(r).toMatchObject({ fetched: 1, inserted: 0, updated: 0, removed: 0 });
  });

  it('classifies the plan error from the HTTP response', async () => {
    const client = createClockifyClient({
      apiKey: 'k',
      apiUrl: 'https://api.test',
      reportsUrl: 'https://reports.test',
      fetch: (async () =>
        new Response(JSON.stringify({ code: 501, message: "Your workspace's subscription plan doesn't support the selected date range." }), { status: 400 })) as typeof fetch,
    });
    await expect(client.detailedReport('ws', new Date(), new Date(Date.now() + DAY))).rejects.toMatchObject({ code: 'plan_date_range', status: 400 });
  });
});
