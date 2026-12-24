import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProgramBookResult, ProgramDetail, ProgramListResponse, ProgramPlanInput, ProgramWeeklyPreview, ProgramWeeklyResult } from '@vitalhis/shared';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Programs that repeat every week: a skills group every Monday, led by one therapist, with the same clients. */

const WS = 'ws-weekly';
const PW = 'password-1234';
const OFF = 'Therapist time off';

class FakeClockify {
  entries = new Map<string, ApiEntry & { userId: string }>();
  deleted: string[] = [];
  locked = new Set<string>();
  seq = 0;
  async listProjects() {
    return ['pgroup', 'pa', 'pb', 'pc'].map((id) => ({ id, name: id }));
  }
  async listTasks(_ws: string, project: string) {
    return project === 'pgroup' ? [{ id: 'tgroup', name: 'Skills Group' }] : [{ id: 'tskills', name: 'Social Skills' }];
  }
  async listTags() {
    return [{ id: 'tagg', name: 'Group' }];
  }
  async listCustomFields() {
    return [{ id: 'f-status', name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Scheduled', OFF], defaultValue: 'Scheduled' }];
  }
  async createEntry(_ws: string, userId: string, b: EntryUpdate): Promise<ApiEntry> {
    const e = {
      id: `w${++this.seq}`,
      description: '',
      projectId: b.projectId,
      taskId: b.taskId,
      billable: b.billable,
      tagIds: b.tagIds,
      isLocked: false,
      timeInterval: { start: b.start, end: b.end },
      customFieldValues: b.customFields.map((c) => ({ ...c, name: 'x', type: 'TXT' })),
      userId,
    };
    this.entries.set(e.id, e);
    return e;
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    return { ...this.entries.get(id)!, isLocked: this.locked.has(id) };
  }
  async deleteEntry(_ws: string, id: string) {
    this.entries.delete(id);
    this.deleted.push(id);
  }
}

const fake = new FakeClockify();
let t: TestCtx;
let tz: string;
let M: string[];
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};

const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, who = 'owner') =>
  t.app.inject({ method, url, headers: h[who]!, ...(payload !== undefined ? { payload: payload as object } : {}) });
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const runJob = () => runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
const setWeeks = (n: number) => t.db.query(`UPDATE clinic_settings SET auto_session_weeks = $1 WHERE id`, [n]);
const get = async (program: string, who = 'owner') => (await req('GET', `/api/programs/${program}`, undefined, who)).json() as ProgramDetail;
const audits = async (action: string) => (await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id`, [action])).rows.map((r) => r.metadata);

const pattern = (over: Record<string, unknown> = {}) => ({ weekday: 1, start: '16:00', minutes: 90, startsOn: M[0], endsOn: null, leadStaffId: id.lena, ...over });
const create = async (name: string, over: Record<string, unknown> = {}) => {
  const res = await req('POST', '/api/programs', { name, clientId: id.group, serviceId: id.svcGroup, tagId: 'tagg', tagName: 'Group', location: 'Main', room: null, weekly: pattern(over) });
  expect(res.statusCode).toBe(201);
  return res.json() as ProgramDetail;
};
/** The plan as the page would send it back. */
const planOf = (d: ProgramDetail): ProgramPlanInput => ({
  version: d.version,
  daysFrom: d.weekly!.daysFrom,
  clients: d.clients.map((c) => ({ clientId: c.clientId, billing: c.billing ?? null, staffId: c.staffId ?? null, serviceId: c.serviceId ?? null })),
  days: d.days.map((x) => ({
    id: x.id,
    date: x.date,
    start: x.start,
    minutes: x.minutes,
    label: x.label,
    staffIds: x.staff.map((s) => s.staffId),
    clients: x.clients.map((c) => ({ clientId: c.clientId, staffId: c.staffId ?? null, serviceId: c.serviceId ?? null })),
  })),
});
/** Adds a client to the group: on every coming date, and each week from then on. */
const addClient = async (d: ProgramDetail, clientId: string, billing: 'prepaid' | 'session', staffId: string | null = null) => {
  const plan = planOf(d);
  const serviceId = billing === 'session' ? id.svcSkills! : null;
  plan.clients.push({ clientId, billing, staffId, serviceId });
  for (const x of plan.days) x.clients.push({ clientId, staffId: billing === 'session' ? (staffId ?? d.weekly!.lead.staffId) : null, serviceId });
  const res = await req('PUT', `/api/programs/${d.id}/plan`, plan);
  expect(res.statusCode).toBe(200);
  return res.json() as ProgramDetail;
};
const book = async (d: ProgramDetail) => {
  const res = await req('POST', `/api/programs/${d.id}/book`, { version: d.version });
  expect(res.statusCode).toBe(200);
  return res.json() as ProgramBookResult;
};
/** A group with a prepaid client (Ari) and a regular session one (Bo), booked. */
const bookedGroup = async (name: string, over: Record<string, unknown> = {}) => {
  let d = await create(name, over);
  d = await addClient(d, id.ari!, 'prepaid');
  d = await addClient(d, id.bo!, 'session');
  return (await book(d)).detail;
};
const change = (d: ProgramDetail, over: Record<string, unknown>) => ({
  version: d.version,
  weekday: d.weekly!.weekday,
  start: d.weekly!.start,
  minutes: d.weekly!.minutes,
  startsOn: d.weekly!.startsOn,
  endsOn: d.weekly!.endsOn,
  leadStaffId: d.weekly!.lead.staffId,
  location: d.location,
  room: d.room,
  ...over,
});
/** A session as its edit form sends it. */
const sessionBody = async (entryId: string) => {
  const x = (await req('GET', `/api/appointments/${entryId}`)).json();
  return { projectId: x.projectId, taskId: x.taskId, start: x.startAt, end: x.endAt, tagIds: x.tagIds, location: x.location, room: x.room };
};
const end = async (d: ProgramDetail) => {
  // Out of the way of the next test: its sessions are gone and the job leaves it alone.
  await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE deleted_in_source_at IS NULL`);
  await t.db.query(`UPDATE programs SET deleted_at = now() WHERE id = $1`, [d.id]);
};
const dates = (d: ProgramDetail) => d.days.map((x) => x.date);

