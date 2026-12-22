import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppointmentCreateResult, AppointmentDetail, AppointmentsFacetsResponse, AppointmentsResponse, CalendarResponse, EditOptions } from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { nextMonday } from '../src/lib/auto-sessions.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Session type: Standing, One-time or Coverage, and who was covered. */

const WS = 'ws-type';
const pw = 'password-1234';
const FIELD = 'f-type';
const TAGS = [{ id: 'g1', name: 'Coverage' }, { id: 'g2', name: 'Community' }];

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
  options = ['Standing', 'One-time', 'Coverage'];
  listProjects = async () => [{ id: 'p1', name: 'Client One' }, { id: 'p2', name: 'Client Two' }];
  listTasks = async () => [{ id: 'tot', name: 'OT - Clinic' }];
  listTags = async () => TAGS;
  listCustomFields = async () => [{ id: FIELD, name: 'Session Type', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: this.options, defaultValue: null }];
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
let W: string; // A Monday.
const staff: Record<string, string> = {};

const send = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object, h = owner) => t.app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
const at = async (date: string, time: string) => (await t.db.query<{ s: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s`, [date, time, tz])).rows[0]!.s;
const span = async (date: string, time: string) => {
  const s = await at(date, time);
  return { start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() };
};
const book = async (date: string, time: string, extra: object = {}, who = 'Ann', projectId = 'p1') => {
  const r = await send('POST', '/api/appointments', { staffId: staff[who], projectId, taskId: 'tot', tagIds: [], location: null, room: null, sessions: [await span(date, time)], ...extra });
  return { status: r.statusCode, body: r.json() as AppointmentCreateResult & { error?: { code: string } } };
};
const detail = async (id: string) => (await send('GET', `/api/appointments/${id}`)).json() as AppointmentDetail;
const patch = async (id: string, change: object) => {
  const d = await detail(id);
  return send('PATCH', `/api/appointments/${id}`, { projectId: d.projectId, taskId: d.taskId, start: d.startAt, end: d.endAt, tagIds: d.tagIds, location: d.location, room: d.room, ...change });
};
const info = (d: AppointmentDetail) => ({ type: d.type, coveringFor: d.coveringFor?.name, movedFrom: d.movedFrom, typeFixed: d.typeFixed });
/** What Clockify has in the Session Type field of our session. */
const inClockify = async (id: string) => {
  const c = (await t.db.query<{ c: string }>(`SELECT clockify_id AS c FROM clockify_time_entries WHERE id = $1`, [id])).rows[0]!.c;
  return fake.entries.get(c)?.fields.find((f) => f.customFieldId === FIELD)?.value ?? null;
};
/** A session synced from Clockify, not made here. */
const synced = async (date: string, time: string, o: { type?: string; tags?: string[]; user?: string; project?: string } = {}) => {
  const s = await at(date, time);
  const c = `s${++fake.seq}`;
  const fields = o.type ? [{ customFieldId: FIELD, value: o.type }] : [];
  const tags = TAGS.filter((g) => o.tags?.includes(g.name));
  const iso = { start: s.toISOString(), end: new Date(s.getTime() + 3_600_000).toISOString() };
  fake.entries.set(c, { id: c, user: o.user ?? 'u-Ann', projectId: o.project ?? 'p1', taskId: 'tot', billable: true, tagIds: tags.map((g) => g.id), ...iso, fields });
  const raw = { _id: c, description: '', projectId: o.project ?? 'p1', taskId: 'tot', billable: true, tags: tags.map((g) => ({ _id: g.id, name: g.name })), timeInterval: iso, customFields: fields };
  return (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, project_name, clockify_task_id, clockify_user_id, user_name, task_name, start_at, end_at, duration_seconds, billable, tags, session_type, raw, source_hash)
       VALUES ($1, $2, $3, 'Client One', 'tot', $4, 'Ann', 'OT - Clinic', $5, $6, 3600, true, $7, $8, $9, 'h') RETURNING id`,
      [WS, c, o.project ?? 'p1', o.user ?? 'u-Ann', iso.start, iso.end, o.tags ?? [], o.type ?? null, JSON.stringify(raw)],
    )
  ).rows[0]!.id;
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_TYPE_FIELD_ID: FIELD }, null, fake as unknown as ClockifyClient);
  tz = t.config.timeZone;
  await createUser(t.db, { email: 'owner@example.test', name: 'Owner', role: 'owner', password: pw }, { userId: null, via: 'cli' });
  owner = await signIn(t, 'owner@example.test', pw);
  W = nextMonday(clinicToday(tz));
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const n of ['Ann', 'Ben', 'Cat'])
    staff[n] = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${n}`, n])).rows[0]!.id;
  await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client')`, [WS]);
  await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One'), ($1, 'p2', 'Client Two')`, [WS]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id) SELECT c.id, s.id FROM clients c, services s`);
});
afterAll(async () => t?.close());

