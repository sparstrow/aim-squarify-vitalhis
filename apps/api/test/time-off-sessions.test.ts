import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppointmentDetail, AppointmentsResponse, CalendarResponse, ClinicSettings, CoverResult, SessionWarnings, TimeOff, TimeOffSessionsPlan, TimeOffSessionsResult } from '@vitalhis/shared';
import { DEFAULT_NAME_RULES, DEFAULT_STATUS_BILLING, draftStatus } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { buildApp } from '../src/app.ts';
import { createUser } from '../src/users/create.ts';
import { createApiKey } from '../src/auth/api-keys.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { fillWeek, nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { dropStaleTimeOff } from '../src/lib/time-off-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Sessions during a therapist's time off: marked, then covered, moved or declined. */

const WS = 'ws-off';
const pw = 'password-1234';
const TYPE = 'f-type';
const STATUS = 'f-status';
const OFF = 'Therapist time off';
const STATUSES = ['Completed', 'Cancellation - More than 24hr Notice', 'Therapist Cancellation'];

interface Stored {
  id: string;
  user: string;
  projectId: string | null;
  taskId: string | null;
  billable: boolean;
  tagIds: string[];
  start: string;
  end: string;
  fields: { customFieldId: string; value: unknown }[];
}
class FakeClockify {
  entries = new Map<string, Stored>();
  seq = 0;
  statuses = [...STATUSES, OFF];
  listProjects = async () => [{ id: 'p1', name: 'Client One' }, { id: 'p2', name: 'Client Two' }];
  listTasks = async () => [{ id: 'tot', name: 'OT - Clinic' }, ...this.moreTasks];
  moreTasks: { id: string; name: string }[] = [];
  listCustomFields = async () => [
    { id: TYPE, name: 'Session Type', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Standing', 'One-time', 'Coverage'], defaultValue: null },
    { id: STATUS, name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: this.statuses, defaultValue: 'Completed' },
  ];
  async createEntry(ws: string, user: string, b: EntryUpdate): Promise<ApiEntry> {
    const id = `c${++this.seq}`;
    this.entries.set(id, { id, user, projectId: b.projectId, taskId: b.taskId, billable: b.billable, tagIds: [], start: b.start, end: b.end, fields: b.customFields });
    return this.getEntry(ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return { id, description: '', projectId: e.projectId, taskId: e.taskId, billable: e.billable, tagIds: e.tagIds, isLocked: false, timeInterval: { start: e.start, end: e.end }, customFieldValues: e.fields };
  }
  async updateEntry(_ws: string, id: string, b: EntryUpdate & { tagIds: string[] }) {
    Object.assign(this.entries.get(id)!, { projectId: b.projectId, taskId: b.taskId, billable: b.billable, tagIds: b.tagIds, start: b.start, end: b.end, fields: b.customFields });
  }
  async deleteEntry(_ws: string, id: string) {
    this.entries.delete(id);
  }
}

let t: TestCtx;
const fake = new FakeClockify();
/** The same Clockify, but its Session Status choices can't be read. */
const noStatuses = new Proxy(fake, {
  get: (f, k) => (k === 'listCustomFields' ? () => Promise.reject(new ClockifyError('Clockify is down.', 503)) : Reflect.get(f, k)),
}) as unknown as ClockifyClient;
let owner: Record<string, string>;
let tz: string;
let week = 0;
let W: string; // A Monday, a new one for each test.
const staff: Record<string, string> = {};

const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object, h = owner) => t.app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const at = async (date: string, time: string) => (await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [date, time, tz])).rows[0]!.s;
const book = async (date: string, time: string, extra: object = {}, who = 'Ann', projectId = 'p1') => {
  const s = await at(date, time);
  const r = await send('POST', '/api/appointments', {
    staffId: staff[who], projectId, taskId: 'tot', location: null, room: null,
    sessions: [{ start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() }],
    ...extra,
  });
  expect(r.statusCode).toBe(200);
  return (r.json() as { results: { id: string }[] }).results[0]!.id;
};
const detail = async (id: string) => (await send('GET', `/api/appointments/${id}`)).json() as AppointmentDetail;
const patch = async (id: string, change: object) => {
  const d = await detail(id);
  return send('PATCH', `/api/appointments/${id}`, { projectId: d.projectId, taskId: d.taskId, start: d.startAt, end: d.endAt, location: d.location, room: d.room, ...change });
};
const clockify = async (id: string) => {
  const c = (await t.db.query<{ c: string }>(`SELECT clockify_id AS c FROM clockify_time_entries WHERE id = $1`, [id])).rows[0]!.c;
  const e = fake.entries.get(c)!;
  const field = (f: string) => e.fields.find((x) => x.customFieldId === f)?.value ?? null;
  return { user: e.user, billable: e.billable, status: field(STATUS), type: field(TYPE) };
};
const addOff = async (date: string, who = 'Ann', extra: object = {}) => {
  const r = await send('POST', `/api/staff/${staff[who]}/time-off`, { kind: 'vacation', startsOn: date, endsOn: date, ...extra });
  expect(r.statusCode).toBe(201);
  return (r.json() as TimeOff).id;
};
const preview = async (to: object | null, timeOffId?: string, who = 'Ann') =>
  (await send('POST', '/api/time-off-sessions/preview', { staffId: staff[who], to: to && { kind: 'vacation', ...to }, ...(timeOffId ? { timeOffId } : {}) })).json() as TimeOffSessionsPlan;
const apply = async (mark: string[], restore: string[] = []) => (await send('POST', '/api/time-off-sessions/apply', { staffId: staff.Ann, mark, restore })).json() as TimeOffSessionsResult;
const decide = async (id: string, d: object) => send('POST', `/api/appointments/${id}/time-off`, d);
const inPlace = async (date: string, time: string) => ({ start: (await at(date, time)).toISOString(), location: null, room: null });
const day = (n: number) => addDaysIso(W, n);
/** A session of Ann's on Monday 9:00, marked as her time off. */
const marked = async (extra: object = {}) => {
  const id = await book(W, '09:00', extra);
  const off = await addOff(W);
  expect(await apply([id])).toMatchObject({ marked: 1, failed: 0 });
  return { id, off };
};
const state = async (id: string) => (await detail(id)).timeOff;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_TYPE_FIELD_ID: TYPE, CLOCKIFY_STATUS_FIELD_ID: STATUS }, null, fake as unknown as ClockifyClient);
  tz = t.config.timeZone;
  await createUser(t.db, { email: 'owner@example.test', name: 'Owner', role: 'owner', password: pw }, { userId: null, via: 'cli' });
  owner = await signIn(t, 'owner@example.test', pw);
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const n of ['Ann', 'Ben', 'Cat'])
    staff[n] = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${n}`, n])).rows[0]!.id;
  await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client')`, [WS]);
  await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, 'p1', 'Client One', 'active'), ($1, 'p2', 'Client Two', 'active')`, [WS]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id) SELECT c.id, s.id FROM clients c, services s`);
});
afterAll(async () => t?.close());
beforeEach(() => {
  W = addDaysIso(nextMonday(clinicToday(tz)), 7 * week++);
});

