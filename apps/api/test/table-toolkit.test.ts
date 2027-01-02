import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-tk';
const LOC = 'cf-loc';
const ROOM = 'cf-room';

const OWNER_A = { email: 'ownera@example.test', name: 'Owner A', role: 'owner' as const, password: 'owner-a-password-123' };
const OWNER_B = { email: 'ownerb@example.test', name: 'Owner B', role: 'admin' as const, password: 'owner-b-password-123' };
const STAFF = { email: 'stafftk@example.test', name: 'Staff', role: 'staff' as const, password: 'staff-password-123' };

function makeEntry(
  id: string,
  startIso: string,
  opts: {
    client?: string | null;
    service?: string | null;
    staff?: string | null;
    durationSec?: number;
    billable?: boolean;
    amount?: number;
    location?: string | null;
    room?: string | null;
  } = {},
) {
  const start = new Date(startIso);
  const dur = opts.durationSec ?? 3600;
  return {
    _id: id,
    description: '',
    userId: 'u1',
    userName: opts.staff === undefined ? 'Therapist One' : opts.staff,
    projectId: opts.client === null ? null : 'p1',
    projectName: opts.client === undefined ? 'Alice Child' : opts.client,
    taskId: opts.service === null ? null : 't1',
    taskName: opts.service === undefined ? 'Speech Therapy' : opts.service,
    billable: opts.billable ?? true,
    timeInterval: { start: start.toISOString(), end: new Date(start.getTime() + dur * 1000).toISOString(), duration: dur },
    rate: opts.amount ?? 16000,
    amount: opts.amount ?? (opts.billable === false ? 0 : 16000),
    customFields: [
      ...(opts.location !== undefined ? [{ customFieldId: LOC, value: opts.location }] : []),
      ...(opts.room !== undefined ? [{ customFieldId: ROOM, value: opts.room }] : []),
    ],
  };
}