describe('booking', () => {
  it('says the clinic can pick types', async () => {
    expect(((await send('GET', `/api/appointments/edit-options?workspaceId=${WS}`)).json() as EditOptions).typesOn).toBe(true);
  });

  it('is One-time for a single session, and saved in Clockify', async () => {
    const id = (await book(W, '09:00')).body.results[0]!.id!;
    expect(info(await detail(id))).toEqual({ type: 'one_time' });
    expect(await inClockify(id)).toBe('One-time');
  });

  it('is Coverage with who was covered when asked, or not set', async () => {
    const id = (await book(W, '10:00', { type: 'coverage', coveringFor: staff.Ben })).body.results[0]!.id!;
    expect(info(await detail(id))).toEqual({ type: 'coverage', coveringFor: 'Ben' });
    expect(await inClockify(id)).toBe('Coverage');
    const none = (await book(W, '11:00', { type: null })).body.results[0]!.id!;
    expect(info(await detail(none))).toEqual({});
    expect(await inClockify(none)).toBeNull();
  });

  it('refuses covering for themselves, and an unknown therapist', async () => {
    expect((await book(W, '12:00', { type: 'coverage', coveringFor: staff.Ann })).body.error!.code).toBe('covers_self');
    expect((await book(W, '12:00', { type: 'coverage', coveringFor: '00000000-0000-4000-8000-000000000000' })).status).toBe(400);
  });
});

describe('sessions that came from Clockify', () => {
  it('reads the field, then an old Coverage tag, else it isn’t set', async () => {
    expect(info(await detail(await synced(W, '13:00', { type: 'Coverage' })))).toEqual({ type: 'coverage' });
    expect(info(await detail(await synced(W, '14:00', { type: 'one time' })))).toEqual({ type: 'one_time' });
    expect(info(await detail(await synced(W, '15:00', { tags: ['Coverage'] })))).toEqual({ type: 'coverage' });
    expect(info(await detail(await synced(W, '16:00', { tags: ['Community'] })))).toEqual({});
    // The field wins over the tag.
    expect(info(await detail(await synced(W, '17:00', { type: 'One-time', tags: ['Coverage'] })))).toEqual({ type: 'one_time' });
  });

  it('is changed by hand, keeps the rest, and clears who was covered with it', async () => {
    const id = await synced(W, '18:00', { tags: ['Community'] });
    let r = await patch(id, { type: 'coverage', coveringFor: staff.Cat });
    expect(r.statusCode).toBe(200);
    expect(info(r.json())).toEqual({ type: 'coverage', coveringFor: 'Cat' });
    expect(await inClockify(id)).toBe('Coverage');
    expect((r.json() as AppointmentDetail).tags).toEqual(['Community']);
    // Only who was covered: nothing to write to Clockify.
    r = await patch(id, { coveringFor: staff.Ben });
    expect(info(r.json())).toEqual({ type: 'coverage', coveringFor: 'Ben' });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id]);
    expect(rows[0].metadata).toEqual({ changed: ['coveringFor'] });
    r = await patch(id, { type: null });
    expect(info(r.json())).toEqual({});
    expect(await inClockify(id)).toBe('');
    expect((await patch(id, { coveringFor: staff.Ben })).json().error.code).toBe('not_coverage');
    // An edit that doesn't mention the type leaves it alone.
    await patch(id, { type: 'one_time' });
    expect(info((await patch(id, { tagIds: [] })).json())).toEqual({ type: 'one_time' });
  });

  it('changes many at once', async () => {
    const ids = [await synced(addDaysIso(W, 1), '09:00'), await synced(addDaysIso(W, 1), '10:00')];
    const r = (await send('POST', '/api/appointments/bulk-update', { ids, changes: { type: 'coverage', coveringFor: staff.Ben } })).json();
    expect(r).toMatchObject({ updated: 2, failed: 0 });
    for (const id of ids) expect(info(await detail(id))).toEqual({ type: 'coverage', coveringFor: 'Ben' });
  });
});

