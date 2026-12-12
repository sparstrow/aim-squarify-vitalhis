import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, AvailabilityCheckMany, CalendarResponse, DraftWeek, ExclusionList } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-exclusions';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-04-05 is a Monday; clinic time is America/Toronto (UTC-4 in April).
const W = '2027-04-05';

/** Clockify as far as booking and publishing need it. */
class FakeClockify {
  creates: { userId: string; body: EntryUpdate }[] = [];
  async listProjects() {
    return [
      { id: 'p1', name: 'Client One' },
      { id: 'p2', name: 'Client Two' },
    ];
  }
  async listTasks() {
    return [{ id: 't1', name: 'ABA Direct - Clinic' }];
  }
  async listTags() {
    return [];
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    return { id: `c${this.creates.length}`, description: '', projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: [], isLocked: false, timeInterval: { start: body.start, end: body.end }, customFieldValues: [] };
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const h: Record<string, Record<string, string>> = {};
let one: string;
let two: string;
let aba: string;
let ann: string;
let bob: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const audits = async (action: string) => (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id`, [action])).rows;
const standing = (staffId: string) =>
  req('POST', `/api/clients/${one}/standing-sessions`, h.scheduler!, { serviceId: aba, staffId, weekday: 3, start: '10:00', minutes: 60, location: null, room: null, startsOn: W, endsOn: null });
const draft = (staffId: string, start: string) =>
  req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, { clientId: one, serviceId: aba, staffId, date: W, start, minutes: 60, location: null, room: null });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, fake as unknown as ClockifyClient);
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  aba = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
  const cl = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!.id;
  one = await cl('p1', 'Client One');
  two = await cl('p2', 'Client Two');
  for (const c of [one, two]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [c, aba]);
  const st = async (u: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!.id;
  ann = await st('u-ann', 'Ann');
  bob = await st('u-bob', 'Bob');
  // Ann has a session with Client One in Clockify already (before she was put on the list).
  await t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
     VALUES ($1, 'e1', 'p1', 'u-ann', 'ABA Direct - Clinic', '2027-04-06T14:00:00Z', '2027-04-06T15:00:00Z', '{}', 'h')`,
    [WS],
  );
});
afterAll(async () => t?.close());