beforeAll(async () => {
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_LOCATION_FIELD_ID: 'f-loc', CLOCKIFY_ROOM_FIELD_ID: 'f-room', CLOCKIFY_STATUS_FIELD_ID: 'f-status' },
    null,
    fake as unknown as ClockifyClient,
  );
  tz = t.config.timeZone;
  const first = nextMonday(clinicToday(tz));
  M = Array.from({ length: 14 }, (_, i) => addDaysIso(first, i * 7));
  let lenaUser = '';
  for (const [key, role] of [['owner', 'owner'], ['scheduler', 'scheduler'], ['noBill', 'admin_no_billing'], ['lena', 'staff'], ['accountant', 'accountant']] as const) {
    const u = await createUser(t.db, { email: `${key.toLowerCase()}@example.test`, name: key, role, password: PW }, { userId: null, via: 'cli' });
    if (key === 'lena') lenaUser = u;
    h[key] = await signIn(t, `${key.toLowerCase()}@example.test`, PW);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.svcGroup = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Skills Group', 'internal') RETURNING id`, [WS]);
  id.svcSkills = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Social Skills', 'client') RETURNING id`, [WS]);
  for (const [key, project, name] of [['group', 'pgroup', 'Group Programs'], ['ari', 'pa', 'Ari Made'], ['bo', 'pb', 'Bo Made'], ['cy', 'pc', 'Cy Made']] as const) {
    id[key] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, project, name]);
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[key], key === 'group' ? id.svcGroup : id.svcSkills]);
  }
  for (const [key, name] of [['lena', 'Lena Lead'], ['max', 'Max Lead'], ['shared', 'Shared Account']] as const) {
    id[key] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, user_id) VALUES ($1, $2, $3, now(), $4) RETURNING id`, [WS, `u-${key}`, name, key === 'lena' ? lenaUser : null]);
  }
  await setWeeks(3);
});
afterAll(async () => t?.close());

describe('making a weekly group', () => {
  it('adds the coming dates with its lead, and leaves out a holiday, saying so', async () => {
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Winter break', $1)`, [M[1]]);
    const d = await create('Monday Skills');
    expect(dates(d)).toEqual([M[0], M[2]]);
    expect(d.days[0]).toMatchObject({ start: '16:00', minutes: 90, staff: [{ staffId: id.lena, booked: false }], clients: [] });
    expect(d.weekly).toMatchObject({
      weekday: 1,
      start: '16:00',
      lead: { staffId: id.lena, name: 'Lena Lead', active: true },
      skipped: [{ date: M[1], reason: 'closed', name: 'Winter break' }],
      datesUntil: addDaysIso(M[3]!, -1),
      earlierDays: 0,
      jobOn: false,
      bookWeekly: false,
    });
    expect((await audits('program.dates_added')).at(-1)).toMatchObject({ days: 2 });

    // The holiday is taken off: its week is added.
    await t.db.query(`UPDATE clinic_holidays SET deleted_at = now()`);
    const again = (await req('POST', `/api/programs/${d.id}/dates`)).json() as ProgramDetail;
    expect(dates(again)).toEqual([M[0], M[1], M[2]]);

    const list = (await req('GET', '/api/programs')).json() as ProgramListResponse;
    expect(list.programs.find((p) => p.id === d.id)).toMatchObject({ dayCount: 3, weekly: { weekday: 1, start: '16:00', minutes: 90, endsOn: null, leadName: 'Lena Lead' } });
    await end(d);
  });

  it('refuses a pattern that can’t be, and one on a program with set dates', async () => {
    const bad = (weekly: unknown) => req('POST', '/api/programs', { name: 'X', weekly }).then((r) => r.statusCode);
    expect(await bad(pattern({ endsOn: addDaysIso(M[0]!, -7) }))).toBe(400);
    expect(await bad(pattern({ start: '23:00' }))).toBe(400);
    expect(await bad(pattern({ weekday: 8 }))).toBe(400);
    expect(await bad(pattern({ leadStaffId: id.ari }))).toBe(400);
    const camp = (await req('POST', '/api/programs', { name: 'Camp' })).json() as ProgramDetail;
    expect(camp.weekly).toBeNull();
    const res = await req('PUT', `/api/programs/${camp.id}/weekly`, { version: camp.version, ...pattern(), location: null, room: null });
    expect(res.json().error.code).toBe('not_weekly');
  });

  it('makes the first week of a group that starts later than the weeks covered', async () => {
    const d = await create('Later', { startsOn: M[10] });
    expect(dates(d)).toEqual([M[10]]);
    await end(d);
  });
});

