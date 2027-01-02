import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import type { CalendarFilterValues } from '@vitalhis/shared';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-calendar';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };

const task = (name: string) => ({ name, active: true, rateCents: null, currency: null });
const TASKS = [task('Speech Therapy'), task('ABA Direct')];
const projects: ProjectForSync[] = [
  { id: 'p-alpha', name: 'Alpha Client (AC)', archived: false, tasks: TASKS },
  { id: 'p-beta', name: 'Beta Client (BC)', archived: false, tasks: TASKS },
  { id: 'p-gamma', name: 'Gamma Client (GC)', archived: false, tasks: TASKS },
];
let entries: Record<string, unknown>[] = [];

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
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
    return projects;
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
}

function entry(id: string, projectId: string, taskName: string, user: [string, string], startMs: number) {
  return {
    _id: id,
    description: '',
    userId: user[0],
    userName: user[1],
    projectId,
    projectName: projectId,
    taskId: taskName,
    taskName,
    billable: true,
    timeInterval: { start: new Date(startMs).toISOString(), end: new Date(startMs + 3600_000).toISOString(), duration: 3600 },
    rate: 0,
    amount: 0,
  };
}

const ANA: [string, string] = ['u-ana', 'Ana (SLP)'];
const BOB: [string, string] = ['u-bob', 'Bob (BT)'];

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let staff: Record<string, string>;
const now = Date.now();
// The range the tests ask for: the last 7 days.
const from = new Date(now - 7 * DAY).toISOString();
const to = new Date(now + DAY).toISOString();

type Body = {
  sessions: { id: string; clientId: string | null; clientName: string | null; serviceName: string | null; disciplineId: string | null; staffId: string | null; staffName: string | null }[];
  staff: { id: string; name: string; active: boolean; minWeekHours: number | null; maxWeekHours: number | null }[];
  clients: { id: string; name: string; careStatus: string; projectId: string }[];
  disciplines: { id: string; name: string }[];
  truncated: boolean;
  own?: { linkedStaff: number };
};
const query = (payload: Record<string, unknown>, headers = owner) => t.app.inject({ method: 'POST', url: '/api/calendar/query', headers, payload });
const calendar = async (headers = owner) => (await query({ from, to, view: 'schedule' }, headers)).json() as Body;
const id = async (sql: string, params: unknown[]) => (await t.db.query(sql, params)).rows[0].id as string;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '60' }, null, fake);
  for (const u of [OWNER, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  entries = [
    entry('e1', 'p-alpha', 'Speech Therapy', ANA, now - 2 * DAY),
    entry('e2', 'p-beta', 'ABA Direct', BOB, now - DAY),
    // Outside the range: Bob and Gamma still show up as roster rows.
    entry('e3', 'p-gamma', 'ABA Direct', BOB, now - 20 * DAY),
  ];
  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
  // Synced clients start as New; these tests are about clients already in care.
  await t.db.query(`UPDATE clients SET care_status = 'active'`);
  // Speech Therapy belongs to the Speech discipline.
  await t.db.query(`UPDATE services SET discipline_id = (SELECT id FROM disciplines WHERE name = 'Speech') WHERE name = 'Speech Therapy'`);
});
afterAll(async () => t?.close());

