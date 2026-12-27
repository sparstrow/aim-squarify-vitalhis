import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-auto';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };

/** Clockify as far as publishing needs it. */
class FakeClockify {
  creates: EntryUpdate[] = [];
  seq = 0;
  async listProjects() {
    return ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'].map((id) => ({ id, name: id }));
  }
  async listCustomFields() {
    return [{ id: 'f-status', name: 'Session Status', allowedValues: ['Completed', 'Holiday'], defaultValue: 'Completed' }];
  }
  async listTags() {
    return [{ id: 'g-hol', name: 'Holiday' }];
  }
  async listTasks() {
    return [{ id: 't-ot', name: 'OT - Clinic' }];
  }
  async createEntry(_ws: string, _userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push(body);
    return { id: `c${++this.seq}`, description: '', projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: [], isLocked: false, timeInterval: { start: body.start, end: body.end }, customFieldValues: [] };
  }
}

let t: TestCtx;
const fake = new FakeClockify();
let h: Record<string, string>;
let tz: string;
let ot: string;
let ann: string;
let bob: string;
let W1: string;
let W2: string;
let W3: string;
let W4: string;
let W5: string;
let W6: string;
const ids: Record<string, string> = {};

const run = (clockify: boolean = true, triggeredBy: string | null = null) =>
  runAutoSessions({ db: t.db, config: t.config, clockify: clockify ? (fake as unknown as ClockifyClient) : null }, { triggeredBy });
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: h, ...(payload !== undefined ? { payload: payload as object } : {}) });
const setWeeks = (n: number) => t.db.query(`UPDATE clinic_settings SET auto_session_weeks = $1 WHERE id`, [n]);
const client = async (key: string, project: string, extra: { start_date?: string; last_day?: string; care_status?: string } = {}) => {
  const { rows } = await t.db.query<{ id: string }>(
    `INSERT INTO clients (workspace_id, clockify_project_id, name, start_date, last_day, care_status) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [WS, project, `Client ${key}`, extra.start_date ?? null, extra.last_day ?? null, extra.care_status ?? 'active'],
  );
  ids[key] = rows[0]!.id;
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [ids[key], ot]);
};
const standing = async (key: string, staff: string, weekday: number, start: string) => {
  const { rows } = await t.db.query<{ id: string }>(
    `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, $5::time, 60, '2020-01-01') RETURNING id`,
    [ids[key], ot, staff, weekday, start],
  );
  return rows[0]!.id;
};
const sessions = async (weekStart: string, only: 'all' | 'drafts' | 'published' = 'all') =>
  (
    await t.db.query<{ client_id: string; on_date: string; published: boolean }>(
      `SELECT d.client_id, to_char(d.on_date, 'YYYY-MM-DD') AS on_date, d.clockify_entry_id IS NOT NULL AS published
         FROM draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id AND w.deleted_at IS NULL
        WHERE w.week_start = $1 AND d.deleted_at IS NULL ORDER BY d.on_date, d.start_time`,
      [weekStart],
    )
  ).rows.filter((r) => only === 'all' || (only === 'published') === r.published);
const clients = async (weekStart: string) => (await sessions(weekStart)).map((s) => Object.keys(ids).find((k) => ids[k] === s.client_id)!).sort();
const week = async (weekStart: string) =>
  (await t.db.query<{ status: string; made_by_job: boolean }>(`SELECT status, made_by_job FROM schedule_weeks WHERE week_start = $1 AND deleted_at IS NULL`, [weekStart])).rows[0];

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: 'f-status' }, null, fake as unknown as ClockifyClient);
  tz = t.config.timeZone;
  await createUser(t.db, SCHEDULER, { userId: null, via: 'cli' });
  h = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  const first = nextMonday(clinicToday(tz));
  [W1, W2, W3, W4, W5, W6] = [0, 1, 2, 3, 4, 5].map((i) => addDaysIso(first, i * 7)) as [string, string, string, string, string, string];

  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  ot = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
  const staff = async (u: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!.id;
  ann = await staff('u-ann', 'Ann');
  bob = await staff('u-bob', 'Bob');

  await client('A', 'p1');
  await client('I', 'p2');
  await client('B', 'p3');
  await client('C', 'p4');
  await client('D', 'p5', { start_date: W2 });
  await client('E', 'p6', { last_day: addDaysIso(W1, 4) });
  await client('F', 'p7', { care_status: 'on_hold' });
  await client('G', 'p8', { care_status: 'discharged' });
  await client('H', 'p9');
  await standing('A', ann, 2, '10:00'); // Tue; shares Ann's time with I: warnings once published
  await standing('I', ann, 2, '10:00');
  await standing('B', bob, 3, '10:00'); // Wed
  await standing('C', bob, 4, '10:00'); // Thu
  await standing('D', bob, 5, '10:00'); // Fri
  await standing('E', bob, 5, '11:00');
  await standing('F', bob, 5, '12:00');
  await standing('G', bob, 5, '13:00');
  await standing('H', bob, 1, '11:00'); // Mon

  // Client B is away on W1's Wednesday; the clinic is closed on W2's Thursday.
  await t.db.query(`INSERT INTO client_time_off (client_id, starts_on, ends_on, reason) VALUES ($1, $2, $2, 'sick')`, [ids.B, addDaysIso(W1, 2)]);
  await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Holiday', $1)`, [addDaysIso(W2, 3)]);
  // H's weekly series is already in Clockify for W1's Monday 11:00 (clinic time).
  const start = (await t.db.query<{ s: Date }>(`SELECT ($1::date + time '11:00') AT TIME ZONE $2 AS s`, [W1, tz])).rows[0]!.s;
  await t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
     VALUES ($1, 'series1', 'p9', 'u-bob', 'OT - Clinic', $2, $2::timestamptz + interval '60 minutes', '{}', 'h')`,
    [WS, start],
  );
  await setWeeks(3);
});
afterAll(async () => t?.close());

describe('make sessions ahead (runAutoSessions)', () => {
  it('builds and publishes N weeks, with a holiday as one, leaving out clients not receiving service, and what is already in Clockify', async () => {
    const r = await run();
    expect(r).toEqual({ weeks: 3, createdWeeks: 3, added: 17, published: 17, matched: 0, failed: 0, withWarnings: 7, skippedWeeks: 0, clockifyOff: false });
    expect(fake.creates).toHaveLength(17);
    // A and I share Ann's Tuesday 10:00; B is away W1 Wed (kept; this Clockify has no status for it, so it has a warning); C's W2 Thu is closed: made as a holiday; D starts W2; E ends W1; F and G not receiving;
    expect(fake.creates.filter((c) => !c.billable)).toMatchObject([{ tagIds: ['g-hol'], customFields: [{ customFieldId: 'f-status', value: 'Holiday' }] }]);
    // H is already in Clockify W1: not created again, kept as a published row linked to that session.
    expect(await clients(W1)).toEqual(['A', 'B', 'C', 'E', 'H', 'I']);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM draft_sessions WHERE clockify_entry_id = 'series1'`)).rows[0].n).toBe(1);
    expect(await clients(W2)).toEqual(['A', 'B', 'C', 'D', 'H', 'I']);
    expect(await clients(W3)).toEqual(['A', 'B', 'C', 'D', 'H', 'I']);
    for (const w of [W1, W2, W3]) {
      expect(await week(w)).toEqual({ status: 'published', made_by_job: true });
      expect(await sessions(w, 'drafts')).toEqual([]);
    }
  });

  it('adds and publishes nothing the second time', async () => {
    const before = (await t.db.query(`SELECT count(*)::int AS n FROM audit_log`)).rows[0].n;
    const r = await run();
    expect(r).toEqual({ weeks: 3, createdWeeks: 0, added: 0, published: 0, matched: 0, failed: 0, withWarnings: 7, skippedWeeks: 0, clockifyOff: false });
    expect(fake.creates).toHaveLength(17);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_log`)).rows[0].n).toBe(before);
  });

  it('remembers a session that was already in Clockify: deleted there, it is not made again', async () => {
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE clockify_id = 'series1'`);
    const r = await run();
    expect(r).toMatchObject({ added: 0, published: 0, matched: 0 });
    expect(fake.creates).toHaveLength(17);
    expect(await clients(W1)).toEqual(['A', 'B', 'C', 'E', 'H', 'I']);
  });

  it('tops existing weeks up with a standing session added later, and publishes it', async () => {
    await standing('A', bob, 6, '09:00'); // Saturday
    const me = (await t.db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [SCHEDULER.email])).rows[0]!.id;
    const r = await run(true, me);
    expect(r).toMatchObject({ createdWeeks: 0, added: 3, published: 3, failed: 0 });
    expect(await clients(W2)).toEqual(['A', 'A', 'B', 'C', 'D', 'H', 'I']);
    const a = (await t.db.query(`SELECT actor_user_id FROM audit_log WHERE action = 'schedule.week_topped_up' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(a.actor_user_id).toBe(me);
  });

  it('with Clockify off it only builds and tops up; a removed draft session is not added back', async () => {
    await standing('B', bob, 6, '10:00');
    const r = await run(false);
    expect(r).toMatchObject({ createdWeeks: 0, added: 3, published: 0, clockifyOff: true });
    expect(await sessions(W2, 'drafts')).toHaveLength(1);
    // Someone removes W2's new session; the next run leaves it out and publishes the other two.
    await t.db.query(
      `UPDATE draft_sessions SET deleted_at = now() WHERE clockify_entry_id IS NULL AND on_date = ($1::date + 5) AND deleted_at IS NULL`,
      [W2],
    );
    const again = await run();
    expect(again).toMatchObject({ added: 0, published: 2, failed: 0 });
    expect(await sessions(W2, 'drafts')).toHaveLength(0);
    expect(await clients(W2)).toEqual(['A', 'A', 'B', 'C', 'D', 'H', 'I']);
    const rerun = await run();
    expect(rerun).toMatchObject({ added: 0, published: 0 });
  });

  it('tops a week a person is planning up without publishing it, and leaves a ready week alone', async () => {
    await setWeeks(5);
    expect((await req('POST', '/api/schedule/weeks', { weekStart: W4, source: 'empty' })).statusCode).toBe(201);
    expect((await req('POST', '/api/schedule/weeks', { weekStart: W5, source: 'empty' })).statusCode).toBe(201);
    expect((await req('POST', `/api/schedule/weeks/${W5}/ready`)).statusCode).toBe(200);
    const r = await run();
    expect(r).toMatchObject({ weeks: 5, createdWeeks: 0, skippedWeeks: 2, published: 0 });
    expect(r.added).toBeGreaterThan(0);
    expect((await sessions(W4)).length).toBe(r.added);
    expect((await sessions(W4, 'published')).length).toBe(0);
    expect(await week(W4)).toEqual({ status: 'draft', made_by_job: false });
    expect(await sessions(W5)).toEqual([]);
    expect(await week(W5)).toEqual({ status: 'ready', made_by_job: false });
    // The manual New draft applies the same client rules.
    expect((await req('POST', '/api/schedule/weeks', { weekStart: W6, source: 'standing' })).statusCode).toBe(201);
    const c = await clients(W6);
    expect(c).toContain('D');
    for (const k of ['E', 'F', 'G']) expect(c).not.toContain(k);
  });

  it('audits counts and ids only, and says the job did it', async () => {
    const { rows } = await t.db.query<{ action: string; metadata: Record<string, unknown>; actor_user_id: string | null }>(
      `SELECT action, metadata, actor_user_id FROM audit_log WHERE action IN ('schedule.week_created', 'schedule.week_topped_up', 'schedule.week_published', 'appointment.created') ORDER BY id`,
    );
    const viaJob = rows.filter((r) => r.metadata.via === 'job');
    expect(viaJob.filter((r) => r.action === 'schedule.week_created')).toHaveLength(3);
    expect(viaJob.filter((r) => r.action === 'schedule.week_topped_up').length).toBeGreaterThan(0);
    expect(viaJob.filter((r) => r.action === 'schedule.week_published').length).toBeGreaterThan(0);
    expect(viaJob.filter((r) => r.action === 'appointment.created')).toHaveLength(22);
    const first = viaJob.find((r) => r.action === 'schedule.week_created')!;
    expect(first.actor_user_id).toBeNull();
    expect(first.metadata).toEqual({ weekStart: W1, source: 'standing', sessions: 5, linked: 1, away: 0, clientAway: 1, closed: 0, via: 'job' });
    expect(viaJob.find((r) => r.action === 'schedule.week_topped_up')!.metadata).toMatchObject({ added: 1, via: 'job' });
    const text = JSON.stringify(rows.map((r) => r.metadata));
    expect(text).not.toMatch(/Client [A-I]|Ann|Bob/);
  });

  it('doesn’t publish a draft after a last day entered since, and leaves the recurring session alone', async () => {
    await setWeeks(1);
    const id = await standing('H', bob, 3, '15:00');
    expect(await run(false)).toMatchObject({ added: 1, published: 0 });
    await t.db.query(`UPDATE clients SET last_day = $2 WHERE id = $1`, [ids.H, addDaysIso(W1, 1)]);
    const before = fake.creates.length;
    expect(await run()).toMatchObject({ added: 0, published: 0, failed: 1 });
    expect(fake.creates).toHaveLength(before);
    expect((await t.db.query(`SELECT publish_error, deleted_at FROM draft_sessions WHERE standing_session_id = $1`, [id])).rows).toEqual([{ publish_error: 'client_left', deleted_at: null }]);
    expect((await t.db.query(`SELECT ends_on, deleted_at FROM standing_sessions WHERE id = $1`, [id])).rows).toEqual([{ ends_on: null, deleted_at: null }]);
    // Nor while they're on hold.
    await t.db.query(`UPDATE clients SET last_day = NULL, care_status = 'on_hold' WHERE id = $1`, [ids.H]);
    expect(await run()).toMatchObject({ added: 0, published: 0, failed: 1 });
    expect(fake.creates).toHaveLength(before);
    // Coming back: the next run publishes it.
    await t.db.query(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [ids.H]);
    expect(await run()).toMatchObject({ published: 1, failed: 0 });
  });
});
