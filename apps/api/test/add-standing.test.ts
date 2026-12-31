import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddStandingPreview, AddStandingResult, AppointmentCreateResult, AppointmentDetail, AppointmentSeries, CalendarResponse, ScopeResult } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/**
 * Standing sessions as the recurring sessions: "Repeats weekly" makes one, "Add to standing sessions"
 * turns an appointment into one, and the job makes only the weeks missing (docs/recurring-appointments).
 */

const WS = 'ws-add';
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct', role: 'accountant' as const, password: pw };
const KEYS = ['ONE', 'BATCH', 'EXIST', 'CLASH', 'NOSVC', 'REPEAT', 'DOWN', 'ODD', 'HAND', 'CHOSEN'];

class FakeClockify {
  entries = new Map<string, { userId: string; body: EntryUpdate }>();
  seq = 0;
  down = false;
  async listProjects() {
    return KEYS.map((k, i) => ({ id: `p${i + 1}`, name: `Client ${k}` }));
  }
  async listTasks() {
    return [{ id: 'tot', name: 'OT - Clinic' }];
  }
  async listTags() {
    return [];
  }
  async listCustomFields() {
    return [];
  }
  async createEntry(ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    if (this.down) throw new ClockifyError('Clockify is down.', 500);
    const id = `c${++this.seq}`;
    this.entries.set(id, { userId, body });
    return this.getEntry(ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    const b = e.body;
    return { id, description: '', projectId: b.projectId!, taskId: b.taskId, billable: b.billable, tagIds: [], isLocked: false, timeInterval: { start: b.start, end: b.end }, customFieldValues: [] };
  }
  async updateEntry(_ws: string, id: string, body: EntryUpdate) {
    this.entries.get(id)!.body = body;
  }
  async deleteEntry(_ws: string, id: string) {
    this.entries.delete(id);
  }
}

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let acct: Record<string, string>;
let tz: string;
let W1: string;
let ann: string;
let ben: string;
let ot: string;

const send = (h: Record<string, string>, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: h, ...(payload !== undefined ? { payload: payload as object } : {}) });
const project = (key: string) => `p${KEYS.indexOf(key) + 1}`;
const at = async (date: string, start: string) => (await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [date, start, tz])).rows[0]!.s;
const spanOf = async (date: string, start: string, minutes = 60) => {
  const s = await at(date, start);
  return { start: s.toISOString(), end: new Date(s.getTime() + minutes * 60_000).toISOString() };
};
/** The date in week `w` (0 = next week) on an ISO weekday. */
const day = (w: number, weekday: number) => addDaysIso(W1, w * 7 + weekday - 1);
const post = (key: string, sessions: unknown[], extra: object = {}, h = owner) =>
  send(h, 'POST', '/api/appointments', { staffId: ann, projectId: project(key), taskId: 'tot', tagIds: [], location: null, room: null, sessions, ...extra });
const bookOne = async (key: string, date: string, start: string, minutes = 60) => {
  const res = await post(key, [await spanOf(date, start, minutes)]);
  expect(res.statusCode).toBe(200);
  return (res.json() as AppointmentCreateResult).results[0]!.id!;
};
const sessionsOf = async (key: string) =>
  (
    await t.db.query<{ id: string; date: string; start: string }>(
      `SELECT id, to_char(start_at AT TIME ZONE $2, 'YYYY-MM-DD') AS date, to_char(start_at AT TIME ZONE $2, 'HH24:MI') AS start
         FROM clockify_time_entries WHERE clockify_project_id = $1 AND deleted_in_source_at IS NULL ORDER BY start_at`,
      [project(key), tz],
    )
  ).rows;
const standingOf = async (key: string) =>
  (
    await t.db.query<{ id: string; weekday: number; start: string; starts_on: string; ends_on: string | null }>(
      `SELECT ss.id, ss.weekday, left(ss.start_time::text, 5) AS start, to_char(ss.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ss.ends_on, 'YYYY-MM-DD') AS ends_on
         FROM standing_sessions ss JOIN clients c ON c.id = ss.client_id WHERE c.clockify_project_id = $1 AND ss.deleted_at IS NULL ORDER BY ss.weekday, ss.starts_on`,
      [project(key)],
    )
  ).rows;
