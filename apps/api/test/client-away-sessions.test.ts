import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES, draftStatus, draftToCheck, type DraftWeek, type AgreedSchedule, type AppointmentDetail, type ClientOffPlan, type ClinicSettings, type SessionWarnings } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Recurring sessions while the client is away: on the schedule, as cancelled by them. And supervision during a session. */

const WS = 'ws-client-off';
const pw = 'password-1234';
const TYPE = 'f-type';
const STATUS = 'f-status';
const OFF = 'Therapist time off';
const CANCELLED = 'Cancellation - More than 24hr Notice (Non-Billable)';
const STATUSES = ['Completed', CANCELLED, 'Cancellation - 24hr Notice (Billable)', OFF, 'Holiday'];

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
  statuses = [...STATUSES];
  tags = [{ id: 'g-hol', name: 'Holiday' }, { id: 'g-other', name: 'Unit 1' }];
  listProjects = async () => [{ id: 'p1', name: 'Client One' }, { id: 'p2', name: 'Client Two' }];
  listTasks = async () => [{ id: 'tot', name: 'OT - Clinic' }, { id: 'taba', name: 'ABA Direct - Clinic' }, { id: 'tsup', name: 'ABA Supervision' }];
  listTags = async () => this.tags;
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
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
let W: string; // Next Monday
const day = (n: number) => addDaysIso(W, n);
const run = (sql: string, params: unknown[] = []) => t.db.query(sql, params);
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object, headers = h.owner!) => t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const at = async (date: string, time: string) => (await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [date, time, t.config.timeZone])).rows[0]!.s;
const recurring = (client: string, staff: string, weekday: number, start: string, service = 'ot', minutes = 60) =>
  one(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, $5, $6, '2020-01-01') RETURNING id`, [id[client], id[service], id[staff], weekday, start, minutes]);
const away = (client: string, from: string, to = from, toldAt: Date | null = null) =>
  one(`INSERT INTO client_time_off (client_id, reason, starts_on, ends_on, updated_at) VALUES ($1, 'vacation', $2, $3, coalesce($4, now())) RETURNING id`, [id[client], from, to, toldAt]);
const job = () => runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
interface Made { id: string; status: string | null; billable: boolean; clockify: string }
const made = async (client: string) =>
  (await run(`SELECT e.id, e.session_status AS status, e.billable, e.clockify_id AS clockify FROM clockify_time_entries e JOIN clients c ON c.clockify_project_id = e.clockify_project_id WHERE c.id = $1 AND e.deleted_in_source_at IS NULL ORDER BY e.start_at`, [id[client]])).rows as Made[];
const warnings = async (entry: string) => ((await send('GET', `/api/appointments/${entry}/warnings`)).json() as SessionWarnings).warnings;
const lastAudit = async (action: string) => (await run(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;
const settings = async (s: Partial<ClinicSettings>) => expect((await send('PUT', '/api/settings', s)).statusCode).toBe(200);
const preview = async (client: string, to: object | null, timeOffId?: string) => (await send('POST', `/api/clients/${id[client]}/time-off/preview`, { to, ...(timeOffId ? { timeOffId } : {}) })).json() as ClientOffPlan;
const whole = (from: string, to = from) => ({ startsOn: from, endsOn: to, start: null, end: null });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_TYPE_FIELD_ID: TYPE, CLOCKIFY_STATUS_FIELD_ID: STATUS }, null, fake as unknown as ClockifyClient);
  for (const role of ['owner', 'staff'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  W = nextMonday(clinicToday(t.config.timeZone));
  await run(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const [k, name] of [['ot', 'OT - Clinic'], ['aba', 'ABA Direct - Clinic'], ['sup', 'ABA Supervision']] as const)
    id[k] = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name]);
  for (const [k, p] of [['Kim', 'p1'], ['Lee', 'p2']] as const) {
    id[k] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, p, k]);
    for (const s of ['ot', 'aba', 'sup']) await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[k], id[s]]);
  }
  for (const k of ['Ann', 'Bob']) {
    id[k] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${k}`, k]);
    for (const s of ['ot', 'aba', 'sup']) await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[k], id[s]]);
  }
  await settings({ autoSessionWeeks: 1 });
});
afterAll(async () => t?.close());
beforeEach(async () => {
  for (const table of ['draft_sessions', 'schedule_weeks', 'staff_time_off', 'client_time_off', 'standing_sessions', 'clockify_time_entries', 'clinic_holidays']) await run(`DELETE FROM ${table}`);
  fake.statuses = [...STATUSES];
  fake.tags = [{ id: 'g-hol', name: 'Holiday' }, { id: 'g-other', name: 'Unit 1' }];
  await settings({ markClientAwaySessions: true });
});