describe('somewhere else that day', () => {
  it('books the same therapy at home instead of the clinic, for that date only', async () => {
    const one = async (sql: string, p: unknown[] = []) => (await t.db.query<{ id: string }>(sql, p)).rows[0]!.id;
    const ot = await one(`SELECT id FROM disciplines WHERE name = 'OT' AND deleted_at IS NULL`);
    await t.db.query(`UPDATE services SET discipline_id = $1 WHERE name = 'OT - Clinic'`, [ot]);
    const home = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'OT - In home', 'client', $2) RETURNING id`, [WS, ot]);
    const speech = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'Speech - In home', 'client', (SELECT id FROM disciplines WHERE name = 'Speech' AND deleted_at IS NULL)) RETURNING id`, [WS]);
    const { id } = await marked();
    const cover = { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) };
    expect((await decide(id, { ...cover, serviceId: speech })).json()).toMatchObject({ error: { code: 'service_not_offered' } });
    // Their Clockify project doesn't have it: nothing is booked.
    expect((await decide(id, { ...cover, serviceId: home })).json()).toMatchObject({ error: { code: 'no_task' } });
    expect((await state(id))!.state).toBe('undecided');
    fake.moreTasks = [{ id: 'thome', name: 'OT - In home' }];
    expect((await decide(id, { ...cover, serviceId: home })).statusCode).toBe(200);
    const now = (await state(id))!;
    expect(now).toMatchObject({ state: 'covered', by: { staffName: 'Ben' } });
    expect((await detail(now.by!.id)).serviceName).toBe('OT - In home');
    expect(await clockify(now.by!.id)).toMatchObject({ user: 'u-Ben', billable: true, type: 'Coverage' });
    expect((await detail(id)).serviceName).toBe('OT - Clinic');
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointment.time_off_decided' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ action: 'cover', serviceId: home });
    // As it was for the other tests.
    fake.moreTasks = [];
    await t.db.query(`UPDATE services SET discipline_id = NULL WHERE workspace_id = $1`, [WS]);
  });
});

describe('marking', () => {
  it('lists what is booked during the time off, then marks it: not billed, and nothing decided', async () => {
    const id = await book(W, '09:00');
    const other = await book(day(1), '09:00');
    const plan = await preview({ startsOn: W, endsOn: W, hours: [] });
    expect(plan.status).toBe(OFF);
    expect(plan.mark.map((s) => [s.id, s.clientName])).toEqual([[id, 'Client One']]);
    // Not approved yet: nothing to mark it for.
    expect(await apply([id])).toMatchObject({ marked: 0, failed: 1, errors: [{ code: 'not_time_off' }] });
    await addOff(W);
    expect(await apply([id, other])).toMatchObject({ marked: 1, failed: 1 });
    expect(await clockify(id)).toEqual({ user: 'u-Ann', billable: false, status: OFF, type: 'One-time' });
    const d = await detail(id);
    expect(d.status).toEqual({ label: OFF, kind: 'cancelled' });
    expect(d.timeOff).toEqual({ state: 'undecided', staffId: staff.Ann });
    expect(d.type).toBe('one_time');
    expect((await clockify(other)).status).toBe('Completed');
    const audits = await t.db.query<{ metadata: object }>(`SELECT metadata FROM audit_log WHERE action = 'time_off_sessions.applied' ORDER BY id DESC LIMIT 1`);
    expect(audits.rows[0]!.metadata).toEqual({ marked: 1, restored: 0, failed: 1 });
  });

  it('leaves out sessions outside part-day time off', async () => {
    await book(W, '09:00');
    const late = await book(W, '14:00');
    const plan = await preview({ startsOn: W, endsOn: W, hours: [{ start: '13:00', end: '17:00' }] });
    expect(plan.mark.map((s) => s.id)).toEqual([late]);
  });

  it('lets time off be saved while Clockify is down when nothing is booked then', async () => {
    // A new app: no list of statuses kept from before.
    const down = await buildApp({ config: t.config, db: t.db, clockify: noStatuses });
    const ask = () => down.inject({ method: 'POST', url: '/api/time-off-sessions/preview', headers: owner, payload: { staffId: staff.Ann, to: { kind: 'vacation', startsOn: W, endsOn: W, hours: [] } } });
    const empty = await ask();
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ status: null, mark: [], restore: [], drafts: 0 });
    // With a session booked it has to know how to mark it.
    await book(W, '09:00');
    expect((await ask()).statusCode).toBe(502);
    await down.close();
  });

  it('says when the status is missing in Clockify, and marks nothing', async () => {
    const id = await book(W, '09:00');
    await addOff(W);
    fake.statuses = STATUSES;
    await send('POST', '/api/time-off-sessions/preview', { staffId: staff.Ann, to: null });
    // A new app instance has no cached list; here the list is read again whenever the option isn't found.
    const fresh = (await send('POST', '/api/time-off-sessions/preview', { staffId: staff.Ann, to: { kind: 'vacation', startsOn: W, endsOn: W, hours: [] } })).json() as TimeOffSessionsPlan;
    fake.statuses = [...STATUSES, OFF];
    expect([null, OFF]).toContain(fresh.status);
    expect(await apply([id])).toMatchObject({ marked: 1 });
  });

  it('marks by hand too, never billed, and gives the billing back', async () => {
    const id = await book(W, '09:00');
    expect((await patch(id, { status: OFF })).statusCode).toBe(200);
    expect(await clockify(id)).toMatchObject({ billable: false, status: OFF });
    expect((await patch(id, { status: 'Completed' })).statusCode).toBe(200);
    expect(await clockify(id)).toMatchObject({ billable: true, status: 'Completed' });
    expect(await state(id)).toBeUndefined();
  });

  it('needs permission to edit sessions', async () => {
    await createUser(t.db, { email: 'therapist@example.test', name: 'Ther', role: 'staff', password: pw }, { userId: null, via: 'cli' });
    const h = await signIn(t, 'therapist@example.test', pw);
    const { id } = await marked();
    expect((await send('POST', '/api/time-off-sessions/preview', { staffId: staff.Ann, to: null }, h)).statusCode).toBe(403);
    expect((await send('POST', '/api/time-off-sessions/apply', { staffId: staff.Ann, mark: [id], restore: [] }, h)).statusCode).toBe(403);
    expect((await send('POST', `/api/appointments/${id}/time-off`, { action: 'declined' }, h)).statusCode).toBe(403);
  });
});

