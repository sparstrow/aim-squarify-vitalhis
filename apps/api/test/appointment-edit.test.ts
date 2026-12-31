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
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  entries = new Map<string, Stored>();
  updates: { id: string; body: EntryUpdate }[] = [];
  failWrite: ClockifyError | null = null;
  deleted: string[] = [];
  creates: { userId: string; body: EntryUpdate }[] = [];
  /** Fails the nth create (1-based) of the next request with this error. */
  failCreate: { nth: number; err: ClockifyError } | null = null;
  seq = 0;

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
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    if (this.failCreate && this.creates.length === this.failCreate.nth) throw this.failCreate.err;
    const id = `new${++this.seq}`;
    this.entries.set(id, { id, description: body.description, projectId: body.projectId!, taskId: body.taskId, billable: body.billable, tagIds: body.tagIds, start: body.start, end: body.end, custom: body.customFields });
    return this.getEntry(_ws, id);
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
  // The tags these tests add: only setting tags can be added.
  await t.db.query(`UPDATE clinic_settings SET name_rules = jsonb_set(name_rules, '{settingTags,community}', '["in-person", "Cancellation"]')`);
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
  fake.creates = [];
  fake.failCreate = null;
  fake.seq = 0;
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
    expect(res.json()).toEqual({ clients: PROJECTS, tags: TAGS.map((x) => ({ ...x, canAdd: true })), statuses: [], defaultStatus: null, typesOn: false, therapists: expect.any(Array) });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointments.edit_options.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ clients: 2, tags: 2 });
    const s = await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p2`, headers: owner });
    expect(s.json().services.map((x: { id: string }) => x.id)).toEqual(['t2', 't3']);
    expect((await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=other`, headers: owner })).statusCode).toBe(404);
  });
});

