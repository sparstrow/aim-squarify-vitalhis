import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_STATUS_BILLING, type AppointmentSeries, type ScopeResult, type StandingMadeResponse } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-scope';
const STATUS_FIELD = 'cf-status';
const LOC_FIELD = 'cf-loc';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct', role: 'accountant' as const, password: pw };
const THERAPIST = { email: 'staff@example.test', name: 'Therapist', role: 'staff' as const, password: pw };

const STATUS_OPTIONS = ['Completed', 'To Be Confirmed', 'Cancellation - More than 24hr Notice (Non-Billable)', 'Cancellation - Less than 24hr Notice (Billable)'];
const KEYS = ['ONE', 'FOLLOW', 'SHIFT', 'CHOSEN', 'DELFOLLOW', 'DELFUTURE', 'POLICY', 'DIRECT', 'FAIL', 'LATER', 'PLAIN', 'THER1', 'THER2', 'THER3', 'THERD', 'EVERY', 'DELALL'];
const TASKS = [
  { id: 'tot', name: 'OT - Clinic' },
  { id: 'thome', name: 'OT - Home' },
];

interface Stored {
  id: string;
  projectId: string;
  taskId: string | null;
  billable: boolean;
  start: string;
  end: string;
  custom: { customFieldId: string; value: unknown }[];
}

/** Clockify as far as publishing, editing and deleting a session needs it. */
class FakeClockify {
  entries = new Map<string, Stored>();
  updates: { id: string; body: EntryUpdate }[] = [];
  deleted: string[] = [];
  failUpdate = new Set<string>();
  failDelete = new Set<string>();
  failCreate = false;
  creates: { userId: string; id: string }[] = [];
  seq = 0;
  async listProjects() {
    return Array.from({ length: 18 }, (_, i) => ({ id: `p${i + 1}`, name: KEYS[i] ? `Client ${KEYS[i]}` : `p${i + 1}` }));
  }
  async listTasks() {
    return TASKS;
  }
  async listTags() {
    return [];
  }
  async listCustomFields() {
    return [{ id: STATUS_FIELD, name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: STATUS_OPTIONS, defaultValue: 'Completed' }];
  }
  async createEntry(_ws: string, _userId: string, body: EntryUpdate): Promise<ApiEntry> {
    if (this.failCreate) throw new ClockifyError('boom', 500);
    const id = `c${++this.seq}`;
    this.creates.push({ userId: _userId, id });
    this.entries.set(id, { id, projectId: body.projectId!, taskId: body.taskId, billable: body.billable, start: body.start, end: body.end, custom: body.customFields });
    return this.getEntry(_ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return {
      id: e.id,
      description: '',
      projectId: e.projectId,
      taskId: e.taskId,
      billable: e.billable,
      tagIds: [],
      isLocked: false,
      timeInterval: { start: e.start, end: e.end },
      customFieldValues: e.custom.map((c) => ({ ...c, name: 'x', type: 'TXT' })),
    };
  }
  async updateEntry(_ws: string, id: string, body: EntryUpdate) {
    if (this.failUpdate.has(id)) throw new ClockifyError('boom', 500);
    this.updates.push({ id, body });
    Object.assign(this.entries.get(id)!, { projectId: body.projectId, taskId: body.taskId, billable: body.billable, start: body.start, end: body.end, custom: body.customFields });
  }
  async deleteEntry(_ws: string, id: string) {
    if (this.failDelete.has(id)) throw new ClockifyError('boom', 500);
    if (!this.entries.delete(id)) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    this.deleted.push(id);
  }
}

let t: TestCtx;
const fake = new FakeClockify();
let sched: Record<string, string>;
let owner: Record<string, string>;
let tz: string;
let W1: string;
let W2: string;
let W3: string;
let ot: string;
let home: string;
let ann: string;
let ben: string;
const ids: Record<string, string> = {};
const standingOf: Record<string, string> = {};

const fakeClient = () => fake as unknown as ClockifyClient;
const runJob = () => runAutoSessions({ db: t.db, config: t.config, clockify: fakeClient() }, { triggeredBy: null });
const send = (h: Record<string, string>, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: h, ...(payload !== undefined ? { payload: payload as object } : {}) });

const client = async (key: string, project: string) => {
  const { rows } = await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, project, `Client ${key}`]);
  ids[key] = rows[0]!.id;
  for (const s of [ot, home]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [ids[key], s]);
};
/** Standing session of a client on a weekday (1 = Monday) at a time, 60 minutes. */
const standing = async (key: string, weekday: number, start: string, startsOn = '2020-01-01') => {
  const { rows } = await t.db.query<{ id: string }>(
    `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, $5::time, 60, $6) RETURNING id`,
    [ids[key], ot, ann, weekday, start, startsOn],
  );
  standingOf[key] = rows[0]!.id;
};

