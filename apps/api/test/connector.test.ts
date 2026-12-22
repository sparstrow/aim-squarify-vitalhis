import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GRANTS } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createApiKey } from '../src/auth/api-keys.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-conn';
const LOC = 'cf-loc';
const ROOM = 'cf-room';
const STATUS = 'cf-status';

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
  creates: { userId: string; body: EntryUpdate }[] = [];
  /** Fails the nth create (1-based) of the next request with this error. */
  failCreate: { nth: number; err: ClockifyError } | null = null;
  seq = 0;

  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [{ id: STATUS, name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Scheduled', 'Cancellation'], defaultValue: 'Scheduled' }];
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

const pw = 'password-1234';
const DUET = { email: 'duet@example.test', name: 'Duet', role: 'assistant' as const, password: pw };
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw };

let t: TestCtx;
let key: string;
let staffId: string;
let clientId: string;
const fake = new FakeClockify();

/** A day this many days from now (clinic time is close enough: sessions are at midday). */
const dayAt = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const SOON = dayAt(10);

const rpc = (method: string, params?: object, headers: Record<string, string> = { authorization: `Bearer ${key}` }) =>
  t.app.inject({ method: 'POST', url: '/api/mcp', headers, payload: { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) } });
async function use(name: string, args: object = {}) {
  const res = await rpc('tools/call', { name, arguments: args });
  expect(res.statusCode).toBe(200);
  const { result, error } = res.json();
  if (error) return { error: error.message as string };
  const text = result.content[0].text as string;
  return result.isError ? { error: text } : JSON.parse(text);
}
const toolNames = async () => (await rpc('tools/list')).json().result.tools.map((x: { name: string }) => x.name) as string[];
const sessionId = async (clockifyId: string) => (await t.db.query(`SELECT id FROM clockify_time_entries WHERE clockify_id = $1`, [clockifyId])).rows[0].id as string;

beforeAll(async () => {
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_LOCATION_FIELD_ID: LOC, CLOCKIFY_ROOM_FIELD_ID: ROOM, CLOCKIFY_STATUS_FIELD_ID: STATUS },
    { requestClockifySync: async () => undefined },
    fake,
  );
  for (const u of [DUET, OWNER]) await createUser(t.db, u, { userId: null, via: 'cli' });
  key = (await createApiKey(t.db, { email: DUET.email, name: 'Duet' })).key;
});
afterAll(async () => t?.close());

beforeEach(async () => {
  fake.entries.clear();
  fake.creates = [];
  fake.updates = [];
  fake.deleted = [];
  fake.entries.set('e1', { id: 'e1', description: 'Private session notes', projectId: 'p1', taskId: 't1', billable: true, tagIds: [], start: `${SOON}T16:00:00Z`, end: `${SOON}T17:00:00Z`, custom: [{ customFieldId: STATUS, value: 'Scheduled' }] });
  // Sessions booked by an earlier test are gone.
  await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE clockify_id <> 'e1'`);
  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
  await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client Alpha (CA)') ON CONFLICT DO NOTHING`, [WS]);
  staffId = (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u1'`)).rows[0].id;
  clientId = (await t.db.query(`SELECT id FROM clients WHERE clockify_project_id = 'p1'`)).rows[0].id;
});