describe('clients every week, and the job', () => {
  it('adds new dates with the group’s clients, and books them only once somebody has booked the group', async () => {
    let d = await create('Job group');
    d = await addClient(d, id.ari!, 'prepaid');
    d = await addClient(d, id.bo!, 'session', id.shared);
    expect(d.clients).toEqual([
      expect.objectContaining({ clientId: id.ari, billing: 'prepaid', staffId: null, serviceId: null, leftOn: null }),
      expect.objectContaining({ clientId: id.bo, billing: 'session', staffId: id.shared, serviceId: id.svcSkills, serviceName: 'Social Skills' }),
    ]);

    await setWeeks(4);
    let r = await runJob();
    expect(r).toMatchObject({ groupDates: 1, published: 0 });
    expect(fake.entries.size).toBe(0);
    d = await get(d.id);
    expect(dates(d)).toEqual(M.slice(0, 4));
    expect(d.days[3]!.clients).toEqual([expect.objectContaining({ clientId: id.ari, staffId: null }), expect.objectContaining({ clientId: id.bo, staffId: id.shared, serviceId: id.svcSkills, booked: false })]);

    // Booked by hand once: the lead and Bo on four dates. Ari is prepaid.
    const b = await book(d);
    expect(b).toMatchObject({ created: 8, failed: 0 });
    expect(b.detail.weekly!.bookWeekly).toBe(true);

    // From then on the job books new dates too, and a second run changes nothing.
    await t.db.query(`INSERT INTO client_time_off (client_id, starts_on, ends_on, reason) VALUES ($1, $2, $2, 'vacation')`, [id.bo, M[4]]);
    await setWeeks(6);
    r = await runJob();
    expect(r).toMatchObject({ groupDates: 2, published: 3, failed: 0 });
    d = await get(d.id);
    // Bo is away on the first of them.
    expect(d.days[4]!.clients.map((c) => c.clientId)).toEqual([id.ari]);
    expect(d.days[5]!.clients.map((c) => c.clientId)).toEqual([id.ari, id.bo]);
    expect(d.days[5]!.staff[0]).toMatchObject({ staffId: id.lena, booked: true });
    r = await runJob();
    expect(r.groupDates).toBeUndefined();
    expect(r.published).toBe(0);

    // A session deleted on purpose isn't made again; nor is a date somebody removed.
    const gone = d.days[5]!.clients.find((c) => c.clientId === id.bo)!.entryId!;
    expect((await req('DELETE', `/api/appointments/${gone}`)).statusCode).toBe(204);
    await req('DELETE', `/api/appointments/${d.days[5]!.staff[0]!.entryId}`);
    r = await runJob();
    expect(r.published).toBe(0);
    d = await get(d.id);
    const plan = planOf(d);
    plan.days = plan.days.filter((x) => x.date !== M[5]);
    d = (await req('PUT', `/api/programs/${d.id}/plan`, plan)).json() as ProgramDetail;
    r = await runJob();
    expect(r.groupDates).toBeUndefined();
    d = await get(d.id);
    expect(dates(d)).toEqual(M.slice(0, 5));
    expect(d.weekly!.skipped).toEqual([{ date: M[5], reason: 'removed', name: null }]);
    await t.db.query(`UPDATE client_time_off SET deleted_at = now()`);
    await setWeeks(3);
    await end(d);
  });

  it('leaves clients on hold off new dates, and gives a new date no therapist when the lead has left', async () => {
    let d = await create('On hold');
    d = await addClient(d, id.ari!, 'prepaid');
    d = await addClient(d, id.cy!, 'prepaid');
    await t.db.query(`UPDATE clients SET care_status = 'on_hold' WHERE id = $1`, [id.cy]);
    await t.db.query(`UPDATE staff SET active = false WHERE id = $1`, [id.lena]);
    await setWeeks(4);
    await runJob();
    d = await get(d.id);
    expect(d.days[3]).toMatchObject({ staff: [], clients: [{ clientId: id.ari }] });
    expect(d.weekly!.lead.active).toBe(false);
    await t.db.query(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [id.cy]);
    await t.db.query(`UPDATE staff SET active = true WHERE id = $1`, [id.lena]);
    await setWeeks(3);
    await end(d);
  });

  it('marks a date in the lead’s approved time off, not billed', async () => {
    await t.db.query(`INSERT INTO staff_time_off (staff_id, starts_on, ends_on, status, kind) VALUES ($1, $2, $2, 'approved', 'vacation')`, [id.lena, M[1]]);
    const d = await bookedGroup('Away');
    const { rows } = await t.db.query<{ session_status: string; billable: boolean }>(
      `SELECT session_status, billable FROM clockify_time_entries WHERE clockify_user_id = 'u-lena' AND clockify_project_id = 'pgroup' AND deleted_in_source_at IS NULL ORDER BY start_at`,
    );
    expect(rows).toEqual([
      { session_status: 'Scheduled', billable: true },
      { session_status: OFF, billable: false },
      { session_status: 'Scheduled', billable: true },
    ]);
    expect(d.days[1]!.staff[0]!.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'time_off' })]));

    // Max covers that date (Decide): the group shows him on it, booked.
    const off = d.days[1]!.staff[0]!.entryId!;
    const x = await sessionBody(off);
    const res = await req('POST', `/api/appointments/${off}/time-off`, { action: 'cover', staffId: id.max, start: x.start, location: x.location, room: x.room });
    expect(res.statusCode).toBe(200);
    expect((await get(d.id)).days.map((day) => day.staff.map((s) => [s.staffId, s.booked]))).toEqual([[[id.lena, true]], [[id.max, true]], [[id.lena, true]]]);
    await t.db.query(`UPDATE staff_time_off SET deleted_at = now()`);
    await end(d);
  });
});