const seedEntries = [
  // June 10, 2026 in America/Toronto (EDT = UTC-4)
  makeEntry('a1', '2026-06-10T14:00:00Z', { client: 'Alice Child', service: 'Speech Therapy', staff: 'Dr. Maya', durationSec: 3600, billable: true, amount: 16000, location: 'Brampton', room: 'Room 1' }),
  makeEntry('a2', '2026-06-10T16:00:00Z', { client: 'Alice Child', service: 'OT - Clinic', staff: 'Dr. Leo', durationSec: 1800, billable: false, amount: 0, location: 'brampton', room: 'Room 2' }),
  // June 11, 2026 in Toronto (03:30 UTC on June 12 is still June 11 23:30 EDT!)
  makeEntry('a3', '2026-06-12T03:30:00Z', { client: 'Bob Smith', service: 'Speech Therapy', staff: 'Dr. Maya', durationSec: 5400, billable: true, amount: 24000, location: 'Mississauga', room: null }),
  // June 12, 2026 in Toronto
  makeEntry('a4', '2026-06-12T15:00:00Z', { client: 'Charlie Ray', service: 'Assessment', staff: 'Dr. Leo', durationSec: 2700, billable: true, amount: 12000, location: null, room: 'Room 10' }),
  makeEntry('a5', '2026-06-13T15:00:00Z', { client: null, service: null, staff: 'Dr. Maya', durationSec: 900, billable: false, amount: 0, location: null, room: null }),
];

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  async listWorkspaces() {
    return [{ id: WS, name: 'Aim Clinic' }];
  }
  async listCustomFields() {
    return [
      { id: LOC, name: 'Location', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
      { id: ROOM, name: 'Room', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
    ];
  }
  async detailedReport() {
    return seedEntries;
  }
  listProjectsForSync = async () => [];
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
}

const RANGE = { from: '2026-06-01T00:00:00.000Z', to: '2026-06-30T00:00:00.000Z' };

let t: TestCtx;
let headersA: Record<string, string>;
let headersB: Record<string, string>;
let headersStaff: Record<string, string>;

beforeAll(async () => {
  t = await setup({
    CLOCKIFY_API_KEY: 'test-key',
    CLOCKIFY_WORKSPACE_IDS: WS,
    CLOCKIFY_LOCATION_FIELD_ID: LOC,
    CLOCKIFY_ROOM_FIELD_ID: ROOM,
    CLINIC_TIME_ZONE: 'America/Toronto',
  });
  await createUser(t.db, OWNER_A, { userId: null, via: 'cli' });
  await createUser(t.db, OWNER_B, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
  headersA = await signIn(t, OWNER_A.email, OWNER_A.password);
  headersB = await signIn(t, OWNER_B.email, OWNER_B.password);
  headersStaff = await signIn(t, STAFF.email, STAFF.password);

  await runClockifySync(
    { db: t.db, config: t.config, client: new FakeClockify() },
    { trigger: 'cli', from: new Date('2026-06-01T00:00:00Z'), to: new Date('2026-06-30T00:00:00Z') },
  );
});

afterAll(async () => t?.close());

describe('appointments query: filter tree, tabs, sort, groupBy, audit', () => {
  const query = (body: Record<string, unknown> = {}, headers = headersA) =>
    t.app.inject({ method: 'POST', url: '/api/appointments/query', headers, payload: { ...RANGE, ...body } });

  it('returns tabCounts across the filtered set minus the active tab', async () => {
    const all = (await query()).json();
    expect(all.tabCounts).toEqual({ all: 5, billable: 3, non_billable: 2 });
    expect(all.summary.count).toBe(5);

    const billable = (await query({ tab: 'billable' })).json();
    expect(billable.tabCounts).toEqual({ all: 5, billable: 3, non_billable: 2 });
    expect(billable.summary.count).toBe(3);
    expect(billable.appointments.every((a: { billable: boolean }) => a.billable)).toBe(true);

    const nonBillable = (await query({ tab: 'non_billable', filter: { match: 'all', items: [{ field: 'staff', op: 'is', values: ['Dr. Maya'] }] } })).json();
    // Dr. Maya has a1 (billable), a3 (billable), a5 (non-billable)
    expect(nonBillable.tabCounts).toEqual({ all: 3, billable: 2, non_billable: 1 });
    expect(nonBillable.summary.count).toBe(1);
  });

  it('evaluates every filter operator, nested groups, match=any, and clinic timezone date', async () => {
    // is (case-insensitive)
    expect((await query({ filter: { match: 'all', items: [{ field: 'location', op: 'is', values: ['BRAMPTON'] }] } })).json().summary.count).toBe(2);
    // is_not (includes NULL rows)
    expect((await query({ filter: { match: 'all', items: [{ field: 'location', op: 'is_not', values: ['Brampton'] }] } })).json().summary.count).toBe(3);
    // contains / not_contains
    expect((await query({ filter: { match: 'all', items: [{ field: 'client', op: 'contains', values: ['child'] }] } })).json().summary.count).toBe(2);
    expect((await query({ filter: { match: 'all', items: [{ field: 'client', op: 'not_contains', values: ['child'] }] } })).json().summary.count).toBe(3);
    // is_empty / is_not_empty
    expect((await query({ filter: { match: 'all', items: [{ field: 'location', op: 'is_empty', values: [] }] } })).json().summary.count).toBe(2);
    expect((await query({ filter: { match: 'all', items: [{ field: 'location', op: 'is_not_empty', values: [] }] } })).json().summary.count).toBe(3);
    // duration numeric ops (minutes): a1=60, a2=30, a3=90, a4=45, a5=15
    expect((await query({ filter: { match: 'all', items: [{ field: 'duration', op: 'gt', values: ['45'] }] } })).json().summary.count).toBe(2); // 60, 90
    expect((await query({ filter: { match: 'all', items: [{ field: 'duration', op: 'lt', values: ['45'] }] } })).json().summary.count).toBe(2); // 30, 15
    expect((await query({ filter: { match: 'all', items: [{ field: 'duration', op: 'between', values: ['30', '60'] }] } })).json().summary.count).toBe(3); // 30, 45, 60
    // date in clinic timezone (America/Toronto): a3 is 2026-06-12T03:30Z -> 2026-06-11 EDT!
    const june11 = (await query({ filter: { match: 'all', items: [{ field: 'date', op: 'is', values: ['2026-06-11'] }] } })).json();
    expect(june11.appointments.map((a: { clientName: string }) => a.clientName)).toEqual(['Bob Smith']);
    expect((await query({ filter: { match: 'all', items: [{ field: 'date', op: 'between', values: ['2026-06-10', '2026-06-11'] }] } })).json().summary.count).toBe(3);

    // Group + match=any: (client is Alice AND billable is false) OR (duration > 60)
    const grouped = (
      await query({
        filter: {
          match: 'any',
          items: [
            {
              match: 'all',
              conditions: [
                { field: 'client', op: 'is', values: ['Alice Child'] },
                { field: 'billable', op: 'is', values: ['false'] },
              ],
            },
            { field: 'duration', op: 'gt', values: ['60'] },
          ],
        },
      })
    ).json();
    expect(grouped.summary.count).toBe(2); // a2 and a3
    expect(grouped.appointments.map((a: { clientName: string }) => a.clientName).sort()).toEqual(['Alice Child', 'Bob Smith']);
  });

  it('rejects unknown fields (400), rejects 2nd-level nested groups (400), and neutralises SQL injection', async () => {
    expect((await query({ filter: { match: 'all', items: [{ field: 'not_a_column', op: 'is', values: ['x'] }] } })).statusCode).toBe(400);
    expect(
      (
        await query({
          filter: {
            match: 'all',
            items: [{ match: 'any', conditions: [{ match: 'all', conditions: [] }] }],
          },
        })
      ).statusCode,
    ).toBe(400);

    const inj = await query({
      filter: { match: 'all', items: [{ field: 'client', op: 'is', values: ["'; DROP TABLE clockify_time_entries; --"] }] },
    });
    expect(inj.statusCode).toBe(200);
    expect(inj.json().summary.count).toBe(0);
    // Table is completely intact
    expect((await query()).json().summary.count).toBe(5);
  });

  it('groups rows contiguously with nulls last and returns whole-set group totals even on later pages', async () => {
    const byClient = (await query({ groupBy: 'client' })).json();
    expect(byClient.groups).toEqual([
      { key: 'Alice Child', count: 2, totalSeconds: 5400 },
      { key: 'Bob Smith', count: 1, totalSeconds: 5400 },
      { key: 'Charlie Ray', count: 1, totalSeconds: 2700 },
      { key: null, count: 1, totalSeconds: 900 },
    ]);
    // Order matches groups (nulls last)
    expect(byClient.appointments.map((a: { clientName: string | null }) => a.clientName)).toEqual([
      'Alice Child',
      'Alice Child',
      'Bob Smith',
      'Charlie Ray',
      null,
    ]);

    // Page 2 has 0 rows, but groups still carries the whole filtered set totals!
    const page2 = (await query({ groupBy: 'client', page: 2 })).json();
    expect(page2.appointments).toHaveLength(0);
    expect(page2.groups).toEqual(byClient.groups);

    // Date grouping in clinic timezone
    const byDate = (await query({ groupBy: 'date' })).json();
    expect(byDate.groups.map((g: { key: string }) => g.key)).toEqual(['2026-06-13', '2026-06-12', '2026-06-11', '2026-06-10']);

    // Billable grouping + sort within group
    const byBillable = (await query({ groupBy: 'billable', sort: { key: 'duration', dir: 'asc' } })).json();
    expect(byBillable.groups).toEqual([
      { key: 'true', count: 3, totalSeconds: 11700 },
      { key: 'false', count: 2, totalSeconds: 2700 },
    ]);
    expect(byBillable.appointments.map((a: { durationSeconds: number }) => a.durationSeconds)).toEqual([2700, 3600, 5400, 900, 1800]);
  });

  it('audits tab, groupBy, filterFields and conditionCount without ever storing filter values', async () => {
    await query({
      tab: 'billable',
      groupBy: 'staff',
      filter: {
        match: 'all',
        items: [
          { field: 'client', op: 'is', values: ['Alice Child'] },
          { field: 'service', op: 'contains', values: ['Speech'] },
        ],
      },
    });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointments.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({
      tab: 'billable',
      groupBy: 'staff',
      filterFields: ['client', 'service'],
      conditionCount: 2,
    });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Alice|Speech/i);
  });
});

describe('appointments: every column sorts and filters', () => {
  const query = async (body: Record<string, unknown>, headers = headersA) =>
    t.app.inject({ method: 'POST', url: '/api/appointments/query', headers, payload: { ...RANGE, ...body } });
  const ids = async (body: Record<string, unknown>) => (await query(body)).json().appointments.map((a: { id: string }) => a.id) as string[];
  const rowIds = async (...keys: string[]) => {
    const { rows } = await t.db.query<{ id: string; k: string }>(`SELECT id, clockify_id AS k FROM clockify_time_entries`);
    return keys.map((k) => rows.find((r) => r.k === k)!.id);
  };
  const where = (field: string, values: string[], op = 'is') => ({ filter: { match: 'all', items: [{ field, op, values }] } });

  it('filters by clock time and amount', async () => {
    // 10:00 clinic time is 14:00 UTC.
    expect(await ids(where('startTime', ['10:00']))).toEqual(await rowIds('a1'));
    expect(await ids(where('endTime', ['11:00']))).toEqual(await rowIds('a1'));
    expect((await ids(where('amount', ['150', '170'], 'between'))).sort()).toEqual(await rowIds('a1'));
    // Amounts need billing access, to filter as to see.
    expect((await query(where('amount', ['1'], 'gt'), headersStaff)).statusCode).toBe(403);
  });

  it('sorts the columns that are not plain text', async () => {
    expect((await ids({ sort: { key: 'startTime', dir: 'asc' } }))[0]).toBe((await rowIds('a1'))[0]);
    expect((await ids({ sort: { key: 'startTime', dir: 'desc' }, groupBy: 'client' }))).toHaveLength(5);
    expect((await ids({ sort: { key: 'endTime', dir: 'asc' }, groupBy: 'date' }))).toHaveLength(5);
    for (const key of ['location', 'room', 'billable']) expect(await ids({ sort: { key, dir: 'asc' } })).toHaveLength(5);
  });

  it('no longer knows tags', async () => {
    const ask = (extra: object) => t.app.inject({ method: 'POST', url: '/api/appointments/query', headers: headersA, payload: { ...RANGE, ...extra } });
    expect((await ask(where('tags', ['x']))).statusCode).toBe(400);
    expect((await ask({ sort: { key: 'tags', dir: 'asc' } })).statusCode).toBe(400);
  });

  it('offers clock times in the facets', async () => {
    const body = (await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: headersA, payload: RANGE })).json();
    expect(body.startTime).toContainEqual({ value: '10:00', count: 1 });
  });
});

