import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-edit';
const LOC = 'cf-loc';
const ROOM = 'cf-room';
const BALANCE = 'cf-balance';
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: 'staff-password-123' };

const PROJECTS = [
  { id: 'p1', name: 'Client Alpha (CA)' },
  { id: 'p2', name: 'Client Beta (CB)' },
];
/** A client archived in Clockify: not in the active list, but old sessions still point at it. */
const ARCHIVED = { id: 'p0', name: 'Old Client (OC)' };
const TASKS: Record<string, { id: string; name: string }[]> = {
  p1: [{ id: 't1', name: 'Speech Therapy - Clinic' }],
  p2: [
    { id: 't2', name: 'OT - Clinic' },
    { id: 't3', name: 'OT - In home' },
  ],
};
const TAGS = [
  { id: 'g1', name: 'in-person' },
  { id: 'g2', name: 'Cancellation' },
];

/** One Clockify entry, kept in both shapes Clockify uses: the report's and the core API's. */
interface Stored {
  id: string;
  description: string;
  projectId: string;
  taskId: string | null;
  billable: boolean;
  tagIds: string[];
  start: string;
  end: string;
  custom: { customFieldId: string; value: unknown }[];
  isLocked?: boolean;
}

class FakeClockify implements ClockifyClient {
  entries = new Map<string, Stored>();
  updates: { id: string; body: EntryUpdate }[] = [];
  failWrite: ClockifyError | null = null;
  deleted: string[] = [];

  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [];
  }
  async detailedReport() {
    return [...this.entries.values()].map((e) => ({
      _id: e.id,
      description: e.description,
      userId: 'u1',
      userName: 'Therapist One',
      projectId: e.projectId,
      projectName: [...PROJECTS, ARCHIVED].find((p) => p.id === e.projectId)!.name,
      taskId: e.taskId,
      taskName: e.taskId ? Object.values(TASKS).flat().find((t) => t.id === e.taskId)!.name : null,
      billable: e.billable,
      // The report gives local times; the core API gives UTC.
      timeInterval: { start: e.start.replace('Z', '+00:00'), end: e.end.replace('Z', '+00:00'), duration: (Date.parse(e.end) - Date.parse(e.start)) / 1000 },
      rate: 16000,
      amount: e.billable ? Math.round((16000 * (Date.parse(e.end) - Date.parse(e.start))) / 3_600_000) : 0,
      tags: e.tagIds.map((id) => ({ _id: id, name: TAGS.find((t) => t.id === id)!.name })),
      customFields: [...e.custom].reverse(),
      isLocked: !!e.isLocked,
    }));
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return {
      id: e.id,
      description: e.description,
      projectId: e.projectId,
      taskId: e.taskId,
      billable: e.billable,
      tagIds: [...e.tagIds].reverse(),
      isLocked: !!e.isLocked,
      timeInterval: { start: e.start, end: e.end },
      customFieldValues: e.custom.map((c) => ({ ...c, name: 'x', type: 'TXT' })),
    };
  }
  async updateEntry(_ws: string, id: string, body: EntryUpdate) {
    if (this.failWrite) throw this.failWrite;
    this.updates.push({ id, body });
    const e = this.entries.get(id)!;
    Object.assign(e, { description: body.description, projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: body.tagIds, start: body.start, end: body.end, custom: body.customFields });
  }
  async listProjects() {
    return PROJECTS;
  }
  async listTasks(_ws: string, projectId: string) {
    return TASKS[projectId] ?? [];
  }
  async deleteEntry(_ws: string, id: string) {
    if (this.failWrite) throw this.failWrite;
    if (!this.entries.delete(id)) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    this.deleted.push(id);
  }
  async listTags() {
    return TAGS;
  }
  async listProjectsForSync() {
    return [];
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const syncRequests: { userId: string; delaySeconds?: number }[] = [];
let owner: Record<string, string>;

const start = new Date(Date.now() - 2 * 86_400_000);
start.setUTCHours(15, 0, 0, 0);
const at = (h: number) => new Date(start.getTime() + h * 3_600_000).toISOString();

function seed() {
  fake.entries.clear();
  fake.entries.set('e1', {
    id: 'e1',
    description: 'Private session notes',
    projectId: 'p1',
    taskId: 't1',
    billable: true,
    tagIds: ['g1'],
    start: at(0),
    end: at(1),
    custom: [
      { customFieldId: LOC, value: 'Brampton' },
      { customFieldId: BALANCE, value: 500 },
    ],
  });
  fake.entries.set('e2', { id: 'e2', description: 'More notes', projectId: 'p2', taskId: 't2', billable: true, tagIds: [], start: at(2), end: at(3), custom: [] });
  fake.entries.set('e3', { id: 'e3', description: '', projectId: ARCHIVED.id, taskId: null, billable: false, tagIds: ['g2'], start: at(4), end: at(4.5), custom: [] });
}
const sync = () => runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
const rowId = async (clockifyId = 'e1') =>
  (await t.db.query(`SELECT id FROM clockify_time_entries WHERE clockify_id = $1`, [clockifyId])).rows[0].id as string;
const patch = (id: string, payload: Record<string, unknown>, headers = owner) =>
  t.app.inject({ method: 'PATCH', url: `/api/appointments/${id}`, headers, payload });
const lastAudit = async () =>
  (await t.db.query(`SELECT action, outcome, entity_id, metadata FROM audit_log WHERE action = 'appointment.updated' ORDER BY id DESC LIMIT 1`)).rows[0];

const base = {
  projectId: 'p1',
  taskId: 't1',
  start: at(0),
  end: at(1),
  billable: true,
  tagIds: ['g1'],
  location: 'Brampton',
  room: null,
};

beforeAll(async () => {
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_LOCATION_FIELD_ID: LOC, CLOCKIFY_ROOM_FIELD_ID: ROOM },
    { requestClockifySync: async (userId, opts) => void syncRequests.push({ userId, ...opts }) },
    fake,
  );
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
});
afterAll(async () => t?.close());