describe('changing the group from now on', () => {
  it('a new lead: asks about booked dates, deletes and books them again, and leaves a covered date alone', async () => {
    let d = await bookedGroup('New lead');
    // One date was given to Max on Appointments: the program follows.
    const covered = await req('PATCH', `/api/appointments/${d.days[1]!.staff[0]!.entryId}`, { ...(await sessionBody(d.days[1]!.staff[0]!.entryId!)), staffId: id.max });
    expect(covered.statusCode).toBe(200);
    d = await get(d.id);
    expect(d.days[1]!.staff).toEqual([expect.objectContaining({ staffId: id.max, booked: true })]);

    const body = change(d, { leadStaffId: id.shared });
    const preview = (await req('POST', `/api/programs/${d.id}/weekly/preview`, body)).json() as ProgramWeeklyPreview;
    expect(preview.days.map((x) => [x.date, x.sessions])).toEqual([[M[0], 2], [M[1], 1], [M[2], 2]]);
    expect(preview.canReplace).toBe(true);
    // The preview changed nothing.
    expect((await get(d.id)).version).toBe(d.version);

    const refused = await req('PUT', `/api/programs/${d.id}/weekly`, body);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('booked_affected');

    // A note on a session goes to the one booked instead.
    const noted = d.days[0]!.staff[0]!.entryId!;
    expect((await req('POST', `/api/notes/appointment/${noted}`, { body: 'made-up note' })).statusCode).toBeLessThan(300);
    const deletedBefore = fake.deleted.length;
    const res = await req('PUT', `/api/programs/${d.id}/weekly`, { ...body, booked: 'replace' });
    expect(res.statusCode).toBe(200);
    const out = res.json() as ProgramWeeklyResult;
    expect(out).toMatchObject({ changed: 3, kept: 0, deleted: 5, rebooked: 5, failed: 0 });
    expect(fake.deleted.length - deletedBefore).toBe(5);
    expect(out.detail.days.map((x) => x.staff.map((s) => [s.staffId, s.booked]))).toEqual([[[id.shared, true]], [[id.max, true]], [[id.shared, true]]]);
    expect(out.detail.days[0]!.clients.find((c) => c.clientId === id.bo)).toMatchObject({ staffId: id.shared, booked: true });
    expect((await t.db.query(`SELECT entity_id FROM notes WHERE body = 'made-up note'`)).rows[0].entity_id).toBe(out.detail.days[0]!.staff[0]!.entryId);
    expect((await audits('program.weekly_updated')).at(-1)).toMatchObject({ fields: ['leadStaffId'], daysChanged: 3, sessionsDeleted: 5 });
    await end(d);
  });

  it('a new time or day: moves the coming dates; keep leaves booked ones as they are; a locked session keeps its date', async () => {
    let d = await bookedGroup('Move');
    const kept = (await req('PUT', `/api/programs/${d.id}/weekly`, change(d, { start: '17:00', booked: 'keep' }))).json() as ProgramWeeklyResult;
    expect(kept).toMatchObject({ changed: 0, kept: 3, deleted: 0 });
    expect(kept.detail.days.map((x) => x.start)).toEqual(['16:00', '16:00', '16:00']);
    expect(kept.detail.weekly!.start).toBe('17:00');
    await end(d);

    d = await bookedGroup('Move 2');
    const locked = d.days[2]!.staff[0]!.entryId!;
    fake.locked.add((await t.db.query<{ c: string }>(`SELECT clockify_id AS c FROM clockify_time_entries WHERE id = $1`, [locked])).rows[0]!.c);
    const moved = (await req('PUT', `/api/programs/${d.id}/weekly`, change(d, { weekday: 3, start: '15:00', minutes: 60, booked: 'replace' }))).json() as ProgramWeeklyResult;
    // The third date stays, and Bo's session on it, already deleted, is booked again at the old time.
    expect(moved).toMatchObject({ changed: 2, kept: 1, deleted: 5, rebooked: 5, failed: 1 });
    expect(moved.detail.days.map((x) => [x.date, x.start, x.minutes])).toEqual([
      [addDaysIso(M[0]!, 2), '15:00', 60],
      [addDaysIso(M[1]!, 2), '15:00', 60],
      [M[2], '16:00', 90],
    ]);
    expect(moved.detail.days.every((x) => x.staff[0]!.booked && x.clients.find((c) => c.clientId === id.bo)!.booked)).toBe(true);
    // The weeks have their date: nothing more is made.
    expect((await runJob()).groupDates).toBeUndefined();
    fake.locked.clear();
    await end(d);
  });

  it('a last date takes the later dates away, and a later one brings them back', async () => {
    let d = await create('Ends');
    let r = (await req('PUT', `/api/programs/${d.id}/weekly`, change(d, { endsOn: M[1] }))).json() as ProgramWeeklyResult;
    expect(dates(r.detail)).toEqual([M[0], M[1]]);
    r = (await req('PUT', `/api/programs/${d.id}/weekly`, change(r.detail, { endsOn: null }))).json() as ProgramWeeklyResult;
    expect(r.added).toBe(1);
    expect(dates(r.detail)).toEqual([M[0], M[1], M[2]]);
    const stale = await req('PUT', `/api/programs/${d.id}/weekly`, change(d, { endsOn: M[1] }));
    expect(stale.json().error.code).toBe('changed');
    await end(d);
  });

  it('shows what is wrong with the new time before saving', async () => {
    const d = await create('Warn');
    await t.db.query(`INSERT INTO staff_time_off (staff_id, starts_on, ends_on, status, kind) VALUES ($1, $2, $2, 'approved', 'vacation')`, [id.max, M[0]]);
    const p = (await req('POST', `/api/programs/${d.id}/weekly/preview`, change(d, { leadStaffId: id.max }))).json() as ProgramWeeklyPreview;
    expect(p.days[0]!.warnings).toEqual([{ name: 'Max Lead', warning: expect.objectContaining({ kind: 'time_off' }) }]);
    expect(p.days[1]!.warnings.filter((w) => w.warning.kind === 'time_off')).toEqual([]);
    await t.db.query(`UPDATE staff_time_off SET deleted_at = now()`);
    await end(d);
  });

  it('refuses a lead who can’t be booked with a client of the group', async () => {
    let d = await create('Avoid');
    d = await addClient(d, id.bo!, 'session');
    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [id.max, id.bo]);
    const res = await req('PUT', `/api/programs/${d.id}/weekly`, change(d, { leadStaffId: id.max }));
    expect(res.json().error.code).toBe('client_excluded');
    await t.db.query(`UPDATE staff_client_exclusions SET deleted_at = now()`);
    await end(d);
  });
});