/** A client's made sessions, earliest first: our row id, Clockify id, local date and start. */
const made = async (key: string) =>
  (
    await t.db.query<{ id: string; clockify_id: string; date: string; start: string; minutes: number; location: string | null; task_name: string; status: string | null; deleted: boolean }>(
      `SELECT e.id, e.clockify_id, to_char(e.start_at AT TIME ZONE $2, 'YYYY-MM-DD') AS date, to_char(e.start_at AT TIME ZONE $2, 'HH24:MI') AS start,
              (extract(epoch FROM e.end_at - e.start_at) / 60)::int AS minutes, e.location, e.task_name, e.session_status, e.deleted_in_source_at IS NOT NULL AS deleted
         FROM draft_sessions d JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id
        WHERE d.client_id = $1 AND d.deleted_at IS NULL ORDER BY d.on_date`,
      [ids[key], tz],
    )
  ).rows;
const drafts = async (key: string) =>
  (
    await t.db.query<{ standing_session_id: string; date: string; start: string; minutes: number; location: string | null; clockify_entry_id: string | null }>(
      `SELECT standing_session_id, to_char(on_date, 'YYYY-MM-DD') AS date, left(start_time::text, 5) AS start, minutes, location, clockify_entry_id
         FROM draft_sessions WHERE client_id = $1 AND deleted_at IS NULL ORDER BY on_date`,
      [ids[key]],
    )
  ).rows;
const standings = async (key: string) =>
  (
    await t.db.query<{ id: string; weekday: number; start: string; minutes: number; starts_on: string; ends_on: string | null; deleted: boolean; location: string | null }>(
      `SELECT id, weekday, left(start_time::text, 5) AS start, minutes, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on,
              deleted_at IS NOT NULL AS deleted, location
         FROM standing_sessions WHERE client_id = $1 ORDER BY starts_on, created_at`,
      [ids[key]],
    )
  ).rows;

/** A PATCH body for a made session with the given local date and start, length and extras. */
const patchBody = async (key: string, p: { date: string; start: string; minutes?: number }, extra: Record<string, unknown> = {}) => {
  const { rows } = await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [p.date, p.start, tz]);
  const s = rows[0]!.s;
  return {
    projectId: `p${Object.keys(ids).indexOf(key) + 1}`,
    taskId: 'tot',
    start: s.toISOString(),
    end: new Date(s.getTime() + (p.minutes ?? 60) * 60_000).toISOString(),
    tagIds: [],
    location: null,
    room: null,
    ...extra,
  };
};
const projectOf = (key: string) => `p${Object.keys(ids).indexOf(key) + 1}`;
const edit = async (key: string, entry: { id: string }, p: { date: string; start: string; minutes?: number }, extra: Record<string, unknown> = {}, h = sched) =>
  send(h, 'PATCH', `/api/appointments/${entry.id}`, { ...(await patchBody(key, p)), projectId: projectOf(key), ...extra });
const updatedIds = () => fake.updates.map((u) => u.id);
const updatedCount = (clockifyId: string) => fake.updates.filter((u) => u.id === clockifyId).length;
const localStart = (clockifyId: string) => {
  const e = fake.entries.get(clockifyId)!;
  return new Date(e.start).toLocaleString('en-CA', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '');
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: STATUS_FIELD, CLOCKIFY_LOCATION_FIELD_ID: LOC_FIELD }, null, fakeClient());
  tz = t.config.timeZone;
  for (const u of [SCHEDULER, OWNER, ACCOUNTANT, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  sched = await signIn(t, SCHEDULER.email, pw);
  owner = await signIn(t, OWNER.email, pw);
  const first = nextMonday(clinicToday(tz));
  [W1, W2, W3] = [0, 1, 2].map((i) => addDaysIso(first, i * 7)) as [string, string, string];

  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const service = async (name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  ot = await service('OT - Clinic');
  home = await service('OT - Home');
  ann = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS])).rows[0]!.id;

  ben = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ben', 'Ben', now()) RETURNING id`, [WS])).rows[0]!.id;
  // One client per scenario, in this order (their Clockify project is p1, p2, ...).
  for (const [i, key] of KEYS.entries()) await client(key, `p${i + 1}`);
  await standing('ONE', 2, '10:00'); // Tuesday
  await standing('FOLLOW', 2, '10:00');
  await standing('SHIFT', 3, '10:00'); // Wednesday
  await standing('CHOSEN', 2, '10:00');
  await standing('DELFOLLOW', 2, '10:00');
  await standing('DELFUTURE', 2, '10:00', addDaysIso(W2, 1)); // starts on W2's Tuesday
  await standing('POLICY', 2, '10:00');
  await standing('DIRECT', 5, '10:00'); // Friday
  await standing('FAIL', 2, '10:00');
  await standing('LATER', 2, '10:00');
  for (const k of ['THER1', 'THER2', 'THER3']) await standing(k, 2, '10:00');
  await standing('THERD', 5, '10:00');
  await standing('EVERY', 2, '10:00');
  await standing('DELALL', 2, '10:00');
  await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 3 WHERE id`);
  const r = await runJob();
  expect(r).toMatchObject({ createdWeeks: 3, failed: 0 });
});
afterAll(async () => t?.close());

describe('series list', () => {
  it('lists the sessions made from the same standing session, and nothing for one that is not from one', async () => {
    const [a] = await made('ONE');
    const res = await send(sched, 'GET', `/api/appointments/${a!.id}/series`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as AppointmentSeries;
    expect(body.standingSessionId).toBe(standingOf.ONE);
    expect(body.kind).toBe('standing');
    expect(body.fromDate).toBe(addDaysIso(W1, 1));
    expect(body.sessions.map((s) => s.date)).toEqual([1, 8, 15].map((d) => addDaysIso(W1, d)));
    expect(body.sessions.map((s) => !!s.isThis)).toEqual([true, false, false]);
    expect(body.sessions[0]).toMatchObject({ start: '10:00', minutes: 60, staffName: 'Ann' });

    // A session booked by hand has no standing session: no scope to offer.
    const { rows } = await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'manual1', 'p11', 'u-ann', 'OT - Clinic', now() + interval '3 days', now() + interval '3 days 1 hour', '{}', 'h') RETURNING id`,
      [WS],
    );
    expect((await send(sched, 'GET', `/api/appointments/${rows[0]!.id}/series`)).json()).toEqual({ kind: null, standingSessionId: null, noticeHours: 24, fromDate: null, sessions: [] });
  });

  it('needs schedule.plan as well as the right to edit or delete sessions', async () => {
    const [a] = await made('ONE');
    const acct = await signIn(t, ACCOUNTANT.email, pw);
    expect((await send(acct, 'GET', `/api/appointments/${a!.id}/series`)).statusCode).toBe(403);
    const therapist = await signIn(t, THERAPIST.email, pw);
    expect((await send(therapist, 'GET', `/api/appointments/${a!.id}/series`)).statusCode).toBe(403);
  });
});