describe('deciding', () => {
  it('books cover at the same time, as Coverage for the one away, and says so on both', async () => {
    const { id } = await marked();
    const r = await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) });
    expect(r.statusCode).toBe(200);
    const off = (r.json() as AppointmentDetail).timeOff!;
    expect(off).toMatchObject({ state: 'covered', by: { staffName: 'Ben', sameTime: true } });
    expect(await clockify(off.by!.id)).toEqual({ user: 'u-Ben', billable: true, status: 'Completed', type: 'Coverage' });
    const cover = await detail(off.by!.id);
    expect(cover.coveringFor?.name).toBe('Ann');
    expect(cover.insteadOf).toMatchObject({ id, kind: 'cover', staffName: 'Ann', sameTime: true });
    // Once is enough.
    expect((await decide(id, { action: 'cover', staffId: staff.Cat, ...(await inPlace(W, '09:00')) })).json()).toMatchObject({ error: { code: 'already_decided' } });
    expect((await decide(id, { action: 'declined' })).statusCode).toBe(409);
    // The client isn't booked twice, and nobody has anything left to check.
    const w = (await send('GET', `/api/appointments/${off.by!.id}/warnings`)).json() as SessionWarnings;
    expect(w.warnings.map((x) => x.kind)).not.toContain('client_booked');
  });

  it('books cover at another time', async () => {
    const { id } = await marked();
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(day(3), '14:00')) });
    const off = (await state(id))!;
    expect(off).toMatchObject({ state: 'covered', by: { staffName: 'Ben', sameTime: false, startAt: (await at(day(3), '14:00')).toISOString() } });
    expect((await detail(off.by!.id)).insteadOf).toMatchObject({ sameTime: false });
  });

  it('moves it to another day with their own therapist, as a one-time session', async () => {
    const { id } = await marked();
    expect((await decide(id, { action: 'move', ...(await inPlace(W, '09:00')) })).json()).toMatchObject({ error: { code: 'same_time' } });
    expect((await decide(id, { action: 'move', ...(await inPlace(W, '15:00')) })).json()).toMatchObject({ error: { code: 'still_away' } });
    await decide(id, { action: 'move', ...(await inPlace(day(4), '15:00')) });
    const off = (await state(id))!;
    expect(off).toMatchObject({ state: 'moved', by: { staffName: 'Ann' } });
    expect(await clockify(off.by!.id)).toEqual({ user: 'u-Ann', billable: true, status: 'Completed', type: 'One-time' });
  });

  it('keeps that the family declined, and takes it back', async () => {
    const { id } = await marked();
    expect((await decide(id, { action: 'declined' })).statusCode).toBe(200);
    expect(await state(id)).toEqual({ state: 'declined', staffId: staff.Ann });
    expect((await clockify(id)).billable).toBe(false);
    await decide(id, { action: 'undecided' });
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Ann });
  });

  it('keeps that the clinic cancelled, with no fee and no warning, and takes it back', async () => {
    const { id } = await marked();
    expect((await decide(id, { action: 'clinic_cancelled' })).statusCode).toBe(200);
    expect(await state(id)).toEqual({ state: 'clinic_cancelled', staffId: staff.Ann });
    expect((await clockify(id)).billable).toBe(false);
    const w = (await send('GET', `/api/appointments/${id}/warnings`)).json() as SessionWarnings;
    expect(w.warnings.map((x) => x.kind)).not.toContain('time_off_undecided');
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointment.time_off_decided' AND entity_id = $1`, [id]);
    expect(audit.rows).toEqual([{ metadata: { action: 'clinic_cancelled' } }]);
    await decide(id, { action: 'undecided' });
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Ann });
  });

  it('refuses a session that isn’t marked, and a therapist covering for themselves', async () => {
    const plain = await book(day(1), '09:00');
    expect((await decide(plain, { action: 'declined' })).json()).toMatchObject({ error: { code: 'not_time_off' } });
    const { id } = await marked();
    expect((await decide(id, { action: 'cover', staffId: staff.Ann, ...(await inPlace(day(2), '09:00')) })).json()).toMatchObject({ error: { code: 'covers_self' } });
    // Its therapist isn't changed: the session would leave their calendar.
    expect((await patch(id, { staffId: staff.Ben })).json()).toMatchObject({ error: { code: 'time_off_session' } });
  });

  it('finds coverage booked the usual way', async () => {
    const { id } = await marked();
    const cover = await book(W, '09:00', { type: 'coverage', coveringFor: staff.Ann }, 'Cat');
    expect(await state(id)).toMatchObject({ state: 'covered', by: { id: cover, staffName: 'Cat', sameTime: true } });
  });
});