describe('editing', () => {
  it('refuses moving a male therapist’s session to a female client; other edits to a pair already booked are fine', async () => {
    const id = await rowId();
    for (const p of ['p1', 'p2']) await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING`, [WS, p]);
    const genders = async (staff: string | null, client: string | null, project: string) => {
      await t.db.query(`UPDATE staff SET gender = $1`, [staff]);
      await t.db.query(`UPDATE clients SET gender = $1 WHERE clockify_project_id = $2`, [client, project]);
    };
    await genders('male', 'female', 'p2');
    const res = await patch(id, { ...base, projectId: 'p2', taskId: 't3' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('gender_rule');
    expect((await lastAudit()).metadata).toMatchObject({ reason: 'gender_rule' });
    expect(fake.updates).toHaveLength(0);
    await genders('male', null, 'p2');
    await genders('male', 'female', 'p1');
    expect((await patch(id, { ...base, room: 'Room 9' })).statusCode).toBe(200);
    await genders(null, null, 'p1');
    await t.db.query(`DELETE FROM clients WHERE clockify_project_id IN ('p1', 'p2')`);
  });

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

  it('old tags can be taken off, never added', async () => {
    const [a] = await ids('e1');
    await t.db.query(`UPDATE clinic_settings SET name_rules = jsonb_set(name_rules, '{settingTags,community}', '["Community"]')`);
    try {
      const { tags } = (await t.app.inject({ url: `/api/appointments/edit-options?workspaceId=${WS}`, headers: owner })).json();
      expect(tags.map((x: { canAdd: boolean }) => x.canAdd)).toEqual([false, false]);
      const code = async (r: Promise<{ json: () => { error: { code: string } } }>) => (await r).json().error.code;
      expect(await code(patch(a!, { ...base, tagIds: ['g1', 'g2'] }))).toBe('old_tag');
      for (const mode of ['add', 'replace']) expect(await code(bulk({ ids: [a], changes: { tags: { mode, tagIds: ['g2'] } } }))).toBe('old_tag');
      expect(fake.updates).toHaveLength(0);
      // The one it has stays through other edits, and can go.
      expect((await patch(a!, { ...base, room: 'Room 9' })).statusCode).toBe(200);
      expect(sentFor('e1')!.tagIds).toEqual(['g1']);
      expect((await bulk({ ids: [a], changes: { tags: { mode: 'remove', tagIds: ['g1'] } } })).json()).toMatchObject({ updated: 1 });
    } finally {
      await t.db.query(`UPDATE clinic_settings SET name_rules = jsonb_set(name_rules, '{settingTags,community}', '["in-person", "Cancellation"]')`);
    }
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

describe('booking new sessions', () => {
  const staffId = async () => (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0].id as string;
  // Days ahead, at the same clock time as the seeded sessions.
  const ahead = (days: number, h = 0) => new Date(start.getTime() + days * 86_400_000 + h * 3_600_000).toISOString();
  const book = async (payload: Record<string, unknown>, headers = owner) =>
    t.app.inject({ method: 'POST', url: '/api/appointments', headers, payload: { staffId: await staffId(), projectId: 'p2', taskId: 't2', billable: true, tagIds: ['g1'], location: 'Brampton', room: null, ...payload } });
  /** Audit events written in this test only. */
  let auditFrom = 0;
  beforeEach(async () => {
    auditFrom = (await t.db.query(`SELECT coalesce(max(id), 0)::int AS n FROM audit_log`)).rows[0].n;
    // Sessions booked by earlier tests aren't in the fake any more; drop them so a new one can reuse its clockify id.
    await t.db.query(`DELETE FROM clockify_time_entries WHERE clockify_id LIKE 'new%'`);
  });
  const audits = async (where: string) =>
    (await t.db.query(`SELECT action, outcome, entity_type, entity_id, metadata FROM audit_log WHERE id > $1 AND ${where} ORDER BY id`, [auditFrom])).rows;

  it('creates one session in Clockify for the therapist, mirrors it here and audits it (ids only)', async () => {
    const res = await book({ sessions: [{ start: ahead(7), end: ahead(7, 1) }] });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ created: 1, skipped: 0, failed: 0, results: [{ start: ahead(7), status: 'created', id: expect.any(String) }] });

    expect(fake.creates).toHaveLength(1);
    expect(fake.creates[0]).toEqual({
      userId: 'u1',
      body: { start: ahead(7), end: ahead(7, 1), billable: true, description: '', projectId: 'p2', taskId: 't2', tagIds: ['g1'], customFields: [{ customFieldId: LOC, value: 'Brampton' }] },
    });

    const { rows } = await t.db.query(
      `SELECT clockify_id, clockify_user_id, user_name, project_name, task_name, location, room, tags, duration_seconds, source_hash FROM clockify_time_entries WHERE id = $1`,
      [body.results[0].id],
    );
    expect(rows[0]).toMatchObject({ clockify_id: 'new1', clockify_user_id: 'u1', user_name: 'Therapist One', project_name: 'Client Beta (CB)', task_name: 'OT - Clinic', location: 'Brampton', room: null, tags: ['in-person'], duration_seconds: 3600, source_hash: '' });

    expect(await audits(`action LIKE 'appointment%created'`)).toEqual([
      { action: 'appointment.created', outcome: 'success', entity_type: 'clockify_time_entries', entity_id: body.results[0].id, metadata: {} },
    ]);
    expect(syncRequests).toEqual([{ userId: expect.any(String), delaySeconds: 20 }]);
  });

  it('shows our own amount straight away, on a new session and after a change of service', async () => {
    const one = async (sql: string, params: unknown[] = []) => (await t.db.query(sql, params)).rows[0]?.id as string;
    const group = await one(`INSERT INTO price_groups (workspace_id, name, kind, clockify_project_id) VALUES ($1, 'Own prices', 'template', 'tpl-own') RETURNING id`, [WS]);
    await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p2', 'Client Beta (CB)') ON CONFLICT DO NOTHING`, [WS]);
    await t.db.query(`UPDATE clients SET price_group_id = $1 WHERE clockify_project_id = 'p2'`, [group]);
    const names = (await fake.listTasks(WS, 'p2')).filter((x) => ['t2', 't3'].includes(x.id)).sort((a, b) => a.id.localeCompare(b.id)).map((x) => x.name);
    for (const [i, name] of names.entries()) {
      await t.db.query(`INSERT INTO services (workspace_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [WS, name]);
      await t.db.query(`INSERT INTO service_prices (price_group_id, service_id, rate_cents, currency) SELECT $1, id, $3, 'CAD' FROM services WHERE name = $2`, [group, name, [16000, 9000][i]]);
    }
    const id = (await book({ sessions: [{ start: ahead(9), end: ahead(9, 1.5) }] })).json().results[0].id;
    const money = async () => (await t.db.query(`SELECT rate_cents::int AS rate, amount_cents::int AS amount FROM clockify_time_entries WHERE id = $1`, [id])).rows[0];
    expect(await money()).toEqual({ rate: 16000, amount: 24000 });

    fake.entries.set('new1', { id: 'new1', description: '', projectId: 'p2', taskId: 't2', billable: true, tagIds: ['g1'], start: ahead(9), end: ahead(9, 1.5), custom: [{ customFieldId: LOC, value: 'Brampton' }] });
    const res = await patch(id, { ...base, projectId: 'p2', taskId: 't3', tagIds: ['g1'], start: ahead(9), end: ahead(9, 1.5) });
    expect(res.statusCode).toBe(200);
    expect(res.json().amountCents).toBe(13500);
    expect(await money()).toEqual({ rate: 9000, amount: 13500 });
    await t.db.query(`UPDATE clients SET price_group_id = NULL WHERE clockify_project_id = 'p2'`);
  });

  it('creates a weekly series one by one, with a summary audit', async () => {
    const sessions = [0, 7, 14, 21].map((d) => ({ start: ahead(10 + d), end: ahead(10 + d, 1.5) }));
    const body = (await book({ sessions })).json();
    expect(body).toMatchObject({ created: 4, skipped: 0, failed: 0 });
    expect(body.results.map((r: { start: string }) => r.start)).toEqual(sessions.map((s) => s.start));
    expect(fake.creates).toHaveLength(4);
    expect(new Set(body.results.map((r: { id: string }) => r.id)).size).toBe(4);
    const rows = await audits(`action LIKE 'appointment%created'`);
    expect(rows.filter((r) => r.action === 'appointment.created')).toHaveLength(4);
    expect(rows.at(-1)).toMatchObject({ action: 'appointments.created', metadata: { requested: 4, created: 4, skipped: 0, failed: 0 } });
  });

  it('skips a session that is already booked, so sending a series twice books nothing twice', async () => {
    const sessions = [{ start: ahead(20), end: ahead(20, 1) }, { start: ahead(27), end: ahead(27, 1) }];
    expect((await book({ sessions })).json()).toMatchObject({ created: 2 });
    const again = (await book({ sessions: [...sessions, { start: ahead(34), end: ahead(34, 1) }] })).json();
    expect(again).toMatchObject({ created: 1, skipped: 2, failed: 0 });
    expect(again.results.slice(0, 2).map((r: { code: string }) => r.code)).toEqual(['duplicate', 'duplicate']);
    expect(fake.creates).toHaveLength(3);
  });

  it('reports each failure on its own and keeps going; an unanswered create is "unconfirmed", never retried', async () => {
    fake.failCreate = { nth: 2, err: new ClockifyError('Clockify didn’t confirm this session.', null, 'unknown_outcome') };
    const sessions = [1, 2, 3].map((d) => ({ start: ahead(40 + d), end: ahead(40 + d, 1) }));
    const body = (await book({ sessions })).json();
    expect(body).toMatchObject({ created: 2, failed: 1 });
    expect(body.results.filter((r: { status: string }) => r.status === 'failed')).toEqual([{ start: expect.any(String), status: 'failed', code: 'unconfirmed', message: expect.any(String) }]);
    expect(fake.creates).toHaveLength(3);
    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM clockify_time_entries WHERE clockify_id LIKE 'new%'`);
    expect(rows[0].n).toBe(2);
    expect(await audits(`action = 'appointment.created' AND outcome = 'failure'`)).toEqual([
      { action: 'appointment.created', outcome: 'failure', entity_type: 'staff', entity_id: await staffId(), metadata: { reason: 'unconfirmed', bulk: true } },
    ]);
  });

  it('maps a refusal (locked period) to "locked"', async () => {
    fake.failCreate = { nth: 1, err: new ClockifyError('Clockify refused this session.', 403) };
    const body = (await book({ sessions: [{ start: ahead(50), end: ahead(50, 1) }] })).json();
    expect(body).toMatchObject({ created: 0, failed: 1, results: [{ status: 'failed', code: 'locked' }] });
    expect(syncRequests).toHaveLength(0);
  });

  it('a booked session can be edited before the next sync, and the sync then agrees', async () => {
    const id = (await book({ sessions: [{ start: ahead(60), end: ahead(60, 1) }] })).json().results[0].id;
    const edit = await patch(id, { ...base, projectId: 'p2', taskId: 't2', start: ahead(60, 0.5), end: ahead(60, 1.5), tagIds: ['g1'] });
    expect(edit.statusCode).toBe(200);
    const [r] = await sync();
    expect(r).toMatchObject({ status: 'succeeded', removed: 0 });
    const { rows } = await t.db.query(`SELECT id, source_hash, location FROM clockify_time_entries WHERE clockify_id = 'new1'`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, location: 'Brampton' });
    expect(rows[0].source_hash).not.toBe('');
  });

  it('a sync right after booking keeps the session even if Clockify’s report doesn’t show it yet', async () => {
    const id = (await book({ sessions: [{ start: ahead(65), end: ahead(65, 1) }] })).json().results[0].id;
    fake.entries.delete('new1'); // the report lags behind the create
    const [r] = await sync();
    expect(r).toMatchObject({ status: 'succeeded', removed: 0 });
    // Once it's old enough, a session missing from Clockify is marked removed as usual.
    await t.db.query(`UPDATE clockify_time_entries SET last_changed_at = now() - interval '11 minutes' WHERE id = $1`, [id]);
    expect((await sync())[0]).toMatchObject({ removed: 1 });
  });

  it('rejects bad choices, unknown therapists, overlapping times and too many sessions before writing anything', async () => {
    const one = [{ start: ahead(70), end: ahead(70, 1) }];
    expect((await book({ projectId: 'nope', sessions: one })).statusCode).toBe(400);
    expect((await book({ taskId: 't1', sessions: one })).json().error.code).toBe('bad_choice'); // t1 belongs to another client
    expect((await book({ tagIds: ['zz'], sessions: one })).statusCode).toBe(400);
    expect((await book({ staffId: '00000000-0000-0000-0000-000000000000', sessions: one })).statusCode).toBe(404);
    expect((await book({ sessions: [{ start: ahead(70), end: ahead(70, 1) }, { start: ahead(70, 0.5), end: ahead(70, 2) }] })).statusCode).toBe(400);
    expect((await book({ sessions: [{ start: ahead(70, 1), end: ahead(70) }] })).statusCode).toBe(400);
    expect((await book({ sessions: Array.from({ length: 105 }, (_, i) => ({ start: ahead(i), end: ahead(i, 0.5) })) })).statusCode).toBe(400);
    expect((await book({ sessions: [] })).statusCode).toBe(400);
    expect((await book({ taskId: null, sessions: one })).statusCode).toBe(400); // Clockify requires a service
    expect(fake.creates).toHaveLength(0);
  });

  it('needs appointments.create and the CSRF header', async () => {
    const one = [{ start: ahead(80), end: ahead(80, 1) }];
    const staff = await signIn(t, STAFF.email, STAFF.password);
    expect((await book({ sessions: one }, staff)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/appointments/create-options', headers: staff })).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _csrf, ...noCsrf } = owner;
    expect((await book({ sessions: one }, noCsrf)).statusCode).toBe(403);
    expect(fake.creates).toHaveLength(0);
  });

  it('lists the therapists who can be booked', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/appointments/create-options', headers: owner });
    expect(res.json()).toEqual({ autoSessionsOn: false, staff: [{ id: await staffId(), name: 'Therapist One', workspaceId: WS, bookingStatus: 'open', workSettings: [] }], workspaceIds: [WS] });
    await t.db.query(`UPDATE staff SET active = false WHERE clockify_user_id = 'u1'`);
    expect((await t.app.inject({ method: 'GET', url: '/api/appointments/create-options', headers: owner })).json()).toEqual({ autoSessionsOn: false, staff: [], workspaceIds: [WS] });
    expect((await book({ sessions: [{ start: ahead(90), end: ahead(90, 1) }] })).statusCode).toBe(404);
    await t.db.query(`UPDATE staff SET active = true, booking_status = 'open' WHERE clockify_user_id = 'u1'`);
  });

  it('checks each time of a series against what the therapist already has booked', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/staff-availability/check-many',
      headers: owner,
      payload: { staffId: await staffId(), sessions: [{ start: at(0.5), end: at(1.5) }, { start: ahead(100), end: ahead(100, 1) }] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      bookingNote: null,
      wrongSetting: null,
      excluded: false,
      genderRule: false,
      keep: null,
      results: [
        { conflict: null, hoursSet: false, booked: 1, dyad: null, clientAway: false, serviceHold: null, notOffered: null, standingStaffId: null, closed: null, outsideAvailability: false, onHold: false, travel: null, workLocation: null },
        { conflict: null, hoursSet: false, booked: 0, dyad: null, clientAway: false, serviceHold: null, notOffered: null, standingStaffId: null, closed: null, outsideAvailability: false, onHold: false, travel: null, workLocation: null },
      ],
    });
  });

  it('checks the booking’s location against where their hours are, and says where that is', async () => {
    const id = await staffId();
    const blocks = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ location: 'Brampton', weekday, start: '00:00', end: '23:45' }));
    const sched = await t.app.inject({ method: 'POST', url: `/api/staff/${id}/availability/schedules`, headers: owner, payload: { label: null, startsOn: null, endsOn: null, blocks, primaryLocation: 'Brampton' } });
    expect(sched.statusCode).toBe(200);
    const one = [{ start: ahead(100), end: ahead(100, 1) }];
    const many = (location: string | null) =>
      t.app.inject({ method: 'POST', url: '/api/staff-availability/check-many', headers: owner, payload: { staffId: id, location, sessions: one } }).then((r) => r.json().results[0]);
    expect(await many('Mississauga')).toEqual({ conflict: { kind: 'wrong_location', locations: ['Brampton'] }, hoursSet: true, booked: 0, dyad: null, clientAway: false, serviceHold: null, notOffered: null, standingStaffId: null, closed: null, outsideAvailability: false, onHold: false, travel: null, workLocation: 'Brampton' });
    expect(await many('brampton')).toMatchObject({ conflict: null, workLocation: 'Brampton' });
    expect(await many(null)).toMatchObject({ conflict: null });
    await t.db.query(`DELETE FROM staff_availability WHERE staff_id = $1`, [id]);
    await t.db.query(`DELETE FROM staff_availability_schedules WHERE staff_id = $1`, [id]);
    await t.db.query(`UPDATE staff SET primary_location = NULL WHERE id = $1`, [id]);
  });

  it('flags sessions before their first day or after their last, in both checks', async () => {
    const id = await staffId();
    const day = (iso: string) => iso.slice(0, 10);
    // Last day = the day before `ahead(100)` (clinic time can differ from UTC by a day, so leave room).
    await t.db.query(`UPDATE staff SET clinic_start_on = $2::date, last_day = $3::date WHERE id = $1`, [id, day(ahead(-400)), day(ahead(50))]);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/staff-availability/check-many',
      headers: owner,
      payload: { staffId: id, sessions: [{ start: ahead(10), end: ahead(10, 1) }, { start: ahead(100), end: ahead(100, 1) }] },
    });
    const [inside, after] = res.json().results;
    expect(inside.conflict).toBeNull();
    expect(after.conflict).toEqual({ kind: 'not_employed', when: 'after_last_day', date: day(ahead(50)) });
    // The edit form: e1 moved before their first day.
    await t.db.query(`UPDATE staff SET clinic_start_on = $2::date, last_day = NULL WHERE id = $1`, [id, day(ahead(30))]);
    const moved = await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: owner, payload: { appointmentId: await rowId('e1'), start: at(0), end: at(1) } });
    expect(moved.json().conflict).toEqual({ kind: 'not_employed', when: 'before_start', date: day(ahead(30)) });
    // The calendar sends the dates, to mark the days.
    const cal = await t.app.inject({ method: 'POST', url: '/api/calendar/query', headers: owner, payload: { view: 'schedule', from: at(-24), to: at(24) } });
    expect(cal.json().employment).toEqual([{ staffId: id, startsOn: day(ahead(30)), lastDay: null }]);
    await t.db.query(`UPDATE staff SET clinic_start_on = NULL, last_day = NULL WHERE id = $1`, [id]);
  });

  it('notes a therapist who isn’t bookable, or takes no new clients and would get one', async () => {
    const id = await staffId();
    const note = (projectId: string | null) =>
      t.app
        .inject({ method: 'POST', url: '/api/staff-availability/check-many', headers: owner, payload: { staffId: id, projectId, sessions: [{ start: ahead(100), end: ahead(100, 1) }] } })
        .then((r) => r.json().bookingNote);
    expect(await note('p1')).toBeNull();
    await t.db.query(`UPDATE staff SET booking_status = 'no_new_clients' WHERE id = $1`, [id]);
    expect(await note('p1')).toBeNull(); // they've had sessions with p1
    expect(await note('p-new')).toBe('new_client');
    expect(await note(null)).toBeNull();
    await t.db.query(`UPDATE staff SET booking_status = 'not_bookable' WHERE id = $1`, [id]);
    expect(await note('p1')).toBe('not_bookable');
    const opts = await t.app.inject({ method: 'GET', url: '/api/appointments/create-options', headers: owner });
    expect(opts.json().staff[0]).toMatchObject({ id, bookingStatus: 'not_bookable' });
    await t.db.query(`UPDATE staff SET booking_status = 'open' WHERE id = $1`, [id]);
  });

  it('the edit form check counts their other sessions at the new time', async () => {
    const id = await rowId('e1');
    const at2 = await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: owner, payload: { appointmentId: id, start: at(2), end: at(3) } });
    expect(at2.json()).toMatchObject({ booked: 1 }); // e2 is there
    // Its own time doesn't count itself.
    const own = await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: owner, payload: { appointmentId: id, start: at(0), end: at(1) } });
    expect(own.json()).toMatchObject({ booked: 0 });
  });
});

