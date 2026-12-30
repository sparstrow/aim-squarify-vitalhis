import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES } from '@vitalhis/shared';
import { ClockifyError, createClockifyClient, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { rowStatus, shownStatusSql } from '../src/lib/session-status.ts';
import { evaluateSlot } from '../src/lib/slot-finder.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-status';
const LOC = 'cf-loc';
const ROOM = 'cf-room';
const STATUS_FIELD = 'cf-status';
const BALANCE = 'cf-balance';

const STATUS_OPTIONS = [
  'Completed',
  'No Show',
  'Cancellation - More than 24hr Notice (Non-Billable)',
  'Cancellation - Less than 24hr Notice (Billable)',
  'Free Emergency Cancellation',
  'To Be Confirmed',
];

const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const NO_BILL = { email: 'nobill@example.test', name: 'No Billing', role: 'admin' as const, password: 'nobill-password-123' };

const PROJECTS = [{ id: 'p1', name: 'Client Alpha (CA)' }];
const TASKS: Record<string, { id: string; name: string }[]> = {
  p1: [
    { id: 't1', name: 'Speech Therapy - Clinic' },
    { id: 't2', name: 'Cancellation fee - Late' },
  ],
};
const TAGS = [
  { id: 'g1', name: 'Booked off' },
  { id: 'g2', name: 'Cancel - 24hr' },
];

interface Stored {
  id: string;
  userId?: string;
  userName?: string;
  projectId: string;
  taskId: string | null;
  billable: boolean;
  tagIds: string[];
  start: string;
  end: string | null;
  custom: { customFieldId: string; value: unknown }[];
}

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  entries = new Map<string, Stored>();
  updates: { id: string; body: EntryUpdate }[] = [];
  creates: { userId: string; body: EntryUpdate }[] = [];
  failCustomFields = false;
  seq = 0;

  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    if (this.failCustomFields) throw new ClockifyError('Clockify is down.', 502);
    return [
      { id: LOC, name: 'Location', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
      { id: ROOM, name: 'Room no.', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
      {
        id: STATUS_FIELD,
        name: 'Session Status',
        type: 'DROPDOWN_SINGLE',
        status: 'VISIBLE',
        allowedValues: STATUS_OPTIONS,
        defaultValue: 'Completed',
      },
    ];
  }
  async detailedReport() {
    return [...this.entries.values()].map((e) => ({
      _id: e.id,
      description: '',
      userId: e.userId ?? 'u1',
      userName: e.userName ?? 'Therapist One',
      projectId: e.projectId,
      projectName: PROJECTS.find((p) => p.id === e.projectId)!.name,
      taskId: e.taskId,
      taskName: e.taskId ? TASKS[e.projectId]!.find((t) => t.id === e.taskId)!.name : null,
      billable: e.billable,
      timeInterval: {
        start: e.start,
        end: e.end,
        duration: e.end ? Math.round((Date.parse(e.end) - Date.parse(e.start)) / 1000) : null,
      },
      rate: 16000,
      amount: e.billable && e.end ? Math.round((16000 * (Date.parse(e.end) - Date.parse(e.start))) / 3_600_000) : 0,
      tags: e.tagIds.map((id) => ({ _id: id, name: TAGS.find((t) => t.id === id)!.name })),
      customFields: e.custom,
      isLocked: false,
    }));
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('Not found', 404);
    return {
      id: e.id,
      description: '',
      projectId: e.projectId,
      taskId: e.taskId,
      billable: e.billable,
      tagIds: e.tagIds,
      isLocked: false,
      timeInterval: { start: e.start, end: e.end },
      customFieldValues: e.custom,
    };
  }
  async updateEntry(_ws: string, id: string, body: EntryUpdate) {
    this.updates.push({ id, body });
    const e = this.entries.get(id)!;
    Object.assign(e, {
      projectId: body.projectId!,
      taskId: body.taskId,
      billable: body.billable,
      tagIds: body.tagIds,
      start: body.start,
      end: body.end,
      custom: body.customFields,
    });
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    const id = `new${++this.seq}`;
    this.entries.set(id, {
      id,
      userId,
      projectId: body.projectId!,
      taskId: body.taskId,
      billable: body.billable,
      tagIds: body.tagIds,
      start: body.start,
      end: body.end,
      custom: body.customFields,
    });
    return this.getEntry(_ws, id);
  }
  async listProjects() {
    return PROJECTS;
  }
  async listTasks(_ws: string, projectId: string) {
    return TASKS[projectId] ?? [];
  }
  async listTags() {
    return TAGS;
  }
  async deleteEntry() {}
  async listProjectsForSync() {
    return [
      {
        id: 'p1',
        name: 'Client Alpha (CA)',
        archived: false,
        tasks: [
          { name: 'Speech Therapy - Clinic', active: true, rateCents: 16000, currency: 'CAD' },
          { name: 'Cancellation fee - Late', active: true, rateCents: 5000, currency: 'CAD' },
        ],
      },
    ];
  }
}

const DAY = 86_400_000;
const past = (hoursOffset: number) => {
  const d = new Date(Date.now() - 3 * DAY);
  d.setUTCHours(14 + hoursOffset, 0, 0, 0);
  return d.toISOString();
};
const future = (hoursOffset: number) => {
  const d = new Date(Date.now() + 3 * DAY);
  d.setUTCHours(14 + hoursOffset, 0, 0, 0);
  return d.toISOString();
};

const queryRange = {
  from: new Date(Date.now() - 10 * DAY).toISOString(),
  to: new Date(Date.now() + 10 * DAY).toISOString(),
};

describe('Clockify client listCustomFields parsing', () => {
  it('returns allowedValues and string workspaceDefaultValue', async () => {
    const client = createClockifyClient({
      apiKey: 'k',
      apiUrl: 'https://api.example.test',
      reportsUrl: 'https://reports.example.test',
      fetch: (async () =>
        new Response(
          JSON.stringify([
            {
              id: 'cf1',
              name: 'Session Status',
              type: 'DROPDOWN_SINGLE',
              status: 'VISIBLE',
              allowedValues: ['Completed', 'No Show'],
              workspaceDefaultValue: 'Completed',
            },
            {
              id: 'cf2',
              name: 'Location',
              type: 'TXT',
              status: 'VISIBLE',
              allowedValues: null,
              workspaceDefaultValue: ['not-a-string'],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
    });
    const fields = await client.listCustomFields('w1');
    expect(fields).toEqual([
      { id: 'cf1', name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Completed', 'No Show'], defaultValue: 'Completed' },
      { id: 'cf2', name: 'Location', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
    ]);
  });
});

describe('Session Status (configured)', () => {
  let t: TestCtx;
  const fake = new FakeClockify();
  let owner: Record<string, string>;
  let noBill: Record<string, string>;
  let staffId: string;

  beforeAll(async () => {
    t = await setup(
      {
        CLOCKIFY_API_KEY: 'key',
        CLOCKIFY_WORKSPACE_IDS: WS,
        CLOCKIFY_LOCATION_FIELD_ID: LOC,
        CLOCKIFY_ROOM_FIELD_ID: ROOM,
        CLOCKIFY_STATUS_FIELD_ID: STATUS_FIELD,
      },
      null,
      fake,
    );
    await createUser(t.db, OWNER, { userId: null, via: 'cli' });
    await createUser(t.db, NO_BILL, { userId: null, via: 'cli' });
    // Remove billing.status (and billing.read) from admin so NO_BILL tests the non-billing view.
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'admin' AND permission IN ('billing.status', 'billing.read')`);
    owner = await signIn(t, OWNER.email, OWNER.password);
    noBill = await signIn(t, NO_BILL.email, NO_BILL.password);
  });

  afterAll(async () => {
    await t.close();
  });

  async function syncAll() {
    await t.db.query(`DELETE FROM clockify_time_entries`);
    await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
    const { rows } = await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE workspace_id = $1 AND clockify_user_id = 'u1'`, [WS]);
    if (rows[0]) staffId = rows[0].id;
  }

  beforeEach(async () => {
    fake.entries.clear();
    fake.updates = [];
    fake.creates = [];
    fake.failCustomFields = false;
    fake.entries.set('past-completed', {
      id: 'past-completed',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: past(0),
      end: past(1),
      custom: [
        { customFieldId: LOC, value: 'Main Clinic' },
        { customFieldId: ROOM, value: 'Room 1' },
        { customFieldId: BALANCE, value: 'keep-me' },
        { customFieldId: STATUS_FIELD, value: '  Completed  ' },
      ],
    });
    fake.entries.set('future-completed', {
      id: 'future-completed',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: future(0),
      end: future(1),
      custom: [
        { customFieldId: LOC, value: 'Main Clinic' },
        { customFieldId: ROOM, value: 'Room 1' },
        { customFieldId: STATUS_FIELD, value: 'Completed' },
      ],
    });
    fake.entries.set('future-tbc', {
      id: 'future-tbc',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: future(2),
      end: future(3),
      custom: [{ customFieldId: STATUS_FIELD, value: 'To Be Confirmed' }],
    });
    fake.entries.set('past-noshow', {
      id: 'past-noshow',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: past(2),
      end: past(3),
      custom: [{ customFieldId: STATUS_FIELD, value: 'No Show' }],
    });
    fake.entries.set('past-cancel-bill', {
      id: 'past-cancel-bill',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: past(4),
      end: past(5),
      custom: [{ customFieldId: STATUS_FIELD, value: 'Cancellation - Less than 24hr Notice (Billable)' }],
    });
    fake.entries.set('past-legacy-tag', {
      id: 'past-legacy-tag',
      projectId: 'p1',
      taskId: 't1',
      billable: false,
      tagIds: ['g1'],
      start: past(6),
      end: past(7),
      custom: [],
    });
    fake.entries.set('past-legacy-cancel', {
      id: 'past-legacy-cancel',
      projectId: 'p1',
      taskId: 't1',
      billable: false,
      tagIds: ['g2'],
      start: past(8),
      end: past(9),
      custom: [],
    });
    await syncAll();
  });

  async function idOf(clockifyId: string): Promise<string> {
    const { rows } = await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = $1`, [clockifyId]);
    return rows[0]!.id;
  }

  it('sync derives session_status and list/calendar/export apply label and billing-visibility rules', async () => {
    const { rows: dbRows } = await t.db.query<{ clockify_id: string; session_status: string | null }>(
      `SELECT clockify_id, session_status FROM clockify_time_entries`,
    );
    const byC = new Map(dbRows.map((r) => [r.clockify_id, r.session_status]));
    expect(byC.get('past-completed')).toBe('Completed');
    expect(byC.get('past-legacy-tag')).toBeNull();

    const ownerList = (await t.app.inject({ method: 'POST', url: '/api/appointments/query', headers: owner, payload: queryRange })).json();
    const noBillList = (await t.app.inject({ method: 'POST', url: '/api/appointments/query', headers: noBill, payload: queryRange })).json();

    const ownerById = new Map<string, any>(ownerList.appointments.map((a: any) => [a.id, a]));
    const noBillById = new Map<string, any>(noBillList.appointments.map((a: any) => [a.id, a]));

    expect(ownerById.get(await idOf('past-completed')).status).toEqual({ label: 'Completed', kind: 'completed' });
    expect(ownerById.get(await idOf('future-completed')).status).toEqual({ label: 'Scheduled', kind: 'scheduled' });
    expect(ownerById.get(await idOf('future-tbc')).status).toEqual({ label: 'To Be Confirmed', kind: 'unconfirmed' });
    expect(ownerById.get(await idOf('past-noshow')).status).toEqual({ label: 'No Show', kind: 'other' });
    expect(ownerById.get(await idOf('past-cancel-bill')).status).toEqual({
      label: 'Cancellation - Less than 24hr Notice (Billable)',
      kind: 'cancelled',
    });
    expect(ownerById.get(await idOf('past-legacy-tag')).status).toBeNull();
    expect(ownerById.get(await idOf('past-legacy-cancel')).status).toEqual({ label: 'Cancelled', kind: 'cancelled' });

    // No-billing user sees stripped status in list, detail, calendar and export.
    const cancelId = await idOf('past-cancel-bill');
    expect(noBillById.get(cancelId).status).toEqual({ label: 'Cancellation - Less than 24hr Notice', kind: 'cancelled' });

    const noBillDetail = (await t.app.inject({ method: 'GET', url: `/api/appointments/${cancelId}`, headers: noBill })).json();
    expect(noBillDetail.status).toEqual({ label: 'Cancellation - Less than 24hr Notice', kind: 'cancelled' });
    expect(noBillDetail.savedStatus).toBe('Cancellation - Less than 24hr Notice');

    const futureDetail = (await t.app.inject({ method: 'GET', url: `/api/appointments/${await idOf('future-completed')}`, headers: owner })).json();
    expect(futureDetail.status).toEqual({ label: 'Scheduled', kind: 'scheduled' });
    expect(futureDetail.savedStatus).toBe('Completed');

    const calRes = (
      await t.app.inject({ method: 'POST', url: '/api/calendar/query', headers: noBill, payload: { ...queryRange, view: 'schedule' } })
    ).json();
    const calCancel = calRes.sessions.find((s: any) => s.id === cancelId);
    expect(calCancel.status).toEqual({ label: 'Cancellation - Less than 24hr Notice', kind: 'cancelled' });

    // Excel export accepts 'status' column.
    const expRes = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/export',
      headers: noBill,
      payload: { scope: 'selected', columns: ['client', 'room', 'status'], ids: [cancelId, await idOf('past-legacy-tag')] },
    });
    expect(expRes.statusCode).toBe(200);
    expect(expRes.headers['content-type']).toContain('spreadsheetml');
  });

  it('shownStatusSql agrees with rowStatus/shownStatus across a table of cases for both billing views', async () => {
    await t.db.query(`DELETE FROM clockify_time_entries`);
    const cases: {
      cid: string;
      status: string | null;
      task: string | null;
      tags: string[];
      start: string;
      end: string | null;
    }[] = [
      { cid: 'c1', status: null, task: 'Speech Therapy - Clinic', tags: [], start: past(0), end: past(1) },
      { cid: 'c2', status: null, task: 'Speech Therapy - Clinic', tags: [], start: future(0), end: future(1) },
      { cid: 'c3', status: null, task: 'Speech Therapy - Clinic', tags: [], start: past(0), end: null },
      { cid: 'c4', status: 'Completed', task: 'Speech Therapy - Clinic', tags: [], start: past(0), end: past(1) },
      { cid: 'c5', status: 'completed', task: 'Speech Therapy - Clinic', tags: [], start: future(0), end: future(1) },
      { cid: 'c6', status: 'Completed', task: 'Speech Therapy - Clinic', tags: ['Booked off'], start: past(0), end: past(1) },
      { cid: 'c7', status: null, task: 'Speech Therapy - Clinic', tags: ['Booked off'], start: past(0), end: past(1) },
      { cid: 'c8', status: null, task: 'Speech Therapy - Clinic', tags: ['Booked off'], start: future(0), end: future(1) },
      { cid: 'c9', status: null, task: 'Speech Therapy - Clinic', tags: ['Cancel - 24hr'], start: past(0), end: past(1) },
      { cid: 'c10', status: null, task: 'Speech Therapy - Clinic', tags: ['Cancel - 24hr'], start: future(0), end: future(1) },
      { cid: 'c11', status: null, task: 'Cancellation fee - Late', tags: [], start: past(0), end: past(1) },
      { cid: 'c12', status: 'No Show', task: 'Speech Therapy - Clinic', tags: [], start: past(0), end: past(1) },
      { cid: 'c13', status: 'To Be Confirmed', task: 'Speech Therapy - Clinic', tags: [], start: future(0), end: future(1) },
      { cid: 'c14', status: 'Cancellation - More than 24hr Notice (Non-Billable)', task: 'Speech Therapy - Clinic', tags: [], start: past(0), end: past(1) },
      { cid: 'c15', status: 'Cancellation - Less than 24hr Notice (Billable)', task: 'Speech Therapy - Clinic', tags: [], start: future(0), end: future(1) },
      { cid: 'c16', status: 'Free Emergency Cancellation', task: 'Speech Therapy - Clinic', tags: [], start: past(0), end: past(1) },
    ];
    for (const c of cases) {
      await t.db.query(
        `INSERT INTO clockify_time_entries (workspace_id, clockify_id, task_name, tags, start_at, end_at, billable, session_status, raw, source_hash)
         VALUES ($1, $2, $3, $4, $5, $6, true, $7, '{}'::jsonb, 'test')`,
        [WS, c.cid, c.task, c.tags, c.start, c.end, c.status],
      );
    }
    const { rows } = await t.db.query<{
      clockify_id: string;
      session_status: string | null;
      task_name: string | null;
      tags: string[];
      end_at: Date | null;
      sql_billable: string | null;
      sql_nobill: string | null;
    }>(
      `SELECT e.clockify_id, e.session_status, e.task_name, e.tags, e.end_at,
              ${shownStatusSql('e', DEFAULT_NAME_RULES, true)} AS sql_billable,
              ${shownStatusSql('e', DEFAULT_NAME_RULES, false)} AS sql_nobill
         FROM clockify_time_entries e`,
    );
    expect(rows).toHaveLength(cases.length);
    for (const r of rows) {
      expect(r.sql_billable, `${r.clockify_id} billable`).toBe(rowStatus(r, DEFAULT_NAME_RULES, true)?.label ?? null);
      expect(r.sql_nobill, `${r.clockify_id} no-billing`).toBe(rowStatus(r, DEFAULT_NAME_RULES, false)?.label ?? null);
    }
  });

  it('supports filter, group by, facet, sort, and keeps search unaffected', async () => {
    // Filter: is Scheduled
    const sched = (
      await t.app.inject({
        method: 'POST',
        url: '/api/appointments/query',
        headers: owner,
        payload: { ...queryRange, filter: { match: 'all', items: [{ field: 'status', op: 'is', values: ['Scheduled'] }] } },
      })
    ).json();
    expect(sched.appointments.map((a: any) => a.status?.label)).toEqual(['Scheduled']);

    // Filter: is_empty (null status from legacy non-cancel tag)
    const empty = (
      await t.app.inject({
        method: 'POST',
        url: '/api/appointments/query',
        headers: owner,
        payload: { ...queryRange, filter: { match: 'all', items: [{ field: 'status', op: 'is_empty', values: [] }] } },
      })
    ).json();
    expect(empty.appointments).toHaveLength(1);
    expect(empty.appointments[0].status).toBeNull();

    // Filter by stripped name works for no-billing user; "(Billable)" does not leak.
    const noBillLeak = (
      await t.app.inject({
        method: 'POST',
        url: '/api/appointments/query',
        headers: noBill,
        payload: { ...queryRange, filter: { match: 'all', items: [{ field: 'status', op: 'contains', values: ['Billable'] }] } },
      })
    ).json();
    expect(noBillLeak.appointments).toHaveLength(0);

    const noBillStripped = (
      await t.app.inject({
        method: 'POST',
        url: '/api/appointments/query',
        headers: noBill,
        payload: {
          ...queryRange,
          filter: { match: 'all', items: [{ field: 'status', op: 'is', values: ['Cancellation - Less than 24hr Notice'] }] },
        },
      })
    ).json();
    expect(noBillStripped.appointments).toHaveLength(1);

    // Group by status
    const grouped = (
      await t.app.inject({ method: 'POST', url: '/api/appointments/query', headers: owner, payload: { ...queryRange, groupBy: 'status' } })
    ).json();
    expect(grouped.groups.map((g: any) => g.key)).toEqual([
      'Cancellation - Less than 24hr Notice (Billable)',
      'Cancelled',
      'Completed',
      'No Show',
      'Scheduled',
      'To Be Confirmed',
      null,
    ]);

    // Sort by status asc (nulls last)
    const sorted = (
      await t.app.inject({
        method: 'POST',
        url: '/api/appointments/query',
        headers: owner,
        payload: { ...queryRange, sort: { key: 'status', dir: 'asc' } },
      })
    ).json();
    expect(sorted.appointments.map((a: any) => a.status?.label ?? null)).toEqual([
      'Cancellation - Less than 24hr Notice (Billable)',
      'Cancelled',
      'Completed',
      'No Show',
      'Scheduled',
      'To Be Confirmed',
      null,
    ]);

    // Facets: no-billing user gets stripped names, null last
    const facets = (await t.app.inject({ method: 'POST', url: '/api/appointments/facets', headers: noBill, payload: queryRange })).json();
    expect(facets.status.map((b: any) => b.value)).not.toContain('Cancellation - Less than 24hr Notice (Billable)');
    expect(facets.status.map((b: any) => b.value)).toContain('Cancellation - Less than 24hr Notice');
    expect(facets.status.at(-1)).toEqual({ value: null, count: 1 });

    // Search is unaffected by status
    const searched = (
      await t.app.inject({ method: 'POST', url: '/api/appointments/query', headers: owner, payload: { ...queryRange, search: 'No Show' } })
    ).json();
    expect(searched.appointments).toHaveLength(0);
  });

  it('PATCH writes status custom field, keeps other fields, skips room checks, keeps saved status on other edits, and never audits status values', async () => {
    const id = await idOf('past-completed');
    const before = fake.entries.get('past-completed')!;

    // Set up a full room at the same time to verify a status-only edit does not trigger room checks.
    const { rows: [loc] } = await t.db.query<{ id: string }>(
      `INSERT INTO locations (name, clockify_value) VALUES ('Main Clinic', 'Main Clinic') RETURNING id`,
    );
    await t.db.query(`INSERT INTO rooms (location_id, name, clockify_value, capacity) VALUES ($1, 'Room 1', 'Room 1', 1)`, [loc!.id]);
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, clockify_project_id, start_at, end_at, billable, location, room, raw, source_hash)
       VALUES ($1, 'other-occupant', 'u2', 'p2', $2, $3, true, 'Main Clinic', 'Room 1', '{}'::jsonb, 'x')`,
      [WS, before.start, before.end],
    );

    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${id}`,
      headers: owner,
      payload: {
        projectId: 'p1',
        taskId: 't1',
        start: before.start,
        end: before.end,
        billable: true,
        tagIds: [],
        location: 'Main Clinic',
        room: 'Room 1',
        status: 'No Show',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toEqual({ label: 'No Show', kind: 'other' });
    expect(res.json().savedStatus).toBe('No Show');
    expect(res.json().billable).toBe(true);

    // Clockify update wrote status and preserved location, room, and balance.
    expect(fake.updates).toHaveLength(1);
    const cf = new Map(fake.updates[0]!.body.customFields.map((f) => [f.customFieldId, f.value]));
    expect(cf.get(STATUS_FIELD)).toBe('No Show');
    expect(cf.get(LOC)).toBe('Main Clinic');
    expect(cf.get(ROOM)).toBe('Room 1');
    expect(cf.get(BALANCE)).toBe('keep-me');
    expect(fake.updates[0]!.body.billable).toBe(true);
    expect(fake.updates[0]!.body.taskId).toBe('t1');

    // Audit recorded only field name 'status', never the value 'No Show'.
    const { rows: audits } = await t.db.query<{ metadata: any }>(
      `SELECT metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [id],
    );
    expect(audits[0]!.metadata.changed).toEqual(['status']);
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain('No Show');

    // Editing location without sending status keeps the saved status ('No Show').
    const res2 = await t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${id}`,
      headers: owner,
      payload: {
        projectId: 'p1',
        taskId: 't1',
        start: before.start,
        end: before.end,
        billable: true,
        tagIds: [],
        location: 'West Clinic',
        room: null,
      },
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json().savedStatus).toBe('No Show');
    expect(res2.json().location).toBe('West Clinic');
    const cf2 = new Map(fake.updates[1]!.body.customFields.map((f) => [f.customFieldId, f.value]));
    expect(cf2.get(STATUS_FIELD)).toBe('No Show');

    // Bad choice returns 400 bad_choice.
    const bad = await t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${id}`,
      headers: owner,
      payload: {
        projectId: 'p1',
        taskId: 't1',
        start: before.start,
        end: before.end,
        tagIds: [],
        location: 'West Clinic',
        room: null,
        status: 'Made Up Status',
      },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('bad_choice');
    expect(bad.json().error.message).toBe('Pick a status from the list.');
  });

  it('no-billing user sees stripped options, picks stripped names, and writes the full Clockify name', async () => {
    const opts = (await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=${WS}`, headers: noBill })).json();
    expect(opts.defaultStatus).toBe('Completed');
    expect(opts.statuses).toContain('Cancellation - Less than 24hr Notice');
    expect(opts.statuses).toContain('Cancellation - More than 24hr Notice');
    expect(opts.statuses.some((s: string) => /billable/i.test(s))).toBe(false);

    // PATCH with stripped name writes full name to Clockify.
    const id = await idOf('past-completed');
    const before = fake.entries.get('past-completed')!;
    const res = await t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${id}`,
      headers: noBill,
      payload: {
        projectId: 'p1',
        taskId: 't1',
        start: before.start,
        end: before.end,
        tagIds: [],
        location: 'Main Clinic',
        room: 'Room 1',
        status: 'Cancellation - Less than 24hr Notice',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().savedStatus).toBe('Cancellation - Less than 24hr Notice');
    const cf = new Map(fake.updates[0]!.body.customFields.map((f) => [f.customFieldId, f.value]));
    expect(cf.get(STATUS_FIELD)).toBe('Cancellation - Less than 24hr Notice (Billable)');

    // Bulk update with stripped name writes full name to Clockify and audits field name only.
    const id2 = await idOf('future-tbc');
    const bulk = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/bulk-update',
      headers: noBill,
      payload: { ids: [id, id2], changes: { status: 'Cancellation - More than 24hr Notice' } },
    });
    expect(bulk.statusCode).toBe(200);
    expect(bulk.json().updated).toBe(2);
    const cfBulk = new Map(fake.updates.at(-1)!.body.customFields.map((f) => [f.customFieldId, f.value]));
    expect(cfBulk.get(STATUS_FIELD)).toBe('Cancellation - More than 24hr Notice (Non-Billable)');

    const { rows: bulkAudit } = await t.db.query<{ metadata: any }>(
      `SELECT metadata FROM audit_log WHERE action = 'appointments.bulk_updated' ORDER BY id DESC LIMIT 1`,
    );
    expect(bulkAudit[0]!.metadata.fields).toEqual(['status']);
    expect(JSON.stringify(bulkAudit[0]!.metadata)).not.toContain('Cancellation');

    // Bulk update bad choice fails with 400.
    const bulkBad = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/bulk-update',
      headers: noBill,
      payload: { ids: [id2], changes: { status: 'Unknown' } },
    });
    expect(bulkBad.statusCode).toBe(400);
    expect(bulkBad.json().error.code).toBe('bad_choice');
  });

  it('create writes default status, chosen status, handles bad choice, and leaves field out if options fail when none chosen', async () => {
    // 1. Create without status -> writes default ('Completed')
    const r1 = await t.app.inject({
      method: 'POST',
      url: '/api/appointments',
      headers: owner,
      payload: {
        staffId,
        projectId: 'p1',
        taskId: 't1',
        tagIds: [],
        location: null,
        room: null,
        sessions: [{ start: future(5), end: future(6) }],
      },
    });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().created).toBe(1);
    expect(fake.creates[0]!.body.customFields).toContainEqual({ customFieldId: STATUS_FIELD, value: 'Completed' });
    const { rows: m1 } = await t.db.query<{ session_status: string | null }>(`SELECT session_status FROM clockify_time_entries WHERE id = $1`, [
      r1.json().results[0].id,
    ]);
    expect(m1[0]!.session_status).toBe('Completed');

    // 2. Create with chosen stripped status by no-billing user -> writes full name
    const r2 = await t.app.inject({
      method: 'POST',
      url: '/api/appointments',
      headers: noBill,
      payload: {
        staffId,
        projectId: 'p1',
        taskId: 't1',
        tagIds: [],
        location: null,
        room: null,
        status: 'Cancellation - Less than 24hr Notice',
        sessions: [{ start: future(6), end: future(7) }],
      },
    });
    expect(r2.statusCode).toBe(200);
    expect(fake.creates[1]!.body.customFields).toContainEqual({
      customFieldId: STATUS_FIELD,
      value: 'Cancellation - Less than 24hr Notice (Billable)',
    });

    // 3. Create with bad status -> 400 bad_choice
    const rBad = await t.app.inject({
      method: 'POST',
      url: '/api/appointments',
      headers: owner,
      payload: {
        staffId,
        projectId: 'p1',
        taskId: 't1',
        tagIds: [],
        location: null,
        room: null,
        status: 'Invalid',
        sessions: [{ start: future(7), end: future(8) }],
      },
    });
    expect(rBad.statusCode).toBe(400);
    expect(rBad.json().error.code).toBe('bad_choice');
  });

  it('cancelled session_status frees the therapist in cover and slot finder', async () => {
    // Pick a concrete clinic date and add a cancelled session (via session_status only, no tag/fee).
    const day = '2026-08-10';
    const { rows: [sv] } = await t.db.query<{ id: string }>(
      `SELECT id FROM services WHERE workspace_id = $1 AND name = 'Speech Therapy - Clinic'`,
      [WS],
    );
    const { rows: [cl] } = await t.db.query<{ id: string; clockify_project_id: string }>(
      `SELECT id, clockify_project_id FROM clients WHERE workspace_id = $1 AND clockify_project_id = 'p1'`,
      [WS],
    );
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source) VALUES ($1, $2, 'user') ON CONFLICT DO NOTHING`, [staffId, sv!.id]);
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, user_name, clockify_project_id, project_name, clockify_task_id, task_name, start_at, end_at, duration_seconds, billable, tags, session_status, raw, source_hash)
       VALUES ($1, 'cancel-cover', 'u1', 'Therapist One', 'p1', 'Client Alpha (CA)', 't1', 'Speech Therapy - Clinic',
               ($2::date + time '10:00') AT TIME ZONE $3, ($2::date + time '11:00') AT TIME ZONE $3, 3600, false, '{}'::text[],
               'Cancellation - More than 24hr Notice (Non-Billable)', '{}'::jsonb, 'x')`,
      [WS, day, t.config.timeZone],
    );

    // Cover page: counts as cancelled and is not listed as needing cover.
    const cover = (await t.app.inject({ method: 'POST', url: '/api/cover', headers: owner, payload: { staffId, date: day } })).json();
    expect(cover.cancelled).toBe(1);
    expect(cover.sessions).toHaveLength(0);

    // Slot finder in cover mode: therapist is free (no 'booked' problem).
    const slot = await evaluateSlot(t.db, t.config, {
      dates: [day],
      start: '10:00',
      end: '11:00',
      serviceId: sv!.id,
      location: null,
      client: { id: cl!.id, workspace_id: WS, clockify_project_id: cl!.clockify_project_id },
      cover: true,
    });
    const cand = slot.candidates.find((c) => c.staffId === staffId)!;
    expect(cand.problems.some((p) => p.kind === 'booked')).toBe(false);
  });

  it('draft-week publish writes default status explicitly and mirrors it', async () => {
    const weekStart = '2026-08-17';
    const { rows: [cl] } = await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE workspace_id = $1 AND clockify_project_id = 'p1'`, [WS]);
    const { rows: [sv] } = await t.db.query<{ id: string }>(`SELECT id FROM services WHERE workspace_id = $1 AND name = 'Speech Therapy - Clinic'`, [WS]);
    await t.app.inject({ method: 'POST', url: '/api/schedule/weeks', headers: owner, payload: { weekStart, source: 'empty' } });
    await t.app.inject({
      method: 'POST',
      url: `/api/schedule/weeks/${weekStart}/sessions`,
      headers: owner,
      payload: { clientId: cl!.id, serviceId: sv!.id, staffId, date: '2026-08-18', start: '10:00', minutes: 60, location: 'Main Clinic', room: 'Room 1' },
    });
    await t.app.inject({ method: 'POST', url: `/api/schedule/weeks/${weekStart}/ready`, headers: owner });
    const pub = await t.app.inject({ method: 'POST', url: `/api/schedule/weeks/${weekStart}/publish`, headers: owner });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().created).toBe(1);
    expect(fake.creates[0]!.body.customFields).toContainEqual({ customFieldId: STATUS_FIELD, value: 'Completed' });
    const { rows: mirrored } = await t.db.query<{ session_status: string | null }>(
      `SELECT session_status FROM clockify_time_entries WHERE clockify_id = $1`,
      [`new${fake.seq}`],
    );
    expect(mirrored[0]!.session_status).toBe('Completed');
  });
});

describe('Session Status (options unavailable when none chosen)', () => {
  let t: TestCtx;
  const fake = new FakeClockify();
  let owner: Record<string, string>;
  let staffId: string;

  beforeAll(async () => {
    t = await setup(
      {
        CLOCKIFY_API_KEY: 'key',
        CLOCKIFY_WORKSPACE_IDS: WS,
        CLOCKIFY_LOCATION_FIELD_ID: LOC,
        CLOCKIFY_ROOM_FIELD_ID: ROOM,
        CLOCKIFY_STATUS_FIELD_ID: STATUS_FIELD,
      },
      null,
      fake,
    );
    await createUser(t.db, OWNER, { userId: null, via: 'cli' });
    owner = await signIn(t, OWNER.email, OWNER.password);
    fake.entries.set('e1', {
      id: 'e1',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: past(0),
      end: past(1),
      custom: [],
    });
    await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
    staffId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0]!.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('create and draft-week publish leave status out rather than fail when options cannot be read', async () => {
    fake.failCustomFields = true;
    fake.creates = [];
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/appointments',
      headers: owner,
      payload: {
        staffId,
        projectId: 'p1',
        taskId: 't1',
        tagIds: [],
        location: null,
        room: null,
        sessions: [{ start: future(9), end: future(10) }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().created).toBe(1);
    expect(fake.creates[0]!.body.customFields.find((f) => f.customFieldId === STATUS_FIELD)).toBeUndefined();

    const weekStart = '2026-08-24';
    const { rows: [cl] } = await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE workspace_id = $1 AND clockify_project_id = 'p1'`, [WS]);
    const { rows: [sv] } = await t.db.query<{ id: string }>(`SELECT id FROM services WHERE workspace_id = $1 AND name = 'Speech Therapy - Clinic'`, [WS]);
    await t.app.inject({ method: 'POST', url: '/api/schedule/weeks', headers: owner, payload: { weekStart, source: 'empty' } });
    await t.app.inject({
      method: 'POST',
      url: `/api/schedule/weeks/${weekStart}/sessions`,
      headers: owner,
      payload: { clientId: cl!.id, serviceId: sv!.id, staffId, date: '2026-08-25', start: '10:00', minutes: 60, location: null, room: null },
    });
    await t.app.inject({ method: 'POST', url: `/api/schedule/weeks/${weekStart}/ready`, headers: owner });
    const pub = await t.app.inject({ method: 'POST', url: `/api/schedule/weeks/${weekStart}/publish`, headers: owner });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().created).toBe(1);
    expect(fake.creates[1]!.body.customFields.find((f) => f.customFieldId === STATUS_FIELD)).toBeUndefined();
  });
});