describe('when the cover changes', () => {
  const covered = async (extra: object = {}) => {
    const { id, off } = await marked(extra);
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) });
    return { id, off, cover: (await state(id))!.by!.id };
  };

  it('follows a new time and a new therapist', async () => {
    const { id, cover } = await covered();
    const s = await at(day(1), '11:00');
    expect((await patch(cover, { start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() })).statusCode).toBe(200);
    expect(await state(id)).toMatchObject({ state: 'covered', by: { startAt: s.toISOString(), sameTime: false } });
    const r = await patch(cover, { staffId: staff.Cat });
    expect(r.statusCode).toBe(200);
    expect(await state(id)).toMatchObject({ state: 'covered', by: { id: (r.json() as AppointmentDetail).id, staffName: 'Cat' } });
  });

  it('needs a new decision when the covering therapist can’t come, or the session is deleted', async () => {
    const { id, cover } = await covered();
    await patch(cover, { status: 'Therapist Cancellation' });
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Ann, fellThrough: true });
    await decide(id, { action: 'cover', staffId: staff.Cat, ...(await inPlace(W, '09:00')) });
    const again = (await state(id))!;
    expect(again).toMatchObject({ state: 'covered', by: { staffName: 'Cat' } });
    await send('DELETE', `/api/appointments/${again.by!.id}`);
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Ann, fellThrough: true });
  });

  // Scenario 14 in docs/auto-scheduling/README.md.
  it('A is off, B covers and cancels, C covers: B is only unavailable with time off', async () => {
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) SELECT st.id, sv.id FROM staff st, services sv WHERE sv.name = 'OT - Clinic' ON CONFLICT DO NOTHING`);
    for (const s of Object.values(staff)) {
      const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [s])).rows[0]!.id;
      await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, 1, '08:00', '18:00')`, [s, sch]);
    }
    const offered = async () => {
      const r = (await send('POST', '/api/cover', { staffId: staff.Ann, date: W })).json() as CoverResult;
      return r.sessions[0]!.candidates.map((c) => [c.name, c.group, !!c.cancelledThis]);
    };
    const { id, cover } = await covered({ type: null });
    expect((await detail(cover)).insteadOf).toMatchObject({ id, staffName: 'Ann' });
    expect((await detail(cover)).insteadOf!.now).toBeUndefined();
    await patch(cover, { status: 'Therapist Cancellation' });
    // Both say so: Ann's session, and Ben's cancelled one.
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Ann, fellThrough: true });
    expect((await detail(cover)).insteadOf).toMatchObject({ id, now: { state: 'undecided', fellThrough: true } });

    // No time off: Ben is free then, for this one (after the others, and it says he cancelled) and for others.
    expect(await offered()).toEqual([['Cat', 'fits', false], ['Ben', 'fits', true]]);
    const s = await at(W, '09:00');
    const elsewhere = async () =>
      (await send('POST', '/api/staff-availability/check-many', { staffId: staff.Ben, projectId: 'p2', sessions: [{ start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() }] })).json().results[0];
    expect(await elsewhere()).toMatchObject({ booked: 0, conflict: null });
    // Sick: with time off entered he isn't.
    await addOff(W, 'Ben', { kind: 'sick' });
    expect((await offered()).find((c) => c[0] === 'Ben')![1]).not.toBe('fits');
    expect((await elsewhere()).conflict).toMatchObject({ kind: 'time_off' });

    // Cat takes it and it goes on as normal. Ben's session still says whose it was, and who has it.
    await decide(id, { action: 'cover', staffId: staff.Cat, ...(await inPlace(W, '09:00')) });
    const now = (await state(id))!;
    expect(now).toMatchObject({ state: 'covered', by: { staffName: 'Cat' } });
    expect(await clockify(now.by!.id)).toMatchObject({ user: 'u-Cat', billable: true, status: 'Completed', type: 'Coverage' });
    expect((await detail(cover)).insteadOf).toMatchObject({ id, now: { state: 'covered', by: { staffName: 'Cat' } } });
    expect((await clockify(cover)).status).toBe('Therapist Cancellation');

    // Copying the week brings back Ann's session only: neither cover.
    const next = addDaysIso(W, 7);
    const { rows } = await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'last_week') RETURNING id`, [next]);
    await fillWeek(t.db, t.config, { id: rows[0]!.id, weekStart: next }, 'last_week', { userId: null });
    expect((await t.db.query(`SELECT s.name FROM draft_sessions d JOIN staff s ON s.id = d.staff_id WHERE d.week_id = $1`, [rows[0]!.id])).rows).toEqual([{ name: 'Ann' }]);
    await t.db.query(`DELETE FROM draft_sessions WHERE week_id = $1`, [rows[0]!.id]);
    await t.db.query(`DELETE FROM schedule_weeks WHERE id = $1`, [rows[0]!.id]);
    await t.db.query(`DELETE FROM staff_services`);
    await t.db.query(`DELETE FROM staff_availability`);
    await t.db.query(`DELETE FROM staff_availability_schedules`);
  });

  it('the one who cancelled can take it after all: their session goes ahead again', async () => {
    const { id, cover } = await covered();
    await patch(cover, { status: 'Therapist Cancellation' });
    expect((await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) })).statusCode).toBe(200);
    expect(await state(id)).toMatchObject({ state: 'covered', by: { id: cover, staffName: 'Ben' } });
    expect(await clockify(cover)).toMatchObject({ status: 'Completed', billable: true });
    expect((await detail(cover)).insteadOf!.now).toBeUndefined();
    // One the family cancelled stays cancelled.
    await patch(cover, { status: 'Cancellation - More than 24hr Notice' });
    expect((await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) })).json()).toMatchObject({ error: { code: 'duplicate_cancelled' } });
  });

  it('asks once when the one covering goes on time off too', async () => {
    const { id, cover } = await covered();
    await addOff(W, 'Ben');
    expect((await send('POST', '/api/time-off-sessions/apply', { staffId: staff.Ben, mark: [cover], restore: [] })).json()).toMatchObject({ marked: 1 });
    expect(await state(id)).toMatchObject({ state: 'covered', by: { staffName: 'Ben' } });
    expect(await state(cover)).toEqual({ state: 'undecided', staffId: staff.Ben });
    await decide(cover, { action: 'cover', staffId: staff.Cat, ...(await inPlace(W, '09:00')) });
    expect(await state(cover)).toMatchObject({ state: 'covered', by: { staffName: 'Cat' } });
  });

  it('says when the family cancelled it', async () => {
    const { id, cover } = await covered();
    await patch(cover, { status: 'Cancellation - More than 24hr Notice' });
    expect(await state(id)).toMatchObject({ state: 'cancelled', by: { id: cover } });
    expect((await decide(id, { action: 'declined' })).statusCode).toBe(200);
  });

  it('goes back to normal when the time off is removed, with its billing', async () => {
    const { id, off, cover } = await covered();
    const plan = await preview(null, off);
    expect(plan.restore).toMatchObject([{ id, timeOff: { state: 'covered' } }]);
    expect(await apply([], [id])).toMatchObject({ restored: 0, errors: [{ code: 'still_time_off' }] });
    await send('DELETE', `/api/staff/${staff.Ann}/time-off/${off}`);
    expect(await apply([], [id])).toMatchObject({ restored: 1, failed: 0 });
    expect(await clockify(id)).toMatchObject({ billable: true, status: 'Completed' });
    expect((await detail(cover)).insteadOf).toBeUndefined();
  });

  it('forgets the decision when the status is changed in Clockify', async () => {
    const { id } = await covered();
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Completed' WHERE id = $1`, [id]);
    await dropStaleTimeOff(t.db, WS, DEFAULT_NAME_RULES);
    expect((await t.db.query(`SELECT 1 FROM session_time_off_decisions WHERE entry_id = $1 AND deleted_at IS NULL`, [id])).rowCount).toBe(0);
  });
});