describe('deleting one session', () => {
  const delOne = (id: string, headers = owner) => t.app.inject({ method: 'DELETE', url: `/api/appointments/${id}`, headers });

  it('deletes it in Clockify, marks our copy removed and audits it', async () => {
    const id = await rowId('e2');
    expect((await delOne(id)).statusCode).toBe(204);
    expect(fake.deleted).toEqual(['e2']);
    const { rows } = await t.db.query(`SELECT deleted_in_source_at FROM clockify_time_entries WHERE id = $1`, [id]);
    expect(rows[0].deleted_in_source_at).not.toBeNull();
    const a = (await t.db.query(`SELECT outcome, entity_id, metadata FROM audit_log WHERE action = 'appointment.deleted' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(a).toEqual({ outcome: 'success', entity_id: id, metadata: {} });
    expect((await delOne(id)).statusCode).toBe(404); // already gone
  });

  it('refuses a locked session or one changed in Clockify, and keeps our copy', async () => {
    fake.entries.get('e1')!.isLocked = true;
    const res = await delOne(await rowId('e1'));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('locked');
    fake.entries.get('e2')!.start = at(2.25);
    const changed = await delOne(await rowId('e2'));
    expect(changed.json().error.code).toBe('changed_in_clockify');
    expect(syncRequests).toHaveLength(1);
    expect(fake.deleted).toHaveLength(0);
  });

  it('needs appointments.delete and the CSRF header', async () => {
    const id = await rowId('e1');
    const staff = await signIn(t, STAFF.email, STAFF.password);
    expect((await delOne(id, staff)).statusCode).toBe(403);
    const { 'x-vitalhis-csrf': _csrf, ...noCsrf } = owner;
    expect((await delOne(id, noCsrf)).statusCode).toBe(403);
    expect((await delOne('nope')).statusCode).toBe(400);
    expect(fake.deleted).toHaveLength(0);
  });
});