describe('clients to avoid', () => {
  it('needs staff and client access to see, and an edit permission to change', async () => {
    expect((await req('GET', `/api/staff/${ann}/exclusions`, h.staff!)).statusCode).toBe(403);
    expect((await req('POST', '/api/exclusions', h.staff!, { staffId: ann, clientId: one, reason: 'safety' })).statusCode).toBe(403);
    const list = (await req('GET', `/api/staff/${ann}/exclusions`, h.scheduler!)).json() as ExclusionList;
    expect(list).toEqual({ exclusions: [], options: [expect.objectContaining({ name: 'Client One' }), expect.objectContaining({ name: 'Client Two' })] });
    expect((await req('POST', '/api/exclusions', h.scheduler!, { staffId: ann, clientId: one, reason: 'because' })).statusCode).toBe(400);
  });

  it('adds from either side, lists on both, and audits ids only', async () => {
    // A standing session and a draft made before Bob was put on the list.
    expect((await standing(bob)).statusCode).toBe(201);
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'empty' })).statusCode).toBe(201);
    expect((await draft(bob, '09:00')).statusCode).toBe(201);

    const add = await req('POST', '/api/exclusions', h.scheduler!, { staffId: ann, clientId: one, reason: 'safety', note: '  Family asked by email, Dec 3  ' });
    expect(add.statusCode).toBe(201);
    expect(add.json()).toMatchObject({ staffId: ann, staffName: 'Ann', clientId: one, clientName: 'Client One', reason: 'safety', note: 'Family asked by email, Dec 3' });
    expect((await req('POST', '/api/exclusions', h.scheduler!, { staffId: ann, clientId: two, reason: 'other', note: 'x'.repeat(1001) })).statusCode).toBe(400);
    expect((await req('POST', '/api/exclusions', h.scheduler!, { staffId: ann, clientId: one, reason: 'comfort' })).statusCode).toBe(409);
    expect((await req('POST', '/api/exclusions', h.scheduler!, { staffId: bob, clientId: one, reason: 'family_request' })).statusCode).toBe(201);

    const ofAnn = (await req('GET', `/api/staff/${ann}/exclusions`, h.scheduler!)).json() as ExclusionList;
    expect(ofAnn.exclusions.map((x) => x.clientName)).toEqual(['Client One']);
    expect(ofAnn.options.map((o) => o.name)).toEqual(['Client Two']);
    const ofOne = (await req('GET', `/api/clients/${one}/exclusions`, h.scheduler!)).json() as ExclusionList;
    expect(ofOne.exclusions.map((x) => [x.staffName, x.reason, x.note])).toEqual([
      ['Ann', 'safety', 'Family asked by email, Dec 3'],
      ['Bob', 'family_request', null],
    ]);
    expect(ofOne.options).toEqual([]);

    const created = await audits('exclusion.created');
    expect(created.map((a) => a.metadata)).toEqual([
      { staffId: ann, clientId: one, note: true },
      { staffId: bob, clientId: one, note: false },
    ]);
    expect((await audits('exclusions.viewed')).at(-1)!.metadata).toEqual({ count: 2 });
  });

  it('refuses new bookings, standing and draft sessions', async () => {
    const book = await req('POST', '/api/appointments', h.scheduler!, {
      staffId: ann,
      projectId: 'p1',
      taskId: 't1',
      tagIds: [],
      billable: true,
      location: null,
      room: null,
      sessions: [{ start: '2027-04-07T14:00:00Z', end: '2027-04-07T15:00:00Z' }],
    });
    expect(book.statusCode).toBe(409);
    expect(book.json().error.code).toBe('client_excluded');
    expect(JSON.stringify(book.json())).not.toMatch(/safety/i);
    expect(fake.creates).toHaveLength(0);

    for (const res of [await standing(ann), await draft(ann, '11:00')]) {
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('client_excluded');
    }
    // Someone not on the list is fine.
    expect((await req('POST', '/api/exclusions', h.scheduler!, { staffId: ann, clientId: two, reason: 'other' })).statusCode).toBe(201);
    const ofAnn = (await req('GET', `/api/staff/${ann}/exclusions`, h.scheduler!)).json() as ExclusionList;
    const two_ = ofAnn.exclusions.find((x) => x.clientId === two)!;
    expect((await req('PUT', `/api/exclusions/${two_.id}`, h.scheduler!, { reason: 'comfort' })).json()).toMatchObject({ reason: 'comfort' });
    expect((await audits('exclusion.updated')).at(-1)!.metadata).toEqual({ staffId: ann, clientId: two, changed: ['reason'] });
    expect((await req('PUT', `/api/exclusions/${two_.id}`, h.scheduler!, { note: 'Asked by the therapist' })).json()).toMatchObject({ reason: 'comfort', note: 'Asked by the therapist' });
    expect((await audits('exclusion.updated')).at(-1)!.metadata).toEqual({ staffId: ann, clientId: two, changed: ['note'] });
    expect((await req('PUT', `/api/exclusions/${two_.id}`, h.scheduler!, { note: ' ' })).json()).toMatchObject({ note: null });
    expect((await req('PUT', `/api/exclusions/${two_.id}`, h.scheduler!, {})).statusCode).toBe(400);
    // The note never reaches the audit log or a booking refusal.
    expect(JSON.stringify(await audits('exclusion.updated'))).not.toMatch(/Asked by/);
    expect(JSON.stringify(book.json())).not.toMatch(/email/i);
    expect((await req('DELETE', `/api/exclusions/${two_.id}`, h.scheduler!)).statusCode).toBe(204);
    expect((await audits('exclusion.deleted')).at(-1)!.metadata).toEqual({ staffId: ann, clientId: two });
    expect((await draft(ann, '13:00')).statusCode).toBe(409);
  });

  it('tells the booking form and the session form', async () => {
    const many = async (projectId: string) =>
      (
        await req('POST', '/api/staff-availability/check-many', h.scheduler!, {
          staffId: ann,
          location: null,
          projectId,
          sessions: [{ start: '2027-04-07T14:00:00Z', end: '2027-04-07T15:00:00Z' }],
        })
      ).json() as AvailabilityCheckMany;
    expect((await many('p1')).excluded).toBe(true);
    expect((await many('p2')).excluded).toBe(false);

    const entryId = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = 'e1'`)).rows[0]!.id;
    const check = async (projectId?: string) =>
      (
        await req('POST', '/api/staff-availability/check', h.scheduler!, {
          appointmentId: entryId,
          start: '2027-04-06T14:00:00Z',
          end: '2027-04-06T15:00:00Z',
          ...(projectId ? { projectId } : {}),
        })
      ).json().excluded;
    expect(await check()).toBe(true);
    expect(await check('p2')).toBe(false);
  });

  it('marks the calendar session, warns on standing and draft sessions, and publishing refuses them', async () => {
    const cal = (await req('POST', '/api/calendar/query', h.scheduler!, { from: '2027-04-05T00:00:00Z', to: '2027-04-12T00:00:00Z', view: 'clients' })).json() as CalendarResponse;
    expect(cal.sessions.find((s) => s.clientId === one)!.excluded).toBe(true);

    const s = (await req('GET', `/api/clients/${one}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
    expect(s.standing.find((x) => x.staffId === bob)!.warnings).toContainEqual({ kind: 'client_excluded' });
    const week = (await req('GET', `/api/schedule/weeks/${W}`, h.scheduler!)).json() as DraftWeek;
    expect(week.sessions.find((x) => x.staffId === bob)!.warnings).toContainEqual({ kind: 'client_excluded' });

    expect((await req('POST', `/api/schedule/weeks/${W}/ready`, h.scheduler!)).statusCode).toBe(200);
    expect((await req('POST', `/api/schedule/weeks/${W}/publish`, h.scheduler!)).statusCode).toBe(200);
    const after = (await req('GET', `/api/schedule/weeks/${W}`, h.scheduler!)).json() as DraftWeek;
    expect(after.sessions.find((x) => x.staffId === bob)!.publishError).toBe('client_excluded');
    expect(fake.creates).toHaveLength(0);
  });
});
