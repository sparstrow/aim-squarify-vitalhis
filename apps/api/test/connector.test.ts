import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GRANTS } from '@vitalhis/shared';
import { readFileSync } from 'node:fs';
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
    return [{ id: STATUS, name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Scheduled', 'Cancellation', 'Holiday'], defaultValue: 'Scheduled' }];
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
  async updateEntry(_ws: string, id: string, body: EntryUpdate & { tagIds: string[] }) {
    if (this.failWrite) throw this.failWrite;
    this.updates.push({ id, body });
    const e = this.entries.get(id)!;
    Object.assign(e, { description: body.description, projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: body.tagIds, start: body.start, end: body.end, custom: body.customFields });
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    if (this.failCreate && this.creates.length === this.failCreate.nth) throw this.failCreate.err;
    const id = `new${++this.seq}`;
    this.entries.set(id, { id, description: body.description, projectId: body.projectId!, taskId: body.taskId, billable: body.billable, tagIds: [], start: body.start, end: body.end, custom: body.customFields });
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

/** A new address every 100 calls: the connector allows 120 a minute from one. */
let calls = 0;
const caller = () => `10.0.0.${1 + Math.floor(calls++ / 100)}`;
const rpc = (method: string, params?: object, headers: Record<string, string> = { authorization: `Bearer ${key}` }) =>
  t.app.inject({ method: 'POST', url: '/api/mcp', headers, remoteAddress: caller(), payload: { jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) } });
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

  it('looks up a scheduling procedure', async () => {
    const r = await use('get_procedure', { situation: 'pause' });
    expect(r).toMatchObject({ title: 'A family pauses', question: 'What is on hold?' });
    expect(r.answers[0]).toMatchObject({ answer: 'One service', therapistProfile: 'no change', clientProfile: [expect.stringContaining('Pause')] });
    expect((await use('get_procedure', { situation: 'nope' })).error).toBeTruthy();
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
  it('finds sessions in clinic time, with billable and without the session’s notes', async () => {
    const r = await use('find_sessions', { from: SOON, to: SOON });
    expect(r.total).toBe(1);
    expect(r.totals.billableHours).toBeGreaterThan(0);
    expect(r.totals.billableHours + r.totals.nonBillableHours).toBeCloseTo(r.totals.hours, 2);
    expect(r.sessions[0]).toMatchObject({ date: SOON, client: 'Client Alpha (CA)', billable: true });
    expect(JSON.stringify(r)).not.toMatch(/Private/);
  });

  it('looks at the amounts check, and at one week of it', async () => {
    const all = await use('view', { what: 'amounts_check' });
    expect(all.weeks).toHaveLength(8);
    expect(await use('view', { what: 'amounts_check_week', week: all.weeks[1].from })).toMatchObject({ week: { from: all.weeks[1].from }, differences: expect.any(Array) });
    expect((await use('view', { what: 'amounts_check_week' })).error).toMatch(/first day/);
  });

  it('looks at a month’s cancellations, and at one client’s', async () => {
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Free Emergency Cancellation' WHERE id = (SELECT id FROM clockify_time_entries WHERE project_name = 'Client Alpha (CA)' AND deleted_in_source_at IS NULL AND (start_at AT TIME ZONE $2)::date = $1::date LIMIT 1)`, [SOON, t.config.timeZone]);
    const r = await use('view', { what: 'cancellations', from: SOON });
    expect(r.sessions).toEqual([expect.objectContaining({ date: SOON, client: 'Client Alpha (CA)', kind: 'free' })]);
    const alpha = r.clients.find((c: { name: string }) => c.name === 'Client Alpha (CA)');
    expect(alpha).toMatchObject({ freeUsed: 1, freeLeft: 0 });
    expect(await use('view', { what: 'client_cancellations', id: alpha.id })).toMatchObject({ clientName: 'Client Alpha (CA)' });
    await t.db.query(`UPDATE clockify_time_entries SET session_status = NULL WHERE id = $1`, [r.sessions[0].id]);
  });

  it('shows each session’s warnings, counts them, and lists only those', async () => {
    // Only sessions of a known client service are checked.
    await t.db.query(`INSERT INTO services (workspace_id, name, kind) SELECT $1, 'Speech Therapy - Clinic', 'client' WHERE NOT EXISTS (SELECT 1 FROM services WHERE name = 'Speech Therapy - Clinic')`, [WS]);
    const plain = await use('find_sessions', { from: SOON, to: SOON });
    expect(plain.withWarnings).toBe(0);
    expect(plain.sessions[0].warnings).toBeUndefined();
    expect((await use('find_sessions', { from: SOON, to: SOON, onlyWarnings: true })).total).toBe(0);
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date, location_id, repeats_yearly) VALUES ('Closed for the test', $1, NULL, false)`, [SOON]);
    const r = await use('find_sessions', { from: SOON, to: SOON, onlyWarnings: true });
    await t.db.query(`DELETE FROM clinic_holidays WHERE name = 'Closed for the test'`);
    expect(r).toMatchObject({ total: 1, withWarnings: 1 });
    expect(r.sessions[0].warnings).toEqual(['Clinic closed']);
  });

  it('books a session as the assistant, set as not billable', async () => {
    const r = await use('add_sessions', { clientId, staffId, serviceId: 't1', billable: false, sessions: [{ date: dayAt(11), start: '10:00', end: '11:00' }] });
    expect(r).toMatchObject({ saved: true, created: 1 });
    expect(fake.creates[0]!.body.billable).toBe(false);
    const { rows } = await t.db.query(`SELECT u.email FROM audit_log a JOIN users u ON u.id = a.actor_user_id WHERE a.action = 'appointment.created' ORDER BY a.id DESC LIMIT 1`);
    expect(rows[0].email).toBe(DUET.email);
  });

  it('books only a holiday on a day the clinic is closed', async () => {
    const date = dayAt(15);
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed for the test', $1)`, [date]);
    const book = (more: object) => use('add_sessions', { clientId, staffId, serviceId: 't1', sessions: [{ date, start: '10:00', end: '11:00' }], ...more });
    expect(await book({})).toMatchObject({ saved: false, heldBack: true, warnings: [`${date} 10:00: The clinic is closed (Closed for the test)`], whenClosed: expect.stringContaining('with status "Holiday"') });
    expect(await book({ status: 'Holiday' })).toMatchObject({ saved: true, created: 1 });
    await t.db.query(`DELETE FROM clinic_holidays WHERE name = 'Closed for the test'`);
    expect(fake.creates).toHaveLength(1);
    expect(fake.creates[0]!.body).toMatchObject({ billable: false, customFields: expect.arrayContaining([{ customFieldId: STATUS, value: 'Holiday' }]) });
  });

  it('holds back every session of a booking when one has a warning', async () => {
    const [s] = (await use('find_sessions', { from: SOON, to: SOON })).sessions;
    const r = await use('add_sessions', { clientId, staffId, serviceId: 't1', sessions: [{ date: dayAt(12), start: '10:00', end: '11:00' }, { date: s.date, start: s.start, end: s.end }] });
    expect(r).toMatchObject({ saved: false, heldBack: true });
    expect(r.warnings).toEqual([`${s.date} ${s.start}: The therapist already has a session then`]);
    expect(fake.creates).toHaveLength(0);
  });

  it('books past the warnings once the person said so, but only that booking', async () => {
    const [s] = (await use('find_sessions', { from: SOON, to: SOON })).sessions;
    const booking = { clientId, staffId, serviceId: 't1', sessions: [{ date: s.date, start: '11:30', end: '12:30' }] };
    const held = await use('add_sessions', booking);
    expect(held).toMatchObject({ saved: false, heldBack: true, warnings: [`${s.date} 11:30: The therapist already has a session then`], saveAnyway: expect.any(String) });
    // A made-up code, or this one for other details, saves nothing.
    expect(await use('add_sessions', { ...booking, saveAnyway: 'yes' })).toMatchObject({ saved: false, saveAnyway: held.saveAnyway });
    expect(await use('add_sessions', { ...booking, sessions: [{ date: s.date, start: '11:15', end: '12:15' }], saveAnyway: held.saveAnyway })).toMatchObject({ saved: false });
    expect(fake.creates).toHaveLength(0);
    expect(await use('add_sessions', { ...booking, saveAnyway: held.saveAnyway })).toMatchObject({ saved: true, created: 1, savedDespite: held.warnings });
    expect(fake.creates).toHaveLength(1);
  });

  it('offers no way to book past a closed day', async () => {
    const date = dayAt(16);
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed for the test', $1)`, [date]);
    const r = await use('add_sessions', { clientId, staffId, serviceId: 't1', sessions: [{ date, start: '10:00', end: '11:00' }] });
    const e1 = await sessionId('e1');
    const move = { sessionId: e1, date };
    const held = await use('change_session', move);
    const refused = await use('change_session', { ...move, saveAnyway: held.saveAnyway });
    await t.db.query(`DELETE FROM clinic_holidays WHERE name = 'Closed for the test'`);
    expect(r).toMatchObject({ heldBack: true });
    expect(r).not.toHaveProperty('saveAnyway');
    // The app refuses this move for everybody.
    expect(refused.error).toMatch(/clinic is closed/);
    expect(fake.updates).toHaveLength(0);
  });

  it('cancels by status and sets billable, keeping the rest', async () => {
    const id = await sessionId('e1');
    const r = await use('change_session', { sessionId: id, status: 'Cancellation', billable: false });
    expect(r).toMatchObject({ saved: true, session: { status: 'Cancellation', billable: false, date: SOON } });
    expect(fake.updates[0]!.body).toMatchObject({ projectId: 'p1', taskId: 't1', description: 'Private session notes' });
    expect(new Date(fake.updates[0]!.body.start).toISOString()).toBe(`${SOON}T16:00:00.000Z`);
    expect(fake.deleted).toEqual([]);
  });

  it('keeps the free cancellation when asked, and says so', async () => {
    const id = await sessionId('e1');
    await t.db.query(`UPDATE clinic_settings SET status_billing = status_billing || '{"enabled": true, "lateFee": ["Cancellation"], "notBilled": []}'::jsonb`);
    try {
      expect((await use('change_session', { sessionId: id, useFreeCancellation: false })).error).toMatch(/status/);
      expect(await use('change_session', { sessionId: id, status: 'Cancellation', useFreeCancellation: false })).toMatchObject({
        saved: true,
        session: { status: 'Cancellation' },
        freeCancellation: { result: expect.stringMatching(/^not used/), leftThatMonth: 1 },
      });
    } finally {
      await t.db.query(`UPDATE clinic_settings SET status_billing = status_billing || '{"enabled": false}'::jsonb`);
    }
  });

  it('holds back a move the family wants to hear about first, but not one without warnings', async () => {
    const id = await sessionId('e1');
    await t.db.query(`UPDATE clients SET notice_before_change = true WHERE id = $1`, [clientId]);
    expect(await use('change_session', { sessionId: id, date: dayAt(13) })).toMatchObject({ saved: false, heldBack: true });
    expect(fake.updates).toHaveLength(0);
    await t.db.query(`UPDATE clients SET notice_before_change = false WHERE id = $1`, [clientId]);
    expect(await use('change_session', { sessionId: id, date: dayAt(13) })).toMatchObject({ saved: true, session: { date: dayAt(13) } });
  });

  it('shortens a session past the notice warning, but asks again when there is a new warning', async () => {
    const id = await sessionId('e1');
    await t.db.query(`UPDATE clients SET notice_before_change = true WHERE id = $1`, [clientId]);
    const now = (await use('find_sessions', { from: dayAt(0), to: dayAt(20) })).sessions.find((x: { sessionId: string }) => x.sessionId === id);
    const change = { sessionId: id, end: `${now.start.slice(0, 2)}:30` };
    const held = await use('change_session', change);
    expect(held).toMatchObject({ saved: false, warnings: ['Tell the family before changing this'], saveAnyway: expect.any(String) });
    await t.db.query(`INSERT INTO client_time_off (client_id, starts_on, ends_on, reason) VALUES ($1, $2, $2, 'other')`, [clientId, now.date]);
    const again = await use('change_session', { ...change, saveAnyway: held.saveAnyway });
    expect(again).toMatchObject({ saved: false, warnings: expect.arrayContaining(['The client is away then', 'Tell the family before changing this']) });
    expect(fake.updates).toHaveLength(0);
    expect(await use('change_session', { ...change, saveAnyway: again.saveAnyway })).toMatchObject({ saved: true, savedDespite: again.warnings, session: { end: change.end } });
    expect(fake.updates).toHaveLength(1);
    await t.db.query(`UPDATE client_time_off SET deleted_at = now() WHERE deleted_at IS NULL`);
    await t.db.query(`UPDATE clients SET notice_before_change = false WHERE id = $1`, [clientId]);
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

  it('reads and sets the date of birth, with the age', async () => {
    expect(await use('get_client', { clientId })).toMatchObject({ dateOfBirth: null, age: null });
    expect(await use('update_client', { clientId, dateOfBirth: '2000-01-01' })).toEqual({ saved: true, changed: ['dateOfBirth'] });
    expect(await use('get_client', { clientId })).toMatchObject({ dateOfBirth: '2000-01-01', age: expect.stringMatching(/^\d+ years$/) });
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

describe('planning', () => {
  let service: string;
  const base = () => ({ clientId, serviceId: service, staffId, weekday: 2, start: '10:00', minutes: 60, startsOn: dayAt(1) });
  const standing = async () => (await use('view', { what: 'client_schedule', id: clientId })).standing as { id: string; endsOn: string | null; start: string }[];

  beforeEach(async () => {
    await t.db.query(`INSERT INTO services (workspace_id, name, kind) SELECT $1, 'Speech Therapy - Clinic', 'client' WHERE NOT EXISTS (SELECT 1 FROM services WHERE name = 'Speech Therapy - Clinic')`, [WS]);
    service = (await t.db.query(`SELECT id FROM services WHERE name = 'Speech Therapy - Clinic'`)).rows[0].id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) SELECT $1, $2, 'user' WHERE NOT EXISTS (SELECT 1 FROM client_services WHERE client_id = $1 AND service_id = $2)`, [clientId, service]);
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE deleted_at IS NULL`);
    await t.db.query(`UPDATE clients SET start_date = NULL, last_day = NULL, care_status = 'active' WHERE id = $1`, [clientId]);
  });

  it('adds a standing session, and one with a warning only when the person wants it anyway', async () => {
    expect(await use('add_standing_session', base())).toEqual({ saved: true });
    const second = { ...base(), start: '10:30' };
    const held = await use('add_standing_session', second);
    expect(held).toMatchObject({ saved: false, heldBack: true, warnings: expect.arrayContaining([expect.stringMatching(/double-booked/)]) });
    expect(await standing()).toHaveLength(1);
    expect((await use('find_standing_sessions', { search: 'alpha' })).total).toBe(1);
    expect(await use('add_standing_session', { ...second, saveAnyway: held.saveAnyway })).toEqual({ saved: true, savedDespite: held.warnings });
    expect(await standing()).toHaveLength(2);
  });

  it('changes and stops one, unless sessions were already made from it', async () => {
    await use('add_standing_session', base());
    const [s] = await standing();
    const ref = { clientId, standingSessionId: s!.id };
    expect(await use('change_standing_session', { ...ref, start: '11:00' })).toEqual({ saved: true });

    const { rows } = await t.db.query(`INSERT INTO schedule_weeks (week_start, source) VALUES (date_trunc('week', $1::date)::date, 'empty') RETURNING id`, [SOON]);
    await t.db.query(
      `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes, clockify_entry_id) VALUES ($1, $2, $3, $4, $5, $6, '11:00', 60, 'e1')`,
      [rows[0].id, s!.id, clientId, service, staffId, SOON],
    );
    const made = { saved: false, heldBack: true, warnings: ['Booked sessions already made from it: 1'] };
    expect(await use('change_standing_session', { ...ref, start: '12:00' })).toMatchObject(made);
    expect(await use('change_standing_session', { ...ref, endsOn: dayAt(5) })).toMatchObject(made);
    expect(await use('change_standing_session', { ...ref, endsOn: dayAt(12) })).toEqual({ saved: true });
    expect(await standing()).toMatchObject([{ start: '11:00', endsOn: dayAt(12) }]);
    // The person wants it anyway: the recurring session changes, the booked one stays as it is.
    const { saveAnyway } = await use('change_standing_session', { ...ref, start: '12:00' });
    expect(await use('change_standing_session', { ...ref, start: '12:00', saveAnyway })).toEqual({ saved: true, savedDespite: made.warnings });
    expect(await standing()).toMatchObject([{ start: '12:00' }]);
    expect(fake.updates).toHaveLength(0);
  });

  it('adds one every 2 weeks, and changes a weekly one to it only after saying what is in the weeks off', async () => {
    const two = async () => (await standing()) as unknown as { id: string; start: string; everyWeeks: number; anchorWeek: string | null }[];
    expect(await use('add_standing_session', { ...base(), everyWeeks: 2 })).toEqual({ saved: true });
    const [s] = await two();
    expect(s).toMatchObject({ everyWeeks: 2, anchorWeek: expect.any(String) });
    // Another change keeps how often it comes, and its weeks.
    expect(await use('change_standing_session', { clientId, standingSessionId: s!.id, start: '13:00' })).toEqual({ saved: true });
    expect((await two())[0]).toMatchObject({ start: '13:00', everyWeeks: 2, anchorWeek: s!.anchorWeek });
    expect(await use('change_standing_session', { clientId, standingSessionId: s!.id, everyWeeks: 1 })).toEqual({ saved: true });
    expect((await two())[0]).toMatchObject({ everyWeeks: 1, anchorWeek: null });
    expect(await use('change_standing_session', { clientId, standingSessionId: s!.id, everyWeeks: 2 })).toEqual({ saved: true });
    expect((await two())[0]).toMatchObject({ everyWeeks: 2 });
  });

  it('adds a client’s time off, says which sessions are booked then, and changes it', async () => {
    const list = async () => (await use('view', { what: 'client_schedule', id: clientId })).timeOff as { id: string; startsOn: string; endsOn: string; start: string | null }[];
    await t.db.query(`UPDATE client_time_off SET deleted_at = now() WHERE deleted_at IS NULL`);
    expect(await use('save_client_time_off', { clientId, startsOn: SOON, endsOn: SOON, reason: 'vacation' })).toEqual({ saved: true, warnings: ['Booked sessions while they’re away: 1'] });
    expect(fake.updates).toHaveLength(0);
    // The same email read twice.
    expect((await use('save_client_time_off', { clientId, startsOn: dayAt(9), endsOn: dayAt(12), reason: 'vacation' })).error).toMatch(/already have time off/);
    const [away] = await list();
    expect(await use('save_client_time_off', { clientId, timeOffId: away!.id, startsOn: dayAt(40), endsOn: dayAt(44) })).toEqual({ saved: true, warnings: [] });
    expect(await use('save_client_time_off', { clientId, startsOn: SOON, endsOn: SOON, start: '00:00', end: '01:00', reason: 'other' })).toEqual({ saved: true, warnings: [] });
    expect((await list()).map((x) => [x.startsOn, x.endsOn, x.start])).toEqual([[SOON, SOON, '00:00'], [dayAt(40), dayAt(44), null]]);
    expect((await use('save_client_time_off', { clientId, startsOn: dayAt(50), endsOn: dayAt(50) })).error).toBe('Check these fields: reason.');
  });
});

describe('weekly goals and when a client can come', () => {
  let service: string;
  const schedule = () => use('view', { what: 'client_schedule', id: clientId });
  beforeEach(async () => {
    service = (await t.db.query(`SELECT id FROM services WHERE name = 'Speech Therapy - Clinic'`)).rows[0].id;
    for (const table of ['standing_sessions', 'client_goals', 'client_availability']) await t.db.query(`UPDATE ${table} SET deleted_at = now() WHERE deleted_at IS NULL`);
    await t.db.query(`UPDATE draft_sessions SET deleted_at = now()`);
  });

  it('adds a goal, renews it from a date, changes it and says what the standing sessions give', async () => {
    const first = await use('save_weekly_goal', { clientId, serviceId: service, unit: 'sessions', amount: 2, startsOn: dayAt(-30) });
    expect(first).toMatchObject({ saved: true, goal: { goal: '2 sessions a week' }, standingSessionsGive: { booked: 0, of: 2, result: 'short' } });
    const renewed = await use('save_weekly_goal', { clientId, serviceId: service, unit: 'hours', amount: 1.5, sessionMinutes: 45, startsOn: dayAt(5) });
    expect(renewed.endedInstead).toEqual([{ goalId: first.goal.goalId, goal: '2 sessions a week', endsOn: dayAt(4) }]);
    const changed = await use('save_weekly_goal', { clientId, goalId: renewed.goal.goalId, amount: 3, endsOn: dayAt(60) });
    expect(changed.goal).toMatchObject({ goalId: renewed.goal.goalId, startsOn: dayAt(5), endsOn: dayAt(60) });
    expect((await schedule()).goals).toHaveLength(2);
    const two = await use('save_weekly_goal', { clientId, goalId: renewed.goal.goalId, unit: 'sessions', amount: 1, everyWeeks: 2 });
    expect(two.goal.goal).toBe('1 session every 2 weeks · 45 min each');

    expect((await use('save_weekly_goal', { clientId, goalId: renewed.goal.goalId, amount: 1.1 })).error).toBe('Check these fields: amount.');
    expect((await use('save_weekly_goal', { clientId, serviceId: service, unit: 'hours', amount: 1, startsOn: dayAt(5) })).error).toMatch(/already a goal/);
  });

  it('changes when a client can come, unless a session would no longer fit', async () => {
    const [s] = (await use('find_sessions', { from: SOON, to: SOON })).sessions;
    const weekday = new Date(`${SOON}T00:00:00Z`).getUTCDay() || 7;
    const other = (weekday % 7) + 1;
    const held = { saved: false, heldBack: true, warnings: ['Booked sessions that would be outside when the client can come: 1'] };
    // Listing only another day leaves the booked session out; listing both at once is fine.
    expect(await use('change_client_availability', { clientId, add: [{ weekday: other, start: '09:00', end: '12:00' }] })).toMatchObject(held);
    expect((await schedule()).availability).toEqual([]);
    expect(await use('change_client_availability', { clientId, add: [{ weekday: other, start: '09:00', end: '12:00' }, { weekday, start: '08:00', end: '18:00' }] })).toEqual({ saved: true, changed: 0, added: 2 });

    const windows = (await schedule()).availability as { id: string; weekday: number }[];
    const mine = windows.find((w) => w.weekday === weekday)!.id;
    expect(await use('change_client_availability', { clientId, change: [{ availabilityId: mine, end: '09:00' }] })).toMatchObject(held);
    expect(await use('change_client_availability', { clientId, change: [{ availabilityId: mine, endsOn: dayAt(3) }] })).toMatchObject(held);
    expect(await use('change_client_availability', { clientId, change: [{ availabilityId: mine, end: '19:00' }] })).toEqual({ saved: true, changed: 1, added: 0 });
    expect((await use('change_client_availability', { clientId, add: [{ weekday, start: '08:00', end: '19:00' }] })).error).toMatch(/already on the list/);

    // A cancelled session doesn't stand in the way.
    await use('change_session', { sessionId: s.sessionId, status: 'Cancellation' });
    expect(await use('change_client_availability', { clientId, change: [{ availabilityId: mine, end: '09:00' }] })).toMatchObject({ saved: true });
  });

  it('counts a standing session that stops fitting later', async () => {
    await use('change_session', { sessionId: await sessionId('e1'), status: 'Cancellation' });
    await use('change_client_availability', { clientId, add: [{ weekday: 2, start: '09:00', end: '12:00' }] });
    expect(await use('add_standing_session', { clientId, serviceId: service, staffId, weekday: 2, start: '10:00', minutes: 60, startsOn: dayAt(1) })).toEqual({ saved: true });
    const [w] = (await schedule()).availability;
    await use('change_client_availability', { clientId, add: [{ weekday: 4, start: '09:00', end: '12:00' }] });
    expect(await use('change_client_availability', { clientId, change: [{ availabilityId: w.id, endsOn: dayAt(90) }] })).toMatchObject({
      saved: false,
      warnings: ['Recurring sessions that would be outside when the client can come: 1'],
    });
  });
});

describe('services a client takes', () => {
  let service: string;
  const change = (action: string, more: object = {}) => use('change_client_service', { clientId, serviceId: service, action, ...more });
  beforeEach(async () => {
    service = (await t.db.query(`SELECT id FROM services WHERE name = 'Speech Therapy - Clinic'`)).rows[0].id;
    for (const table of ['standing_sessions', 'client_goals', 'client_availability', 'draft_sessions']) await t.db.query(`UPDATE ${table} SET deleted_at = now() WHERE deleted_at IS NULL`);
    await t.db.query(`UPDATE client_services SET deleted_at = NULL, ended_on = NULL WHERE client_id = $1 AND service_id = $2`, [clientId, service]);
    await t.db.query(`DELETE FROM client_service_pauses`);
  });

  it('holds back a pause, an end or a removal while sessions are booked', async () => {
    const booked = { saved: false, heldBack: true, warnings: ['Booked sessions of this service then: 1'] };
    expect(await change('pause')).toMatchObject(booked);
    expect(await change('end', { date: dayAt(5) })).toMatchObject(booked);
    expect(await change('remove')).toMatchObject(booked);
    // The booked session is outside these.
    expect(await change('pause', { date: dayAt(5) })).toMatchObject({ saved: true, services: [{ serviceId: service, onHold: true }] });
    expect(await change('resume')).toMatchObject({ saved: true, services: [{ onHold: false }] });
    expect(await change('end', { date: dayAt(20) })).toMatchObject({ saved: true, services: [{ endedOn: dayAt(20) }] });
    expect(await change('restart')).toMatchObject({ saved: true, services: [{ endedOn: null }] });
  });

  it('books nothing on a paused day, and says what is missing after a resume', async () => {
    await change('pause', { from: dayAt(30) });
    const { rows } = await t.db.query<{ name: string }>(`SELECT name FROM services WHERE id = $1`, [service]);
    expect(rows[0]!.name).toBe('Speech Therapy - Clinic');
    const booked = await use('add_sessions', { clientId, staffId, serviceId: 't1', sessions: [{ date: dayAt(31), start: '10:00', end: '11:00' }] });
    expect(booked).toMatchObject({ saved: false, heldBack: true, next: expect.stringContaining('change_client_service') });
    expect(booked.saveAnyway).toBeUndefined();
    // Nothing was planned then, so nothing is missing.
    expect(await change('resume', { date: dayAt(35) })).not.toHaveProperty('missingSessions');
    // A cancelled one during the pause.
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, session_status, raw, source_hash)
       SELECT c.workspace_id, 'paused-cancelled', c.clockify_project_id, st.clockify_user_id, 'Speech Therapy - Clinic', ($3 || 'T15:00:00Z')::timestamptz, ($3 || 'T16:00:00Z')::timestamptz, 'Cancellation - More than 24hr Notice (Non-Billable)', '{}', 'h'
         FROM clients c, staff st WHERE c.id = $1 AND st.id = $2`,
      [clientId, staffId, dayAt(36)],
    );
    expect(await change('resume', { date: dayAt(34) })).toMatchObject({ saved: true, missingSessions: [{ date: dayAt(36), staffId, how: 'cancelled', maybeAnotherReason: true }] });
    await t.db.query(`DELETE FROM clockify_time_entries WHERE clockify_id = 'paused-cancelled'`);
  });

  it('pauses from a day ahead, keeps the pauses before, and takes off one that never happened', async () => {
    // The booked session is before the pause, so it stays and nothing is held back.
    expect(await change('pause', { from: dayAt(30) })).toMatchObject({ saved: true, services: [{ onHold: false, pauses: [{ from: dayAt(30), expectedBack: null, firstDayBack: null }] }] });
    expect(await change('pause', { date: dayAt(40) })).toMatchObject({ saved: true, services: [{ pauses: [{ from: dayAt(30), expectedBack: dayAt(40) }] }] });
    expect((await change('resume')).error).toMatch(/starts on/);
    expect(await change('resume', { date: dayAt(42) })).toMatchObject({ saved: true, services: [{ pauses: [{ from: dayAt(30), firstDayBack: dayAt(42) }] }] });
    expect(await change('pause', { from: dayAt(60) })).toMatchObject({ saved: true, services: [{ pauses: [{ from: dayAt(30) }, { from: dayAt(60) }] }] });
    expect(await change('resume', { date: dayAt(60) })).toMatchObject({ saved: true, services: [{ pauses: [{ from: dayAt(30) }] }] });
    expect((await use('get_client', { clientId })).services).toMatchObject([{ serviceId: service, onHold: false, pauses: [{ from: dayAt(30), firstDayBack: dayAt(42) }] }]);
  });

  it('sets where they have it, which fills in their sessions, and holds back while sessions are somewhere else', async () => {
    await t.db.query(`UPDATE client_services SET location_id = NULL, no_fixed_location = false`);
    const { locations } = (await use('list_locations', {})) as { locations: { location: string }[] };
    const [here, there] = locations.map((l) => l.location);
    expect((await change('location')).error).toMatch(/Send the location/);
    expect((await change('location', { location: 'Nowhere' })).error).toMatch(/list_locations/);
    const elsewhere = await change('location', { location: there });
    expect(elsewhere).toMatchObject({ saved: false, heldBack: true, warnings: ['Booked sessions of this service somewhere else: 1'] });
    expect(await change('location', { location: null })).toEqual({ saved: true, serviceId: service, location: null });
    await use('change_session', { sessionId: await sessionId('e1'), location: here });
    expect(await change('location', { location: here })).toEqual({ saved: true, serviceId: service, location: here });

    // Left out: filled in. Another one: a warning first.
    const row = { clientId, serviceId: service, staffId, weekday: 2, start: '08:00', minutes: 60, startsOn: dayAt(1) };
    expect(await use('add_standing_session', row)).toMatchObject({ location: here });
    const task = ((await use('get_booking_options', { clientId })).services as { serviceId: string; name: string; usualLocation?: string | null }[]).find((s) => s.name === 'Speech Therapy - Clinic')!;
    expect(task.usualLocation).toBe(here);
    const booking = { clientId, staffId, serviceId: task.serviceId, sessions: [{ date: dayAt(15), start: '10:00', end: '11:00' }] };
    expect((await use('add_sessions', { ...booking, location: there })).warnings).toEqual(expect.arrayContaining([expect.stringMatching(/^This client usually has this service at/)]));
    await t.db.query(`UPDATE client_services SET location_id = NULL, no_fixed_location = false`);
  });

  it('removes one added by mistake and adds it again', async () => {
    await use('change_session', { sessionId: await sessionId('e1'), status: 'Cancellation' });
    await use('save_weekly_goal', { clientId, serviceId: service, unit: 'hours', amount: 1, startsOn: dayAt(0) });
    expect(await change('remove')).toMatchObject({ saved: false, warnings: ['A weekly goal is still running, and they take no other service that counts towards it'] });
    await t.db.query(`UPDATE client_goals SET deleted_at = now() WHERE deleted_at IS NULL`);
    expect(await change('remove')).toEqual({ saved: true, services: [] });
    expect((await change('resume')).error).toMatch(/doesn’t take/);
    expect((await use('view', { what: 'service_list' })).services).toEqual(expect.arrayContaining([expect.objectContaining({ id: service })]));
    expect(await change('add')).toMatchObject({ saved: true, services: [{ serviceId: service }] });
    expect((await change('add')).error).toMatch(/already take/);
  });
});

describe('therapists’ hours', () => {
  const weekday = new Date(`${SOON}T00:00:00Z`).getUTCDay() || 7;
  const week = (start: string, end: string) => [{ weekday, start, end }, { weekday: (weekday % 7) + 1, start: '09:00', end: '17:00' }];
  const hours = async () => (await use('view', { what: 'therapist_hours', id: staffId })).schedules as { startsOn: string | null; endsOn: string | null; blocks: { weekday: number; start: string }[] }[];
  beforeEach(async () => {
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE deleted_at IS NULL`);
    await t.db.query(`DELETE FROM staff_availability`);
    await t.db.query(`DELETE FROM staff_availability_schedules`);
  });

  it('sets them from a day, keeps the earlier ones, and only for a while when asked', async () => {
    expect(await use('change_therapist_hours', { staffId, startsOn: dayAt(0), hours: week('08:00', '18:00') })).toMatchObject({ saved: true });
    expect(await use('change_therapist_hours', { staffId, startsOn: dayAt(20), endsOn: dayAt(30), hours: week('10:00', '12:00') })).toMatchObject({ saved: true });
    expect((await hours()).map((s) => [s.startsOn, s.endsOn, s.blocks.find((b) => b.weekday === weekday)!.start])).toEqual([
      [dayAt(0), dayAt(19), '08:00'],
      [dayAt(20), dayAt(30), '10:00'],
      [dayAt(31), null, '08:00'],
    ]);
    expect((await use('change_therapist_hours', { staffId, startsOn: dayAt(-3), hours: week('08:00', '18:00') })).error).toMatch(/today at the earliest/);
    expect((await use('change_therapist_hours', { staffId, startsOn: dayAt(1), hours: [{ weekday: 1, start: '09:00', end: '10:00', location: 'Nowhere' }] })).error).toMatch(/knownLocations/);
  });

  it('saves hours a booked session no longer fits, saying so, but never over locked hours', async () => {
    await use('change_therapist_hours', { staffId, startsOn: dayAt(0), hours: week('08:00', '18:00') });
    // Ending before the session leaves it alone.
    expect(await use('change_therapist_hours', { staffId, startsOn: dayAt(2), endsOn: dayAt(4), hours: week('17:00', '20:00') })).toMatchObject({ saved: true, warnings: [] });
    const e1 = await sessionId('e1');
    const session = async () => (await t.db.query(`SELECT * FROM clockify_time_entries WHERE id = $1`, [e1])).rows[0];
    const booked = await session();
    expect(await use('change_therapist_hours', { staffId, startsOn: dayAt(2), hours: week('17:00', '20:00') })).toMatchObject({
      saved: true,
      warnings: ['Booked sessions outside the new hours: 1'],
    });
    expect(await session()).toEqual(booked);

    const saved = await hours();
    await t.db.query(`UPDATE staff_availability_schedules SET locked_until = $1`, [dayAt(90)]);
    expect((await use('change_therapist_hours', { staffId, startsOn: dayAt(15), hours: week('08:00', '18:00') })).error).toMatch(/^Not saved\. Their hours are locked until/);
    expect((await hours()).map((s) => s.startsOn)).toEqual(saved.map((s) => s.startsOn));
  });

  it('keeps a standing session outside the new hours, and flags it', async () => {
    const service = (await t.db.query(`SELECT id FROM services WHERE name = 'Speech Therapy - Clinic'`)).rows[0].id;
    await use('change_session', { sessionId: await sessionId('e1'), status: 'Cancellation' });
    await use('change_therapist_hours', { staffId, startsOn: dayAt(0), hours: week('08:00', '18:00') });
    expect(await use('add_standing_session', { clientId, serviceId: service, staffId, weekday, start: '10:00', minutes: 60, startsOn: dayAt(1) })).toEqual({ saved: true });
    expect(await use('change_therapist_hours', { staffId, startsOn: dayAt(30), hours: week('12:00', '18:00') })).toMatchObject({
      saved: true,
      warnings: ['Recurring sessions outside the new hours: 1'],
    });
    const { rows } = await t.db.query(`SELECT ends_on FROM standing_sessions WHERE deleted_at IS NULL`);
    expect(rows).toEqual([{ ends_on: null }]);
    // Its next date still fits, so the flag says from when it doesn't.
    const { standing } = (await use('view', { what: 'client_schedule', id: clientId })) as { standing: { warnings: unknown[] }[] };
    expect(standing[0]!.warnings).toContainEqual({ kind: 'hours_change', from: expect.any(String), problem: 'outside_hours' });
  });
});

describe('therapists’ time off', () => {
  const save = (more: object) => use('save_therapist_time_off', { staffId, ...more });
  const direct = (method: 'POST' | 'PUT', url: string, payload: object) => t.app.inject({ method, url, headers: { authorization: `Bearer ${key}`, ...CSRF }, payload });
  beforeEach(async () => {
    await t.db.query(`UPDATE staff_time_off SET deleted_at = now() WHERE deleted_at IS NULL`);
  });

  it('enters it as waiting for approval, and says which sessions are booked then', async () => {
    const r = await save({ kind: 'vacation', startsOn: dayAt(8), endsOn: dayAt(12), requestedOn: dayAt(-2) });
    expect(r).toMatchObject({ saved: true, timeOff: { status: 'Waiting for approval' }, warnings: ['Booked sessions during it: 1'] });
    expect((await save({ kind: 'personal', startsOn: dayAt(12), endsOn: dayAt(12) })).error).toMatch(/already have time off/);
    expect((await use('view', { what: 'time_off_requests' })).pending).toHaveLength(1);
    expect(await save({ kind: 'personal', startsOn: dayAt(20), endsOn: dayAt(20), hours: [{ start: '14:00', end: '24:00' }] })).toMatchObject({ saved: true, warnings: [] });
  });

  it('puts approved time off back to waiting when its dates change, not for a note', async () => {
    const { timeOff } = await save({ kind: 'vacation', startsOn: dayAt(30), endsOn: dayAt(34) });
    const owner = await signIn(t, OWNER.email, pw);
    const approve = await t.app.inject({ method: 'POST', url: `/api/time-off/${timeOff.timeOffId}/decision`, headers: { ...owner, ...CSRF }, payload: { decision: 'approved' } });
    expect(approve.statusCode).toBe(200);
    expect(await save({ timeOffId: timeOff.timeOffId, note: 'Back on Monday' })).toMatchObject({ timeOff: { status: 'Approved' } });
    expect(await save({ timeOffId: timeOff.timeOffId, endsOn: dayAt(36) })).toMatchObject({ approvalNeededAgain: true, timeOff: { status: 'Waiting for approval', startsOn: dayAt(30), endsOn: dayAt(36) } });
    const { rows } = await t.db.query(`SELECT decided_by, decided_at, approved_on FROM staff_time_off WHERE id = $1`, [timeOff.timeOffId]);
    expect(rows[0]).toEqual({ decided_by: null, decided_at: null, approved_on: null });
  });

  it('can’t approve, even with the key directly, and a person who can still adds it as approved', async () => {
    const url = `/api/staff/${staffId}/time-off`;
    const body = { kind: 'vacation', startsOn: dayAt(50), endsOn: dayAt(51) };
    expect((await direct('POST', url, { ...body, status: 'approved' })).statusCode).toBe(403);
    expect((await direct('POST', url, { ...body, approvedOn: dayAt(0) })).statusCode).toBe(403);
    const made = await direct('POST', url, body);
    expect(made.json().status).toBe('pending');
    expect((await direct('PUT', `${url}/${made.json().id}`, { ...body, approvedOn: dayAt(0) })).statusCode).toBe(403);
    expect((await direct('POST', `/api/time-off/${made.json().id}/decision`, { decision: 'approved' })).statusCode).toBe(403);
    await t.db.query(`UPDATE staff_time_off SET status = 'declined' WHERE id = $1`, [made.json().id]);
    expect((await direct('PUT', `${url}/${made.json().id}`, { ...body, endsOn: dayAt(52) })).statusCode).toBe(409);

    const owner = await signIn(t, OWNER.email, pw);
    const byOwner = await t.app.inject({ method: 'POST', url, headers: { ...owner, ...CSRF }, payload: body });
    expect(byOwner.json().status).toBe('approved');
    const moved = await t.app.inject({ method: 'PUT', url: `${url}/${byOwner.json().id}`, headers: { ...owner, ...CSRF }, payload: { ...body, endsOn: dayAt(53) } });
    expect(moved.json().status).toBe('approved');
  });
});

describe('therapists’ services and scheduling details', () => {
  let service: string;
  let other: string;
  const profile = async () => use('view', { what: 'therapist_profile', id: staffId });
  const services = (more: object) => use('change_therapist_services', { staffId, ...more });
  beforeEach(async () => {
    const make = async (name: string) =>
      (await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') ON CONFLICT (workspace_id, name) DO UPDATE SET kind = 'client' RETURNING id`, [WS, name])).rows[0].id as string;
    service = await make('Speech Therapy - Clinic');
    other = await make('OT - In home');
    await t.db.query(`DELETE FROM staff_services WHERE staff_id = $1`, [staffId]);
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE deleted_at IS NULL`);
    await t.db.query(`UPDATE clinic_settings SET where_they_work = true`);
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source, reviewed_at) VALUES ($1, $2, 'user', now())`, [staffId, service]);
    await t.db.query(`UPDATE staff SET min_week_hours = NULL, max_week_hours = NULL, work_settings = '{}', booking_status = 'open' WHERE id = $1`, [staffId]);
  });

  it('adds a service with dates, changes them and removes it', async () => {
    const added = await services({ serviceId: other, action: 'add', startsOn: dayAt(5) });
    expect(added).toMatchObject({ saved: true, services: expect.arrayContaining([{ serviceId: other, name: 'OT - In home', startsOn: dayAt(5), endsOn: null }]) });
    expect((await services({ serviceId: other, action: 'add' })).error).toMatch(/already on their list/);
    // Only the last day changes; the first is kept.
    expect((await services({ serviceId: other, action: 'change_dates', endsOn: dayAt(40) })).services).toContainEqual({ serviceId: other, name: 'OT - In home', startsOn: dayAt(5), endsOn: dayAt(40) });
    expect((await services({ serviceId: other, action: 'change_dates', endsOn: dayAt(1) })).error).toMatch(/before the first/);
    expect((await services({ serviceId: other, action: 'remove' })).services).toHaveLength(1);
    expect((await services({ serviceId: other, action: 'remove' })).error).toMatch(/isn’t on their list/);
  });

  it('holds back an end or a removal while sessions of it are booked', async () => {
    const held = { heldBack: true, warnings: ['Booked sessions for a service they wouldn’t offer then: 1'] };
    expect(await services({ serviceId: service, action: 'change_dates', endsOn: dayAt(3) })).toMatchObject(held);
    expect(await services({ serviceId: service, action: 'remove' })).toMatchObject(held);
    expect((await profile()).services).toMatchObject([{ id: service, endedOn: null }]);
    expect(await services({ serviceId: service, action: 'change_dates', endsOn: dayAt(20) })).toMatchObject({ saved: true });
  });

  it('sets weekly hours limits, where they work and booking status, saying which sessions that leaves', async () => {
    const set = (more: object) => use('change_therapist_scheduling', { staffId, ...more });
    expect(await set({ minWeekHours: 20, maxWeekHours: 30, workSettings: ['clinic'] })).toMatchObject({ saved: true, therapist: { minWeekHours: 20, maxWeekHours: 30, worksAt: ['Clinic'], bookingStatus: 'Open' }, warnings: [] });
    await t.db.query(`UPDATE clinic_settings SET where_they_work = false`);
    expect((await set({ workSettings: ['in_home'] })).warnings).toEqual([expect.stringMatching(/switched off/)]);
    await t.db.query(`UPDATE clinic_settings SET where_they_work = true`);
    // The minimum is kept when only the maximum is sent.
    expect((await set({ maxWeekHours: 25 })).therapist).toMatchObject({ minWeekHours: 20, maxWeekHours: 25 });
    expect((await set({ maxWeekHours: 10 })).error).toMatch(/minWeekHours/);
    const { warnings } = await set({ workSettings: ['in_home'], bookingStatus: 'not_bookable' });
    expect(warnings).toEqual([expect.stringMatching(/^Booked sessions somewhere they don’t work in the next \d+ weeks: 1$/), expect.stringMatching(/^Booked sessions they still have in the next \d+ weeks: 1$/)]);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.details_updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ changed: ['bookingStatus'] });
    expect((await set({})).error).toBe('Say what to change.');

    await t.db.query(`UPDATE staff SET active = false WHERE id = $1`, [staffId]);
    expect((await set({ bookingStatus: 'open' })).error).toMatch(/inactive/);
    const direct = await t.app.inject({ method: 'PUT', url: `/api/staff/${staffId}/booking-status`, headers: { authorization: `Bearer ${key}`, ...CSRF }, payload: { bookingStatus: 'open' } });
    expect(direct.statusCode).toBe(409);
    await t.db.query(`UPDATE staff SET active = true WHERE id = $1`, [staffId]);
  });

  it('sets the day a therapist joined, counting the sessions before it, and nothing else on the profile', async () => {
    const set = (more: object) => use('change_therapist_scheduling', { staffId, ...more });
    expect(await set({ clinicStartOn: '2025-01-06' })).toMatchObject({ saved: true, therapist: { joinedClinicOn: '2025-01-06' }, warnings: [] });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.details_updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ changed: ['clinicStartOn'] });
    // A date after a booked session flags it; the session is kept.
    expect((await set({ clinicStartOn: dayAt(60) })).warnings).toEqual([expect.stringMatching(/^Booked sessions before the day they joined in the next \d+ weeks: 1$/)]);
    expect((await set({ clinicStartOn: null })).therapist).toMatchObject({ joinedClinicOn: null });

    await t.db.query(`UPDATE staff SET last_day = $2::date WHERE id = $1`, [staffId, dayAt(20)]);
    expect((await set({ clinicStartOn: dayAt(30) })).error).toMatch(/before they joined/);
    await t.db.query(`UPDATE staff SET last_day = NULL WHERE id = $1`, [staffId]);
    const details = await t.app.inject({ method: 'PUT', url: `/api/staff/${staffId}/details`, headers: { authorization: `Bearer ${key}`, ...CSRF }, payload: { jobTitle: null, clinicStartOn: null, careerStart: null } });
    expect(details.statusCode).toBe(403);
  });

  it('is only for the Assistant role, and reaches the full key already in use but not a smaller one', async () => {
    const owner = await signIn(t, OWNER.email, pw);
    const res = await t.app.inject({ method: 'PUT', url: '/api/roles', headers: { ...owner, ...CSRF }, payload: { grants: { scheduler: [...DEFAULT_GRANTS.scheduler, 'staff.scheduling'] } } });
    expect(res.statusCode).toBe(403);

    const full = await createApiKey(t.db, { email: DUET.email, name: 'Older' });
    const small = await createApiKey(t.db, { email: DUET.email, name: 'Small', permissions: ['staff.read', 'appointments.read'] });
    await t.db.query(`UPDATE api_keys SET permissions = array_remove(permissions, 'staff.scheduling') WHERE id = $1`, [full.id]);
    await t.db.query(readFileSync(new URL('../migrations/0090_assistant_staff_scheduling.sql', import.meta.url), 'utf8'));
    const { rows } = await t.db.query(`SELECT id, 'staff.scheduling' = ANY (permissions) AS has FROM api_keys WHERE id = ANY($1::uuid[])`, [[full.id, small.id]]);
    expect(rows.find((r) => r.id === full.id).has).toBe(true);
    expect(rows.find((r) => r.id === small.id).has).toBe(false);
  });
});