describe('recurring sessions while the client is away', () => {
  it('go on the schedule as cancelled by the client: not billed, and the therapist is free', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await recurring('Kim', 'Ann', 3, '10:00');
    await away('Kim', day(1));
    expect(await job()).toMatchObject({ added: 2, published: 2, failed: 0 });
    const [off, on] = await made('Kim');
    expect(off).toMatchObject({ status: CANCELLED, billable: false });
    expect(on).toMatchObject({ status: 'Completed', billable: true });
    expect(fake.entries.get(off!.clockify)).toMatchObject({ billable: false, fields: expect.arrayContaining([{ customFieldId: STATUS, value: CANCELLED }]) });
    expect(await lastAudit('schedule.week_published')).toMatchObject({ created: 2, clientAway: 1 });
    // Somebody else can have Ann then, also at another location, and no warning says she's busy.
    const start = await at(day(1), '10:00');
    const check = await send('POST', '/api/staff-availability/check-many', { staffId: id.Ann, projectId: 'p2', sessions: [{ start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString() }] });
    expect(check.json().results[0]).toMatchObject({ booked: 0 });
    // Going ahead after all: billed again.
    const d = (await send('GET', `/api/appointments/${off!.id}`)).json() as AppointmentDetail;
    const back = await send('PATCH', `/api/appointments/${off!.id}`, { projectId: d.projectId, taskId: d.taskId, start: d.startAt, end: d.endAt, tagIds: [], location: null, room: null, status: 'Completed' });
    expect(back.statusCode).toBe(200);
    expect((await made('Kim'))[0]).toMatchObject({ status: 'Completed', billable: true });
    // Run again: nothing new.
    expect(await job()).toMatchObject({ added: 0, published: 0 });
  });

  it('told with too little notice, it stays a normal session with a warning: nobody is charged or let off by the app', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await away('Kim', day(1), day(1), new Date((await at(day(1), '10:00')).getTime() - 23 * 3_600_000));
    await job();
    const [s] = await made('Kim');
    expect(s).toMatchObject({ status: 'Completed', billable: true });
    expect(await warnings(s!.id)).toContainEqual({ kind: 'client_away', reason: 'vacation' });
  });

  it('both away: the client’s cancellation counts, and nobody has to cover it. Only the therapist: their time off', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await recurring('Lee', 'Ann', 2, '13:00');
    await away('Kim', day(1));
    await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id.Ann, day(1)]);
    // The draft already says so; one the therapist is off for still needs a decision.
    const draft = (await send('POST', '/api/schedule/weeks', { weekStart: W, source: 'standing' })).json() as DraftWeek;
    const now = (await send('GET', '/api/settings')).json() as ClinicSettings;
    const gets = (list: DraftWeek, s = now) => list.sessions.map((x) => [x.clientName, draftStatus(x.warnings, s)?.status ?? null, draftToCheck(x.warnings)]);
    expect(gets(draft)).toEqual([['Kim', CANCELLED, false], ['Lee', OFF, true]]);
    expect(gets(draft, { ...now, markTimeOffSessions: false })[1]).toEqual(['Lee', null, true]);
    // A closed day isn't published, so no status is promised.
    expect(draftStatus([...draft.sessions[1]!.warnings, { kind: 'clinic_closed', name: 'Closed' }], now)).toBeNull();
    // Nor is one after the client's last day, even when they're away as well.
    await run(`UPDATE clients SET last_day = $2 WHERE id = $1`, [id.Kim, day(0)]);
    const [kim] = ((await send('GET', `/api/schedule/weeks/${W}`)).json() as DraftWeek).sessions;
    expect(kim!.warnings).toEqual([{ kind: 'client_left', lastDay: day(0) }, { kind: 'client_away', reason: 'vacation', marked: true }]);
    expect(draftStatus(kim!.warnings, now)).toBeNull();
    await run(`UPDATE clients SET last_day = NULL WHERE id = $1`, [id.Kim]);
    // Not approved yet: nothing is marked.
    await run(`UPDATE staff_time_off SET status = 'pending'`);
    expect(gets((await send('GET', `/api/schedule/weeks/${W}`)).json() as DraftWeek)[1]).toEqual(['Lee', null, true]);
    await run(`UPDATE staff_time_off SET status = 'approved'`);
    await run(`DELETE FROM draft_sessions`);
    await run(`DELETE FROM schedule_weeks`);
    await job();
    expect((await made('Kim'))[0]).toMatchObject({ status: CANCELLED, billable: false });
    const [lee] = await made('Lee');
    expect(lee).toMatchObject({ status: OFF, billable: false });
    expect(await warnings(lee!.id)).toContainEqual({ kind: 'time_off_undecided' });
  });

  it('without that status in Clockify it’s a normal session with a warning; with the setting off it’s left out', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await recurring('Lee', 'Ann', 3, '10:00');
    await away('Kim', day(1));
    fake.statuses = ['Completed'];
    await job();
    const [s] = await made('Kim');
    expect(s).toMatchObject({ status: 'Completed', billable: true });
    expect((await warnings(s!.id)).map((w) => w.kind)).toContain('client_away');

    for (const table of ['draft_sessions', 'schedule_weeks', 'clockify_time_entries']) await run(`DELETE FROM ${table}`);
    await settings({ markClientAwaySessions: false });
    expect(await job()).toMatchObject({ added: 1, published: 1 });
    expect(await made('Kim')).toEqual([]);
  });
});