describe('only this session', () => {
  it('changes just that Clockify session; the others and the standing session stay', async () => {
    const [a, b, c] = await made('ONE');
    const before = await standings('ONE');
    fake.updates = [];
    const res = await edit('ONE', a!, { date: a!.date, start: '11:30' }, { scope: 'one' });
    expect(res.statusCode).toBe(200);
    expect(updatedIds()).toEqual([a!.clockify_id]);
    expect(localStart(a!.clockify_id)).toContain('11:30');
    expect(localStart(b!.clockify_id)).toContain('10:00');
    expect(localStart(c!.clockify_id)).toContain('10:00');
    expect(await standings('ONE')).toEqual(before);
    expect((await drafts('ONE')).map((d) => d.start)).toEqual(['10:00', '10:00', '10:00']);
  });

  it('is what a plain edit does, with no scope, and a session that is not from a standing session needs none', async () => {
    const [, b] = await made('ONE');
    fake.updates = [];
    expect((await edit('ONE', b!, { date: b!.date, start: '10:15' })).statusCode).toBe(200);
    expect(updatedIds()).toEqual([b!.clockify_id]);
    // Asked for "following" on a session that is not from a standing session: refused, nothing written.
    const { rows } = await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = 'manual1'`);
    fake.updates = [];
    const res = await send(sched, 'PATCH', `/api/appointments/${rows[0]!.id}`, { ...(await patchBody('PLAIN', { date: W1, start: '09:00' })), projectId: 'p11', scope: 'following' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'not_standing' } });
    expect(fake.updates).toEqual([]);
  });
});

describe('this and following', () => {
  it('splits the standing session, changes the later made sessions in Clockify and re-points their rows, so the job adds nothing', async () => {
    const [w1, w2, w3] = await made('FOLLOW');
    fake.updates = [];
    const res = await edit('FOLLOW', w2!, { date: w2!.date, start: '11:00', minutes: 45 }, { scope: 'following', location: 'Room X' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { series: ScopeResult };
    expect(body.series).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    // W2 and W3 changed in Clockify, W1 did not.
    expect(updatedIds().sort()).toEqual([w2!.clockify_id, w3!.clockify_id].sort());
    expect(localStart(w3!.clockify_id)).toContain('11:00');
    expect(localStart(w1!.clockify_id)).toContain('10:00');
    const after = await made('FOLLOW');
    expect(after.map((m) => [m.start, m.minutes])).toEqual([['10:00', 60], ['11:00', 45], ['11:00', 45]]);
    // The standing session ends the day before; a new one carries the change from W2's date.
    const st = await standings('FOLLOW');
    expect(st).toHaveLength(2);
    expect(st[0]).toMatchObject({ id: standingOf.FOLLOW, start: '10:00', ends_on: addDaysIso(w2!.date, -1) });
    expect(st[1]).toMatchObject({ weekday: 2, start: '11:00', minutes: 45, starts_on: w2!.date, ends_on: null, location: 'Room X' });
    // Their draft rows follow the new standing session and carry the new values; the earlier one stays.
    const rows = await drafts('FOLLOW');
    expect(rows.map((d) => d.standing_session_id)).toEqual([standingOf.FOLLOW, st[1]!.id, st[1]!.id]);
    expect(rows.map((d) => [d.start, d.minutes, d.location])).toEqual([['10:00', 60, null], ['11:00', 45, 'Room X'], ['11:00', 45, 'Room X']]);
    // The job's top-up adds nothing next to them.
    expect(await runJob()).toMatchObject({ added: 0, published: 0, failed: 0 });
    expect((await drafts('FOLLOW')).length).toBe(3);
  });

  it('moves the later sessions by the same weekday shift, each in its own week', async () => {
    const [w1, w2, w3] = await made('SHIFT');
    fake.updates = [];
    // W2's Wednesday becomes Friday.
    const res = await edit('SHIFT', w2!, { date: addDaysIso(w2!.date, 2), start: '10:00' }, { scope: 'following' });
    expect(res.statusCode).toBe(200);
    expect((await made('SHIFT')).map((m) => m.date)).toEqual([w1!.date, addDaysIso(w2!.date, 2), addDaysIso(w3!.date, 2)]);
    const st = await standings('SHIFT');
    expect(st[1]).toMatchObject({ weekday: 5, starts_on: w2!.date });
    expect((await drafts('SHIFT')).map((d) => d.date)).toEqual([w1!.date, addDaysIso(w2!.date, 2), addDaysIso(w3!.date, 2)]);
    expect(await runJob()).toMatchObject({ added: 0 });
  });

  it('a change that only the status makes reaches the later sessions and leaves the standing session alone', async () => {
    const before = await standings('LATER');
    const [a, b, c] = await made('LATER');
    fake.updates = [];
    const res = await edit('LATER', a!, { date: a!.date, start: a!.start }, { scope: 'following', status: 'To Be Confirmed' });
    expect(res.statusCode).toBe(200);
    expect(await standings('LATER')).toEqual(before);
    for (const m of [a, b, c]) expect(fake.entries.get(m!.clockify_id)!.custom).toContainEqual({ customFieldId: STATUS_FIELD, value: 'To Be Confirmed' });
  });

  it('applies the cancellation policy to each session like a single edit would', async () => {
    const put = await send(owner, 'PUT', '/api/settings', { statusBilling: { ...DEFAULT_STATUS_BILLING, enabled: true } });
    expect(put.statusCode).toBe(200);
    const [a, b, c] = await made('POLICY');
    const res = await edit('POLICY', a!, { date: a!.date, start: a!.start }, { scope: 'following', status: 'Cancellation - More than 24hr Notice (Non-Billable)' });
    expect(res.statusCode).toBe(200);
    const { rows } = await t.db.query<{ entity_id: string; metadata: { policy?: string; scope?: string } }>(
      `SELECT entity_id, metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = ANY($1::text[])`,
      [[a!.id, b!.id, c!.id]],
    );
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r.metadata).toMatchObject({ scope: 'following', policy: expect.any(String) });
    expect(new Set(rows.map((r) => r.metadata.policy)).size).toBe(1);
    // Late, with the free one kept: every session of the series says so. (Cancelled ones are left alone, so they go ahead again first.)
    await send(owner, 'POST', '/api/appointments/bulk-update', { ids: [a!.id, b!.id, c!.id], changes: { status: 'Completed' } });
    const late = await edit('POLICY', a!, { date: a!.date, start: a!.start }, { scope: 'following', status: 'Cancellation - Less than 24hr Notice (Billable)', useFree: false });
    expect(late.statusCode).toBe(200);
    const { cancellations } = late.json() as { cancellations: { id: string; outcome: string }[] };
    expect(cancellations.map((x) => x.id).sort()).toEqual([a!.id, b!.id, c!.id].sort());
    expect(cancellations.every((x) => x.outcome !== 'free')).toBe(true);
    await send(owner, 'PUT', '/api/settings', { statusBilling: { ...DEFAULT_STATUS_BILLING, enabled: false } });
  });

  it('reports a Clockify failure on one session and still changes the others', async () => {
    const [a, b, c] = await made('FAIL');
    fake.updates = [];
    fake.failUpdate.add(b!.clockify_id);
    const res = await edit('FAIL', a!, { date: a!.date, start: '09:00' }, { scope: 'following' });
    fake.failUpdate.clear();
    expect(res.statusCode).toBe(200);
    expect((res.json() as { series: ScopeResult }).series).toEqual({ changed: 2, unchanged: 0, failed: 1, errors: [{ code: 'clockify_failed', count: 1 }] });
    expect(localStart(a!.clockify_id)).toContain('09:00');
    expect(localStart(b!.clockify_id)).toContain('10:00');
    expect(localStart(c!.clockify_id)).toContain('09:00');
    // The standing session still changed: the failed one is re-pointed with the rest, so the job doesn't add it again.
    expect(await runJob()).toMatchObject({ added: 0 });
  });
});

describe('all events', () => {
  it('changes every made session from now on, earlier ones included, and the standing session from today', async () => {
    const [w1, w2, w3] = await made('EVERY');
    const res = await edit('EVERY', w2!, { date: w2!.date, start: '11:15' }, { scope: 'all' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { series: ScopeResult }).series).toMatchObject({ changed: 3, failed: 0 });
    for (const m of [w1, w2, w3]) expect(localStart(m!.clockify_id)).toContain('11:15');
    const today = clinicToday(tz);
    const st = (await standings('EVERY')).filter((x) => !x.deleted);
    expect(st.map((x) => [x.start, x.starts_on, x.ends_on])).toEqual([
      ['10:00', '2020-01-01', addDaysIso(today, -1)],
      ['11:15', today, null],
    ]);
    expect((await drafts('EVERY')).map((d) => d.start)).toEqual(['11:15', '11:15', '11:15']);
  });

  it('deleting all events ends the standing session today and deletes every made session to come', async () => {
    const [, w2] = await made('DELALL');
    const res = await send(owner, 'DELETE', `/api/appointments/${w2!.id}`, { scope: 'all' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ changed: 3, failed: 0 });
    expect((await made('DELALL')).every((m) => m.deleted)).toBe(true);
    const [st] = await standings('DELALL');
    expect(st!.ends_on).toBe(addDaysIso(clinicToday(tz), -1));
  });
});

describe('chosen sessions', () => {
  it('changes only the ticked ones and leaves the standing session', async () => {
    const [w1, w2, w3] = await made('CHOSEN');
    const before = await standings('CHOSEN');
    fake.updates = [];
    const res = await edit('CHOSEN', w1!, { date: w1!.date, start: '08:30' }, { scope: 'chosen', ids: [w1!.id, w3!.id] });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { series: ScopeResult }).series).toMatchObject({ changed: 2, failed: 0 });
    expect(localStart(w1!.clockify_id)).toContain('08:30');
    expect(localStart(w2!.clockify_id)).toContain('10:00');
    expect(localStart(w3!.clockify_id)).toContain('08:30');
    expect(await standings('CHOSEN')).toEqual(before);
  });

  it('refuses ids that are not sessions of this standing session', async () => {
    const [w1] = await made('CHOSEN');
    const [other] = await made('ONE');
    fake.updates = [];
    const res = await edit('CHOSEN', w1!, { date: w1!.date, start: '07:00' }, { scope: 'chosen', ids: [other!.id] });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: { code: 'not_in_series' } });
    expect(fake.updates).toEqual([]);
    expect((await edit('CHOSEN', w1!, { date: w1!.date, start: '07:00' }, { scope: 'chosen' })).statusCode).toBe(400);
  });
});

describe('permissions', () => {
  it('a scheduler can; someone who can edit but not plan, and a therapist, cannot reach the others', async () => {
    const [w1, w2] = await made('ONE');
    const acct = await signIn(t, ACCOUNTANT.email, pw);
    fake.updates = [];
    expect((await edit('ONE', w1!, { date: w1!.date, start: '09:00' }, { scope: 'following' }, acct)).statusCode).toBe(403);
    expect((await edit('ONE', w1!, { date: w1!.date, start: '09:00' }, { scope: 'chosen', ids: [w2!.id] }, acct)).statusCode).toBe(403);
    expect(fake.updates).toEqual([]);
    // They can still change just this session.
    expect((await edit('ONE', w1!, { date: w1!.date, start: '09:00' }, { scope: 'one' }, acct)).statusCode).toBe(200);
    const therapist = await signIn(t, THERAPIST.email, pw);
    expect((await edit('ONE', w1!, { date: w1!.date, start: '09:30' }, { scope: 'following' }, therapist)).statusCode).toBe(403);
    expect((await send(acct, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingOf.ONE], from: W1, mode: 'update' })).statusCode).toBe(403);
    expect((await send(acct, 'POST', '/api/standing-sessions/apply-made', { mode: 'update', entryIds: [w1!.id] })).statusCode).toBe(403);
  });
});

describe('delete', () => {
  it('this and following ends the standing session and deletes the later made sessions, which the job does not remake', async () => {
    const [w1, w2, w3] = await made('DELFOLLOW');
    fake.deleted = [];
    const res = await send(owner, 'DELETE', `/api/appointments/${w2!.id}`, { scope: 'following' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    expect(fake.deleted.sort()).toEqual([w2!.clockify_id, w3!.clockify_id].sort());
    expect(fake.entries.has(w1!.clockify_id)).toBe(true);
    const st = await standings('DELFOLLOW');
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ ends_on: addDaysIso(w2!.date, -1), deleted: false });
    // Their draft rows keep the Clockify id, so the job never makes them again.
    expect((await drafts('DELFOLLOW')).map((d) => !!d.clockify_entry_id)).toEqual([true, true, true]);
    const before = fake.seq;
    expect(await runJob()).toMatchObject({ added: 0, published: 0 });
    expect(fake.seq).toBe(before);
  });

  it('a standing session that starts on or after that date is removed, and drafts not in Clockify yet are dropped', async () => {
    const [w2, w3] = await made('DELFUTURE');
    // A draft in a later week that is not in Clockify yet.
    await t.db.query(
      `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes)
       SELECT w.id, $1, $2, $3, $4, w.week_start + 3, '10:00', 60 FROM schedule_weeks w WHERE w.week_start = $5`,
      [standingOf.DELFUTURE, ids.DELFUTURE, ot, ann, W3],
    );
    const res = await send(owner, 'DELETE', `/api/appointments/${w2!.id}`, { scope: 'following' });
    expect(res.statusCode).toBe(200);
    expect((res.json() as ScopeResult).changed).toBe(2);
    expect((await standings('DELFUTURE'))[0]).toMatchObject({ deleted: true });
    expect(w3).toBeDefined();
    expect(await drafts('DELFUTURE')).toHaveLength(2); // the two published rows keep their link; the unpublished one is gone
    expect(await runJob()).toMatchObject({ added: 0, published: 0 });
  });

  it('only the chosen ones, leaving the standing session', async () => {
    const [w1, , w3] = await made('FAIL');
    const before = await standings('FAIL');
    fake.deleted = [];
    const res = await send(owner, 'DELETE', `/api/appointments/${w1!.id}`, { scope: 'chosen', ids: [w1!.id, w3!.id] });
    expect(res.statusCode).toBe(200);
    expect((res.json() as ScopeResult).changed).toBe(2);
    expect(fake.deleted.sort()).toEqual([w1!.clockify_id, w3!.clockify_id].sort());
    expect(await standings('FAIL')).toEqual(before);
  });

  it('without a scope it is the plain delete', async () => {
    const [, b] = await made('LATER');
    const res = await send(owner, 'DELETE', `/api/appointments/${b!.id}`);
    expect(res.statusCode).toBe(204);
    // Following, the scheduler may not delete (no appointments.delete).
    const [a] = await made('LATER');
    expect((await send(sched, 'DELETE', `/api/appointments/${a!.id}`, { scope: 'following' })).statusCode).toBe(403);
  });
});

describe('editing a standing session directly', () => {
  it('lists the made sessions that differ, changes the ticked ones, and then has nothing left to offer', async () => {
    const standingId = standingOf.DIRECT!;
    const put = await send(sched, 'PUT', `/api/clients/${ids.DIRECT}/standing-sessions/${standingId}`, {
      serviceId: home,
      staffId: ann,
      weekday: 5,
      start: '11:00',
      minutes: 30,
      location: null,
      room: null,
      startsOn: '2020-01-01',
      endsOn: null,
    });
    expect(put.statusCode).toBe(200);
    const [w1, w2, w3] = await made('DIRECT');
    const list = await send(sched, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingId], from: W1, mode: 'update' });
    expect(list.statusCode).toBe(200);
    const body = list.json() as StandingMadeResponse;
    expect(body.sessions.map((s) => s.id)).toEqual([w1!.id, w2!.id, w3!.id]);
    expect(body.sessions[0]).toMatchObject({ clientName: 'Client DIRECT', start: '10:00', minutes: 60 });

    fake.updates = [];
    const apply = await send(sched, 'POST', '/api/standing-sessions/apply-made', { mode: 'update', entryIds: [w1!.id, w2!.id] });
    expect(apply.statusCode).toBe(200);
    expect(apply.json()).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    expect(localStart(w1!.clockify_id)).toContain('11:00');
    expect(fake.entries.get(w1!.clockify_id)).toMatchObject({ taskId: 'thome' });
    expect(Date.parse(fake.entries.get(w1!.clockify_id)!.end) - Date.parse(fake.entries.get(w1!.clockify_id)!.start)).toBe(30 * 60_000);
    expect(localStart(w3!.clockify_id)).toContain('10:00');
    expect((await drafts('DIRECT')).map((d) => [d.start, d.minutes])).toEqual([['11:00', 30], ['11:00', 30], ['10:00', 60]]);
    const again = (await send(sched, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingId], from: W1, mode: 'update' })).json() as StandingMadeResponse;
    expect(again.sessions.map((s) => s.id)).toEqual([w3!.id]);
    expect(await runJob()).toMatchObject({ added: 0 });
  });

  it('after a standing session is removed, deleting the made sessions from a date', async () => {
    const standingId = standingOf.DIRECT!;
    expect((await send(sched, 'DELETE', `/api/clients/${ids.DIRECT}/standing-sessions/${standingId}`)).statusCode).toBe(200);
    const [, w2, w3] = await made('DIRECT');
    // Deleting sessions needs appointments.delete, which the scheduler does not have.
    expect((await send(sched, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingId], from: W2, mode: 'delete' })).statusCode).toBe(403);
    const list = (await send(owner, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingId], from: W2, mode: 'delete' })).json() as StandingMadeResponse;
    expect(list.sessions.map((s) => s.id)).toEqual([w2!.id, w3!.id]);
    fake.deleted = [];
    const out = await send(owner, 'POST', '/api/standing-sessions/apply-made', { mode: 'delete', entryIds: [w2!.id, w3!.id] });
    expect(out.json()).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    expect(fake.deleted).toHaveLength(2);
    expect(await runJob()).toMatchObject({ added: 0, published: 0 });
  });
});

describe('changing the therapist', () => {
  const draftRows = async (key: string) =>
    (await t.db.query<{ clockify_entry_id: string; staff_id: string; standing_session_id: string }>(`SELECT clockify_entry_id, staff_id, standing_session_id FROM draft_sessions WHERE client_id = $1 AND deleted_at IS NULL ORDER BY on_date`, [ids[key]])).rows;

  it('needs the right to create and delete sessions too', async () => {
    const [a] = await made('THER1');
    fake.creates = [];
    expect((await edit('THER1', a!, { date: a!.date, start: a!.start }, { staffId: ben })).statusCode).toBe(403);
    expect(fake.creates).toEqual([]);
  });

  it('refuses a male therapist for a female client', async () => {
    const [a] = await made('THER1');
    fake.creates = [];
    await t.db.query(`UPDATE staff SET gender = 'male' WHERE id = $1`, [ben]);
    await t.db.query(`UPDATE clients SET gender = 'female' WHERE id = $1`, [ids.THER1]);
    const res = await edit('THER1', a!, { date: a!.date, start: a!.start }, { staffId: ben }, owner);
    expect([res.statusCode, res.json().error.code]).toEqual([409, 'gender_rule']);
    expect(fake.creates).toEqual([]);
    await t.db.query(`UPDATE staff SET gender = NULL`);
    await t.db.query(`UPDATE clients SET gender = NULL`);
  });

  it('creates the session for the new therapist, deletes the old one and links the new one', async () => {
    const [a] = await made('THER1');
    fake.creates = [];
    fake.deleted = [];
    await t.app.inject({ method: 'POST', url: `/api/notes/appointment/${a!.id}`, headers: owner, payload: { body: 'Bring the swing' } });
    const { rows: shared } = await t.db.query<{ message_id: string }>(
      `WITH u AS (SELECT id FROM users LIMIT 1),
            c AS (INSERT INTO chats (kind, name, created_by) SELECT 'group', 'Team', id FROM u RETURNING id),
            m AS (INSERT INTO chat_messages (chat_id, author_user_id) SELECT c.id, u.id FROM c, u RETURNING id)
       INSERT INTO chat_message_records (message_id, position, entity_type, entity_id) SELECT id, 0, 'appointment', $1 FROM m RETURNING message_id`,
      [a!.id],
    );
    const res = await edit('THER1', a!, { date: a!.date, start: a!.start }, { staffId: ben }, owner);
    expect(res.statusCode).toBe(200);
    // Its notes follow it to the new session.
    const newId = (res.json() as { id: string }).id;
    const notes = (await t.app.inject({ method: 'GET', url: `/api/notes/appointment/${newId}`, headers: owner })).json().notes as { body: string }[];
    expect(notes.map((n) => n.body)).toEqual(['Bring the swing']);
    const { rows: moved } = await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = 'notes.moved'`);
    expect(moved).toEqual([{ entity_id: newId, metadata: { count: 1, from: a!.id } }]);
    // So does its card in Team chat.
    const { rows: card } = await t.db.query(`SELECT entity_id FROM chat_message_records WHERE message_id = $1`, [shared[0]!.message_id]);
    expect(card).toEqual([{ entity_id: newId }]);
    expect((res.json() as { id: string }).id).not.toBe(a!.id);
    expect(fake.creates.map((c) => c.userId)).toEqual(['u-ben']);
    expect(fake.deleted).toEqual([a!.clockify_id]);
    const rows = await draftRows('THER1');
    expect(rows[0]).toMatchObject({ clockify_entry_id: fake.creates[0]!.id, staff_id: ben });
    expect(fake.entries.get(fake.creates[0]!.id)!.custom).toContainEqual({ customFieldId: STATUS_FIELD, value: 'Completed' });
    const { rows: audit } = await t.db.query<{ action: string; metadata: Record<string, string> }>(
      `SELECT action, metadata FROM audit_log WHERE action IN ('appointment.created', 'appointment.deleted') AND (metadata->>'replaces' = $1 OR entity_id = $1) ORDER BY id`,
      [a!.id],
    );
    expect(audit.map((x) => x.action)).toContain('appointment.created');
    expect(audit.find((x) => x.action === 'appointment.deleted')!.metadata.replacedBy).toBeTruthy();
    expect(await runJob()).toMatchObject({ added: 0, published: 0 });
  });

  it('this and following: splits the standing session, recreates the later made sessions, and the job adds nothing', async () => {
    const [, w2, w3] = await made('THER2');
    fake.creates = [];
    fake.deleted = [];
    const res = await edit('THER2', w2!, { date: w2!.date, start: w2!.start }, { staffId: ben, scope: 'following' }, owner);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { series: ScopeResult }).series).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    expect(fake.creates.map((c) => c.userId)).toEqual(['u-ben', 'u-ben']);
    expect(fake.deleted.sort()).toEqual([w2!.clockify_id, w3!.clockify_id].sort());
    const st = await standings('THER2');
    expect(st).toHaveLength(2);
    const rows = await draftRows('THER2');
    expect(rows.map((r) => r.staff_id)).toEqual([ann, ben, ben]);
    expect(rows.map((r) => r.standing_session_id)).toEqual([st[0]!.id, st[1]!.id, st[1]!.id]);
    expect(new Set(rows.map((r) => r.clockify_entry_id)).size).toBe(3);
    expect(await runJob()).toMatchObject({ added: 0, published: 0 });
    expect(fake.creates).toHaveLength(2);
  });

  it('a failed create deletes nothing; a failed delete is reported and the new session stays linked', async () => {
    const [a, b] = await made('THER3');
    fake.deleted = [];
    fake.creates = [];
    fake.failCreate = true;
    const bad = await edit('THER3', a!, { date: a!.date, start: a!.start }, { staffId: ben }, owner);
    fake.failCreate = false;
    expect(bad.statusCode).toBe(502);
    expect(fake.deleted).toEqual([]);
    expect((await draftRows('THER3'))[0]!.clockify_entry_id).toBe(a!.clockify_id);

    fake.failDelete.add(b!.clockify_id);
    const ok = await edit('THER3', b!, { date: b!.date, start: b!.start }, { staffId: ben, scope: 'chosen', ids: [b!.id] }, owner);
    fake.failDelete.clear();
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { series: ScopeResult }).series).toEqual({ changed: 1, unchanged: 0, failed: 1, errors: [{ code: 'old_not_deleted', count: 1 }] });
    expect(fake.entries.has(b!.clockify_id)).toBe(true);
    expect((await draftRows('THER3'))[1]).toMatchObject({ clockify_entry_id: fake.creates[0]!.id, staff_id: ben });
  });

  it('from the standing session: offered for the made sessions, and apply-made recreates them', async () => {
    const standingId = standingOf.THERD!;
    const put = await send(sched, 'PUT', `/api/clients/${ids.THERD}/standing-sessions/${standingId}`, {
      serviceId: ot, staffId: ben, weekday: 5, start: '10:00', minutes: 60, location: null, room: null, startsOn: '2020-01-01', endsOn: null,
    });
    expect(put.statusCode).toBe(200);
    const [w1, w2, w3] = await made('THERD');
    const asSched = (await send(sched, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingId], from: W1, mode: 'update' })).json() as StandingMadeResponse;
    expect(asSched.sessions).toEqual([]);
    const list = (await send(owner, 'POST', '/api/standing-sessions/made', { standingSessionIds: [standingId], from: W1, mode: 'update' })).json() as StandingMadeResponse;
    expect(list.sessions).toHaveLength(3);
    fake.creates = [];
    const out = await send(owner, 'POST', '/api/standing-sessions/apply-made', { mode: 'update', entryIds: [w1!.id, w2!.id] });
    expect(out.json()).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    expect(fake.creates.map((c) => c.userId)).toEqual(['u-ben', 'u-ben']);
    expect(w3).toBeDefined();
    expect((await draftRows('THERD')).map((r) => r.staff_id)).toEqual([ben, ben, ann]);
    expect(await runJob()).toMatchObject({ added: 0 });
  });
});