describe('calendar', () => {
  it('returns sessions in the range with client, staff and discipline, plus roster rows', async () => {
    const res = await query({ from, to, view: 'schedule' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Body;
    expect(body.truncated).toBe(false);
    expect(body.own).toBeUndefined();
    expect(body.sessions.map((s) => [s.clientName, s.serviceName, s.staffName])).toEqual([
      ['Alpha Client (AC)', 'Speech Therapy', 'Ana (SLP)'],
      ['Beta Client (BC)', 'ABA Direct', 'Bob (BT)'],
    ]);
    const speech = body.disciplines.find((d) => d.name === 'Speech')!;
    expect(body.sessions[0]).toMatchObject({ clientId: expect.any(String), staffId: expect.any(String), disciplineId: speech.id });
    expect(body.sessions[1]!.disciplineId).toBeNull();
    expect(body.staff.map((s) => s.name)).toEqual(['Ana (SLP)', 'Bob (BT)']);
    // Gamma has no session this week but is in care.
    expect(body.clients.map((c) => [c.name, c.careStatus])).toEqual([
      ['Alpha Client (AC)', 'active'],
      ['Beta Client (BC)', 'active'],
      ['Gamma Client (GC)', 'active'],
    ]);
    // The Clockify project id comes along, for filling in the booking form.
    expect(body.clients.every((c) => typeof c.projectId === 'string' && c.projectId.length > 0)).toBe(true);
  });

  it('marks a session locked in Clockify, so the calendar doesn’t let it be dragged', async () => {
    const locks = async () => (await calendar()).sessions.map((s) => (s as { locked?: true }).locked);
    expect(await locks()).toEqual([undefined, undefined]);
    await t.db.query(`UPDATE clockify_time_entries SET raw = raw || '{"isLocked": true}' WHERE clockify_id = 'e1'`);
    expect(await locks()).toEqual([true, undefined]);
    await t.db.query(`UPDATE clockify_time_entries SET raw = raw - 'isLocked' WHERE clockify_id = 'e1'`);
  });

  it('drops discharged clients and inactive staff from the roster unless they have sessions', async () => {
    const gamma = await id(`SELECT id FROM clients WHERE name = 'Gamma Client (GC)'`, []);
    const beta = await id(`SELECT id FROM clients WHERE name = 'Beta Client (BC)'`, []);
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE id = ANY($1::uuid[])`, [[gamma, beta]]);
    await t.db.query(`UPDATE staff SET active = false`);
    const body = await calendar();
    expect(body.clients.map((c) => [c.name, c.careStatus])).toEqual([
      ['Alpha Client (AC)', 'active'],
      ['Beta Client (BC)', 'discharged'],
    ]);
    expect(body.staff.map((s) => [s.name, s.active])).toEqual([
      ['Ana (SLP)', false],
      ['Bob (BT)', false],
    ]);
    await t.db.query(`UPDATE clients SET care_status = 'active'`);
    await t.db.query(`UPDATE staff SET active = true`);
  });

  it('gives each staff row its weekly hours goal', async () => {
    await t.db.query(`UPDATE staff SET min_week_hours = 20, max_week_hours = 27.5 WHERE name = 'Ana (SLP)'`);
    const body = await calendar();
    expect(body.staff.map((s) => [s.name, s.minWeekHours, s.maxWeekHours])).toEqual([
      ['Ana (SLP)', 20, 27.5],
      ['Bob (BT)', null, null],
    ]);
    await t.db.query(`UPDATE staff SET min_week_hours = NULL, max_week_hours = NULL`);
  });

  it('audits each read with counts only', async () => {
    await query({ from, to, view: 'staff' });
    const { rows } = await t.db.query(`SELECT entity_type, metadata FROM audit_log WHERE action = 'calendar.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].entity_type).toBe('clockify_time_entries');
    expect(rows[0].metadata).toEqual({ view: 'staff', from, to, sessions: 2, clients: 3, clientAway: 0, closed: 0, staff: 2, truncated: false, scope: 'all' });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/Alpha|Ana|Bob/);
  });

  it('validates the range and the view', async () => {
    const long = new Date(new Date(from).getTime() + 44 * DAY).toISOString();
    expect((await query({ from, to: long, view: 'schedule' })).statusCode).toBe(400);
    expect((await query({ from: to, to: from, view: 'schedule' })).statusCode).toBe(400);
    expect((await query({ from, to, view: 'floor' })).statusCode).toBe(400);
    // A client profile asks for the range only (no client id) and is recorded as its own view.
    expect((await query({ from, to, view: 'client_profile' })).statusCode).toBe(200);
    expect((await t.db.query(`SELECT metadata->>'view' AS v FROM audit_log WHERE action = 'calendar.viewed' ORDER BY id DESC LIMIT 1`)).rows[0].v).toBe('client_profile');
    expect((await query({ from: 'yesterday', to, view: 'schedule' })).statusCode).toBe(400);
  });

  it('gives a Staff-role account only its linked staff, their sessions and their clients', async () => {
    const unlinked = await calendar(staff);
    expect(unlinked).toMatchObject({ sessions: [], staff: [], clients: [], own: { linkedStaff: 0 } });

    const ana = await id(`SELECT id FROM staff WHERE clockify_user_id = 'u-ana'`, []);
    const userId = await id(`SELECT id FROM users WHERE email = $1`, [STAFF.email]);
    const link = await t.app.inject({ method: 'PUT', url: `/api/staff/${ana}/user`, headers: owner, payload: { userId } });
    expect(link.statusCode).toBe(200);

    const body = await calendar(staff);
    expect(body.own).toEqual({ linkedStaff: 1 });
    expect(body.sessions.map((s) => s.clientName)).toEqual(['Alpha Client (AC)']);
    expect(body.staff.map((s) => s.name)).toEqual(['Ana (SLP)']);
    expect(body.clients.map((c) => c.name)).toEqual(['Alpha Client (AC)']);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'calendar.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ scope: 'own', sessions: 1 });
  });

  it('gives the filter every location, room, service and status whatever the dates, without names of people', async () => {
    const values = async (headers?: Record<string, string>) => t.app.inject({ method: 'GET', url: '/api/calendar/filter-values', headers });
    const body = (await values(owner)).json() as CalendarFilterValues;
    const { rows } = await t.db.query<{ task_name: string }>(`SELECT DISTINCT task_name FROM clockify_time_entries WHERE task_name <> '' AND deleted_in_source_at IS NULL`);
    expect(body.service).toEqual(expect.arrayContaining(rows.map((r) => r.task_name)));
    expect(body.status.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toMatch(/Client \(|Ana/);
    // Someone with only their own sessions gets only what those have.
    const mine = (await values(staff)).json() as CalendarFilterValues;
    const own = await t.db.query<{ task_name: string }>(`SELECT DISTINCT task_name FROM clockify_time_entries WHERE clockify_user_id = 'u-ana' AND task_name <> '' AND deleted_in_source_at IS NULL`);
    expect([...mine.service].sort()).toEqual(own.rows.map((r) => r.task_name).sort());
    expect((await values()).statusCode).toBe(401);
  });

  it('needs a signed-in user', async () => {
    expect((await t.app.inject({ method: 'POST', url: '/api/calendar/query', headers: CSRF, payload: { from, to, view: 'schedule' } })).statusCode).toBe(401);
  });
});