const runJob = () => runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
const preview = (id: string, endsOn: string | null = null, h = owner) => send(h, 'POST', `/api/appointments/${id}/standing-preview`, { endsOn });
const add = (id: string, endsOn: string | null = null, h = owner) => send(h, 'POST', `/api/appointments/${id}/standing`, { endsOn });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, fake as unknown as ClockifyClient);
  tz = t.config.timeZone;
  for (const u of [OWNER, ACCOUNTANT]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, pw);
  acct = await signIn(t, ACCOUNTANT.email, pw);
  W1 = nextMonday(clinicToday(tz));
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 3`);
  ot = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
  const staff = async (u: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!.id;
  ann = await staff('u-ann', 'Ann');
  ben = await staff('u-ben', 'Ben');
  for (const k of KEYS) {
    const { rows } = await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, project(k), `Client ${k}`]);
    if (k !== 'NOSVC') await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [rows[0]!.id, ot]);
  }
});
afterAll(async () => t?.close());

describe('add to standing sessions', () => {
  it('previews without saving, then adds it; the job makes only the other weeks', async () => {
    const id = await bookOne('ONE', day(1, 2), '10:00');
    const p = (await preview(id)).json() as AddStandingPreview;
    expect(p).toMatchObject({ weekday: 2, start: '10:00', minutes: 60, startsOn: day(1, 2), endsOn: null, existing: false, autoSessionsOn: false });
    expect(p.joined).toEqual([{ id, date: day(1, 2), isThis: true }]);
    expect(p.upcoming.map((u) => u.date)).toEqual([day(2, 2)]);
    expect(await standingOf('ONE')).toEqual([]);
    const { rows: none } = await t.db.query(`SELECT 1 FROM audit_log WHERE action = 'client.standing_session_created'`);
    expect(none).toHaveLength(0);

    const res = await add(id);
    expect(res.statusCode).toBe(200);
    expect(res.json() as AddStandingResult).toMatchObject({ existing: false, joined: 1 });
    expect(await standingOf('ONE')).toMatchObject([{ weekday: 2, start: '10:00', starts_on: day(1, 2), ends_on: null }]);
    expect(((await send(owner, 'GET', `/api/appointments/${id}`)).json() as AppointmentDetail).recurring).toBe('standing');
    expect((await add(id)).json().error.code).toBe('already_standing');
    // The calendars show it too, and leave it out for a session that stands alone.
    const single = await bookOne('ONE', day(1, 6), '10:00');
    const cal = await send(owner, 'POST', '/api/calendar/query', { from: await at(day(1, 1), '00:00'), to: await at(day(2, 1), '00:00'), view: 'staff' });
    const kinds = new Map((cal.json() as CalendarResponse).sessions.map((s) => [s.id, s.recurring]));
    expect([kinds.get(id), kinds.has(single), kinds.get(single)]).toEqual(['standing', true, undefined]);

    await runJob();
    await runJob();
    expect((await sessionsOf('ONE')).map((s) => s.date)).toEqual([day(1, 2), day(1, 6), day(2, 2)]);
    const { rows } = await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = 'client.standing_session_linked'`);
    expect(rows[0]!.metadata).toMatchObject({ joined: 1, existing: false });
    expect(JSON.stringify(rows)).not.toContain('Client ONE');
  });

  it('joins the other appointments at the same weekly time, and no others; moving one does not bring it back', async () => {
    const [a, b] = [await bookOne('BATCH', day(0, 3), '09:00'), await bookOne('BATCH', day(1, 3), '09:00')];
    await bookOne('BATCH', day(1, 4), '09:00');
    await bookOne('BATCH', day(2, 3), '13:00');
    const p = (await preview(b)).json() as AddStandingPreview;
    expect(p.joined.map((j) => j.id)).toEqual([a, b]);
    expect(p.startsOn).toBe(day(0, 3));
    expect((await add(b, day(1, 5))).statusCode).toBe(200);
    // Moved to Friday by itself: Wednesday isn't made again.
    const moved = await spanOf(day(1, 5), '09:00');
    expect((await send(owner, 'PATCH', `/api/appointments/${b}`, { projectId: project('BATCH'), taskId: 'tot', ...moved, tagIds: [], location: null, room: null, scope: 'one' })).statusCode).toBe(200);
    await runJob();
    expect((await sessionsOf('BATCH')).map((s) => `${s.date} ${s.start}`)).toEqual([`${day(0, 3)} 09:00`, `${day(1, 4)} 09:00`, `${day(1, 5)} 09:00`, `${day(2, 3)} 13:00`]);
  });

  it('joins a standing session the client already has instead of making a second', async () => {
    const { rows } = await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE clockify_project_id = $1`, [project('EXIST')]);
    await t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 4, '15:00', 60, '2020-01-01')`, [rows[0]!.id, ot, ann]);
    const id = await bookOne('EXIST', day(0, 4), '15:00');
    expect(((await preview(id)).json() as AddStandingPreview).existing).toBe(true);
    expect((await add(id)).json()).toMatchObject({ existing: true, joined: 1 });
    expect(await standingOf('EXIST')).toHaveLength(1);
  });

  it('warns about a week to come where the therapist is booked', async () => {
    const id = await bookOne('CLASH', day(0, 5), '11:00');
    await bookOne('HAND', day(1, 5), '11:00');
    const p = (await preview(id)).json() as AddStandingPreview;
    expect(p.upcoming.map((u) => [u.date, u.warnings.some((w) => w.kind === 'staff_booked')])).toEqual([
      [day(1, 5), true],
      [day(2, 5), false],
    ]);
  });

  it('reuses the row of a week planned by hand', async () => {
    const [s] = await sessionsOf('HAND');
    const { rows: c } = await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE clockify_project_id = $1`, [project('HAND')]);
    const { rows: w } = await t.db.query<{ id: string }>(`SELECT id FROM schedule_weeks WHERE week_start = $1 AND deleted_at IS NULL`, [day(1, 1)]);
    await t.db.query(
      `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, clockify_entry_id)
       SELECT $1, $2, $3, $4, $5, '11:00', 60, clockify_id FROM clockify_time_entries WHERE id = $6`,
      [w[0]!.id, c[0]!.id, ot, ann, day(1, 5), s!.id],
    );
    expect((await add(s!.id)).statusCode).toBe(200);
    const { rows } = await t.db.query<{ n: number; linked: number }>(`SELECT count(*)::int AS n, count(standing_session_id)::int AS linked FROM draft_sessions WHERE client_id = $1`, [c[0]!.id]);
    expect(rows[0]).toEqual({ n: 1, linked: 1 });
  });

  it('refuses without schedule.plan, a service the client doesn’t take, and an end before the start', async () => {
    const id = await bookOne('NOSVC', day(0, 2), '08:00');
    expect((await preview(id, null, acct)).statusCode).toBe(403);
    expect((await add(id, null, acct)).statusCode).toBe(403);
    expect((await preview(id)).json().error.code).toBe('service_not_taken');
    const odd = await bookOne('ODD', day(1, 2), '08:02', 58);
    expect((await add(odd, day(0, 1))).json().error.code).toBe('ends_before_start');
    // A few minutes off the 5-minute grid: rounded.
    expect((await preview(odd)).json()).toMatchObject({ start: '08:00', minutes: 60 });
  });
});

describe('repeats weekly', () => {
  const standing = (extra: object = {}) => ({ weekdays: [1, 3], startsOn: W1, endsOn: null, skip: [], ...extra });

  it('makes a standing session per day, joins the first weeks and never makes a date left out', async () => {
    const dates = [day(0, 1), day(0, 3), day(1, 1), day(2, 1), day(2, 3)];
    const sessions = await Promise.all(dates.map((d) => spanOf(d, '16:00')));
    const res = await post('REPEAT', sessions, { standing: standing({ skip: [day(1, 3)] }) });
    expect(res.statusCode).toBe(200);
    expect((res.json() as AppointmentCreateResult).created).toBe(5);
    expect(await standingOf('REPEAT')).toMatchObject([
      { weekday: 1, start: '16:00', starts_on: W1, ends_on: null },
      { weekday: 3, start: '16:00', starts_on: W1, ends_on: null },
    ]);
    const { rows } = await t.db.query(`SELECT 1 FROM booked_series_entries`);
    expect(rows).toHaveLength(0);
    await runJob();
    expect((await sessionsOf('REPEAT')).map((s) => s.date)).toEqual(dates);
    // One more week ahead: both days are made.
    await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 4`);
    await runJob();
    expect((await sessionsOf('REPEAT')).map((s) => s.date)).toEqual([...dates, day(3, 1), day(3, 3)]);
    await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 3`);
    // Again: refused, nothing doubled.
    expect((await post('REPEAT', sessions, { standing: standing() })).json().error.code).toBe('already_standing');
  });

  it('this and following changes the standing session too', async () => {
    const monday = (await sessionsOf('REPEAT')).find((s) => s.date === day(1, 1))!;
    const to = await spanOf(day(1, 1), '17:00');
    const res = await send(owner, 'PATCH', `/api/appointments/${monday.id}`, { projectId: project('REPEAT'), taskId: 'tot', ...to, tagIds: [], location: null, room: null, scope: 'following' });
    expect((res.json() as { series: ScopeResult }).series.failed).toBe(0);
    expect((await standingOf('REPEAT')).filter((s) => s.weekday === 1).map((s) => [s.start, s.starts_on])).toEqual([
      ['16:00', W1],
      ['17:00', day(1, 1)],
    ]);
    await runJob();
    expect((await sessionsOf('REPEAT')).filter((s) => s.date === day(2, 1))).toMatchObject([{ start: '17:00' }]);
  });

  it('books and makes only its own weeks when it is every 2 weeks, and refuses a date in a week it is off', async () => {
    const book = async (...weeks: number[]) => post('CHOSEN', await Promise.all(weeks.map((w) => spanOf(day(w, 4), '08:00'))), { standing: standing({ weekdays: [4], startsOn: day(0, 4), everyWeeks: 2 }) });
    expect((await book(0, 1)).json().error.code).toBe('bad_series');
    expect((await book(0, 2)).statusCode).toBeLessThan(300);
    const { rows } = await t.db.query(`SELECT every_weeks, to_char(anchor_week, 'YYYY-MM-DD') AS anchor FROM standing_sessions s JOIN clients c ON c.id = s.client_id WHERE c.clockify_project_id = $1 AND s.weekday = 4 AND s.deleted_at IS NULL`, [project('CHOSEN')]);
    expect(rows).toEqual([{ every_weeks: 2, anchor: W1 }]);
    await runJob();
    const thursdays = async () => (await sessionsOf('CHOSEN')).filter((s) => s.start === '08:00').map((s) => s.date);
    expect(await thursdays()).not.toContain(day(1, 4));
    expect(await thursdays()).toEqual(expect.arrayContaining([day(0, 4), day(2, 4)]));
    // Taken away again: the tests after this one look at this client's Tuesdays.
    await t.db.query(`DELETE FROM draft_sessions WHERE standing_session_id IN (SELECT s.id FROM standing_sessions s JOIN clients c ON c.id = s.client_id WHERE c.clockify_project_id = $1)`, [project('CHOSEN')]);
    await t.db.query(`DELETE FROM standing_sessions s USING clients c WHERE c.id = s.client_id AND c.clockify_project_id = $1`, [project('CHOSEN')]);
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE clockify_project_id = $1`, [project('CHOSEN')]);
  });

  it('selected appointments: a new time and therapist on the ticked dates only', async () => {
    const dates = [day(0, 2), day(1, 2), day(2, 2)];
    await post('CHOSEN', await Promise.all(dates.map((d) => spanOf(d, '14:00'))), { standing: { weekdays: [2], startsOn: day(0, 2), endsOn: day(2, 2), skip: [] } });
    const [a, , c] = await sessionsOf('CHOSEN');
    expect(((await send(owner, 'GET', `/api/appointments/${a!.id}/series`)).json() as AppointmentSeries).sessions.map((s) => s.date)).toEqual(dates);
    const res = await send(owner, 'PATCH', `/api/appointments/${a!.id}`, {
      projectId: project('CHOSEN'), taskId: 'tot', ...(await spanOf(day(0, 2), '15:00')), tagIds: [], location: null, room: null, staffId: ben, scope: 'chosen', ids: [a!.id, c!.id],
    });
    expect((res.json() as { series: ScopeResult }).series).toMatchObject({ changed: 2, failed: 0 });
    const { rows } = await t.db.query<{ user_name: string; start: string }>(
      `SELECT user_name, to_char(start_at AT TIME ZONE $2, 'HH24:MI') AS start FROM clockify_time_entries WHERE clockify_project_id = $1 AND deleted_in_source_at IS NULL ORDER BY start_at`,
      [project('CHOSEN'), tz],
    );
    expect(rows).toEqual([{ user_name: 'Ben', start: '15:00' }, { user_name: 'Ann', start: '14:00' }, { user_name: 'Ben', start: '15:00' }]);
    expect(await standingOf('CHOSEN')).toMatchObject([{ start: '14:00', ends_on: day(2, 2) }]);
  });

  it('takes the standing session back when nothing could be booked', async () => {
    fake.down = true;
    const res = await post('DOWN', [await spanOf(W1, '12:00')], { standing: standing({ weekdays: [1] }) });
    fake.down = false;
    expect((res.json() as AppointmentCreateResult).failed).toBe(1);
    expect(await standingOf('DOWN')).toEqual([]);
  });

  it('needs schedule.plan', async () => {
    expect((await post('DOWN', [await spanOf(W1, '12:00')], { standing: standing({ weekdays: [1] }) }, acct)).statusCode).toBe(403);
    expect(await standingOf('DOWN')).toEqual([]);
  });
});