beforeEach(async () => {
  seed();
  fake.updates = [];
  fake.deleted = [];
  fake.failWrite = null;
  syncRequests.length = 0;
  await sync();
});

describe('viewing one session', () => {
  it('returns the ids the edit form needs, and audits the read', async () => {
    const id = await rowId();
    const res = await t.app.inject({ method: 'GET', url: `/api/appointments/${id}`, headers: owner });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id,
      clientName: 'Client Alpha (CA)',
      projectId: 'p1',
      taskId: 't1',
      tagIds: ['g1'],
      tags: ['in-person'],
      location: 'Brampton',
      room: null,
      locked: false,
    });
    expect(res.json()).not.toHaveProperty('description');
    const { rows } = await t.db.query(`SELECT entity_id FROM audit_log WHERE action = 'appointment.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].entity_id).toBe(id);
  });

  it('404s for an unknown or bad id', async () => {
    expect((await t.app.inject({ method: 'GET', url: `/api/appointments/00000000-0000-0000-0000-000000000000`, headers: owner })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: `/api/appointments/nope`, headers: owner })).statusCode).toBe(400);
  });
});

describe('edit options', () => {
  it('lists clients and tags (audited, counts only), and services per client', async () => {
    const res = await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=${WS}`, headers: owner });
    expect(res.json()).toEqual({ clients: PROJECTS, tags: TAGS });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointments.edit_options.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ clients: 2, tags: 2 });
    const s = await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p2`, headers: owner });
    expect(s.json().services.map((x: { id: string }) => x.id)).toEqual(['t2', 't3']);
    expect((await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=other`, headers: owner })).statusCode).toBe(404);
  });
});