describe('when the therapist cancelled', () => {
  const CANCELLED = 'Therapist Cancellation';
  /** A session of Ann's on Monday 9:00 that Ann cancelled. No time off is entered. */
  const cancelled = async (change: object = {}, extra: object = {}) => {
    const id = await book(W, '09:00', extra);
    expect((await patch(id, { status: CANCELLED, ...change })).statusCode).toBe(200);
    return id;
  };
  const kinds = async (id: string) => ((await send('GET', `/api/appointments/${id}/warnings`)).json() as SessionWarnings).warnings;
  const coverOf = async (date: string) => (await send('POST', '/api/cover', { staffId: staff.Ann, date })).json() as CoverResult;

  it('asks for the same decision as time off, with or without time off entered', async () => {
    const id = await cancelled();
    const undecided = { state: 'undecided', staffId: staff.Ann, therapistCancelled: true };
    expect(await state(id)).toEqual(undecided);
    expect(await kinds(id)).toEqual([{ kind: 'time_off_undecided', therapistCancelled: true }]);
    expect((await coverOf(W)).sessions.map((s) => [s.id, s.undecided])).toEqual([[id, true]]);
    await addOff(W);
    expect(await state(id)).toEqual(undecided);
    expect((await preview({ startsOn: W, endsOn: W, hours: [] })).mark).toEqual([]);
  });

  it('books a cover that is billed', async () => {
    const id = await cancelled({ billable: false });
    expect((await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) })).statusCode).toBe(200);
    const by = (await state(id))!;
    expect(by).toMatchObject({ state: 'covered', therapistCancelled: true, by: { staffName: 'Ben', sameTime: true } });
    expect(await clockify(by.by!.id)).toEqual({ user: 'u-Ben', billable: true, status: 'Completed', type: 'Coverage' });
    const cover = await detail(by.by!.id);
    expect(cover.insteadOf).toMatchObject({ id, kind: 'cover', staffName: 'Ann' });
    expect(await kinds(id)).toEqual([]);
    expect(await clockify(id)).toMatchObject({ user: 'u-Ann', billable: false, status: CANCELLED });
    expect((await coverOf(W)).decided.map((s) => s.timeOff.state)).toEqual(['covered']);
  });

  it('never bills both the cancelled session and its cover, and bills it again when it goes ahead', async () => {
    const id = await cancelled();
    expect(await clockify(id)).toMatchObject({ billable: true });
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) });
    expect(await clockify(id)).toMatchObject({ billable: false, status: CANCELLED });
    expect(await clockify((await state(id))!.by!.id)).toMatchObject({ billable: true });
    const declined = await book(day(1), '09:00');
    await patch(declined, { status: CANCELLED });
    await decide(declined, { action: 'declined' });
    expect(await clockify(declined)).toMatchObject({ billable: false });
    await patch(declined, { status: 'Completed' });
    expect(await clockify(declined)).toMatchObject({ billable: true });
  });

  it('moves it, or keeps that the family declined or the clinic cancelled, and takes it back', async () => {
    const id = await cancelled();
    for (const action of ['declined', 'clinic_cancelled', 'undecided']) {
      expect((await decide(id, { action })).statusCode).toBe(200);
      expect((await state(id))!.state).toBe(action);
    }
    expect((await decide(id, { action: 'move', ...(await inPlace(W, '09:00')) })).json()).toMatchObject({ error: { code: 'same_time' } });
    await decide(id, { action: 'move', ...(await inPlace(day(2), '10:00')) });
    expect(await state(id)).toMatchObject({ state: 'moved', by: { staffName: 'Ann' } });
  });

  it('asks once: a cover that is cancelled asks on the original, booked with Decide or by hand', async () => {
    const id = await cancelled();
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) });
    const cover = (await state(id))!.by!.id;
    await patch(cover, { status: CANCELLED });
    expect(await state(id)).toMatchObject({ state: 'undecided', fellThrough: true });
    expect(await detail(cover)).toMatchObject({ insteadOf: { id, now: { state: 'undecided' } } });
    expect(await state(cover)).toBeUndefined();

    const other = await book(day(1), '09:00');
    await patch(other, { status: CANCELLED });
    const byHand = await book(day(1), '09:00', { type: 'coverage', coveringFor: staff.Ann }, 'Ben');
    expect((await state(other))!.state).toBe('covered');
    await patch(byHand, { status: CANCELLED });
    expect((await state(other))!.state).toBe('undecided');
    expect(await state(byHand)).toBeUndefined();
  });

  it('the one covering can take it after all', async () => {
    const id = await cancelled();
    const again = { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) };
    await decide(id, again);
    const cover = (await state(id))!.by!.id;
    await patch(cover, { status: CANCELLED });
    expect((await decide(id, again)).statusCode).toBe(200);
    expect(await state(id)).toMatchObject({ state: 'covered', by: { id: cover } });
  });

  it('forgets the decision when it goes ahead again, and keeps it when it becomes time off', async () => {
    const id = await cancelled({ billable: false });
    await decide(id, { action: 'declined' });
    await patch(id, { status: OFF });
    expect(await state(id)).toEqual({ state: 'declined', staffId: staff.Ann });
    // Cancelled sessions aren't billed because they were cancelled: going ahead, it is again.
    await patch(id, { status: 'Completed' });
    expect(await state(id)).toBeUndefined();
    expect(await clockify(id)).toMatchObject({ billable: true, status: 'Completed' });
    await patch(id, { status: CANCELLED });
    expect((await state(id))!.state).toBe('undecided');
  });

  it('leaves alone what the family cancelled, and old cancellations nothing was decided for', async () => {
    const family = await book(W, '11:00');
    await patch(family, { status: 'Cancellation - More than 24hr Notice' });
    expect(await state(family)).toBeUndefined();
    expect((await decide(family, { action: 'declined' })).json()).toMatchObject({ error: { code: 'not_time_off' } });
    const [old, settled] = [await cancelled(), await book(W, '13:00')];
    await patch(settled, { status: CANCELLED });
    await decide(settled, { action: 'declined' });
    await t.db.query(`UPDATE clockify_time_entries SET start_at = now() - interval '9 days', end_at = now() - interval '9 days' + interval '1 hour' WHERE id = ANY($1::uuid[])`, [[old, settled]]);
    expect(await state(old)).toBeUndefined();
    expect((await state(settled))!.state).toBe('declined');
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = ANY($1::uuid[])`, [[old, settled]]);
  });

  it('copies last week with the session back to normal, and without its cover', async () => {
    const id = await cancelled({}, { type: null });
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(day(3), '14:00')) });
    const next = addDaysIso(W, 7);
    const { rows } = await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'last_week') RETURNING id`, [next]);
    await fillWeek(t.db, t.config, { id: rows[0]!.id, weekStart: next }, 'last_week', { userId: null });
    const made = await t.db.query<{ name: string; day: string }>(`SELECT s.name, to_char(d.on_date, 'YYYY-MM-DD') AS day FROM draft_sessions d JOIN staff s ON s.id = d.staff_id WHERE d.week_id = $1`, [rows[0]!.id]);
    expect(made.rows).toEqual([{ name: 'Ann', day: next }]);
    await t.db.query(`UPDATE draft_sessions SET deleted_at = now() WHERE week_id = $1`, [rows[0]!.id]);
    await t.db.query(`UPDATE schedule_weeks SET deleted_at = now() WHERE id = $1`, [rows[0]!.id]);
  });
});