describe('audit', () => {
  it('holds ids, field names and counts only', async () => {
    const { rows } = await t.db.query<{ action: string; metadata: unknown }>(
      `SELECT action, metadata FROM audit_log
        WHERE action IN ('appointments.series_updated', 'appointments.series_deleted', 'appointment.series_viewed', 'standing_sessions.made_viewed', 'standing_sessions.made_applied',
                         'client.standing_session_updated', 'client.standing_session_created', 'client.standing_session_deleted', 'appointment.updated', 'appointment.deleted')`,
    );
    expect(rows.length).toBeGreaterThan(10);
    const text = JSON.stringify(rows.map((r) => r.metadata));
    expect(text).not.toMatch(/Client [A-Z]/);
    expect(text).not.toContain('Room X');
    expect(text).not.toContain('To Be Confirmed');
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ['appointments.series_updated', 'appointments.series_deleted', 'client.standing_session_created', 'client.standing_session_deleted', 'standing_sessions.made_applied']) expect(actions.has(a)).toBe(true);
    const updated = rows.find((r) => r.action === 'appointments.series_updated')!;
    expect(Object.keys(updated.metadata as object).sort()).toEqual(expect.arrayContaining(['changed', 'failed', 'requested', 'scope', 'standingSessionId']));
  });
});