describe('looking at the rest', () => {
  it('shows every view the role covers', async () => {
    const session = await sessionId('e1');
    const ids: Record<string, string> = { client: clientId, therapist: staffId, session };
    const tools = (await rpc('tools/list')).json().result.tools as { name: string; inputSchema: { properties: { what: { enum: string[] } } } }[];
    const views = tools.find((x) => x.name === 'view')!.inputSchema.properties.what.enum;
    for (const what of views.filter((v) => v !== 'program')) {
      const id = ids[what.split('_')[0]!];
      const r = await use('view', { what, ...(id ? { id } : {}), week: '2027-01-04', from: dayAt(0), to: dayAt(7) });
      expect(r?.error, what).toBeUndefined();
    }
    // A group that repeats every week: its pattern, and its coming dates.
    const { rows } = await t.db.query<{ id: string }>(
      `INSERT INTO programs (name, weekday, weekly_start, weekly_minutes, weekly_starts_on, lead_staff_id) VALUES ('Monday Skills', 1, '16:00', 90, '2020-01-06', $1) RETURNING id`,
      [staffId],
    );
    expect(JSON.stringify(await use('view', { what: 'programs' }))).toContain('Monday Skills');
    const group = await use('view', { what: 'program', id: rows[0]!.id });
    expect(group.error).toBeUndefined();
    expect(JSON.stringify(group)).toContain('"weekly"');
    await t.db.query(`DELETE FROM programs WHERE id = $1`, [rows[0]!.id]);
    expect((await use('view', { what: 'client_profile' })).error).toBe('Send the client’s id.');
    expect((await use('view_notes')).notes).toEqual([]);
    const log = await use('view_audit_log', { person: DUET.email, from: dayAt(-1), to: dayAt(1) });
    expect(log.events[0]).toMatchObject({ who: DUET.email, result: 'success' });
    const looked = await use('view_audit_log', { person: DUET.email, kind: 'views' });
    expect(looked.events.map((e: { did: string }) => e.did)).toContain('Viewed audit log');
    const signIns = await use('view_audit_log', { person: DUET.email, kind: 'access' });
    expect(signIns.events.map((e: { did: string }) => e.did)).not.toContain('Viewed audit log');
  });

  describe('a draft week', () => {
    const WEEK = '2027-02-01';
    const TUESDAY = '2027-02-02';
    const look = (more: object = {}) => use('view', { what: 'draft_week', week: WEEK, ...more });
    let week: string;
    let service: string;
    const add = (date: string, start: string, more: { entry?: string; staff?: string; error?: string } = {}) =>
      t.db.query(
        `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, clockify_entry_id, publish_error) VALUES ($1, $2, $3, $4, $5, $6, 60, $7, $8)`,
        [week, clientId, service, more.staff ?? staffId, date, start, more.entry ?? null, more.error ?? null],
      );

    beforeEach(async () => {
      await t.db.query(`INSERT INTO services (workspace_id, name, kind) SELECT $1, 'Speech Therapy - Clinic', 'client' WHERE NOT EXISTS (SELECT 1 FROM services WHERE name = 'Speech Therapy - Clinic')`, [WS]);
      service = (await t.db.query(`SELECT id FROM services WHERE name = 'Speech Therapy - Clinic'`)).rows[0].id;
      await t.db.query(`UPDATE clients SET start_date = NULL, last_day = NULL, care_status = 'active' WHERE id = $1`, [clientId]);
      week = (await t.db.query(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'empty') RETURNING id`, [WEEK])).rows[0].id;
    });
    afterEach(async () => {
      await t.db.query(`DELETE FROM draft_sessions WHERE week_id = $1`, [week]);
      await t.db.query(`DELETE FROM schedule_weeks WHERE id = $1`, [week]);
      await t.db.query(`DELETE FROM clinic_holidays WHERE name = 'Test Day'`);
    });

    it('says what is a draft and what is booked, per day and for one person', async () => {
      const other = (await t.db.query(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u2', 'Therapist Two', now()) RETURNING id`, [WS])).rows[0].id;
      await add(WEEK, '10:00', { entry: 'booked-1' });
      await add(WEEK, '13:00', { staff: other });
      await add(TUESDAY, '10:00', { error: 'locked' });
      const all = await look();
      expect(all).toMatchObject({ weekStart: WEEK, status: 'draft', drafts: 2, published: 1, days: [{ date: WEEK, drafts: 1, published: 1 }, { date: TUESDAY, drafts: 1, published: 0 }] });
      expect(all.sessions).toMatchObject([
        { date: WEEK, start: '10:00', end: '11:00', client: 'Client Alpha (CA)', service: 'Speech Therapy - Clinic', therapist: 'Therapist One', state: 'published' },
        { date: WEEK, start: '13:00', therapist: 'Therapist Two', state: 'draft' },
        { date: TUESDAY, state: 'draft', notPublished: 'Clockify refused it: the date is locked.' },
      ]);
      expect((await look({ from: TUESDAY, to: TUESDAY })).sessions).toMatchObject([{ date: TUESDAY }]);
      expect((await look({ id: other })).sessions).toMatchObject([{ therapist: 'Therapist Two' }]);
      expect(await look({ id: clientId })).toMatchObject({ drafts: 2, published: 1 });
      expect((await look({ from: TUESDAY, to: WEEK })).error).toBe('The last date must not be before the first.');
      expect(await use('view', { what: 'draft_week', week: '2027-02-08' })).toEqual({ weekStart: '2027-02-08', status: null, note: 'No draft has been started for this week.' });
    });

    it('says which status a session gets, and which ones publishing leaves out', async () => {
      await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Test Day', $1)`, [TUESDAY]);
      const standing = (
        await t.db.query(
          `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 2, '10:00', 60, '2027-01-04') RETURNING id`,
          [clientId, service, staffId],
        )
      ).rows[0].id;
      await add(TUESDAY, '10:00');
      await t.db.query(`UPDATE draft_sessions SET standing_session_id = $1 WHERE week_id = $2`, [standing, week]);
      await add(TUESDAY, '14:00');
      const { sessions } = await look();
      expect(sessions[0]).toMatchObject({ recurring: true, statusWhenPublished: 'Holiday', billableWhenPublished: false });
      expect(sessions[0].publishingLeavesItOut).toBeUndefined();
      expect(sessions[1]).toMatchObject({ publishingLeavesItOut: true, warnings: expect.arrayContaining(['Clinic closed']) });
      expect(sessions[1].statusWhenPublished).toBeUndefined();
      await t.db.query(`DELETE FROM draft_sessions WHERE week_id = $1`, [week]);
      await t.db.query(`DELETE FROM standing_sessions WHERE id = $1`, [standing]);
    });

    it('gives a busy week in parts: counts for the whole week, then each day', async () => {
      // 251 sessions over six days, all in the way of each other so each has warnings.
      await t.db.query(
        `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room)
         SELECT $1, $2, $3, $4, $5::date + (n % 6), make_time(9 + n % 8, 0, 0), 60, 'Main clinic', 'Room 1' FROM generate_series(0, 250) n`,
        [week, clientId, service, staffId, WEEK],
      );
      const whole = await look();
      expect(whole).toMatchObject({ drafts: 251, sessionsLeftOut: true });
      expect(whole.sessions).toBeUndefined();
      expect(whole.days).toHaveLength(6);
      let seen = 0;
      for (const d of whole.days as { date: string; drafts: number }[]) {
        const one = await look({ from: d.date, to: d.date });
        expect(one.sessions).toHaveLength(d.drafts);
        expect(JSON.stringify(one).length).toBeLessThan(25_000);
        seen += one.sessions.length;
      }
      expect(seen).toBe(251);
    });
  });

  it('can’t change what it only looks at, or delete anything, even with the key directly', async () => {
    const x = '00000000-0000-0000-0000-000000000000';
    const refused: ['POST' | 'PUT' | 'PATCH' | 'DELETE', string][] = [
      ['PUT', '/api/settings'],
      ['PUT', '/api/roles'],
      ['POST', '/api/users'],
      ['PATCH', `/api/users/${x}`],
      ['PUT', '/api/notification-settings'],
      ['PUT', '/api/jobs/auto_sessions'],
      ['POST', '/api/jobs/auto_sessions/run'],
      ['POST', '/api/holidays'],
      ['POST', `/api/time-off/${x}/decision`],
      ['POST', `/api/hours/${x}/decision`],
      ['PUT', `/api/clients/${clientId}/price-group`],
      ['PATCH', `/api/services/${x}`],
      ['PATCH', `/api/staff/${staffId}`],
      ['PUT', `/api/staff/${staffId}/user`],
      ['PUT', `/api/staff/${staffId}/details`],
      ['PUT', `/api/staff/${staffId}/gender`],
      ['PUT', `/api/staff/${staffId}/email`],
      ['POST', `/api/staff/${staffId}/invite`],
      ['PATCH', `/api/staff/${staffId}/account`],
      ['POST', '/api/staff/bulk-update'],
      ['PUT', `/api/staff/${staffId}/availability/preference`],
      ['POST', `/api/staff/${staffId}/availability/schedules`],
      ['DELETE', `/api/staff/${staffId}/time-off/${x}`],
      ['DELETE', `/api/clients/${clientId}/time-off/${x}`],
      ['DELETE', `/api/staff/${staffId}/availability/schedules/${x}`],
      ['PUT', `/api/locations/${x}`],
      ['POST', `/api/notes/client/${clientId}`],
      ['POST', `/api/notes/${x}/invalidate`],
      ['POST', '/api/schedule/weeks/2027-01-04/publish'],
      ['POST', '/api/audit-events/export'],
      ['DELETE', `/api/appointments/${x}`],
      ['POST', '/api/appointments/bulk-delete'],
      ['POST', '/api/standing-sessions/bulk-delete'],
      ['DELETE', `/api/clients/${clientId}/standing-sessions/${x}`],
      ['DELETE', `/api/clients/${clientId}/contacts/${x}`],
      ['DELETE', `/api/clients/${clientId}/goals/${x}`],
      ['DELETE', `/api/clients/${clientId}/availability/${x}`],
      ['DELETE', `/api/programs/${x}`],
      ['DELETE', '/api/schedule/weeks/2027-01-04'],
    ];
    for (const [method, url] of refused) {
      const res = await t.app.inject({ method, url, headers: { authorization: `Bearer ${key}`, ...CSRF }, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('gives View Settings to no other role', async () => {
    const owner = await signIn(t, OWNER.email, pw);
    const res = await t.app.inject({ method: 'PUT', url: '/api/roles', headers: { ...owner, ...CSRF }, payload: { grants: { scheduler: [...DEFAULT_GRANTS.scheduler, 'settings.read'] } } });
    expect(res.statusCode).toBe(403);
  });
});