describe('a client leaves', () => {
  it('goes off the dates from then on, stays on the ones before, and can come back', async () => {
    let d = await bookedGroup('Leaving');
    const url = `/api/programs/${d.id}/clients/${id.bo}/leave`;
    const preview = (await req('POST', `${url}/preview`, { version: d.version, from: M[1] })).json() as ProgramWeeklyPreview;
    expect(preview.days.map((x) => [x.date, x.to, x.sessions])).toEqual([[M[1], null, 1], [M[2], null, 1]]);
    expect((await req('POST', url, { version: d.version, from: M[1] })).json().error.code).toBe('booked_affected');
    const r = (await req('POST', url, { version: d.version, from: M[1], booked: 'replace' })).json() as ProgramWeeklyResult;
    expect(r).toMatchObject({ changed: 2, deleted: 2, rebooked: 0, failed: 0 });
    d = r.detail;
    expect(d.days.map((x) => x.clients.length)).toEqual([2, 1, 1]);
    expect(d.clients.find((c) => c.clientId === id.bo)!.leftOn).toBe(M[1]);
    expect((await audits('program.client_left')).at(-1)).toMatchObject({ clientId: id.bo, daysChanged: 2, sessionsDeleted: 2 });

    // New dates come without them.
    await setWeeks(4);
    await runJob();
    d = await get(d.id);
    expect(d.days[3]!.clients.map((c) => c.clientId)).toEqual([id.ari]);

    // They stay after all: on the dates added from now on.
    d = ((await req('POST', url, { version: d.version, from: null })).json() as ProgramWeeklyResult).detail;
    expect(d.clients.find((c) => c.clientId === id.bo)!.leftOn).toBeNull();
    await setWeeks(5);
    await runJob();
    d = await get(d.id);
    expect(d.days[4]!.clients.map((c) => c.clientId)).toEqual([id.ari, id.bo]);
    await setWeeks(3);
    await end(d);
  });
});