describe('connecting', () => {
  it('takes an API key only, without the browser header', async () => {
    expect((await rpc('ping', undefined, {})).statusCode).toBe(401);
    expect((await rpc('ping', undefined, { authorization: 'Bearer nope' })).statusCode).toBe(401);
    expect((await rpc('ping', undefined, await signIn(t, OWNER.email, pw))).statusCode).toBe(401);
    expect((await rpc('ping')).json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    // Every other route still needs the header.
    expect((await t.app.inject({ method: 'POST', url: '/api/clients/query', headers: { authorization: `Bearer ${key}` }, payload: {} })).statusCode).toBe(403);
  });

  it('answers the handshake', async () => {
    const r = (await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } })).json().result;
    expect(r.protocolVersion).toBe('2025-06-18');
    expect(r.capabilities).toEqual({ tools: {} });
    const note = await t.app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${key}` }, payload: { jsonrpc: '2.0', method: 'notifications/initialized' } });
    expect(note.statusCode).toBe(202);
    expect((await t.app.inject({ method: 'GET', url: '/api/mcp', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(405);
  });

  it('offers what the role allows, and never a delete', async () => {
    const all = await toolNames();
    expect(all).toEqual(expect.arrayContaining(['add_sessions', 'change_session', 'update_client', 'save_client_contact']));
    expect(all.some((n) => /delete|remove/.test(n))).toBe(false);

    const owner = await signIn(t, OWNER.email, pw);
    const setRole = (assistant: readonly string[]) => t.app.inject({ method: 'PUT', url: '/api/roles', headers: { ...owner, ...CSRF }, payload: { grants: { assistant } } });
    expect((await setRole(DEFAULT_GRANTS.assistant.filter((p) => p !== 'clients.edit'))).statusCode).toBe(200);
    expect(await toolNames()).not.toContain('update_client');
    expect((await use('update_client', { clientId, noticeBeforeChange: true })).error).toMatch(/isn’t available/);
    await setRole(DEFAULT_GRANTS.assistant);
  });
});

describe('sessions', () => {
  it('finds sessions in clinic time, with billable and without notes or amounts', async () => {
    const r = await use('find_sessions', { from: SOON, to: SOON });
    expect(r.total).toBe(1);
    expect(r.sessions[0]).toMatchObject({ date: SOON, client: 'Client Alpha (CA)', billable: true });
    expect(JSON.stringify(r)).not.toMatch(/Private|amount/i);
  });

  it('books a session as the assistant, set as not billable', async () => {
    const r = await use('add_sessions', { clientId, staffId, serviceId: 't1', billable: false, sessions: [{ date: dayAt(11), start: '10:00', end: '11:00' }] });
    expect(r).toMatchObject({ saved: true, created: 1 });
    expect(fake.creates[0]!.body.billable).toBe(false);
    const { rows } = await t.db.query(`SELECT u.email FROM audit_log a JOIN users u ON u.id = a.actor_user_id WHERE a.action = 'appointment.created' ORDER BY a.id DESC LIMIT 1`);
    expect(rows[0].email).toBe(DUET.email);
  });

  it('holds back every session of a booking when one has a warning', async () => {
    const [s] = (await use('find_sessions', { from: SOON, to: SOON })).sessions;
    const r = await use('add_sessions', { clientId, staffId, serviceId: 't1', sessions: [{ date: dayAt(12), start: '10:00', end: '11:00' }, { date: s.date, start: s.start, end: s.end }] });
    expect(r).toMatchObject({ saved: false, heldBack: true });
    expect(r.warnings).toEqual([`${s.date} ${s.start}: The therapist already has a session then`]);
    expect(fake.creates).toHaveLength(0);
  });

  it('cancels by status and sets billable, keeping the rest', async () => {
    const id = await sessionId('e1');
    const r = await use('change_session', { sessionId: id, status: 'Cancellation', billable: false });
    expect(r).toMatchObject({ saved: true, session: { status: 'Cancellation', billable: false, date: SOON } });
    expect(fake.updates[0]!.body).toMatchObject({ projectId: 'p1', taskId: 't1', description: 'Private session notes' });
    expect(new Date(fake.updates[0]!.body.start).toISOString()).toBe(`${SOON}T16:00:00.000Z`);
    expect(fake.deleted).toEqual([]);
  });

  it('holds back a move the family wants to hear about first, but not one without warnings', async () => {
    const id = await sessionId('e1');
    await t.db.query(`UPDATE clients SET notice_before_change = true WHERE id = $1`, [clientId]);
    expect(await use('change_session', { sessionId: id, date: dayAt(13) })).toMatchObject({ saved: false, heldBack: true });
    expect(fake.updates).toHaveLength(0);
    await t.db.query(`UPDATE clients SET notice_before_change = false WHERE id = $1`, [clientId]);
    expect(await use('change_session', { sessionId: id, date: dayAt(13) })).toMatchObject({ saved: true, session: { date: dayAt(13) } });
  });

  it('names fields, not values, when the input is wrong', async () => {
    const r = await use('add_sessions', { clientId, staffId, serviceId: 't1', sessions: [{ date: 'Secret Name', start: '10:00', end: '11:00' }] });
    expect(r.error).toBe('Check these fields: sessions.0.date.');
  });
});

describe('clients', () => {
  it('finds, reads and edits a client and their contacts', async () => {
    expect((await use('find_clients', { search: 'alpha' })).clients[0]).toMatchObject({ clientId, name: 'Client Alpha (CA)' });
    expect(await use('update_client', { clientId, noticeBeforeChange: true })).toEqual({ saved: true, changed: ['noticeBeforeChange'] });
    await use('update_client', { clientId, noticeBeforeChange: false });

    expect(await use('save_client_contact', { clientId, name: 'Pat Example', phone: '905-555-0100' })).toEqual({ saved: true });
    const [c] = (await use('get_client', { clientId })).contacts;
    await use('save_client_contact', { clientId, contactId: c.contactId, email: 'pat@example.test' });
    expect((await use('get_client', { clientId })).contacts).toEqual([{ ...c, email: 'pat@example.test' }]);
  });

  it('holds back a last day or a discharge while sessions are still booked', async () => {
    expect(await use('update_client', { clientId, lastDay: dayAt(5) })).toMatchObject({ saved: false, warnings: [`Booked sessions after ${dayAt(5)}: 1`] });
    expect(await use('update_client', { clientId, careStatus: 'discharged' })).toMatchObject({ saved: false, warnings: ['Booked sessions ahead: 1'] });
    expect(await use('update_client', { clientId, startDate: dayAt(12) })).toMatchObject({ saved: false });
    expect(await use('update_client', { clientId, lastDay: dayAt(20) })).toMatchObject({ saved: true });
    await use('change_session', { sessionId: await sessionId('e1'), status: 'Cancellation' });
    expect(await use('update_client', { clientId, lastDay: dayAt(5) })).toMatchObject({ saved: true });
  });
});