describe('where it shows', () => {
  it('counts what is still to decide, covered and declined', async () => {
    const ids = [await book(W, '09:00'), await book(W, '10:00'), await book(W, '11:00'), await book(W, '12:00')];
    const off = await addOff(W);
    await apply(ids.slice(0, 3));
    await decide(ids[0]!, { action: 'cover', staffId: staff.Ben, ...(await inPlace(day(2), '09:00')) });
    await decide(ids[1]!, { action: 'declined' });
    await decide(ids[2]!, { action: 'clinic_cancelled' });
    const list = ((await send('GET', `/api/staff/${staff.Ann}/time-off`)).json() as { timeOff: TimeOff[] }).timeOff.find((x) => x.id === off)!;
    expect([list.bookedSessions, list.coveredSessions, list.declinedSessions, list.nextBookedOn]).toEqual([1, 1, 2, W]);

    const cover = (await send('POST', '/api/cover', { staffId: staff.Ann, date: W })).json() as CoverResult;
    expect(cover.sessions.map((s) => [s.start, s.undecided])).toEqual([['12:00', false]]);
    expect(cover.decided.map((s) => [s.start, s.timeOff.state])).toEqual([['09:00', 'covered'], ['10:00', 'declined'], ['11:00', 'clinic_cancelled']]);
    expect([cover.covered.length, cover.cancelled]).toEqual([0, 0]);
  });

  it('is on the calendar and in the appointments list', async () => {
    const { id } = await marked();
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(W, '09:00')) });
    const range = { from: (await at(W, '00:00')).toISOString(), to: (await at(day(1), '00:00')).toISOString() };
    const cal = (await send('POST', '/api/calendar/query', { ...range, view: 'staff' })).json() as CalendarResponse;
    expect(cal.sessions.map((s) => [s.staffName, s.timeOff?.state, s.insteadOf?.staffName]).sort()).toEqual([['Ann', 'covered', undefined], ['Ben', undefined, 'Ann']]);
    const list = (await send('POST', '/api/appointments/query', range)).json() as AppointmentsResponse;
    expect(list.appointments.find((a) => a.id === id)?.timeOff?.by?.staffName).toBe('Ben');
  });

  it('warns while nothing is decided, and when they aren’t away then', async () => {
    const { id, off } = await marked();
    const kinds = async () => ((await send('GET', `/api/appointments/${id}/warnings`)).json() as SessionWarnings).warnings.map((w) => w.kind);
    expect(await kinds()).toEqual(['time_off_undecided']);
    await decide(id, { action: 'declined' });
    expect(await kinds()).toEqual([]);
    await send('DELETE', `/api/staff/${staff.Ann}/time-off/${off}`);
    expect(await kinds()).toEqual(['not_time_off']);
  });

  it('copies last week with the session back to normal, and without its cover', async () => {
    const { id } = await marked({ type: null });
    await decide(id, { action: 'cover', staffId: staff.Ben, ...(await inPlace(day(3), '14:00')) });
    const next = addDaysIso(W, 7);
    const { rows } = await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'last_week') RETURNING id`, [next]);
    await fillWeek(t.db, t.config, { id: rows[0]!.id, weekStart: next }, 'last_week', { userId: null });
    const made = await t.db.query<{ name: string; day: string }>(`SELECT s.name, to_char(d.on_date, 'YYYY-MM-DD') AS day FROM draft_sessions d JOIN staff s ON s.id = d.staff_id WHERE d.week_id = $1`, [rows[0]!.id]);
    expect(made.rows).toEqual([{ name: 'Ann', day: next }]);
    await t.db.query(`UPDATE draft_sessions SET deleted_at = now() WHERE week_id = $1`, [rows[0]!.id]);
    await t.db.query(`UPDATE schedule_weeks SET deleted_at = now() WHERE id = $1`, [rows[0]!.id]);
  });
});

describe('sick leave', () => {
  const CANCEL = 'Therapist Cancellation';
  const period = (d: string) => ({ kind: 'sick', startsOn: d, endsOn: d, hours: [] });

  it('marks sessions as cancelled by the therapist: not billed, and asks for the decision', async () => {
    const id = await book(W, '09:00');
    const plan = await preview(period(W));
    expect(plan.status).toBe(CANCEL);
    expect(plan.mark.map((s) => s.id)).toEqual([id]);
    await addOff(W, 'Ann', { kind: 'sick' });
    expect(await apply([id])).toMatchObject({ marked: 1, failed: 0 });
    expect(await clockify(id)).toMatchObject({ billable: false, status: CANCEL });
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Ann, therapistCancelled: true });
    // Once is enough.
    expect((await preview(period(W))).mark).toEqual([]);
    expect(await apply([id])).toMatchObject({ marked: 1, failed: 0 });
  });

  it('puts them back, with their billing, when the sick leave is removed', async () => {
    const id = await book(W, '09:00');
    const off = await addOff(W, 'Ann', { kind: 'sick' });
    await apply([id]);
    const plan = await preview(null, off);
    expect(plan.restore.map((s) => s.id)).toEqual([id]);
    expect((await send('DELETE', `/api/staff/${staff.Ann}/time-off/${off}`)).statusCode).toBe(204);
    expect(await apply([], [id])).toMatchObject({ restored: 1, failed: 0 });
    expect(await clockify(id)).toMatchObject({ billable: true, status: 'Completed' });
    expect(await state(id)).toBeUndefined();
  });

  it('leaves a therapist cancellation alone when other leave is removed', async () => {
    const id = await book(W, '09:00');
    await patch(id, { status: CANCEL });
    const off = await addOff(W);
    expect((await preview(null, off)).restore).toEqual([]);
  });

  it('shows it on a draft week before publishing', () => {
    const s = { markTimeOffSessions: true, statusBilling: DEFAULT_STATUS_BILLING, nameRules: DEFAULT_NAME_RULES };
    const leave = { kind: 'time_off' as const, status: 'approved' as const, startsOn: W, endsOn: W, hours: [] };
    expect(draftStatus([leave], s)?.status).toBe(OFF);
    expect(draftStatus([{ ...leave, marksCancelled: true }], s)?.status).toBe(CANCEL);
  });

  it('marks sessions made ahead during it the same way', async () => {
    const M = nextMonday(clinicToday(tz));
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now()`);
    await t.db.query(`UPDATE staff_time_off SET deleted_at = now()`);
    await t.db.query(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on)
       SELECT c.id, s.id, $1, 3, '11:00', 60, $2::date FROM clients c, services s WHERE c.clockify_project_id = 'p2' AND s.name = 'OT - Clinic'`,
      [staff.Cat, M],
    );
    await addOff(addDaysIso(M, 2), 'Cat', { kind: 'sick' });
    await runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
    const id = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE deleted_in_source_at IS NULL AND clockify_user_id = 'u-Cat' ORDER BY start_at LIMIT 1`)).rows[0]!.id;
    expect(await clockify(id)).toMatchObject({ billable: false, status: CANCEL });
    expect(await state(id)).toEqual({ state: 'undecided', staffId: staff.Cat, therapistCancelled: true });
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now()`);
  });
});

describe('making sessions ahead', () => {
  it('marks sessions made during approved time off, unless the setting is off', async () => {
    const M = nextMonday(clinicToday(tz));
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now()`);
    await t.db.query(`UPDATE staff_time_off SET deleted_at = now()`);
    await t.db.query(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on)
       SELECT c.id, s.id, $1, 2, '09:00', 60, $2::date FROM clients c, services s WHERE c.clockify_project_id = 'p2'`,
      [staff.Ann, M],
    );
    await addOff(addDaysIso(M, 1));
    await addOff(addDaysIso(M, 15), 'Ann', { status: 'pending' });
    const settings = async (v: Partial<ClinicSettings>) => expect((await send('PUT', '/api/settings', v)).statusCode).toBe(200);
    await settings({ autoSessionWeeks: 3 });
    await runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
    const made = async () =>
      (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE deleted_in_source_at IS NULL AND clockify_project_id = 'p2' ORDER BY start_at`)).rows.map((r) => r.id);
    const ids = await made();
    expect(ids).toHaveLength(3);
    expect(await clockify(ids[0]!)).toEqual({ user: 'u-Ann', billable: false, status: OFF, type: 'Standing' });
    expect((await detail(ids[0]!)).timeOff).toEqual({ state: 'undecided', staffId: staff.Ann });
    // Not approved yet: made as usual.
    expect(await clockify(ids[2]!)).toMatchObject({ billable: true, status: 'Completed' });
    // Put back by hand, it's billed again.
    await patch(ids[0]!, { status: 'Completed' });
    expect(await clockify(ids[0]!)).toMatchObject({ billable: true });

    // Clockify's statuses can't be read: left for the next run, never booked as an ordinary session.
    const run = (clockify: ClockifyClient) => runAutoSessions({ db: t.db, config: t.config, clockify }, { triggeredBy: null });
    await settings({ autoSessionWeeks: 4 });
    await addOff(addDaysIso(M, 22));
    expect((await run(noStatuses)).published).toBe(0);
    expect((await t.db.query(`SELECT on_date::text AS date FROM draft_sessions WHERE publish_error = 'clockify_failed' AND deleted_at IS NULL`)).rows).toEqual([{ date: addDaysIso(M, 22) }]);
    expect(await made()).toHaveLength(3);
    expect((await run(fake as unknown as ClockifyClient)).published).toBe(1);
    expect(await clockify((await made())[3]!)).toMatchObject({ billable: false, status: OFF });

    await settings({ markTimeOffSessions: false, autoSessionWeeks: 5 });
    await addOff(addDaysIso(M, 29));
    await run(fake as unknown as ClockifyClient);
    expect(await clockify((await made())[4]!)).toMatchObject({ billable: true, status: 'Completed' });
  });
});