describe('earlier dates', () => {
  it('are kept out of the page and of a save, and can be read', async () => {
    let d = await create('History');
    d = await addClient(d, id.ari!, 'prepaid');
    const past = addDaysIso(M[0]!, -21);
    const day = await one(`INSERT INTO program_days (program_id, on_date, weekly_on, start_time, minutes) VALUES ($1, $2, $2, '16:00', 90) RETURNING id`, [d.id, past]);
    await t.db.query(`INSERT INTO program_day_clients (day_id, program_client_id) SELECT $1, id FROM program_clients WHERE program_id = $2`, [day, d.id]);
    await t.db.query(`INSERT INTO program_day_staff (day_id, staff_id, clockify_entry_id) VALUES ($1, $2, 'old-entry')`, [day, id.lena]);
    d = await get(d.id);
    expect(dates(d)).toEqual(M.slice(0, 3));
    expect(d.weekly!.earlierDays).toBe(1);

    // Taking Ari off the list keeps them on the date they came.
    const plan = planOf(d);
    plan.clients = [];
    for (const x of plan.days) x.clients = [];
    d = (await req('PUT', `/api/programs/${d.id}/plan`, plan)).json() as ProgramDetail;
    expect(d.clients).toEqual([]);
    const earlier = (await req('GET', `/api/programs/${d.id}?earlier=true`)).json() as ProgramDetail;
    expect(earlier.days).toEqual([expect.objectContaining({ date: past, staff: [expect.objectContaining({ staffId: id.lena })], clients: [expect.objectContaining({ clientId: id.ari })] })]);
    const bad = await req('PUT', `/api/programs/${d.id}/plan`, { version: d.version, clients: [], days: [{ date: past, start: '16:00', minutes: 90, staffIds: [], clients: [] }] });
    expect(bad.statusCode).toBe(400);

    // An earlier booking doesn't lock the details, but the group can't be deleted any more.
    expect((await req('PATCH', `/api/programs/${d.id}`, { tagId: 'tagg', tagName: 'Group 2' })).statusCode).toBe(200);
    const del = await req('DELETE', `/api/programs/${d.id}`);
    expect(del.statusCode).toBe(409);
    expect(del.json().error.message).toContain('last date');

    // Added again, Ari is back every week.
    d = await addClient(await get(d.id), id.ari!, 'prepaid');
    expect(d.clients).toEqual([expect.objectContaining({ clientId: id.ari, leftOn: null })]);
    await end(d);
  });
});

