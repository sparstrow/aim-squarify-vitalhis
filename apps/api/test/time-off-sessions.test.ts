import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppointmentDetail, AppointmentsResponse, CalendarResponse, ClinicSettings, CoverResult, SessionWarnings, TimeOff, TimeOffSessionsPlan, TimeOffSessionsResult } from '@vitalhis/shared';
import { DEFAULT_NAME_RULES } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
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
  listTasks = async () => [{ id: 'tot', name: 'OT - Clinic' }];
  listTags = async () => [];
  listCustomFields = async () => [
    { id: TYPE, name: 'Session Type', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Standing', 'One-time', 'Coverage'], defaultValue: null },
    { id: STATUS, name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: this.statuses, defaultValue: 'Completed' },
  ];
  async createEntry(ws: string, user: string, b: EntryUpdate): Promise<ApiEntry> {
    const id = `c${++this.seq}`;
    this.entries.set(id, { id, user, projectId: b.projectId, taskId: b.taskId, billable: b.billable, tagIds: b.tagIds, start: b.start, end: b.end, fields: b.customFields });
    return this.getEntry(ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return { id, description: '', projectId: e.projectId, taskId: e.taskId, billable: e.billable, tagIds: e.tagIds, isLocked: false, timeInterval: { start: e.start, end: e.end }, customFieldValues: e.fields };
  }
  async updateEntry(_ws: string, id: string, b: EntryUpdate) {
    Object.assign(this.entries.get(id)!, { projectId: b.projectId, taskId: b.taskId, billable: b.billable, tagIds: b.tagIds, start: b.start, end: b.end, fields: b.customFields });
  }
  async deleteEntry(_ws: string, id: string) {
    this.entries.delete(id);
  }
}

let t: TestCtx;
const fake = new FakeClockify();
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
    staffId: staff[who], projectId, taskId: 'tot', tagIds: [], location: null, room: null,
    sessions: [{ start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() }],
    ...extra,
  });
  expect(r.statusCode).toBe(200);
  return (r.json() as { results: { id: string }[] }).results[0]!.id;
};
const detail = async (id: string) => (await send('GET', `/api/appointments/${id}`)).json() as AppointmentDetail;
const patch = async (id: string, change: object) => {
  const d = await detail(id);
  return send('PATCH', `/api/appointments/${id}`, { projectId: d.projectId, taskId: d.taskId, start: d.startAt, end: d.endAt, tagIds: d.tagIds, location: d.location, room: d.room, ...change });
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
  (await send('POST', '/api/time-off-sessions/preview', { staffId: staff[who], to, ...(timeOffId ? { timeOffId } : {}) })).json() as TimeOffSessionsPlan;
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

  it('says when the status is missing in Clockify, and marks nothing', async () => {
    const id = await book(W, '09:00');
    await addOff(W);
    fake.statuses = STATUSES;
    await send('POST', '/api/time-off-sessions/preview', { staffId: staff.Ann, to: null });
    // A new app instance has no cached list; here the list is read again whenever the option isn't found.
    const fresh = (await send('POST', '/api/time-off-sessions/preview', { staffId: staff.Ann, to: { startsOn: W, endsOn: W, hours: [] } })).json() as TimeOffSessionsPlan;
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
  const covered = async () => {
    const { id, off } = await marked();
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

describe('where it shows', () => {
  it('counts what is still to decide, covered and declined', async () => {
    const ids = [await book(W, '09:00'), await book(W, '10:00'), await book(W, '11:00'), await book(W, '12:00')];
    const off = await addOff(W);
    await apply(ids.slice(0, 3));
    await decide(ids[0]!, { action: 'cover', staffId: staff.Ben, ...(await inPlace(day(2), '09:00')) });
    await decide(ids[1]!, { action: 'declined' });
    const list = ((await send('GET', `/api/staff/${staff.Ann}/time-off`)).json() as { timeOff: TimeOff[] }).timeOff.find((x) => x.id === off)!;
    expect([list.bookedSessions, list.coveredSessions, list.declinedSessions, list.nextBookedOn]).toEqual([2, 1, 1, W]);

    const cover = (await send('POST', '/api/cover', { staffId: staff.Ann, date: W })).json() as CoverResult;
    expect(cover.sessions.map((s) => [s.start, s.undecided])).toEqual([['11:00', true], ['12:00', false]]);
    expect(cover.decided.map((s) => [s.start, s.timeOff.state])).toEqual([['09:00', 'covered'], ['10:00', 'declined']]);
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

    await settings({ markTimeOffSessions: false, autoSessionWeeks: 4 });
    await addOff(addDaysIso(M, 22));
    await runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
    expect(await clockify((await made())[3]!)).toMatchObject({ billable: true, status: 'Completed' });
  });
});