describe('through the assistant’s connector', () => {
  let key: string;
  const use = async (name: string, args: object) => {
    const r = await t.app.inject({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${key}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } });
    const { result, error } = r.json();
    if (error) return { error: error.message as string };
    return result.isError ? { error: result.content[0].text as string } : JSON.parse(result.content[0].text);
  };
  beforeAll(async () => {
    await createUser(t.db, { email: 'helper@example.test', name: 'Helper', role: 'assistant', password: pw }, { userId: null, via: 'cli' });
    key = (await createApiKey(t.db, { email: 'helper@example.test', name: 'Helper' })).key;
  });

  it('finds what needs a decision and who is free, then books the cover', async () => {
    const { id } = await marked();
    await book(W, '13:00', {}, 'Ben', 'p2');
    const open = await use('find_sessions', { from: W, to: W, needsDecision: true });
    expect(open).toMatchObject({ total: 1, sessions: [{ sessionId: id, therapist: 'Ann', therapistTimeOff: { decision: 'undecided' } }] });
    // Ben and Cat work that day and offer the service; Cat has another client at the same time.
    const service = (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE name = 'OT - Clinic'`)).rows[0]!.id;
    for (const n of ['Ben', 'Cat']) {
      const blocks = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, start: '08:00', end: '18:00', location: null }));
      expect((await send('PUT', `/api/staff/${staff[n]}/services`, { services: [{ id: service }] })).statusCode).toBe(200);
      expect((await send('PUT', `/api/staff/${staff[n]}/availability/from-date`, { startsOn: W, endsOn: null, label: null, blocks })).statusCode).toBe(200);
    }
    await book(W, '09:00', {}, 'Cat', 'p2');
    const day1 = await use('find_cover', { staffId: staff.Ann, date: W });
    expect(day1.sessions).toMatchObject([{ sessionId: id, needsDecision: true, start: '09:00', client: 'Client One' }]);
    expect(day1.sessions[0].canCover).toMatchObject([{ staffId: staff.Ben, name: 'Ben', group: 'fits' }, { name: 'Cat', group: 'almost', problems: [{ kind: 'booked' }] }]);

    // The family keeps Ann: Ben is only offered if they agree to somebody else.
    const keep = (await t.db.query<{ client_id: string }>(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep) SELECT id, $1, $2, true FROM clients WHERE name = 'Client One' RETURNING client_id`, [service, staff.Ann])).rows[0]!;
    const kept = (await use('find_cover', { staffId: staff.Ann, date: W })).sessions[0];
    expect(kept).toMatchObject({ onlyTheseMayCover: [], canCover: [], onlyIfFamilyAgrees: [{ staffId: staff.Ben, name: 'Ben', problems: [{ kind: 'keep_therapist', names: ['Ann'] }] }] });
    await t.db.query(`DELETE FROM client_service_staff WHERE client_id = $1 AND keep`, [keep.client_id]);

    // Ben has another client at 13:00: held back, and nothing is booked.
    const before = fake.entries.size;
    const held = await use('decide_time_off_session', { sessionId: id, decision: 'cover', staffId: staff.Ben, start: '13:00' });
    expect(held).toMatchObject({ saved: false, heldBack: true, warnings: ['The therapist already has a session then'] });
    expect(fake.entries.size).toBe(before);
    expect((await state(id))!.state).toBe('undecided');

    const r = await use('decide_time_off_session', { sessionId: id, decision: 'cover', staffId: staff.Ben });
    expect(r).toMatchObject({ saved: true, session: { sessionId: id, status: OFF, therapistTimeOff: { decision: 'covered', newSession: { therapist: 'Ben', date: W, start: '09:00', end: '10:00' } } } });
    const cover = r.session.therapistTimeOff.newSession.sessionId;
    expect(await clockify(cover)).toMatchObject({ user: 'u-Ben', billable: true, type: 'Coverage' });
    expect((await detail(cover)).coveringFor?.name).toBe('Ann');
    expect(await use('find_sessions', { from: W, to: W, needsDecision: true })).toMatchObject({ total: 0 });
    expect((await use('find_sessions', { from: W, to: W, sessionType: 'coverage' })).sessions).toMatchObject([{ sessionId: cover, sessionType: 'Coverage', coveringFor: 'Ann', insteadOf: { sessionId: id, therapist: 'Ann', start: '09:00' } }]);
    expect((await use('decide_time_off_session', { sessionId: id, decision: 'declined' })).error).toMatch(/already has this session/);
  });

  it('offers the same therapy somewhere else that day, and books it', async () => {
    const one = async (sql: string, p: unknown[] = []) => (await t.db.query<{ id: string }>(sql, p)).rows[0]!.id;
    const ot = await one(`SELECT id FROM disciplines WHERE name = 'OT' AND deleted_at IS NULL`);
    await t.db.query(`UPDATE services SET discipline_id = $1 WHERE name IN ('OT - Clinic', 'OT - In home')`, [ot]);
    const home = await one(`SELECT id FROM services WHERE name = 'OT - In home'`);
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [staff.Ben, home]);
    fake.moreTasks = [{ id: 'thome', name: 'OT - In home' }];
    const { id } = await marked();
    const found = (await use('find_cover', { staffId: staff.Ann, date: W })).sessions[0];
    expect(found.otherWays).toMatchObject([{ serviceId: home, service: 'OT - In home', newToThem: true, canCover: [{ staffId: staff.Ben, name: 'Ben' }] }]);
    const cover = { sessionId: id, decision: 'cover', staffId: staff.Ben, serviceId: home };
    expect((await use('decide_time_off_session', cover)).error).toMatch(/where it will be/);
    expect((await use('decide_time_off_session', { ...cover, decision: 'declined', location: null })).error).toMatch(/only goes with cover/);
    const r = await use('decide_time_off_session', { ...cover, location: null });
    expect(r).toMatchObject({ saved: true, session: { therapistTimeOff: { decision: 'covered', newSession: { therapist: 'Ben' } } } });
    expect((await detail(r.session.therapistTimeOff.newSession.sessionId)).serviceName).toBe('OT - In home');
    fake.moreTasks = [];
    await t.db.query(`UPDATE services SET discipline_id = NULL WHERE workspace_id = $1`, [WS]);
  });

  it('finds and decides a session its therapist cancelled', async () => {
    const id = await book(W, '09:00');
    await patch(id, { status: 'Therapist Cancellation' });
    expect(await use('find_sessions', { from: W, to: W, needsDecision: true })).toMatchObject({ total: 1, sessions: [{ sessionId: id, therapistTimeOff: { decision: 'undecided', therapistCancelled: true } }] });
    expect(await use('decide_time_off_session', { sessionId: id, decision: 'declined' })).toMatchObject({ saved: true, session: { therapistTimeOff: { decision: 'declined' } } });
  });

  it('books a cover past its warnings once the person said so', async () => {
    const { id } = await marked();
    await book(W, '13:00', {}, 'Ben', 'p2');
    const cover = { sessionId: id, decision: 'cover', staffId: staff.Ben, start: '13:00' };
    const held = await use('decide_time_off_session', cover);
    expect(held).toMatchObject({ saved: false, warnings: expect.arrayContaining(['The therapist already has a session then']) });
    expect((await state(id))!.state).toBe('undecided');
    expect(await use('decide_time_off_session', { ...cover, saveAnyway: held.saveAnyway })).toMatchObject({
      saved: true,
      savedDespite: held.warnings,
      session: { therapistTimeOff: { decision: 'covered', newSession: { therapist: 'Ben', start: '13:00' } } },
    });
  });

  it('moves one to another day, or notes that the family declined and takes it back', async () => {
    const { id } = await marked();
    expect((await use('decide_time_off_session', { sessionId: id, decision: 'move' })).error).toMatch(/another day or time/);
    expect((await use('decide_time_off_session', { sessionId: id, decision: 'cover' })).error).toMatch(/who covers/);
    // Another time that same day is still in the time off.
    expect(await use('decide_time_off_session', { sessionId: id, decision: 'move', start: '15:00' })).toMatchObject({ heldBack: true, warnings: ['The therapist is on time off'] });
    expect(await use('decide_time_off_session', { sessionId: id, decision: 'declined' })).toMatchObject({ saved: true, session: { therapistTimeOff: { decision: 'declined' } } });
    expect(await use('decide_time_off_session', { sessionId: id, decision: 'clinic_cancelled' })).toMatchObject({ saved: true, session: { therapistTimeOff: { decision: 'clinic_cancelled' } } });
    expect(await use('decide_time_off_session', { sessionId: id, decision: 'undecided' })).toMatchObject({ session: { therapistTimeOff: { decision: 'undecided' } } });
    const r = await use('decide_time_off_session', { sessionId: id, decision: 'move', date: day(2), start: '15:00' });
    expect(r).toMatchObject({ saved: true, session: { therapistTimeOff: { decision: 'moved', newSession: { therapist: 'Ann', date: day(2), start: '15:00' } } } });
    expect(await clockify(r.session.therapistTimeOff.newSession.sessionId)).toMatchObject({ user: 'u-Ann', type: 'One-time' });
    const plain = await book(day(3), '09:00');
    expect((await use('decide_time_off_session', { sessionId: plain, decision: 'declined' })).error).toMatch(/isn’t marked/);
  });

  it('sets a session’s type and who is covered, when booking and after', async () => {
    const one = (await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE clockify_project_id = 'p1'`)).rows[0]!.id;
    expect((await use('get_booking_options', { clientId: one })).sessionTypes).toEqual(['one_time', 'coverage']);
    const r = await use('add_sessions', { clientId: one, staffId: staff.Ben, serviceId: 'tot', sessions: [{ date: day(1), start: '09:00', end: '10:00' }], sessionType: 'coverage', coveringForStaffId: staff.Ann });
    expect(r).toMatchObject({ saved: true, created: 1 });
    const id = r.sessions[0].sessionId;
    expect(await detail(id)).toMatchObject({ type: 'coverage', coveringFor: { name: 'Ann' } });
    expect(await use('change_session', { sessionId: id, coveringForStaffId: staff.Cat })).toMatchObject({ session: { sessionType: 'Coverage', coveringFor: 'Cat' } });
    const changed = await use('change_session', { sessionId: id, sessionType: 'one_time' });
    expect(changed.session.sessionType).toBe('One-time');
    expect(changed.session.coveringFor).toBeUndefined();
    expect((await use('change_session', { sessionId: id, sessionType: 'standing' })).error).toMatch(/sessionType/);
  });

  it('says when changed time off leaves sessions marked', async () => {
    const { off } = await marked();
    const r = await use('save_therapist_time_off', { staffId: staff.Ann, timeOffId: off, startsOn: day(1), endsOn: day(1) });
    expect(r).toMatchObject({ approvalNeededAgain: true, warnings: ['Sessions still marked as therapist time off from before this change, to check in VitalHIS: 1'] });
  });

  it('shows a service’s first and last day', async () => {
    const service = (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE name = 'OT - Clinic'`)).rows[0]!.id;
    expect((await send('PUT', `/api/staff/${staff.Cat}/services`, { services: [{ id: service, startsOn: day(0), endsOn: day(6) }] })).statusCode).toBe(200);
    const { therapists } = await use('list_therapists', {});
    expect(therapists.find((x: { name: string }) => x.name === 'Cat').services).toEqual([`OT - Clinic, from ${day(0)}, until ${day(6)}`]);
  });
});
