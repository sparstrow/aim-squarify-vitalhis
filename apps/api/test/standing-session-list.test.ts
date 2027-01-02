import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StandingBulkResult, StandingListResponse, StandingOptions } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-standing-list';
const pw = 'password-1234';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let c1: string;
let c2: string;
let ot: string;
let ann: string;
let bob: string;
let mon: string;
let tue: string;
let ended: string;

const post = (url: string, payload: unknown, role = 'scheduler') =>
  t.app.inject({ method: 'POST', url: `/api/standing-sessions/${url}`, headers: h[role]!, payload: payload as object });
const query = async (body: Record<string, unknown> = {}) => {
  const res = await post('query', body);
  expect(res.statusCode).toBe(200);
  return res.json() as StandingListResponse;
};
const audits = async (action: string) =>
  (await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id`, [action])).rows.map((r) => r.metadata);
const row = async (id: string) =>
  (
    await t.db.query(
      `SELECT staff_id, location, room, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, deleted_at IS NOT NULL AS deleted FROM standing_sessions WHERE id = $1`,
      [id],
    )
  ).rows[0];

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const role of ['scheduler', 'admin', 'accountant', 'staff'] as const) {
    const email = `${role}@example.test`;
    await createUser(t.db, { email, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, email, pw);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const one = async (sql: string, params: unknown[]) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
  ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  const client = (p: string, name: string) => one(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name]);
  c1 = await client('p1', 'Client One');
  c2 = await client('p2', 'Client Two');
  for (const c of [c1, c2]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [c, ot]);
  const staff = (u: string, name: string) =>
    one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, $2, $3, now(), true) RETURNING id`, [WS, u, name]);
  ann = await staff('u-ann', 'Ann');
  bob = await staff('u-bob', 'Bob');
  const standing = (c: string, s: string, weekday: number, start: string, minutes: number, endsOn: string | null = null) =>
    one(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on, ends_on)
       VALUES ($1, $2, $3, $4, $5, $6, 'Brampton', '2026-01-05', $7) RETURNING id`,
      [c, ot, s, weekday, start, minutes, endsOn],
    );
  mon = await standing(c1, ann, 1, '09:00', 120);
  tue = await standing(c2, bob, 2, '10:00', 60);
  ended = await standing(c2, ann, 3, '11:00', 60, '2026-01-31');
  // Clients to avoid, added after it was saved: a warning, so the row is To check.
  await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [bob, c2]);
});
afterAll(async () => t?.close());

describe('standing sessions page', () => {
  it('is for schedule.plan only, on every route', async () => {
    expect((await post('query', {}, 'accountant')).statusCode).toBe(403);
    for (const role of ['accountant', 'staff']) {
      expect((await post('export', { scope: 'all', columns: ['client'], query: {} }, role)).statusCode).toBe(403);
      expect((await post('bulk-update', { ids: [mon], changes: { endsOn: null } }, role)).statusCode).toBe(403);
      expect((await post('bulk-delete', { ids: [mon] }, role)).statusCode).toBe(403);
      expect((await t.app.inject({ method: 'GET', url: '/api/standing-sessions/options', headers: h[role]! })).statusCode).toBe(403);
    }
  });

  it('lists current ones by day, with tab counts, checks and an audit event without names', async () => {
    const res = await query();
    expect(res.rows.map((r) => [r.clientName, r.weekday])).toEqual([
      ['Client One', 1],
      ['Client Two', 2],
    ]);
    expect(res.tabCounts).toEqual({ current: 2, to_check: 1, ended: 1, all: 3 });
    expect(res.summary).toEqual({ count: 2, minutes: 180, withWarnings: 1 });
    expect(res.rows[1]!.warnings).toContainEqual({ kind: 'client_excluded' });
    expect((await query({ tab: 'to_check' })).rows.map((r) => r.id)).toEqual([tue]);
    expect((await query({ tab: 'ended' })).rows.map((r) => r.id)).toEqual([ended]);
    const last = (await audits('standing_sessions.viewed')).at(-1)!;
    expect(last).toEqual({ count: 1, page: 1, tab: 'ended', groupBy: 'none', hasSearch: false, filterFields: [], conditionCount: 0 });
  });

  it('searches, filters, sorts, groups and counts values, never logging the text', async () => {
    expect((await query({ search: 'two', tab: 'all' })).rows.map((r) => r.id)).toEqual([tue, ended]);
    expect((await query({ filter: { match: 'all', items: [{ field: 'staff', op: 'is', values: ['ann'] }] } })).rows.map((r) => r.id)).toEqual([mon]);
    expect((await query({ filter: { match: 'all', items: [{ field: 'weekday', op: 'is', values: ['2'] }] } })).rows.map((r) => r.id)).toEqual([tue]);
    expect((await query({ sort: { key: 'duration', dir: 'asc' } })).rows.map((r) => r.id)).toEqual([tue, mon]);
    expect((await query({ tab: 'all', groupBy: 'client' })).groups).toEqual([
      { key: 'Client One', count: 1, minutes: 120 },
      { key: 'Client Two', count: 2, minutes: 120 },
    ]);
    expect((await query()).facets.staff).toEqual([
      { value: 'Ann', count: 1 },
      { value: 'Bob', count: 1 },
    ]);
    // Counts follow the tab; the lists have everyone, and every warning.
    const inEnded = (await query({ tab: 'ended' })).facets;
    expect(inEnded.staff).toContainEqual({ value: 'Bob', count: 0 });
    expect(inEnded.client).toContainEqual({ value: 'Client One', count: 0 });
    expect(inEnded.start.map((b) => b.value)).toEqual(['09:00', '10:00', '11:00']);
    expect(inEnded.checks).toContainEqual({ value: 'client_excluded', count: 0 });
    expect(JSON.stringify(await audits('standing_sessions.viewed'))).not.toMatch(/"two"|"ann"|Client One|Client Two/i);
  });

  it('shows only the ones with a warning, following the tab, search and filters', async () => {
    const flagged = await query({ tab: 'all', onlyWarnings: true });
    expect(flagged.rows.map((r) => r.id)).toEqual([tue]);
    expect(flagged.summary).toMatchObject({ count: 1, withWarnings: 1 });
    expect(flagged.tabCounts).toEqual({ current: 1, to_check: 1, ended: 0, all: 1 });
    expect((await audits('standing_sessions.viewed')).at(-1)).toMatchObject({ onlyWarnings: true, count: 1 });
    // The number follows what is listed, with the button off too.
    expect((await query({ search: 'one' })).summary).toMatchObject({ count: 1, withWarnings: 0 });
    expect((await query({ search: 'one', onlyWarnings: true })).rows).toEqual([]);
    expect((await query({ tab: 'ended' })).summary.withWarnings).toBe(0);
  });

  it('lists one therapist’s or one client’s, for their profile', async () => {
    const mine = await query({ staffId: ann, tab: 'all' });
    expect(mine.rows.map((r) => r.id)).toEqual([mon, ended]);
    expect(mine.tabCounts).toEqual({ current: 1, to_check: 0, ended: 1, all: 2 });
    expect(mine.facets.staff).toBeDefined();
    expect((await audits('standing_sessions.viewed')).at(-1)).toMatchObject({ staffId: ann, count: 2 });
    expect((await query({ clientId: c2, tab: 'all' })).rows.map((r) => r.id)).toEqual([tue, ended]);
    // With a filter too: its values are bound after the person.
    expect((await query({ staffId: ann, tab: 'all', filter: { match: 'all', items: [{ field: 'weekday', op: 'is', values: ['1'] }] } })).rows.map((r) => r.id)).toEqual([mon]);
  });

  it('gives a therapist only their own, without the warnings, whatever they ask for', async () => {
    const mine = async (body: object = {}) => {
      const res = await post('query', body, 'staff');
      expect(res.statusCode).toBe(200);
      return res.json() as StandingListResponse;
    };
    // Not linked to a staff member: nothing.
    expect(await mine()).toMatchObject({ rows: [], own: { linkedStaff: 0 } });
    await t.db.query(`UPDATE staff SET user_id = (SELECT id FROM users WHERE email = 'staff@example.test') WHERE id = $1`, [bob]);
    const res = await mine({ tab: 'all' });
    expect(res.rows.map((r) => [r.id, r.staffName, r.warnings])).toEqual([[tue, 'Bob', []]]);
    expect(res).toMatchObject({ own: { linkedStaff: 1 }, tabCounts: { current: 1, to_check: 0, ended: 0, all: 1 }, summary: { count: 1, withWarnings: 0 } });
    // Nothing about anyone else, in the filter values either.
    expect(JSON.stringify(res)).not.toMatch(/Ann|Client One/);
    expect((await mine({ tab: 'all', staffId: ann })).rows).toEqual([]);
    expect((await mine({ tab: 'all', clientId: c1 })).rows).toEqual([]);
    expect((await mine({ onlyWarnings: true })).rows).toEqual([]);
    expect((await audits('standing_sessions.viewed')).at(-1)).toMatchObject({ own: true });
    // To look at only.
    expect((await t.app.inject({ method: 'DELETE', url: `/api/clients/${c2}/standing-sessions/${tue}`, headers: h.staff! })).statusCode).toBe(403);
    // The planner still gets everything, with the warnings.
    expect((await query()).own).toBeUndefined();
    await t.db.query(`UPDATE staff SET user_id = NULL WHERE id = $1`, [bob]);
  });

  it('gives the clients and therapists to pick from', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/standing-sessions/options', headers: h.scheduler! });
    const body = res.json() as StandingOptions;
    expect(body.clients.map((c) => c.name)).toEqual(['Client One', 'Client Two']);
    expect(body.staff.map((s) => s.name)).toEqual(['Ann', 'Bob']);
    expect((await audits('standing_sessions.options_viewed')).at(-1)).toEqual({ clients: 2, staff: 2 });
  });

  it('lists the services each therapist offers, leaving out removed ones', async () => {
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source) VALUES ($1, $2, 'user')`, [ann, ot]);
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source, deleted_at) VALUES ($1, $2, 'user', now())`, [bob, ot]);
    const res = await t.app.inject({ method: 'GET', url: '/api/standing-sessions/options', headers: h.scheduler! });
    const body = res.json() as StandingOptions;
    expect(body.staff.map((s) => [s.name, s.serviceIds])).toEqual([
      ['Ann', [ot]],
      ['Bob', []],
    ]);
    await t.db.query(`DELETE FROM staff_services WHERE staff_id = ANY($1::uuid[])`, [[ann, bob]]);
  });

  it('exports to Excel only with data.export', async () => {
    // Schedulers don't have data.export by default; admins do.
    expect((await post('export', { scope: 'all', columns: ['client'], query: {} })).statusCode).toBe(403);
    const res = await post('export', { scope: 'all', columns: ['client', 'day', 'start', 'end', 'checks'], query: { tab: 'all' } }, 'admin');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect((await post('export', { scope: 'selected', columns: ['client', 'startsOn'], ids: [mon] }, 'admin')).statusCode).toBe(200);
    expect((await audits('standing_sessions.exported')).map((m) => [m.scope, m.count])).toEqual([
      ['all', 3],
      ['selected', 1],
    ]);
  });

  it('sorts and filters by time and by what needs checking', async () => {
    const ids = async (body: Record<string, unknown>) => (await query({ tab: 'all', ...body })).rows.map((r) => r.id);
    const where = (field: string, values: string[], op = 'is') => ({ filter: { match: 'all', items: [{ field, op, values }] } });
    expect(await ids({ sort: { key: 'time', dir: 'desc' } })).toEqual([ended, tue, mon]);
    expect(await ids(where('start', ['10:00']))).toEqual([tue]);
    // Only the client to avoid is a warning on its own; the others have none but "no hours".
    expect(await ids(where('checks', ['client_excluded']))).toContain(tue);
    expect(await ids(where('checks', ['client_excluded'], 'is_not'))).not.toContain(tue);
    expect((await ids({ sort: { key: 'checks', dir: 'asc' } }))[0]).toBe(tue);
    for (const key of ['location', 'room']) expect(await ids({ sort: { key, dir: 'asc' } })).toHaveLength(3);
    expect((await query({ tab: 'all' })).facets.start.map((b) => b.value)).toEqual(['09:00', '10:00', '11:00']);
  });

  it('changes several at once, one refusal not stopping the rest', async () => {
    // Bob can't be booked with Client Two, so the ended one (with Ann) can't move to him; Monday's can.
    const res = (await post('bulk-update', { ids: [mon, ended], changes: { staffId: bob } })).json() as StandingBulkResult;
    expect(res).toMatchObject({ done: 1, unchanged: 0, failed: 1 });
    expect(res.results[1]).toMatchObject({ id: ended, status: 'failed' });
    expect((await row(mon)).staff_id).toBe(bob);
    expect((await row(ended)).staff_id).toBe(ann);
    expect((await audits('client.standing_session_updated')).at(-1)).toEqual({ standingSessionId: mon, changed: ['staff'], bulk: true });

    const place = (await post('bulk-update', { ids: [mon, tue], changes: { place: { location: 'Mississauga', room: 'A' }, endsOn: '2027-06-30' } })).json() as StandingBulkResult;
    expect(place).toMatchObject({ done: 2, failed: 0 });
    expect(await row(tue)).toMatchObject({ location: 'Mississauga', room: 'A', ends_on: '2027-06-30' });
    expect(((await post('bulk-update', { ids: [tue], changes: { endsOn: '2027-06-30' } })).json() as StandingBulkResult).unchanged).toBe(1);
    const early = (await post('bulk-update', { ids: [tue], changes: { endsOn: '2025-01-01' } })).json() as StandingBulkResult;
    expect(early.results[0]).toMatchObject({ status: 'failed', message: 'The end date is before the start date.' });
    expect((await post('bulk-update', { ids: [tue], changes: {} })).statusCode).toBe(400);
  });

  it('removes several at once (soft delete)', async () => {
    const res = (await post('bulk-delete', { ids: [tue, ended, '00000000-0000-4000-8000-000000000000'] })).json() as StandingBulkResult;
    expect(res).toMatchObject({ done: 2, failed: 1 });
    expect((await row(tue)).deleted).toBe(true);
    expect((await query({ tab: 'all' })).rows.map((r) => r.id)).toEqual([mon]);
    expect((await audits('client.standing_session_deleted')).at(-1)).toEqual({ standingSessionId: ended, bulk: true });
  });

  it('saves table views for it', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/table-views',
      headers: h.scheduler!,
      payload: { table: 'standing_sessions', name: 'Mine', config: { tab: 'to_check' } },
    });
    expect(res.statusCode).toBe(201);
    expect((await t.app.inject({ method: 'GET', url: '/api/table-views?table=standing_sessions', headers: h.accountant! })).statusCode).toBe(403);
  });
});
