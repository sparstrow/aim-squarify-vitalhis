import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppointmentCreateResult, AppointmentDetail, AppointmentSeries, AppointmentsResponse, ScopeResult, SeriesPreview } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { nextMonday } from '../src/lib/auto-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/**
 * Weekly series booked with "Repeats weekly": the link, the recurring symbol, and This event /
 * This and following / All events / chosen on edit and delete (docs/recurring-appointments).
 */

const WS = 'ws-series';
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct', role: 'accountant' as const, password: pw };
const THERAPIST = { email: 'staff@example.test', name: 'Therapist', role: 'staff' as const, password: pw };
const KEYS = ['LINK', 'FOLLOW', 'ALL', 'PAST', 'CHOSEN', 'DELF', 'DELA', 'PREVIEW', 'THER', 'SHIFT'];

interface Stored {
  id: string;
  projectId: string;
  taskId: string | null;
  billable: boolean;
  start: string;
  end: string;
  locked: boolean;
}

/** Clockify as far as booking, editing and deleting sessions needs it. */
class FakeClockify {
  entries = new Map<string, Stored>();
  updates: string[] = [];
  deleted: string[] = [];
  seq = 0;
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
  async createEntry(_ws: string, _userId: string, body: EntryUpdate): Promise<ApiEntry> {
    const id = `c${++this.seq}`;
    this.entries.set(id, { id, projectId: body.projectId!, taskId: body.taskId, billable: body.billable, start: body.start, end: body.end, locked: false });
    return this.getEntry(_ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return { id: e.id, description: '', projectId: e.projectId, taskId: e.taskId, billable: e.billable, tagIds: [], isLocked: e.locked, timeInterval: { start: e.start, end: e.end }, customFieldValues: [] };
  }
  async updateEntry(_ws: string, id: string, body: EntryUpdate) {
    this.updates.push(id);
    Object.assign(this.entries.get(id)!, { projectId: body.projectId, taskId: body.taskId, billable: body.billable, start: body.start, end: body.end });
  }
  async deleteEntry(_ws: string, id: string) {
    if (!this.entries.delete(id)) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    this.deleted.push(id);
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

const send = (h: Record<string, string>, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: h, ...(payload !== undefined ? { payload: payload as object } : {}) });
const project = (key: string) => `p${KEYS.indexOf(key) + 1}`;
/** The instant of a clinic-local date and time. */
const at = async (date: string, start: string) => (await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [date, start, tz])).rows[0]!.s;
const iso = (d: Date, minutes = 0) => new Date(d.getTime() + minutes * 60_000).toISOString();

/** Books `weeks` Tuesdays at 10:00 (and Thursdays too with `thursdays`) for a client; returns the session ids, earliest first. */
const book = async (key: string, weeks: number, thursdays = false) => {
  const sessions = [];
  for (let i = 0; i < weeks; i++) {
    for (const day of thursdays ? [1, 3] : [1]) {
      const s = await at(addDaysIso(W1, i * 7 + day), '10:00');
      sessions.push({ start: iso(s), end: iso(s, 60) });
    }
  }
  const res = await send(owner, 'POST', '/api/appointments', { staffId: ann, projectId: project(key), taskId: 'tot', tagIds: [], location: null, room: null, sessions });
  expect(res.statusCode).toBe(200);
  const body = res.json() as AppointmentCreateResult;
  expect(body.created).toBe(sessions.length);
  return body.results.map((r) => r.id!);
};
/** A client's sessions still in Clockify, earliest first: id, Clockify id, local date and start. */
const sessionsOf = async (key: string) =>
  (
    await t.db.query<{ id: string; clockify_id: string; date: string; start: string }>(
      `SELECT id, clockify_id, to_char(start_at AT TIME ZONE $2, 'YYYY-MM-DD') AS date, to_char(start_at AT TIME ZONE $2, 'HH24:MI') AS start
         FROM clockify_time_entries WHERE clockify_project_id = $1 AND deleted_in_source_at IS NULL ORDER BY start_at`,
      [project(key), tz],
    )
  ).rows;
/** PATCH one session to a new local date and start, with a scope. */
const edit = async (key: string, s: { id: string }, date: string, start: string, extra: Record<string, unknown> = {}, h = owner) => {
  const from = await at(date, start);
  return send(h, 'PATCH', `/api/appointments/${s.id}`, { projectId: project(key), taskId: 'tot', start: iso(from), end: iso(from, 60), tagIds: [], location: null, room: null, ...extra });
};
const auditCount = async (action: string) => (await t.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_log WHERE action = $1`, [action])).rows[0]!.n;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, fake as unknown as ClockifyClient);
  tz = t.config.timeZone;
  for (const u of [OWNER, ACCOUNTANT, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, pw);
  acct = await signIn(t, ACCOUNTANT.email, pw);
  W1 = nextMonday(clinicToday(tz));
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  ann = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS])).rows[0]!.id;
  ben = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ben', 'Ben', now()) RETURNING id`, [WS])).rows[0]!.id;
  for (const k of KEYS) await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3)`, [WS, project(k), `Client ${k}`]);
});
afterAll(async () => t?.close());

describe('the link', () => {
  it('links the sessions of one weekly booking, shows the recurring symbol on them, and not on a single booking', async () => {
    const ids = await book('LINK', 3);
    const single = await at(addDaysIso(W1, 4), '15:00');
    const one = (await send(owner, 'POST', '/api/appointments', { staffId: ann, projectId: project('LINK'), taskId: 'tot', tagIds: [], location: null, room: null, sessions: [{ start: iso(single), end: iso(single, 60) }] })).json() as AppointmentCreateResult;

    const { rows } = await t.db.query<{ n: number; series: number }>(`SELECT count(*)::int AS n, count(DISTINCT series_id)::int AS series FROM booked_series_entries`);
    expect(rows[0]).toEqual({ n: 3, series: 1 });

    const list = (await send(owner, 'POST', '/api/appointments/query', { from: iso(await at(W1, '00:00')), to: iso(await at(addDaysIso(W1, 30), '00:00')), search: 'Client LINK' })).json() as AppointmentsResponse;
    const byId = new Map(list.appointments.map((a) => [a.id, a.recurring]));
    expect(ids.map((id) => byId.get(id))).toEqual(['booked', 'booked', 'booked']);
    expect(byId.get(one.results[0]!.id!)).toBeUndefined();

    expect(((await send(owner, 'GET', `/api/appointments/${ids[1]}`)).json() as AppointmentDetail).recurring).toBe('booked');
    expect(((await send(owner, 'GET', `/api/appointments/${one.results[0]!.id}`)).json() as AppointmentDetail).recurring).toBeUndefined();
  });

  it('lists the series for someone who can edit sessions, without schedule.plan; a therapist gets none', async () => {
    const [a, b, c] = (await sessionsOf('LINK')).filter((x) => x.start === '10:00');
    const res = await send(acct, 'GET', `/api/appointments/${b!.id}/series`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as AppointmentSeries;
    expect(body).toMatchObject({ kind: 'booked', standingSessionId: null, noticeHours: 24, fromDate: b!.date });
    expect(body.sessions.map((s) => s.id)).toEqual([a!.id, b!.id, c!.id]);
    expect(body.sessions.map((s) => !!s.isThis)).toEqual([false, true, false]);
    expect(body.sessions[0]).toMatchObject({ start: '10:00', minutes: 60, staffName: 'Ann', standingSessionId: null });

    const therapist = await signIn(t, THERAPIST.email, pw);
    expect((await send(therapist, 'GET', `/api/appointments/${b!.id}/series`)).statusCode).toBe(403);
  });
});

describe('this event', () => {
  it('changes only that session', async () => {
    const [a, b] = (await sessionsOf('LINK')).filter((x) => x.start === '10:00');
    fake.updates = [];
    expect((await edit('LINK', a!, a!.date, '11:00', { scope: 'one' }, acct)).statusCode).toBe(200);
    expect(fake.updates).toEqual([a!.clockify_id]);
    const now = new Map((await sessionsOf('LINK')).map((s) => [s.id, s.start]));
    expect([now.get(a!.id), now.get(b!.id)]).toEqual(['11:00', '10:00']);
  });
});

describe('this and following', () => {
  it('changes this one and the later ones, never the earlier one', async () => {
    await book('FOLLOW', 4);
    const [a, b] = await sessionsOf('FOLLOW');
    const before = await auditCount('appointments.series_updated');
    const res = await edit('FOLLOW', b!, b!.date, '13:30', { scope: 'following' }, acct);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { series: ScopeResult }).series).toEqual({ changed: 3, unchanged: 0, failed: 0, errors: [] });
    expect((await sessionsOf('FOLLOW')).map((s) => s.start)).toEqual([a!.start, '13:30', '13:30', '13:30']);
    expect(await auditCount('appointments.series_updated')).toBe(before + 1);
    // Ids and counts only.
    const { rows } = await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = 'appointments.series_updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]!.metadata).toMatchObject({ scope: 'following', kind: 'booked', requested: 3, changed: 3, fields: ['start'] });
  });

  it('moves each by the same days in its own week when the series has more than one weekday', async () => {
    await book('SHIFT', 2, true); // Tuesdays and Thursdays
    const [a] = await sessionsOf('SHIFT');
    expect((await edit('SHIFT', a!, addDaysIso(a!.date, 1), '10:00', { scope: 'following' })).statusCode).toBe(200);
    // Tue→Wed and Thu→Fri, each week.
    expect((await sessionsOf('SHIFT')).map((s) => s.date)).toEqual([2, 4, 9, 11].map((d) => addDaysIso(W1, d)));
  });
});

describe('all events', () => {
  it('changes every session that has not started yet, earlier ones included', async () => {
    await book('ALL', 3);
    const [, , c] = await sessionsOf('ALL');
    const res = await edit('ALL', c!, c!.date, '08:00', { scope: 'all' });
    expect((res.json() as { series: ScopeResult }).series.changed).toBe(3);
    expect((await sessionsOf('ALL')).map((s) => s.start)).toEqual(['08:00', '08:00', '08:00']);
  });

  it('never changes a session that has already started', async () => {
    await book('PAST', 3);
    const [a, b] = await sessionsOf('PAST');
    // The first one happened last week.
    await t.db.query(`UPDATE clockify_time_entries SET start_at = start_at - interval '21 days', end_at = end_at - interval '21 days' WHERE id = $1`, [a!.id]);
    fake.updates = [];
    const res = await edit('PAST', b!, b!.date, '09:00', { scope: 'all' });
    expect((res.json() as { series: ScopeResult }).series.changed).toBe(2);
    expect(fake.updates).not.toContain(a!.clockify_id);
    expect(((await send(owner, 'GET', `/api/appointments/${b!.id}/series`)).json() as AppointmentSeries).sessions.map((s) => s.id)).not.toContain(a!.id);
  });
});

describe('chosen', () => {
  it('changes only the ticked ones, and refuses a session that is not in the series', async () => {
    await book('CHOSEN', 3);
    const [a, b, c] = await sessionsOf('CHOSEN');
    const res = await edit('CHOSEN', a!, a!.date, '12:00', { scope: 'chosen', ids: [a!.id, c!.id] });
    expect((res.json() as { series: ScopeResult }).series.changed).toBe(2);
    expect((await sessionsOf('CHOSEN')).map((s) => s.start)).toEqual(['12:00', b!.start, '12:00']);
    const [other] = await sessionsOf('ALL');
    expect((await edit('CHOSEN', a!, a!.date, '12:30', { scope: 'chosen', ids: [other!.id] })).statusCode).toBe(400);
  });

  it('a scope on a session that is not part of a series is refused', async () => {
    const single = (await sessionsOf('LINK')).find((x) => x.start === '15:00')!;
    const res = await edit('LINK', single, single.date, '16:00', { scope: 'following' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('not_standing');
  });
});

describe('preview', () => {
  it('lists what a change reaches and calls out the risky ones: locked, inside the notice hours, clinic closed', async () => {
    await book('PREVIEW', 3);
    const [a, b, c] = await sessionsOf('PREVIEW');
    fake.entries.get(c!.clockify_id)!.locked = true;
    await t.db.query(`UPDATE clockify_time_entries SET raw = raw || '{"isLocked": true}' WHERE id = $1`, [c!.id]);
    // A session starting in 2 hours: inside the 24 notice hours.
    await t.db.query(`UPDATE clockify_time_entries SET start_at = now() + interval '2 hours', end_at = now() + interval '3 hours' WHERE id = $1`, [a!.id]);
    // The clinic is closed on the Wednesday after b.
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [addDaysIso(b!.date, 1)]);

    const moved = await at(addDaysIso(b!.date, 1), '10:00');
    const res = await send(acct, 'POST', `/api/appointments/${b!.id}/series-preview`, { mode: 'update', scope: 'all', start: iso(moved), end: iso(moved, 60) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as SeriesPreview;
    expect(body.sessions.map((s) => s.id)).toEqual([a!.id, b!.id, c!.id]);
    expect(body.sessions.map((s) => s.risks)).toEqual([['late'], ['clinic_closed'], ['locked']]);
    expect(body.sessions[1]).toMatchObject({ isThis: true, newDate: addDaysIso(b!.date, 1), newStart: '10:00' });

    const del = (await send(owner, 'POST', `/api/appointments/${b!.id}/series-preview`, { mode: 'delete', scope: 'following' })).json() as SeriesPreview;
    expect(del.sessions.map((s) => [s.id, s.risks])).toEqual([
      [b!.id, []],
      [c!.id, ['locked']],
    ]);
    expect(await auditCount('appointment.series_previewed')).toBe(2);
    // Nothing was changed.
    expect((await sessionsOf('PREVIEW')).map((s) => s.id)).toEqual([a!.id, b!.id, c!.id]);
  });

  it('the save checks again: a locked session is refused and the others still change', async () => {
    const [, b, c] = await sessionsOf('PREVIEW');
    const res = await edit('PREVIEW', b!, b!.date, '14:00', { scope: 'following' });
    expect((res.json() as { series: ScopeResult }).series).toEqual({ changed: 1, unchanged: 0, failed: 1, errors: [{ code: 'locked', count: 1 }] });
    expect(fake.entries.get(c!.clockify_id)!.start).not.toContain('T14');
  });
});

describe('delete', () => {
  it('this and following deletes this one and the later ones', async () => {
    await book('DELF', 3);
    const [a, b] = await sessionsOf('DELF');
    const res = await send(owner, 'DELETE', `/api/appointments/${b!.id}`, { scope: 'following' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ changed: 2, unchanged: 0, failed: 0, errors: [] });
    expect((await sessionsOf('DELF')).map((s) => s.id)).toEqual([a!.id]);
  });

  it('all events deletes every one that has not started', async () => {
    await book('DELA', 3);
    const [, , c] = await sessionsOf('DELA');
    expect((await send(owner, 'DELETE', `/api/appointments/${c!.id}`, { scope: 'all' })).json()).toMatchObject({ changed: 3, failed: 0 });
    expect(await sessionsOf('DELA')).toEqual([]);
  });
});

describe('changing the therapist', () => {
  it('the session re-created for the new therapist stays in the series', async () => {
    await book('THER', 2);
    const [a, b] = await sessionsOf('THER');
    const res = await edit('THER', a!, a!.date, '10:00', { staffId: ben }, owner);
    expect(res.statusCode).toBe(200);
    const fresh = res.json() as AppointmentDetail;
    expect(fresh.recurring).toBe('booked');
    const series = (await send(owner, 'GET', `/api/appointments/${b!.id}/series`)).json() as AppointmentSeries;
    expect(series.sessions.map((s) => s.staffName)).toEqual(['Ben', 'Ann']);
  });
});