describe('editing', () => {
  it('writes the change to Clockify, keeping notes and other custom fields, and updates our copy', async () => {
    const id = await rowId();
    const res = await patch(id, { ...base, projectId: 'p2', taskId: 't3', start: at(1), end: at(2.5), billable: false, tagIds: ['g2'], location: '  Mississauga ', room: 'Room 2' });
    expect(res.statusCode).toBe(200);

    expect(fake.updates).toHaveLength(1);
    const body = fake.updates[0]!.body;
    expect(body).toMatchObject({ projectId: 'p2', taskId: 't3', billable: false, tagIds: ['g2'], start: at(1), end: at(2.5), description: 'Private session notes' });
    expect(body.customFields).toEqual(
      expect.arrayContaining([
        { customFieldId: LOC, value: 'Mississauga' },
        { customFieldId: ROOM, value: 'Room 2' },
        { customFieldId: BALANCE, value: 500 },
      ]),
    );

    expect(res.json()).toMatchObject({ clientName: 'Client Beta (CB)', serviceName: 'OT - In home', billable: false, amountCents: 0, location: 'Mississauga', room: 'Room 2', tags: ['Cancellation'], durationSeconds: 5400 });
    const { rows } = await t.db.query(`SELECT source_hash FROM clockify_time_entries WHERE id = $1`, [id]);
    expect(rows[0].source_hash).toBe(''); // the next sync rewrites it from Clockify

    const a = await lastAudit();
    expect(a).toMatchObject({ outcome: 'success', entity_id: id });
    expect(a.metadata.changed.sort()).toEqual(['billable', 'client', 'end', 'location', 'room', 'service', 'start', 'tags']);
    expect(JSON.stringify(a.metadata)).not.toMatch(/Beta|Mississauga|Room 2|notes/i);
    expect(syncRequests).toEqual([{ userId: expect.any(String), delaySeconds: 20 }]);
  });

  it('allows a second edit before the next sync, and the sync agrees afterwards', async () => {
    const id = await rowId();
    expect((await patch(id, { ...base, start: at(0.5), end: at(1.5) })).statusCode).toBe(200);
    expect((await patch(id, { ...base, start: at(0.5), end: at(2) })).statusCode).toBe(200);
    expect(fake.updates).toHaveLength(2);
    const [r] = await sync();
    expect(r).toMatchObject({ status: 'succeeded', removed: 0 });
    const { rows } = await t.db.query(`SELECT duration_seconds, amount_cents, source_hash FROM clockify_time_entries WHERE id = $1`, [id]);
    expect(rows[0]).toMatchObject({ duration_seconds: 5400, amount_cents: '24000' });
    expect(rows[0].source_hash).not.toBe('');
  });

  it('clears a location (blank in Clockify) and recomputes the amount from the rate', async () => {
    const id = await rowId();
    const res = await patch(id, { ...base, location: null, end: at(0.5) });
    expect(res.json()).toMatchObject({ location: null, amountCents: 8000 });
    expect(fake.updates[0]!.body.customFields).toContainEqual({ customFieldId: LOC, value: '' });
    expect(fake.updates[0]!.body.customFields.some((f) => f.customFieldId === ROOM)).toBe(false); // never set, not added
  });

  it('refuses when the session changed in Clockify since the last sync', async () => {
    const id = await rowId();
    fake.entries.get('e1')!.description = 'Edited in Clockify';
    const res = await patch(id, { ...base, billable: false });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('changed_in_clockify');
    expect(fake.updates).toHaveLength(0);
    expect(await lastAudit()).toMatchObject({ outcome: 'failure', metadata: { reason: 'changed_in_clockify' } });
    expect(syncRequests).toHaveLength(1);
  });

  it('refuses a locked session', async () => {
    fake.entries.get('e1')!.isLocked = true;
    const res = await patch(await rowId(), { ...base, billable: false });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('locked');
    expect(fake.updates).toHaveLength(0);
  });

  it('keeps our copy unchanged when Clockify refuses the write', async () => {
    const id = await rowId();
    fake.failWrite = new ClockifyError('Clockify refused the change: the entry may be locked or approved.', 403);
    const res = await patch(id, { ...base, billable: false });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/locked or approved/);
    const { rows } = await t.db.query(`SELECT billable FROM clockify_time_entries WHERE id = $1`, [id]);
    expect(rows[0].billable).toBe(true);
    expect(await lastAudit()).toMatchObject({ outcome: 'failure', metadata: { reason: 'write_failed', changed: ['billable'] } });
  });

  it('does nothing when nothing changed', async () => {
    expect((await patch(await rowId(), base)).statusCode).toBe(200);
    expect(fake.updates).toHaveLength(0);
  });

  it('validates choices and times without echoing input', async () => {
    const id = await rowId();
    expect((await patch(id, { ...base, projectId: 'p9' })).json().error.code).toBe('bad_choice');
    expect((await patch(id, { ...base, taskId: 't2' })).json().error.code).toBe('bad_choice'); // t2 belongs to p2
    expect((await patch(id, { ...base, tagIds: ['g9'] })).json().error.code).toBe('bad_choice');
    const bad = await patch(id, { ...base, start: at(2), end: at(1) });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain(at(2));
    expect((await patch(id, { ...base, projectId: 'p1; drop' })).statusCode).toBe(400);
    expect(fake.updates).toHaveLength(0);
  });

  it('needs appointments.edit and the CSRF header', async () => {
    const id = await rowId();
    const staff = await signIn(t, STAFF.email, STAFF.password);
    expect((await patch(id, base, staff)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=${WS}`, headers: staff })).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _csrf, ...noCsrf } = owner;
    expect((await patch(id, base, noCsrf)).statusCode).toBe(403);
    expect(fake.updates).toHaveLength(0);
  });
});

describe('bulk editing', () => {
  const bulk = (payload: Record<string, unknown>, headers = owner) =>
    t.app.inject({ method: 'POST', url: '/api/appointments/bulk-update', headers, payload });
  const ids = async (...clockifyIds: string[]) => Promise.all(clockifyIds.map((c) => rowId(c)));
  const sentFor = (clockifyId: string) => fake.updates.find((u) => u.id === clockifyId)?.body;

  it('changes only the picked field on each session, keeping notes and other fields, and audits each', async () => {
    const [a, b] = await ids('e1', 'e2');
    const res = await bulk({ ids: [a, b], changes: { billable: false } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ updated: 2, unchanged: 0, failed: 0, results: [{ id: a, status: 'updated' }, { id: b, status: 'updated' }] });

    expect(sentFor('e1')).toMatchObject({ billable: false, projectId: 'p1', taskId: 't1', tagIds: ['g1'], start: at(0), end: at(1), description: 'Private session notes' });
    expect(sentFor('e1')!.customFields).toEqual(expect.arrayContaining([{ customFieldId: LOC, value: 'Brampton' }, { customFieldId: BALANCE, value: 500 }]));
    expect(sentFor('e2')).toMatchObject({ billable: false, projectId: 'p2', taskId: 't2', description: 'More notes' });

    const { rows } = await t.db.query(`SELECT billable, amount_cents FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [[a, b]]);
    expect(rows.every((r) => r.billable === false && r.amount_cents === '0')).toBe(true);

    const per = await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = 'appointment.updated' ORDER BY id DESC LIMIT 2`);
    expect(per.rows.map((r) => r.entity_id).sort()).toEqual([a, b].sort());
    expect(per.rows[0].metadata).toEqual({ changed: ['billable'], bulk: true });
    const sum = await t.db.query(`SELECT outcome, metadata FROM audit_log WHERE action = 'appointments.bulk_updated' ORDER BY id DESC LIMIT 1`);
    expect(sum.rows[0]).toMatchObject({ outcome: 'success', metadata: { requested: 2, updated: 2, unchanged: 0, failed: 0, fields: ['billable'] } });
    expect(syncRequests).toEqual([{ userId: expect.any(String), delaySeconds: 20 }]); // one sync for the batch
  });

  it('adds, removes and replaces tags', async () => {
    const [a, b] = await ids('e1', 'e2');
    await bulk({ ids: [a, b], changes: { tags: { mode: 'add', tagIds: ['g2'] } } });
    expect(sentFor('e1')!.tagIds.sort()).toEqual(['g1', 'g2']);
    expect(sentFor('e2')!.tagIds).toEqual(['g2']);

    fake.updates = [];
    const res = await bulk({ ids: [a, b], changes: { tags: { mode: 'remove', tagIds: ['g1'] } } });
    expect(res.json()).toMatchObject({ updated: 1, unchanged: 1 }); // e2 never had g1
    expect(sentFor('e1')!.tagIds).toEqual(['g2']);

    fake.updates = [];
    await bulk({ ids: [a, b], changes: { tags: { mode: 'replace', tagIds: [] } } });
    expect(fake.updates.map((u) => u.body.tagIds)).toEqual([[], []]);
  });

  it('sets and clears location and room without touching other custom fields', async () => {
    const [a, b] = await ids('e1', 'e2');
    await bulk({ ids: [a, b], changes: { location: 'Mississauga', room: 'Room 1' } });
    expect(sentFor('e2')!.customFields).toEqual(expect.arrayContaining([{ customFieldId: LOC, value: 'Mississauga' }, { customFieldId: ROOM, value: 'Room 1' }]));
    expect(sentFor('e1')!.customFields).toContainEqual({ customFieldId: BALANCE, value: 500 });

    fake.updates = [];
    await bulk({ ids: [a, b], changes: { location: null } });
    expect(sentFor('e1')!.customFields).toEqual(expect.arrayContaining([{ customFieldId: LOC, value: '' }, { customFieldId: ROOM, value: 'Room 1' }]));
  });

  it('moves sessions to another client and service, and keeps an archived client when only billable changes', async () => {
    const [a, c] = await ids('e1', 'e3');
    const res = await bulk({ ids: [a], changes: { client: { projectId: 'p2', taskId: 't3' } } });
    expect(res.json().updated).toBe(1);
    expect(sentFor('e1')).toMatchObject({ projectId: 'p2', taskId: 't3' });
    const { rows } = await t.db.query(`SELECT project_name, task_name FROM clockify_time_entries WHERE id = $1`, [a]);
    expect(rows[0]).toEqual({ project_name: 'Client Beta (CB)', task_name: 'OT - In home' });

    const archived = await bulk({ ids: [c], changes: { billable: true } });
    expect(archived.json().updated).toBe(1);
    expect(sentFor('e3')).toMatchObject({ projectId: ARCHIVED.id, taskId: null, billable: true });
  });

  it('reports each session that can’t be changed, and changes the rest', async () => {
    const [a, b, c] = await ids('e1', 'e2', 'e3');
    fake.entries.get('e1')!.isLocked = true;
    fake.entries.get('e2')!.description = 'Edited in Clockify';
    const gone = '00000000-0000-0000-0000-000000000000';
    const res = await bulk({ ids: [a, b, c, gone], changes: { billable: false } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      updated: 0,
      unchanged: 1,
      failed: 3,
      results: [
        { id: a, status: 'failed', code: 'locked', message: expect.any(String) },
        { id: b, status: 'failed', code: 'changed_in_clockify', message: expect.any(String) },
        { id: c, status: 'unchanged' }, // already non-billable
        { id: gone, status: 'failed', code: 'not_found', message: expect.any(String) },
      ],
    });
    expect(fake.updates).toHaveLength(0);
    expect(syncRequests).toEqual([{ userId: expect.any(String) }]); // pick up the Clockify change now
  });

  it('rejects bad choices up front, empty changes and oversize batches, without echoing input', async () => {
    const [a] = await ids('e1');
    expect((await bulk({ ids: [a], changes: { client: { projectId: 'p9', taskId: null } } })).json().error.code).toBe('bad_choice');
    expect((await bulk({ ids: [a], changes: { client: { projectId: 'p1', taskId: 't2' } } })).json().error.code).toBe('bad_choice');
    expect((await bulk({ ids: [a], changes: { tags: { mode: 'add', tagIds: ['g9'] } } })).json().error.code).toBe('bad_choice');
    expect((await bulk({ ids: [a], changes: {} })).statusCode).toBe(400);
    expect((await bulk({ ids: [a], changes: { tags: { mode: 'add', tagIds: [] } } })).statusCode).toBe(400);
    const many = Array.from({ length: 501 }, () => a);
    expect((await bulk({ ids: many, changes: { billable: false } })).statusCode).toBe(400);
    const bad = await bulk({ ids: [a], changes: { location: 'x'.repeat(101) } });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain('x'.repeat(101));
    expect(fake.updates).toHaveLength(0);
  });

  it('needs appointments.edit and the CSRF header', async () => {
    const [a] = await ids('e1');
    const staff = await signIn(t, STAFF.email, STAFF.password);
    expect((await bulk({ ids: [a], changes: { billable: false } }, staff)).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _csrf, ...noCsrf } = owner;
    expect((await bulk({ ids: [a], changes: { billable: false } }, noCsrf)).statusCode).toBe(403);
    expect(fake.updates).toHaveLength(0);
  });
});

describe('bulk deleting', () => {
  const del = (ids: string[], headers = owner) => t.app.inject({ method: 'POST', url: '/api/appointments/bulk-delete', headers, payload: { ids } });
  const ids = async (...clockifyIds: string[]) => (await Promise.all(clockifyIds.map((c) => rowId(c)))) as [string, string, string];

  it('deletes in Clockify, marks our copy removed (not hard-deleted), and audits each and the batch', async () => {
    const [a, b] = await ids('e1', 'e2');
    const res = await del([a, b]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deleted: 2, failed: 0, results: [{ id: a, status: 'deleted' }, { id: b, status: 'deleted' }] });
    expect(fake.deleted.sort()).toEqual(['e1', 'e2']);
    expect(fake.entries.has('e3')).toBe(true);

    const { rows } = await t.db.query(`SELECT clockify_id, deleted_in_source_at IS NOT NULL AS removed FROM clockify_time_entries ORDER BY clockify_id`);
    expect(rows).toEqual([
      { clockify_id: 'e1', removed: true },
      { clockify_id: 'e2', removed: true },
      { clockify_id: 'e3', removed: false },
    ]);
    const per = await t.db.query(`SELECT entity_id, outcome, metadata FROM audit_log WHERE action = 'appointment.deleted' ORDER BY id DESC LIMIT 2`);
    expect(per.rows.map((r) => r.entity_id).sort()).toEqual([a, b].sort());
    expect(per.rows[0]).toMatchObject({ outcome: 'success', metadata: { bulk: true } });
    const sum = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointments.bulk_deleted' ORDER BY id DESC LIMIT 1`);
    expect(sum.rows[0].metadata).toEqual({ requested: 2, deleted: 2, failed: 0 });

    // A later sync agrees: they stay removed, and can't be deleted twice.
    await sync();
    expect((await del([a])).json().results[0]).toMatchObject({ status: 'failed', code: 'not_found' });
  });

  it('refuses locked sessions and ones changed in Clockify, and deletes the rest', async () => {
    const [a, b, c] = await ids('e1', 'e2', 'e3');
    fake.entries.get('e1')!.isLocked = true;
    fake.entries.get('e2')!.billable = false; // edited in Clockify since the sync
    const res = await del([a, b, c]);
    expect(res.json()).toMatchObject({
      deleted: 1,
      failed: 2,
      results: [
        { id: a, status: 'failed', code: 'locked' },
        { id: b, status: 'failed', code: 'changed_in_clockify' },
        { id: c, status: 'deleted' },
      ],
    });
    expect(fake.deleted).toEqual(['e3']);
    expect(syncRequests).toHaveLength(1);
  });

  it('keeps our copy when Clockify refuses the delete', async () => {
    const [a] = await ids('e1');
    fake.failWrite = new ClockifyError('Clockify refused the change: the entry may be locked or approved.', 403);
    expect((await del([a])).json().results[0]).toMatchObject({ status: 'failed', code: 'locked' });
    const { rows } = await t.db.query(`SELECT deleted_in_source_at FROM clockify_time_entries WHERE id = $1`, [a]);
    expect(rows[0].deleted_in_source_at).toBeNull();
  });

  it('needs appointments.delete and the CSRF header, and validates ids', async () => {
    const [a] = await ids('e1');
    const staff = await signIn(t, STAFF.email, STAFF.password);
    expect((await del([a], staff)).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _csrf, ...noCsrf } = owner;
    expect((await del([a], noCsrf)).statusCode).toBe(403);
    expect((await del([])).statusCode).toBe(400);
    expect((await del(['not-a-uuid'])).statusCode).toBe(400);
    expect((await del(Array.from({ length: 501 }, () => a))).statusCode).toBe(400);
    expect(fake.deleted).toHaveLength(0);
  });
});