describe('appointments facets API', () => {
  it('returns facet buckets with counts and audits as a PHI read without names', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: headersA, payload: RANGE });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.client).toEqual([
      { value: 'Alice Child', count: 2 },
      { value: 'Bob Smith', count: 1 },
      { value: 'Charlie Ray', count: 1 },
      { value: null, count: 1 },
    ]);
    expect(body.location).toEqual([
      { value: 'Brampton', count: 2 },
      { value: 'Mississauga', count: 1 },
      { value: null, count: 2 },
    ]);

    const { rows } = await t.db.query(`SELECT actor_email, metadata FROM audit_log WHERE action = 'appointments.facets_viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]).toEqual({ actor_email: OWNER_A.email, metadata: { ...RANGE, scope: 'all' } });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Alice|Bob|Brampton/i);
  });

  it('lists every value whatever the dates, with 0 when no session in them has it', async () => {
    await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p-new', 'Newly Added')`, [WS]);
    const day = { from: '2026-06-10T04:00:00Z', to: '2026-06-11T04:00:00Z' };
    const ask = async (headers: typeof headersA) => (await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers, payload: day })).json();
    const body = await ask(headersA);
    expect(body.client[0]).toEqual({ value: 'Alice Child', count: 2 });
    for (const value of ['Bob Smith', 'Charlie Ray', 'Newly Added']) expect(body.client).toContainEqual({ value, count: 0 });
    // A session on another day has no client: "Not set" stays, last.
    expect(body.client.at(-1)).toEqual({ value: null, count: 0 });
    // So do the other lists: what sessions on other days have, and what the clinic has.
    expect(body.location).toEqual([{ value: 'Brampton', count: 2 }, { value: 'Mississauga', count: 0 }, { value: null, count: 0 }]);
    expect(body.room).toContainEqual({ value: 'Room 10', count: 0 });
    expect(body.service).toContainEqual({ value: 'Assessment', count: 0 });
    expect(body.type.map((b: { value: string | null }) => b.value)).toEqual(expect.arrayContaining(['standing', 'one_time', 'coverage']));
    expect(body.startTime).toContainEqual({ value: '11:00', count: 0 });
    expect(body.startTime.every((b: { value: string; count: number }) => b.count > 0 || /:(00|15|30|45)$/.test(b.value))).toBe(true);
    expect(body.warnings).toContainEqual({ value: 'time_off', count: 0 });
    expect(body.warnings.map((b: { value: string | null }) => b.value)).not.toContain('dyad');

    const empty = (await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: headersA, payload: { from: '2020-01-01T05:00:00Z', to: '2020-01-02T05:00:00Z' } })).json();
    for (const value of ['Dr. Maya', 'Dr. Leo']) expect(empty.staff).toContainEqual({ value, count: 0 });

    // An account that sees only its own sessions gets no names from the clinic's lists.
    expect(await ask(headersStaff)).toMatchObject({ client: [], staff: [], service: [], location: [], room: [], status: [], startTime: [] });
    await t.db.query(`DELETE FROM clients WHERE clockify_project_id = 'p-new'`);
  });

  it('gives unlinked staff empty facets and rejects inverted ranges', async () => {
    const staffFacets = await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: headersStaff, payload: RANGE });
    expect(staffFacets.statusCode).toBe(200);
    expect(staffFacets.json().client).toEqual([]);
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: headersA, payload: { from: RANGE.to, to: RANGE.from } })).statusCode,
    ).toBe(400);
  });
});