describe('recurring sessions on a day the clinic is closed', () => {
  const close = (d: string) => run(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [d]);

  it('go on the schedule with the holiday status and tag, not billed, whoever else is away', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await recurring('Kim', 'Ann', 3, '10:00');
    await recurring('Lee', 'Ann', 2, '10:30');
    await close(day(1));
    await away('Kim', day(1));
    await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [id.Ann, day(1)]);
    // The draft says so first. Nothing to check: nobody comes, so Ann isn't double booked either.
    const draft = (await send('POST', '/api/schedule/weeks', { weekStart: W, source: 'standing' })).json() as DraftWeek;
    expect(draft).toMatchObject({ holiday: 2, closed: 0, clientAway: 0 });
    const now = (await send('GET', '/api/settings')).json() as ClinicSettings;
    const tuesday = draft.sessions.filter((s) => s.date === day(1));
    expect(tuesday.map((s) => s.warnings)).toEqual([[{ kind: 'clinic_closed', name: 'Closed', marked: true }], [{ kind: 'clinic_closed', name: 'Closed', marked: true }]]);
    expect(tuesday.map((s) => [draftToCheck(s.warnings), draftStatus(s.warnings, now)])).toEqual([[false, { by: 'clinic', status: 'Holiday' }], [false, { by: 'clinic', status: 'Holiday' }]]);

    await send('POST', `/api/schedule/weeks/${W}/ready`);
    const published = await send('POST', `/api/schedule/weeks/${W}/publish`);
    expect(published.json()).toMatchObject({ created: 3, failed: 0 });
    const [off, on] = await made('Kim');
    expect(off).toMatchObject({ status: 'Holiday', billable: false });
    expect(on).toMatchObject({ status: 'Completed', billable: true });
    expect(fake.entries.get(off!.clockify)).toMatchObject({ billable: false, tagIds: ['g-hol'], fields: expect.arrayContaining([{ customFieldId: STATUS, value: 'Holiday' }]) });
    expect(fake.entries.get(on!.clockify)!.tagIds).toEqual([]);
    expect((await run(`SELECT tags FROM clockify_time_entries WHERE id = $1`, [off!.id])).rows[0].tags).toEqual(['Holiday']);
    expect(await warnings(off!.id)).toEqual([]);
    expect(await lastAudit('schedule.week_published')).toMatchObject({ created: 3, holiday: 2 });
    // The clinic opens after all: billed again.
    await run(`DELETE FROM clinic_holidays`);
    const d = (await send('GET', `/api/appointments/${off!.id}`)).json() as AppointmentDetail;
    expect((await send('PATCH', `/api/appointments/${off!.id}`, { projectId: d.projectId, taskId: d.taskId, start: d.startAt, end: d.endAt, tagIds: [], location: null, room: null, status: 'Completed' })).statusCode).toBe(200);
    expect((await made('Kim'))[0]).toMatchObject({ status: 'Completed', billable: true });
  });

  it('are made by the job too, once, and added to a week that has none', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await close(day(1));
    await run(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'standing')`, [W]);
    expect((await send('POST', `/api/schedule/weeks/${W}/fill`, {})).json()).toMatchObject({ added: 1, holiday: 1, closed: 0 });
    expect(await lastAudit('schedule.week_topped_up')).toMatchObject({ added: 1, holiday: 1 });
    await run(`DELETE FROM draft_sessions`);
    await run(`DELETE FROM schedule_weeks`);
    expect(await job()).toMatchObject({ added: 1, published: 1, failed: 0, withWarnings: 0 });
    expect(await job()).toMatchObject({ added: 0, published: 0 });
    expect(await made('Kim')).toMatchObject([{ status: 'Holiday', billable: false }]);
  });

  it('only the closed hours or location count', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await recurring('Kim', 'Ann', 2, '14:00');
    await run(`INSERT INTO clinic_holidays (name, on_date, start_time, end_time) VALUES ('Afternoon', $1, '13:00', '24:00')`, [day(1)]);
    await job();
    expect((await made('Kim')).map((s) => s.status)).toEqual(['Completed', 'Holiday']);
  });

  it('without the tag in Clockify they’re made without it; without the status they stay a draft and say why', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await close(day(1));
    fake.statuses = ['Completed'];
    expect(await job()).toMatchObject({ added: 1, published: 0, failed: 1 });
    const [stuck] = ((await send('GET', `/api/schedule/weeks/${W}`)).json() as DraftWeek).sessions;
    expect(stuck).toMatchObject({ published: false, publishError: 'no_holiday_status' });
    fake.statuses = [...STATUSES];
    fake.tags = [];
    expect(await job()).toMatchObject({ added: 0, published: 1, failed: 0 });
    const [s] = await made('Kim');
    expect(s).toMatchObject({ status: 'Holiday', billable: false });
    expect(fake.entries.get(s!.clockify)!.tagIds).toEqual([]);
  });
});

describe('adding client time off when sessions are booked', () => {
  it('lists them by notice, and the ones to put back when it changes', async () => {
    await recurring('Kim', 'Ann', 2, '10:00');
    await recurring('Kim', 'Bob', 3, '10:00');
    await job();
    const [tue, wed] = await made('Kim');
    const now = new Date(Math.ceil(Date.now() / 60_000) * 60_000 + 3_600_000);
    // One that starts in an hour: late.
    await run(`UPDATE clockify_time_entries SET start_at = $2, end_at = $2::timestamptz + interval '1 hour' WHERE id = $1`, [wed!.id, now]);
    const today = (await run(`SELECT to_char($1::timestamptz AT TIME ZONE $2, 'YYYY-MM-DD') AS d`, [now, t.config.timeZone])).rows[0].d as string;
    const plan = await preview('Kim', whole(today, day(6)));
    expect(plan.onTime.map((s) => [s.id, s.staffName])).toEqual([[tue!.id, 'Ann']]);
    expect(plan.late.map((s) => s.id)).toEqual([wed!.id]);
    expect(plan).toMatchObject({ restore: [], drafts: 0, noticeHours: 24, statuses: { onTime: CANCELLED, normal: 'Completed' } });
    expect(await lastAudit('client.time_off_checked')).toEqual({ onTime: 1, late: 1, restore: 0, drafts: 0 });
    // Only the afternoon: the morning session isn't touched.
    expect((await preview('Kim', { startsOn: day(1), endsOn: day(1), start: '13:00', end: '24:00' })).onTime).toEqual([]);

    const off = await away('Kim', day(1), day(2));
    await send('POST', '/api/appointments/bulk-update', { ids: [tue!.id], changes: { status: CANCELLED } });
    expect((await preview('Kim', whole(day(1)), off)).restore).toEqual([]);
    expect((await preview('Kim', whole(day(2)), off)).restore.map((s) => s.id)).toEqual([tue!.id]);
    expect((await preview('Kim', null, off)).restore.map((s) => s.id)).toEqual([tue!.id]);
    // Still away for another reason: it stays cancelled.
    await away('Kim', day(1));
    expect((await preview('Kim', null, off)).restore).toEqual([]);
  });

  it('needs schedule.plan, a known client and real dates', async () => {
    const url = `/api/clients/${id.Kim}/time-off/preview`;
    expect((await send('POST', url, { to: whole(day(1)) }, h.staff)).statusCode).toBe(403);
    expect((await send('POST', url, { to: whole(day(2), day(1)) })).statusCode).toBe(400);
    expect((await send('POST', `/api/clients/${id.Ann}/time-off/preview`, { to: null })).statusCode).toBe(404);
  });
});

describe('supervision during an ABA session', () => {
  const clash = async () => ((await send('GET', `/api/clients/${id.Kim}/agreed-schedule`)).json() as AgreedSchedule).standing.flatMap((s) => s.warnings).filter((w) => w.kind === 'client_clash').length;

  it('is no double booking on recurring sessions, drafts or booked sessions, unless the setting is emptied', async () => {
    await recurring('Kim', 'Ann', 2, '10:00', 'aba', 180);
    await recurring('Kim', 'Bob', 2, '11:00', 'sup');
    expect(await clash()).toBe(0);
    await job();
    const both = await made('Kim');
    const booked = async () => (await Promise.all(both.map((s) => warnings(s.id)))).flat().filter((w) => w.kind === 'client_booked').length;
    expect(both).toHaveLength(2);
    expect(await booked()).toBe(0);
    await settings({ nameRules: { ...DEFAULT_NAME_RULES, supervisionServices: [] } });
    expect(await clash()).toBe(2);
    expect(await booked()).toBe(2);
    await settings({ nameRules: DEFAULT_NAME_RULES });
  });

  it('still is one during another therapy, or with a second therapist of the same service', async () => {
    await recurring('Kim', 'Ann', 2, '10:00', 'ot');
    await recurring('Kim', 'Bob', 2, '10:00', 'sup');
    expect(await clash()).toBe(2);
    await run(`DELETE FROM standing_sessions`);
    await recurring('Kim', 'Ann', 2, '10:00', 'aba');
    await recurring('Kim', 'Bob', 2, '10:00', 'aba');
    expect(await clash()).toBe(2);
  });
});