describe('who can see and do what', () => {
  it('no billing: no counts, and booked dates can only be kept; therapists see their own dates', async () => {
    const d = await bookedGroup('Access');
    const mine = await get(d.id, 'noBill');
    expect(mine.clients.every((c) => !('billing' in c) && !('serviceId' in c) && !('staffId' in c))).toBe(true);
    const body = change(d, { start: '15:00', version: mine.version });
    const p = (await req('POST', `/api/programs/${d.id}/weekly/preview`, body, 'noBill')).json() as ProgramWeeklyPreview;
    expect(p.canReplace).toBe(false);
    expect(p.days.every((x) => x.booked && x.sessions === null)).toBe(true);
    expect((await req('PUT', `/api/programs/${d.id}/weekly`, { ...body, booked: 'replace' }, 'noBill')).json().error.code).toBe('cant_replace');

    const own = await get(d.id, 'lena');
    expect(own.canEdit).toBe(false);
    expect(own.days).toHaveLength(3);
    expect(own.weekly).toMatchObject({ weekday: 1, lead: { name: 'Lena Lead' } });
    expect(own.weekly).not.toHaveProperty('bookWeekly');
    for (const who of ['lena', 'accountant']) {
      expect((await req('PUT', `/api/programs/${d.id}/weekly`, body, who)).statusCode).toBe(403);
      expect((await req('POST', `/api/programs/${d.id}/weekly/preview`, body, who)).statusCode).toBe(403);
      expect((await req('POST', `/api/programs/${d.id}/clients/${id.bo}/leave`, { version: d.version, from: M[0] }, who)).statusCode).toBe(403);
      expect((await req('POST', `/api/programs/${d.id}/dates`, undefined, who)).statusCode).toBe(403);
    }
    await end(d);
  });
});
