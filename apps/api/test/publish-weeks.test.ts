import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DraftPublishResult, DraftWeek } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-publish';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-02-01 is a Monday; clinic time is America/Toronto (UTC-5).
const W = '2027-02-01';

/** Clockify as far as publishing needs it. */
class FakeClockify {
  creates: { userId: string; body: EntryUpdate }[] = [];
  /** Starts (ISO) whose create throws "no answer"; `saved` also keeps the entry, as Clockify might. */
  unconfirmed = new Map<string, { saved: boolean }>();
  seq = 0;
  async listProjects() {
    // Client Two's project (p2) is archived: not in the active list.
    return [{ id: 'p1', name: 'Client One' }];
  }
  async listTasks(_ws: string, projectId: string) {
    return projectId === 'p1' ? [{ id: 't-ot', name: 'OT - Clinic' }] : [];
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    const id = `c${++this.seq}`;
    const u = this.unconfirmed.get(body.start);
    if (u) throw new ClockifyError('Clockify didn’t answer.', null, 'unknown_outcome');
    return { id, description: '', projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: [], isLocked: false, timeInterval: { start: body.start, end: body.end }, customFieldValues: body.customFields.map((c) => ({ ...c, name: 'x', type: 'TXT' })) };
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const h: Record<string, Record<string, string>> = {};
let one: string;
let two: string;
let ot: string;
let speech: string;
let ann: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;
const add = async (c: string, service: string, date: string, start: string, place: { location?: string | null; room?: string | null } = {}) => {
  const res = await req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, {
    clientId: c,
    serviceId: service,
    staffId: ann,
    date,
    start,
    minutes: 60,
    location: place.location ?? null,
    room: place.room ?? null,
  });
  expect(res.statusCode).toBe(201);
  const s = (res.json() as DraftWeek).sessions.find((x) => x.date === date && x.start === start && x.serviceId === service && x.clientId === c);
  return s!.id;
};
const publish = async () => {
  const res = await req('POST', `/api/schedule/weeks/${W}/publish`, h.scheduler!);
  expect(res.statusCode).toBe(200);
  return res.json() as DraftPublishResult;
};
const byId = (d: DraftWeek, id: string) => d.sessions.find((s) => s.id === id)!;

let mon: string;
let speechMon: string;
let clientTwo: string;
let tue: string;
let wed: string;

beforeAll(async () => {
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_LOCATION_FIELD_ID: 'f-loc', CLOCKIFY_ROOM_FIELD_ID: 'f-room' },
    null,
    fake as unknown as ClockifyClient,
  );
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const svc = async (name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  ot = await svc('OT - Clinic');
  speech = await svc('Speech Therapy');
  const cl = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!.id;
  one = await cl('p1', 'Client One');
  two = await cl('p2', 'Client Two');
  for (const [c, s] of [
    [one, ot],
    [one, speech],
    [two, ot],
  ]) {
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [c, s]);
  }
  ann = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS])).rows[0]!
    .id;
  // Ann already has Tuesday 10:00–11:00 with Client One in Clockify (booked by hand).
  await t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
     VALUES ($1, 'manual1', 'p1', 'u-ann', 'OT - Clinic', '2027-02-02T15:00:00Z', '2027-02-02T16:00:00Z', '{}', 'h')`,
    [WS],
  );

  expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'empty' })).statusCode).toBe(201);
  mon = await add(one, ot, '2027-02-01', '10:00', { location: 'Brampton', room: 'Room 1' });
  speechMon = await add(one, speech, '2027-02-01', '13:00');
  clientTwo = await add(two, ot, '2027-02-01', '15:00');
  tue = await add(one, ot, '2027-02-02', '10:00');
  wed = await add(one, ot, '2027-02-03', '10:00');
});
afterAll(async () => t?.close());

describe('publishing a draft week (step 7)', () => {
  it('needs the week marked ready first; a ready week goes back to draft to change it', async () => {
    expect((await req('POST', `/api/schedule/weeks/${W}/publish`, h.scheduler!)).json().error.code).toBe('week_not_draft');
    expect((await req('POST', `/api/schedule/weeks/${W}/ready`, h.staff!)).statusCode).toBe(403);
    expect((await req('POST', `/api/schedule/weeks/${W}/publish`, h.staff!)).statusCode).toBe(403);

    const ready = await req('POST', `/api/schedule/weeks/${W}/ready`, h.scheduler!);
    expect(ready.statusCode).toBe(200);
    expect((ready.json() as DraftWeek).week).toMatchObject({ status: 'ready', readyAt: expect.any(String), publishedAt: null });
    expect(await lastAudit('schedule.week_ready')).toEqual({ weekStart: W, sessions: 5, toCheck: expect.any(Number) });
    // Changes wait until it's back to draft.
    const edit = await req('DELETE', `/api/schedule/weeks/${W}/sessions/${wed}`, h.scheduler!);
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error.code).toBe('week_ready');
    expect(((await req('POST', `/api/schedule/weeks/${W}/reopen`, h.scheduler!)).json() as DraftWeek).week!.status).toBe('draft');
    expect(await lastAudit('schedule.week_reopened')).toEqual({ weekStart: W });
    expect((await req('POST', `/api/schedule/weeks/${W}/ready`, h.scheduler!)).statusCode).toBe(200);
  });

  it('creates what it can, matches what is already in Clockify, and keeps the reason for each failure', async () => {
    fake.unconfirmed.set('2027-02-03T15:00:00.000Z', { saved: true });
    const r = await publish();
    expect({ created: r.created, matched: r.matched, failed: r.failed }).toEqual({ created: 1, matched: 1, failed: 3 });
    expect(r.errors).toEqual(
      expect.arrayContaining([
        { code: 'service_not_on_project', count: 1 },
        { code: 'client_not_in_clockify', count: 1 },
        { code: 'unconfirmed', count: 1 },
      ]),
    );
    expect(r.week).toMatchObject({ status: 'published', publishedAt: expect.any(String) });
    expect(byId(r, mon)).toMatchObject({ published: true, publishError: null, warnings: [] });
    expect(byId(r, tue)).toMatchObject({ published: true, publishError: null });
    expect(byId(r, speechMon)).toMatchObject({ published: false, publishError: 'service_not_on_project' });
    expect(byId(r, clientTwo)).toMatchObject({ published: false, publishError: 'client_not_in_clockify' });
    expect(byId(r, wed)).toMatchObject({ published: false, publishError: 'unconfirmed' });

    // Monday went to Clockify as the booking form would send it; Tuesday wasn't created again.
    const monCreate = fake.creates.find((c) => c.body.start === '2027-02-01T15:00:00.000Z')!;
    expect(monCreate).toMatchObject({ userId: 'u-ann', body: { projectId: 'p1', taskId: 't-ot', end: '2027-02-01T16:00:00.000Z', billable: true } });
    expect(monCreate.body.customFields).toEqual([
      { customFieldId: 'f-loc', value: 'Brampton' },
      { customFieldId: 'f-room', value: 'Room 1' },
    ]);
    expect(fake.creates.some((c) => c.body.start === '2027-02-02T15:00:00.000Z')).toBe(false);
    // Our copy shows straight away, audited with ids only.
    const mirror = (await t.db.query(`SELECT id, location, room FROM clockify_time_entries WHERE start_at = '2027-02-01T15:00:00Z'`)).rows[0];
    expect(mirror).toMatchObject({ location: 'Brampton', room: 'Room 1' });
    const created = (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = 'appointment.created' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(created).toEqual({ entity_id: mirror.id, metadata: { weekStart: W, draftSessionId: mon } });
    expect(await lastAudit('schedule.week_published')).toEqual({ weekStart: W, created: 1, matched: 1, failed: 3 });
  });

  it('never creates a session twice: a retry only does what is missing, and finds one Clockify did save', async () => {
    // Clockify had saved Wednesday after all; the next sync brings it in.
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'saved-later', 'p1', 'u-ann', 'OT - Clinic', '2027-02-03T15:00:00Z', '2027-02-03T16:00:00Z', '{}', 'h')`,
      [WS],
    );
    fake.unconfirmed.clear();
    const before = fake.creates.length;
    const r = await publish();
    expect({ created: r.created, matched: r.matched, failed: r.failed }).toEqual({ created: 0, matched: 1, failed: 2 });
    expect(fake.creates.length).toBe(before);
    expect(byId(r, wed)).toMatchObject({ published: true, publishError: null });
  });

  it('keeps published sessions out of draft edits, and publishes a session added later on its own', async () => {
    const edit = await req('PUT', `/api/schedule/weeks/${W}/sessions/${mon}`, h.scheduler!, {
      serviceId: ot,
      staffId: ann,
      date: '2027-02-01',
      start: '11:00',
      minutes: 60,
      location: null,
      room: null,
      scope: 'week',
    });
    expect(edit.statusCode).toBe(409);
    expect(edit.json().error.code).toBe('session_published');
    expect((await req('DELETE', `/api/schedule/weeks/${W}`, h.scheduler!)).json().error.code).toBe('week_published');
    // Failed ones can be fixed or removed.
    expect((await req('DELETE', `/api/schedule/weeks/${W}/sessions/${speechMon}`, h.scheduler!)).statusCode).toBe(200);
    expect((await req('DELETE', `/api/schedule/weeks/${W}/sessions/${clientTwo}`, h.scheduler!)).statusCode).toBe(200);

    const thu = await add(one, ot, '2027-02-04', '10:00');
    const before = fake.creates.length;
    const r = await publish();
    expect({ created: r.created, matched: r.matched, failed: r.failed }).toEqual({ created: 1, matched: 0, failed: 0 });
    expect(fake.creates.length).toBe(before + 1);
    expect(byId(r, thu).published).toBe(true);
    expect(r.sessions.every((s) => s.published)).toBe(true);
  });

  it('runs one publish at a time per week', async () => {
    await t.db.query(`UPDATE schedule_weeks SET publishing_at = now() WHERE week_start = $1 AND deleted_at IS NULL`, [W]);
    const res = await req('POST', `/api/schedule/weeks/${W}/publish`, h.scheduler!);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('publish_running');
    await t.db.query(`UPDATE schedule_weeks SET publishing_at = NULL WHERE week_start = $1`, [W]);
  });
});