describe('sessions of a standing session', () => {
  let ids: string[];
  const T = () => addDaysIso(W, 2);
  beforeAll(async () => {
    const sessions = [];
    for (const i of [0, 7, 14, 21]) sessions.push(await span(addDaysIso(T(), i), '09:00'));
    const r = await send('POST', '/api/appointments', {
      staffId: staff.Ann, projectId: 'p2', taskId: 'tot', tagIds: [], location: null, room: null, sessions, standing: { weekdays: [3], startsOn: T(), endsOn: null, skip: [] },
    });
    expect(r.statusCode).toBe(200);
    ids = (r.json() as AppointmentCreateResult).results.map((x) => x.id!);
  });
  const current = async (i: number) =>
    (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_project_id = 'p2' AND deleted_in_source_at IS NULL AND (start_at AT TIME ZONE $1)::date = $2::date`, [tz, addDaysIso(T(), 7 * i)])).rows[0]!.id;

  it('are Standing, in Clockify too, and the type can’t be picked by hand', async () => {
    expect(info(await detail(ids[0]!))).toEqual({ type: 'standing', typeFixed: true });
    expect(await inClockify(ids[0]!)).toBe('Standing');
    const r = await patch(ids[0]!, { type: 'one_time' });
    expect([r.statusCode, r.json().error.code]).toEqual([409, 'type_fixed']);
  });

  it('say where they were moved from when one changes its time', async () => {
    const r = await patch(ids[0]!, await span(addDaysIso(T(), 1), '11:00'));
    expect(info(r.json())).toEqual({ type: 'standing', movedFrom: { weekday: 3, start: '09:00' }, typeFixed: true });
  });

  it('become Coverage for the standing therapist when one is given to someone else, and Standing again when given back', async () => {
    let r = await patch(ids[1]!, { staffId: staff.Ben });
    expect(r.statusCode).toBe(200);
    expect(info(r.json())).toEqual({ type: 'coverage', coveringFor: 'Ann', typeFixed: true });
    const covered = await current(1);
    expect(covered).not.toBe(ids[1]);
    expect(await inClockify(covered)).toBe('Coverage');
    // To a third person: still covering for Ann.
    r = await patch(covered, { staffId: staff.Cat });
    expect(info(r.json())).toEqual({ type: 'coverage', coveringFor: 'Ann', typeFixed: true });
    r = await patch(await current(1), { staffId: staff.Ann });
    expect(info(r.json())).toEqual({ type: 'standing', typeFixed: true });
    expect(await inClockify(await current(1))).toBe('Standing');
  });

  it('stay Standing when the standing session itself changes hands', async () => {
    const r = await patch(ids[2]!, { staffId: staff.Ben, scope: 'following' });
    expect(r.statusCode).toBe(200);
    for (const i of [2, 3]) {
      const id = await current(i);
      expect(info(await detail(id))).toEqual({ type: 'standing', typeFixed: true });
      expect(await inClockify(id)).toBe('Standing');
    }
    expect((await patch(await current(3), { type: 'coverage', scope: 'following' })).json().error.code).toBe('scope_type');
  });
});

describe('a session without a standing session, given to someone else', () => {
  it('keeps its type unless the form says it’s coverage, and follows the new entry', async () => {
    const D = addDaysIso(W, 4);
    const one = await synced(D, '09:00', { type: 'One-time' });
    expect(info((await patch(one, { staffId: staff.Ben })).json())).toEqual({ type: 'one_time' });
    const two = await synced(D, '11:00');
    const r = (await patch(two, { staffId: staff.Ben, type: 'coverage', coveringFor: staff.Ann })).json() as AppointmentDetail;
    expect(info(r)).toEqual({ type: 'coverage', coveringFor: 'Ann' });
    // Someone else takes it: still for Ann. Back to Ann: not coverage.
    const three = (await patch(r.id, { staffId: staff.Cat })).json() as AppointmentDetail;
    expect(info(three)).toEqual({ type: 'coverage', coveringFor: 'Ann' });
    expect(info((await patch(three.id, { staffId: staff.Ann })).json())).toEqual({});
  });
});

describe('the table, facets, calendar and export', () => {
  const range = async () => ({ from: (await at(W, '00:00')).toISOString(), to: (await at(addDaysIso(W, 1), '00:00')).toISOString() });
  const query = async (item: object, more: object = {}) =>
    (await send('POST', '/api/appointments/query', { ...(await range()), filter: { match: 'all', items: [item] }, ...more })).json() as AppointmentsResponse;

  it('filters by type and by who was covered, and groups', async () => {
    const cov = await query({ field: 'type', op: 'is', values: ['coverage'] });
    expect(cov.appointments.map((a) => a.coveringFor?.name ?? null).sort()).toEqual(['Ben', null, null]);
    expect((await query({ field: 'coveringFor', op: 'is', values: ['Ben'] })).appointments).toHaveLength(1);
    expect((await query({ field: 'type', op: 'is_empty' })).appointments.every((a) => a.type === undefined)).toBe(true);
    const g = await query({ field: 'type', op: 'is_not_empty' }, { groupBy: 'type', sort: { key: 'type', dir: 'asc' } });
    expect(g.groups!.map((x) => x.key)).toEqual(['coverage', 'one_time']);
  });

  it('counts them for the filter', async () => {
    const f = (await send('POST', '/api/appointments/facets', await range())).json() as AppointmentsFacetsResponse;
    expect(f.type.find((b) => b.value === 'coverage')!.count).toBe(3);
    expect(f.coveringFor).toEqual([{ value: 'Ben', count: 1 }, { value: null, count: 2 }]);
  });

  it('is on the calendar and in the export', async () => {
    const cr = await send('POST', '/api/calendar/query', { ...(await range()), view: 'staff' });
    expect(cr.json().error).toBeUndefined();
    const c = cr.json() as CalendarResponse;
    expect(c.sessions.filter((s) => s.type === 'coverage').map((s) => s.coveringFor?.name)).toContain('Ben');
    const r = await send('POST', '/api/appointments/export', { scope: 'all', columns: ['client', 'type', 'coveringFor'], query: await range() });
    expect(r.statusCode).toBe(200);
  });
});

describe('publishing a draft week', () => {
  it('marks sessions from standing ones, and leaves the others not set', async () => {
    const P = addDaysIso(W, 35);
    const client = (await t.db.query(`SELECT id FROM clients WHERE clockify_project_id = 'p1'`)).rows[0].id;
    const service = (await t.db.query(`SELECT id FROM services`)).rows[0].id;
    const standing = (await t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 1, '09:00', 60, $4) RETURNING id`, [client, service, staff.Ann, W])).rows[0].id;
    const week = (await t.db.query(`INSERT INTO schedule_weeks (week_start, source, status) VALUES ($1, 'empty', 'ready') RETURNING id`, [P])).rows[0].id;
    const draft = (who: string, link: string | null, day: number, time: string) =>
      t.db.query(`INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, $6, $7, 60)`, [week, link, client, service, staff[who], addDaysIso(P, day), time]);
    await draft('Ben', standing, 0, '09:00');
    await draft('Ann', null, 1, '09:00');
    const r = await send('POST', `/api/schedule/weeks/${P}/publish`);
    expect(r.statusCode).toBe(200);
    const { rows } = await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE start_at >= ($1::date)::timestamp AT TIME ZONE $2 ORDER BY start_at`, [P, tz]);
    expect(info(await detail(rows[0]!.id))).toEqual({ type: 'coverage', coveringFor: 'Ann', typeFixed: true });
    expect(await inClockify(rows[0]!.id)).toBe('Coverage');
    expect(info(await detail(rows[1]!.id))).toEqual({});
  });
});

describe('copying a week', () => {
  it('leaves one-time sessions out, and gives coverage back to who was covered', async () => {
    const L = addDaysIso(W, 70); // The week copied; the draft is for the next one.
    const kept = await synced(L, '09:00');
    await synced(L, '10:00', { type: 'One-time' });
    const cover = await synced(L, '11:00', { type: 'Coverage', user: 'u-Ben' });
    await t.db.query(`INSERT INTO session_coverage (entry_id, covered_staff_id) VALUES ($1, $2)`, [cover, staff.Cat]);
    await synced(L, '12:00', { type: 'Coverage', user: 'u-Ben' }); // Not known for whom.
    const next = addDaysIso(L, 7);
    const r = (await send('POST', '/api/schedule/weeks', { weekStart: next, source: 'last_week' })).json();
    expect(r).toMatchObject({ oneOff: 2, givenBack: 1 });
    // One of p1's weekly standing sessions isn't in it: only what was in Clockify is copied.
    expect(r.sessions.map((s: { start: string; staffName: string }) => [s.start, s.staffName])).toEqual([['09:00', 'Ann'], ['11:00', 'Cat']]);
    expect(kept).toBeTruthy();
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'schedule.week_created' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ sessions: 2, oneOff: 2, givenBack: 1 });
  });

  it('from an earlier draft gives a covered standing session back too', async () => {
    const next = addDaysIso(W, 84);
    const service = (await t.db.query(`SELECT id FROM services`)).rows[0].id;
    const client = (await t.db.query(`SELECT id FROM clients WHERE clockify_project_id = 'p1'`)).rows[0].id;
    const st = (await t.db.query(`SELECT id FROM standing_sessions WHERE client_id = $1`, [client])).rows[0].id;
    const week = (await t.db.query(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'empty') RETURNING id`, [next])).rows[0].id;
    await t.db.query(`INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, $6, '09:00', 60)`, [week, st, client, service, staff.Ben, next]);
    const r = (await send('POST', '/api/schedule/weeks', { weekStart: addDaysIso(next, 7), source: 'draft', copyFrom: next })).json();
    expect(r.givenBack).toBe(1);
    expect(r.sessions.map((s: { staffName: string }) => s.staffName)).toEqual(['Ann']);
  });

  it('flags coverage that repeats last week’s, unless whoever is covered is off', async () => {
    const D = addDaysIso(W, 9);
    await synced(addDaysIso(D, -7), '16:00', { type: 'Coverage', user: 'u-Ben' });
    const again = await synced(D, '16:00', { type: 'Coverage', user: 'u-Ben' });
    const kinds = async () => ((await send('GET', `/api/appointments/${again}/warnings`)).json().warnings as { kind: string }[]).map((w) => w.kind);
    expect(await kinds()).toContain('coverage_again');
    await patch(again, { coveringFor: staff.Cat });
    expect(await kinds()).toContain('coverage_again');
    await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $2, $2)`, [staff.Cat, D]);
    expect(await kinds()).not.toContain('coverage_again');
  });
});

describe('who covers whom', () => {
  const D = () => addDaysIso(W, 15); // A Tuesday.
  let off: string;
  beforeAll(async () => {
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) SELECT id, (SELECT id FROM services) FROM staff`);
    // Cat is off: one session still hers, one covered by Ann, one of her coverages cancelled.
    await synced(D(), '09:00', { user: 'u-Cat' });
    for (const [time, status] of [['10:00', null], ['11:00', 'Therapist Cancellation']] as const) {
      const e = await synced(D(), time, { type: 'Coverage' });
      await t.db.query(`INSERT INTO session_coverage (entry_id, covered_staff_id) VALUES ($1, $2)`, [e, staff.Cat]);
      if (status) await t.db.query(`UPDATE clockify_time_entries SET session_status = $2 WHERE id = $1`, [e, status]);
    }
    off = (await send('POST', `/api/staff/${staff.Cat}/time-off`, { kind: 'vacation', startsOn: D(), endsOn: D(), note: null })).json().id;
  });

  it('time off says how many are still booked and how many are covered', async () => {
    const list = (await send('GET', `/api/staff/${staff.Cat}/time-off`)).json().timeOff as { id: string; bookedSessions: number; coveredSessions: number; nextBookedOn: string | null }[];
    expect(list.find((x) => x.id === off)).toMatchObject({ bookedSessions: 1, coveredSessions: 1, nextBookedOn: D() });
  });

  it('sick-day cover lists what’s covered, and who covered the client before', async () => {
    const past = addDaysIso(clinicToday(tz), -9);
    for (const d of [past, addDaysIso(past, -7)]) await synced(d, '09:00', { type: 'Coverage', user: 'u-Ben' });
    const r = (await send('POST', '/api/cover', { staffId: staff.Cat, date: D() })).json();
    expect(r.covered).toMatchObject([{ start: '10:00', end: '11:00', clientName: 'Client One', staffName: 'Ann' }]);
    expect(r.sessions.map((s: { start: string }) => s.start)).toEqual(['09:00']);
    const ben = r.sessions[0].candidates.find((c: { name: string }) => c.name === 'Ben');
    expect(ben.coveredBefore).toEqual({ count: 2, lastOn: past });
    expect(r.sessions[0].candidates.find((c: { name: string }) => c.name === 'Ann').coveredBefore).toBeUndefined();
  });
});

describe('without the field', () => {
  it('can’t be picked, but standing and tags still say it', async () => {
    fake.options = ['Something else'];
    const saved = t.config.clockify.typeFieldId;
    (t.config.clockify as { typeFieldId: string | null }).typeFieldId = null;
    expect(((await send('GET', `/api/appointments/edit-options?workspaceId=${WS}`)).json() as EditOptions).typesOn).toBe(false);
    const id = await synced(addDaysIso(W, 5), '09:00', { tags: ['Coverage'] });
    expect(info(await detail(id))).toEqual({ type: 'coverage' });
    expect((await patch(id, { type: 'one_time' })).json().error.code).toBe('not_configured');
    const single = await book(addDaysIso(W, 5), '11:00');
    expect(single.body.created).toBe(1);
    (t.config.clockify as { typeFieldId: string | null }).typeFieldId = saved;
  });
});
