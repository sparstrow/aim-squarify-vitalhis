import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DraftPublishResult, DraftWeek } from '@vitalhis/shared';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { runAutoSessions } from '../src/lib/auto-sessions.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Planning and publishing a week's draft one client or therapist at a time. */
const WS = 'ws-people';
const pw = 'password-1234';
const W = '2027-02-01'; // a Monday

class FakeClockify {
  creates: { userId: string; body: EntryUpdate }[] = [];
  seq = 0;
  async listProjects() {
    return ['p1', 'p2'].map((id) => ({ id, name: id }));
  }
  async listTasks() {
    return [{ id: 't-ot', name: 'OT - Clinic' }];
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    return { id: `c${++this.seq}`, projectId: body.projectId, taskId: body.taskId, billable: body.billable, timeInterval: { start: body.start, end: body.end }, customFieldValues: [] };
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const url = (path = '') => `/api/schedule/weeks${path}`;
const req = (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object, headers = h.scheduler!) => t.app.inject({ method, url: path, headers, ...(payload ? { payload } : {}) });
const client = (name: string) => ({ kind: 'client' as const, id: id[name]! });
const staff = (name: string) => ({ kind: 'staff' as const, id: id[name]! });
const start = (body: object) => req('POST', url(), { weekStart: W, source: 'standing', ...body });
const week = async () => (await req('GET', url(`/${W}`))).json<DraftWeek>();
const brief = (w: DraftWeek) => w.sessions.map((s) => `${s.clientName}/${s.staffName}${s.published ? ' *' : ''}`).sort();
const publish = async (person?: object) => (await req('POST', url(`/${W}/publish`), person ? { person } : undefined)).json<DraftPublishResult>();
const lastAudit = async (action: string) => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, fake as unknown as ClockifyClient);
  for (const role of ['scheduler', 'staff'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  const one = async (sql: string, params: unknown[]) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  for (const [p, name] of [['p1', 'One'], ['p2', 'Two']]) {
    id[name!] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, p, name]);
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[name!], id.ot]);
  }
  for (const name of ['Ann', 'Bob']) id[name] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name]);
  // One: Ann Monday, Bob Tuesday. Two: Ann Wednesday.
  for (const [c, s, weekday] of [['One', 'Ann', 1], ['One', 'Bob', 2], ['Two', 'Ann', 3]] as const) {
    await t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, '10:00', 60, '2027-01-04')`, [id[c], id.ot, id[s], weekday]);
  }
});
afterAll(async () => t?.close());
beforeEach(async () => {
  await t.db.query(`DELETE FROM draft_sessions`);
  await t.db.query(`DELETE FROM schedule_weeks`);
  await t.db.query(`DELETE FROM clockify_time_entries`);
  fake.creates = [];
});

describe('planning one person’s week', () => {
  it('starts a draft with only one client’s, or one therapist’s, recurring sessions, and adds the others later', async () => {
    const made = await start({ person: client('One') });
    expect(made.statusCode).toBe(201);
    expect(brief(made.json())).toEqual(['One/Ann', 'One/Bob']);
    expect(await lastAudit('schedule.week_created')).toMatchObject({ weekStart: W, clientId: id.One, sessions: 2 });

    // Ann's are One's Monday (there already) and Two's Wednesday.
    const ann = (await req('POST', url(`/${W}/fill`), { person: staff('Ann') })).json<DraftWeek>();
    expect(ann.added).toBe(1);
    expect(brief(ann)).toEqual(['One/Ann', 'One/Bob', 'Two/Ann']);
    expect(await lastAudit('schedule.week_topped_up')).toMatchObject({ staffId: id.Ann, added: 1 });
    expect((await req('POST', url(`/${W}/fill`))).json<DraftWeek>().added).toBe(0);
  });

  it('brings back removed sessions, once, for one person or the whole clinic', async () => {
    const [first] = (await start({ person: client('Two') })).json<DraftWeek>().sessions;
    await req('DELETE', url(`/${W}/sessions/${first!.id}`));
    const back = (await req('POST', url(`/${W}/fill`), { person: client('Two') })).json<DraftWeek>();
    expect(back).toMatchObject({ added: 1, removed: 1 });
    expect(brief(back)).toEqual(['Two/Ann']);
    expect((await req('POST', url(`/${W}/fill`), { person: client('Two') })).json<DraftWeek>().added).toBe(0);
    // Everyone: the removed one comes back with the others that were missing.
    await req('DELETE', url(`/${W}/sessions/${back.sessions[0]!.id}`));
    const all = (await req('POST', url(`/${W}/fill`))).json<DraftWeek>();
    expect(all).toMatchObject({ added: 3, removed: 1 });
    expect(brief(all)).toEqual(['One/Ann', 'One/Bob', 'Two/Ann']);
    expect((await req('POST', url(`/${W}/fill`))).json<DraftWeek>()).toMatchObject({ added: 0, removed: 0 });
  });

  it('doesn’t bring back a removed session that was added by hand instead', async () => {
    const [first] = (await start({ person: client('Two') })).json<DraftWeek>().sessions;
    await req('DELETE', url(`/${W}/sessions/${first!.id}`));
    const { serviceId, date, minutes } = first!;
    expect((await req('POST', url(`/${W}/sessions`), { clientId: id.Two, serviceId, staffId: id.Bob, date, start: '11:00', minutes, location: null, room: null })).statusCode).toBe(201);
    expect((await req('POST', url(`/${W}/fill`), { person: client('Two') })).json<DraftWeek>()).toMatchObject({ added: 0, removed: 0 });
  });

  it('checks access, the person and the week', async () => {
    expect((await req('POST', url(), { weekStart: W, source: 'standing', person: client('One') }, h.staff)).statusCode).toBe(403);
    expect((await start({ person: { kind: 'client', id: id.Ann } })).json().error.code).toBe('person_not_found');
    expect((await start({ person: { kind: 'room', id: id.Ann } })).statusCode).toBe(400);
    expect((await req('POST', url(`/${W}/fill`))).statusCode).toBe(404);
    await start({});
    expect((await req('POST', url(`/${W}/fill`), undefined, h.staff)).statusCode).toBe(403);
    expect((await req('POST', url(`/${W}/publish`), { person: client('One') }, h.staff)).statusCode).toBe(403);
    expect((await req('POST', url(`/${W}/publish`), { person: { kind: 'staff', id: id.One } })).json().error.code).toBe('person_not_found');
    expect(fake.creates).toHaveLength(0);
  });
});

describe('publishing one person’s week', () => {
  it('creates only their sessions, while the rest of the week is still a draft', async () => {
    await start({});
    const r = await publish(client('One'));
    expect(r).toMatchObject({ created: 2, failed: 0, week: { status: 'draft' } });
    expect(brief(r)).toEqual(['One/Ann *', 'One/Bob *', 'Two/Ann']);
    expect(fake.creates.map((c) => c.body.projectId)).toEqual(['p1', 'p1']);
    expect(await lastAudit('schedule.week_published')).toEqual({ weekStart: W, created: 2, matched: 0, failed: 0, clientId: id.One });

    // Pressed again: nothing twice. The whole week still has to be marked ready.
    expect(await publish(client('One'))).toMatchObject({ created: 0 });
    expect((await req('POST', url(`/${W}/publish`))).json().error.code).toBe('week_not_draft');

    // The last ones by therapist: nothing left, so the week is published.
    expect(await publish(staff('Ann'))).toMatchObject({ created: 1, week: { status: 'published' } });
    expect(fake.creates).toHaveLength(3);
  });

  it('works on a week marked ready, which stays ready until everything is published', async () => {
    await start({});
    await req('POST', url(`/${W}/ready`));
    expect((await publish(staff('Bob'))).week!.status).toBe('ready');
    expect(await publish()).toMatchObject({ created: 2, week: { status: 'published' } });
  });

  it('a failed session keeps the week open', async () => {
    await start({ person: client('Two') });
    await t.db.query(`UPDATE clients SET clockify_project_id = 'gone' WHERE id = $1`, [id.Two]);
    expect(await publish(client('Two'))).toMatchObject({ created: 0, failed: 1, week: { status: 'draft' } });
    await t.db.query(`UPDATE clients SET clockify_project_id = 'p2' WHERE id = $1`, [id.Two]);
    expect(await publish(client('Two'))).toMatchObject({ created: 1, week: { status: 'published' } });
  });

  it('leaves out a client’s sessions after their last day, entered after the draft was made, but not the day itself', async () => {
    await start({});
    const left = (lastDay: string | null, status = 'active') => t.db.query(`UPDATE clients SET last_day = $2, care_status = $3 WHERE id = $1`, [id.One, lastDay, status]);
    const mine = (w: DraftWeek) => w.sessions.filter((s) => s.clientName === 'One').map((s) => [s.date, s.published, s.warnings.filter((x) => x.kind === 'client_left'), s.publishError]);
    const warning = { kind: 'client_left', lastDay: W };
    // One's last day is that Monday: Tuesday's draft was made before anybody knew.
    await left(W);
    expect(mine(await week())).toEqual([[W, false, [], null], ['2027-02-02', false, [warning], null]]);
    const r = await publish(client('One'));
    expect(r).toMatchObject({ created: 1, matched: 0, failed: 1, errors: [{ code: 'client_left', count: 1 }] });
    expect(mine(r)).toEqual([[W, true, [], null], ['2027-02-02', false, [warning], 'client_left']]);
    expect(fake.creates.map((c) => c.body.start.slice(0, 10))).toEqual([W]);

    // By therapist, and the whole week: still not. The status they get the day after changes nothing.
    await left(W, 'discharged');
    expect(await publish(staff('Bob'))).toMatchObject({ created: 0, failed: 1 });
    await req('POST', url(`/${W}/ready`));
    expect(await publish()).toMatchObject({ created: 1, failed: 1, errors: [{ code: 'client_left', count: 1 }] });
    expect(fake.creates.map((c) => c.body.projectId)).toEqual(['p1', 'p2']);
    // The recurring sessions stay on the profile, still without an end date.
    expect((await t.db.query(`SELECT 1 FROM standing_sessions WHERE client_id = $1 AND deleted_at IS NULL AND ends_on IS NULL`, [id.One])).rowCount).toBe(2);

    // They stay after all: it publishes like any other.
    await left(null);
    expect(await publish(client('One'))).toMatchObject({ created: 1, failed: 0 });
  });

  it('publishes nothing for a client on Stopped service without a last day; one on their last day stays when stopped', async () => {
    await start({ person: client('One') });
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE id = $1`, [id.One]);
    expect((await week()).sessions.map((s) => s.warnings.filter((x) => x.kind === 'client_left'))).toEqual([[{ kind: 'client_left', lastDay: null }], [{ kind: 'client_left', lastDay: null }]]);
    expect(await publish(client('One'))).toMatchObject({ created: 0, failed: 2, errors: [{ code: 'client_left', count: 2 }], week: { status: 'draft' } });
    // Stopped the day after their last day: the sessions up to it happened.
    await t.db.query(`UPDATE clients SET last_day = '2027-02-02' WHERE id = $1`, [id.One]);
    expect(await publish(client('One'))).toMatchObject({ created: 2, failed: 0 });
    await t.db.query(`UPDATE clients SET care_status = 'active', last_day = NULL WHERE id = $1`, [id.One]);
  });

  it('publishes nothing for a client put on hold after the draft was made, until they’re active again', async () => {
    await start({});
    const status = (s: string) => t.db.query(`UPDATE clients SET care_status = $2 WHERE id = $1`, [id.One, s]);
    const held = (w: DraftWeek) => w.sessions.filter((s) => s.warnings.some((x) => x.kind === 'client_on_hold')).map((s) => `${s.clientName}/${s.staffName}`);
    await status('on_hold');
    expect(held(await week())).toEqual(['One/Ann', 'One/Bob']);
    expect(await publish(client('One'))).toMatchObject({ created: 0, failed: 2, errors: [{ code: 'client_on_hold', count: 2 }] });
    // By therapist, somebody else's sessions still go.
    expect(await publish(staff('Ann'))).toMatchObject({ created: 1, failed: 1 });
    await req('POST', url(`/${W}/ready`));
    expect(await publish()).toMatchObject({ created: 0, failed: 2 });
    expect(fake.creates.map((c) => c.body.projectId)).toEqual(['p2']);
    expect((await t.db.query(`SELECT 1 FROM standing_sessions WHERE client_id = $1 AND deleted_at IS NULL AND ends_on IS NULL`, [id.One])).rowCount).toBe(2);

    await status('active');
    const back = await publish(client('One'));
    expect(back).toMatchObject({ created: 2, failed: 0 });
    expect(back.sessions.map((s) => s.publishError)).toEqual([null, null, null]);
  });

  it('one paused service isn’t the whole client: their other services publish without a warning', async () => {
    const speech = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Speech Therapy', 'client') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source, on_hold) VALUES ($1, $2, 'user', true)`, [id.One, speech]);
    await start({ person: client('One') });
    expect((await week()).sessions.flatMap((s) => s.warnings.filter((x) => x.kind === 'client_on_hold' || x.kind === 'service_held'))).toEqual([]);
    expect(await publish(client('One'))).toMatchObject({ created: 2, failed: 0 });
    await t.db.query(`DELETE FROM client_services WHERE service_id = $1`, [speech]);
    await t.db.query(`DELETE FROM services WHERE id = $1`, [speech]);
  });

  it('still links a session after the last day that is in Clockify already', async () => {
    await start({ person: client('One') });
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'by-hand', 'p1', 'u-Bob', 'OT - Clinic', '2027-02-02T10:00-05:00', '2027-02-02T11:00-05:00', '{}', 'h')`,
      [WS],
    );
    await t.db.query(`UPDATE clients SET last_day = $2 WHERE id = $1`, [id.One, W]);
    expect(await publish(client('One'))).toMatchObject({ created: 1, matched: 1, failed: 0 });
    await t.db.query(`UPDATE clients SET last_day = NULL WHERE id = $1`, [id.One]);
  });

  it('discarding the rest keeps what is in Clockify, and it can be drafted again', async () => {
    await start({});
    await publish(client('One'));
    const after = (await req('DELETE', url(`/${W}`))).json<DraftWeek>();
    expect(after.week!.status).toBe('published');
    expect(brief(after)).toEqual(['One/Ann *', 'One/Bob *']);
    expect(await lastAudit('schedule.week_discarded')).toEqual({ weekStart: W, sessions: 1, kept: 2 });
    const again = (await req('POST', url(`/${W}/fill`))).json<DraftWeek>();
    expect(brief(again)).toEqual(['One/Ann *', 'One/Bob *', 'Two/Ann']);
    expect((await week()).sessions).toHaveLength(3);
  });

  it('can’t be discarded while it is being published', async () => {
    await start({});
    await t.db.query(`UPDATE schedule_weeks SET publishing_at = now()`);
    expect((await req('DELETE', url(`/${W}`))).json().error.code).toBe('publish_running');
  });

  it('the weekly job adds the others to a week someone started for one person, and publishes none of it', async () => {
    const next = (await t.db.query<{ w: string }>(`SELECT to_char(date_trunc('week', now() AT TIME ZONE 'America/Toronto')::date + 7, 'YYYY-MM-DD') AS w`)).rows[0]!.w;
    await t.db.query(`UPDATE standing_sessions SET starts_on = $1::date - 7`, [next]);
    await req('POST', url(), { weekStart: next, source: 'standing', person: client('One') });
    await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 1`);
    const r = await runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
    expect(r).toMatchObject({ added: 1, published: 0, skippedWeeks: 1 });
    expect(fake.creates).toHaveLength(0);
    expect((await req('GET', url(`/${next}`))).json<DraftWeek>().sessions).toHaveLength(3);
  });
});