describe('Session Status (not configured)', () => {
  let t: TestCtx;
  const fake = new FakeClockify();
  let owner: Record<string, string>;
  let staffId: string;
  let entryId: string;

  beforeAll(async () => {
    t = await setup(
      {
        CLOCKIFY_API_KEY: 'key',
        CLOCKIFY_WORKSPACE_IDS: WS,
        CLOCKIFY_LOCATION_FIELD_ID: LOC,
        CLOCKIFY_ROOM_FIELD_ID: ROOM,
      },
      null,
      fake,
    );
    await createUser(t.db, OWNER, { userId: null, via: 'cli' });
    owner = await signIn(t, OWNER.email, OWNER.password);
    fake.entries.set('e1', {
      id: 'e1',
      projectId: 'p1',
      taskId: 't1',
      billable: true,
      tagIds: [],
      start: past(0),
      end: past(1),
      custom: [],
    });
    await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
    staffId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0]!.id;
    entryId = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = 'e1'`)).rows[0]!.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('hides status options and rejects sending status with 409 not_configured', async () => {
    const opts = (await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=${WS}`, headers: owner })).json();
    expect(opts.statuses).toEqual([]);
    expect(opts.defaultStatus).toBeNull();

    const e = fake.entries.get('e1')!;
    const p = await t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${entryId}`,
      headers: owner,
      payload: { projectId: 'p1', taskId: 't1', start: e.start, end: e.end, tagIds: [], location: null, room: null, status: 'No Show' },
    });
    expect(p.statusCode).toBe(409);
    expect(p.json().error.code).toBe('not_configured');

    const b = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/bulk-update',
      headers: owner,
      payload: { ids: [entryId], changes: { status: 'No Show' } },
    });
    expect(b.statusCode).toBe(409);
    expect(b.json().error.code).toBe('not_configured');

    const c = await t.app.inject({
      method: 'POST',
      url: '/api/appointments',
      headers: owner,
      payload: {
        staffId,
        projectId: 'p1',
        taskId: 't1',
        tagIds: [],
        location: null,
        room: null,
        status: 'No Show',
        sessions: [{ start: future(1), end: future(2) }],
      },
    });
    expect(c.statusCode).toBe(409);
    expect(c.json().error.code).toBe('not_configured');
  });
});