describe('table views CRUD, ownership isolation, single default, and PHI-free audit', () => {
  it('supports create, list, update, single default per table, ownership isolation, soft delete, and PHI-free audit', async () => {
    // Rejects search text inside config (.strict())
    const withSearch = await t.app.inject({
      method: 'POST',
      url: '/api/table-views',
      headers: headersA,
      payload: { table: 'appointments', name: 'Bad View', config: { search: 'Alice Child' } },
    });
    expect(withSearch.statusCode).toBe(400);

    // Owner A creates default view 1 (with PHI filter value)
    const c1 = await t.app.inject({
      method: 'POST',
      url: '/api/table-views',
      headers: headersA,
      payload: {
        table: 'appointments',
        name: 'Alice Speech View',
        isDefault: true,
        config: {
          tab: 'billable',
          groupBy: 'staff',
          density: 'compact',
          columns: ['date', 'service', 'staff'],
          pinned: { client: 'left' },
          filter: { match: 'all', items: [{ field: 'client', op: 'is', values: ['Alice Child'] }] },
        },
      },
    });
    expect(c1.statusCode).toBe(201);
    const v1 = c1.json().view;
    expect(v1.isDefault).toBe(true);
    expect(v1.name).toBe('Alice Speech View');

    // Owner A creates view 2 as default -> view 1 automatically loses isDefault
    const c2 = await t.app.inject({
      method: 'POST',
      url: '/api/table-views',
      headers: headersA,
      payload: { table: 'appointments', name: 'Bob View', isDefault: true, config: { tab: 'all' } },
    });
    expect(c2.statusCode).toBe(201);
    const v2 = c2.json().view;

    const listA = (await t.app.inject({ method: 'GET', url: '/api/table-views?table=appointments', headers: headersA })).json();
    expect(listA.views.map((v: { id: string; isDefault: boolean }) => [v.id, v.isDefault])).toEqual([
      [v2.id, true],
      [v1.id, false],
    ]);

    // PATCH v1 back to default and rename
    const p1 = await t.app.inject({
      method: 'PATCH',
      url: `/api/table-views/${v1.id}`,
      headers: headersA,
      payload: { name: 'Renamed Secret View', isDefault: true },
    });
    expect(p1.statusCode).toBe(200);
    expect(p1.json().view).toMatchObject({ id: v1.id, name: 'Renamed Secret View', isDefault: true });

    const listA2 = (await t.app.inject({ method: 'GET', url: '/api/table-views?table=appointments', headers: headersA })).json();
    expect(listA2.views.filter((v: { isDefault: boolean }) => v.isDefault).map((v: { id: string }) => v.id)).toEqual([v1.id]);

    // Ownership isolation: Owner B (admin) cannot list, edit, or delete Owner A's views
    const listB = (await t.app.inject({ method: 'GET', url: '/api/table-views?table=appointments', headers: headersB })).json();
    expect(listB.views).toEqual([]);
    expect(
      (await t.app.inject({ method: 'PATCH', url: `/api/table-views/${v1.id}`, headers: headersB, payload: { name: 'Stolen' } })).statusCode,
    ).toBe(404);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/table-views/${v1.id}`, headers: headersB })).statusCode).toBe(404);

    // Staff cannot access table views (403); anonymous gets 401
    expect((await t.app.inject({ method: 'GET', url: '/api/table-views?table=appointments', headers: headersStaff })).statusCode).toBe(403);
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/table-views', headers: headersStaff, payload: { table: 'appointments', name: 'Nope' } })).statusCode,
    ).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/table-views?table=appointments', headers: CSRF })).statusCode).toBe(401);

    // Soft delete v1
    const del = await t.app.inject({ method: 'DELETE', url: `/api/table-views/${v1.id}`, headers: headersA });
    expect(del.statusCode).toBe(204);
    const { rows: dbRow } = await t.db.query(`SELECT deleted_at, is_default FROM table_views WHERE id = $1`, [v1.id]);
    expect(dbRow[0].deleted_at).not.toBeNull();
    expect(dbRow[0].is_default).toBe(false);
    const listA3 = (await t.app.inject({ method: 'GET', url: '/api/table-views?table=appointments', headers: headersA })).json();
    expect(listA3.views.map((v: { id: string }) => v.id)).toEqual([v2.id]);

    // Audit check: created, updated, deleted have table & changed only — NEVER view names or config/client names!
    const { rows: audits } = await t.db.query(
      `SELECT action, entity_id, metadata FROM audit_log WHERE action IN ('table_view.created', 'table_view.updated', 'table_view.deleted') ORDER BY id`,
    );
    expect(audits).toHaveLength(4);
    expect(audits.map((a) => a.action)).toEqual(['table_view.created', 'table_view.created', 'table_view.updated', 'table_view.deleted']);
    expect(audits[0].metadata).toEqual({ table: 'appointments', changed: ['name', 'config', 'isDefault'] });
    expect(audits[2].metadata).toEqual({ table: 'appointments', changed: ['name', 'isDefault'] });
    expect(audits[3].metadata).toEqual({ table: 'appointments', changed: ['deleted'] });
    expect(JSON.stringify(audits)).not.toMatch(/Alice|Bob|Renamed|Secret|Speech/i);

    // Listing views is a PHI read (a view's filter can hold client names): audited with counts only.
    const { rows: reads } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'table_views.viewed' ORDER BY id DESC LIMIT 1`);
    expect(reads[0].metadata).toEqual({ table: 'appointments', count: 1 });
  });

  it('keeps views for each calendar, for everyone who can open one', async () => {
    const save = (headers: Record<string, string>, table: string, name: string) =>
      t.app.inject({
        method: 'POST',
        url: '/api/table-views',
        headers,
        payload: { table, name, isDefault: true, config: { tab: 'day', onlyWithSessions: true, filter: { match: 'any', items: [{ field: 'location', op: 'is_not', values: ['North'] }] } } },
      });
    const list = async (headers: Record<string, string>, table: string) =>
      (await t.app.inject({ method: 'GET', url: `/api/table-views?table=${table}`, headers })).json().views.map((v: { name: string }) => v.name);

    for (const table of ['calendar_schedule', 'calendar_staff', 'calendar_clients']) expect((await save(headersA, table, `Mine ${table}`)).statusCode).toBe(201);
    // A therapist sees only their own sessions, and saves views of their own calendar.
    expect((await save(headersStaff, 'calendar_schedule', 'Theirs')).statusCode).toBe(201);

    expect(await list(headersA, 'calendar_staff')).toEqual(['Mine calendar_staff']);
    expect(await list(headersA, 'calendar_schedule')).toEqual(['Mine calendar_schedule']);
    expect(await list(headersStaff, 'calendar_schedule')).toEqual(['Theirs']);
    expect((await t.app.inject({ method: 'GET', url: '/api/table-views?table=calendar_staff', headers: CSRF })).statusCode).toBe(401);
  });
});
