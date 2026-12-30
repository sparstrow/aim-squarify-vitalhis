import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DraftSession, DraftWeek } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-drafts';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-01-04 and 2027-01-11 are Mondays. Clinic time is America/Toronto (UTC-5 in January).
const WEEK = '2027-01-11';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let other: string;
let ot: string;
let speech: string;
let ann: string;
let bob: string;
let standingMon: string;
let standingWed: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_type, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const week = async (w = WEEK) => {
  const res = await req('GET', `/api/schedule/weeks/${w}`, h.scheduler!);
  expect(res.statusCode).toBe(200);
  return res.json() as DraftWeek;
};
const brief = (s: DraftSession) => [s.clientName, s.serviceName, s.staffName, s.date, s.start, s.minutes];
const standing = async (id: string) =>
  (
    await t.db.query(
      `SELECT staff_id, weekday, left(start_time::text, 5) AS start, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(ends_on, 'YYYY-MM-DD') AS ends_on, deleted_at IS NOT NULL AS deleted
         FROM standing_sessions WHERE id = $1`,
      [id],
    )
  ).rows[0];
let entry = 0;
const clockify = (project: string, user: string, task: string, start: string, end: string) =>
  t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, '{}', 'h')`,
    [WS, `e${++entry}`, project, user, task, start, end],
  );

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const svc = async (name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  ot = await svc('OT - Clinic');
  speech = await svc('Speech Therapy');
  const cl = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!.id;
  client = await cl('p1', 'Client One');
  other = await cl('p2', 'Client Two');
  for (const [c, s] of [
    [client, ot],
    [client, speech],
    [other, ot],
  ]) {
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [c, s]);
  }
  const st = async (u: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!
      .id;
  ann = await st('u-ann', 'Ann');
  bob = await st('u-bob', 'Bob');
  const ss = async (c: string, staff: string, weekday: number, start: string, startsOn: string, endsOn: string | null = null) =>
    (
      await t.db.query<{ id: string }>(
        `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on, ends_on)
         VALUES ($1, $2, $3, $4, $5, 120, 'Brampton', $6, $7) RETURNING id`,
        [c, ot, staff, weekday, start, startsOn, endsOn],
      )
    ).rows[0]!.id;
  standingMon = await ss(client, ann, 1, '09:00', '2026-12-01');
  standingWed = await ss(client, ann, 3, '13:00', '2026-12-01');
  // Ended before the week: not drafted. Starts after: not drafted.
  await ss(other, bob, 2, '10:00', '2026-12-01', '2027-01-05');
  await ss(other, bob, 4, '10:00', '2027-02-01');
  // Already in Clockify (from a weekly series): Ann with Client One, Wednesday 13:00 local = 18:00 UTC.
  await clockify('p1', 'u-ann', 'OT - Clinic', '2027-01-13T18:00:00Z', '2027-01-13T20:00:00Z');
  // Last week in Clockify: Bob with Client Two, Tuesday Jan 5 10:02–11:01 local; and an internal task (not copied).
  await clockify('p2', 'u-bob', 'OT - Clinic', '2027-01-05T15:02:00Z', '2027-01-05T16:01:00Z');
  await clockify('p2', 'u-bob', 'Admin', '2027-01-05T17:00:00Z', '2027-01-05T18:00:00Z');
});
afterAll(async () => t?.close());

describe('draft weeks', () => {
  it('is for schedule.plan only: therapists never see drafts', async () => {
    expect((await req('GET', `/api/schedule/weeks/${WEEK}`, h.staff!)).statusCode).toBe(403);
    expect((await req('POST', '/api/schedule/weeks', h.staff!, { weekStart: WEEK, source: 'empty' })).statusCode).toBe(403);
    expect((await req('GET', '/api/schedule/weeks', h.staff!)).statusCode).toBe(403);
  });

  it('has no draft until one is started, and weeks start on a Monday', async () => {
    expect(await week()).toEqual({ weekStart: WEEK, week: null, sessions: [] });
    expect((await lastAudit('schedule.week_viewed')).metadata).toEqual({ weekStart: WEEK, sessions: 0, toCheck: 0 });
    expect((await req('GET', '/api/schedule/weeks/2027-01-12', h.scheduler!)).statusCode).toBe(400);
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: '2027-01-12', source: 'empty' })).statusCode).toBe(400);
  });

  it('builds from standing sessions, linking ones already in Clockify instead of drafting them twice', async () => {
    const res = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: WEEK, source: 'standing' });
    expect(res.statusCode).toBe(201);
    const body = res.json() as DraftWeek;
    expect(body.week).toMatchObject({ status: 'draft', source: 'standing' });
    expect(body.linked).toBe(1);
    expect(body.sessions.map(brief)).toEqual([['Client One', 'OT - Clinic', 'Ann', '2027-01-11', '09:00', 120]]);
    expect(body.sessions[0]).toMatchObject({ standingSessionId: standingMon, startAt: '2027-01-11T14:00:00.000Z', endAt: '2027-01-11T16:00:00.000Z', location: 'Brampton' });
    expect(await lastAudit('schedule.week_created')).toEqual({ entity_type: 'schedule_weeks', metadata: { weekStart: WEEK, source: 'standing', sessions: 1, linked: 1, away: 0, closed: 0 } });
    // Once only.
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: WEEK, source: 'empty' })).statusCode).toBe(409);
    expect((await req('GET', '/api/schedule/weeks', h.scheduler!)).json()).toEqual({ weeks: [{ weekStart: WEEK, status: 'draft', sessions: 1 }] });
  });

  it('copies last week’s client sessions from Clockify, rounded to 5 minutes', async () => {
    const res = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: '2027-01-18', source: 'last_week' });
    expect(res.statusCode).toBe(201);
    // Jan 18's last week (Jan 11–17) holds only the linked Wednesday session in Clockify.
    expect((res.json() as DraftWeek).sessions.map(brief)).toEqual([['Client One', 'OT - Clinic', 'Ann', '2027-01-20', '13:00', 120]]);
    // A copy of that draft a week later keeps the days and times.
    const copy = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: '2027-01-25', source: 'draft', copyFrom: '2027-01-18' });
    expect(copy.statusCode).toBe(201);
    expect((copy.json() as DraftWeek).sessions.map(brief)).toEqual([['Client One', 'OT - Clinic', 'Ann', '2027-01-27', '13:00', 120]]);
    // A client who stopped isn't copied, from Clockify or from a draft.
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE name = 'Client One'`);
    for (const [weekStart, body] of [['2027-01-18', { source: 'last_week' }], ['2027-02-01', { source: 'draft', copyFrom: '2027-01-25' }]] as const) {
      if (weekStart === '2027-01-18') await req('DELETE', `/api/schedule/weeks/${weekStart}`, h.scheduler!);
      const none = (await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart, ...body })).json() as DraftWeek;
      expect(none).toMatchObject({ sessions: [], away: 1 });
      await req('DELETE', `/api/schedule/weeks/${weekStart}`, h.scheduler!);
    }
    await t.db.query(`UPDATE clients SET care_status = 'active' WHERE name = 'Client One'`);
    await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: '2027-01-18', source: 'last_week' });
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: '2027-02-01', source: 'draft', copyFrom: '2027-03-01' })).statusCode).toBe(404);
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: '2027-02-01', source: 'draft' })).statusCode).toBe(400);
  });

  it('copies the week before from Clockify with times rounded, leaving internal tasks out', async () => {
    // A draft for Jan 11 exists; discard it and copy Jan 4–10 instead.
    expect((await req('DELETE', `/api/schedule/weeks/${WEEK}`, h.scheduler!)).statusCode).toBe(200);
    expect((await lastAudit('schedule.week_discarded')).metadata).toEqual({ weekStart: WEEK, sessions: 1 });
    expect((await week()).week).toBeNull();
    const res = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: WEEK, source: 'last_week' });
    expect((res.json() as DraftWeek).sessions.map(brief)).toEqual([['Client Two', 'OT - Clinic', 'Bob', '2027-01-12', '10:00', 60]]);
    expect((res.json() as DraftWeek).sessions[0]!.standingSessionId).toBeNull();
    await req('DELETE', `/api/schedule/weeks/${WEEK}`, h.scheduler!);
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: WEEK, source: 'standing' })).statusCode).toBe(201);
  });

  it('adds a session for this week only, checking the service, therapist and day', async () => {
    const body = { clientId: other, serviceId: ot, staffId: bob, date: '2027-01-12', start: '10:00', minutes: 60, location: null, room: null };
    const res = await req('POST', `/api/schedule/weeks/${WEEK}/sessions`, h.scheduler!, body);
    expect(res.statusCode).toBe(201);
    expect((res.json() as DraftWeek).sessions.map(brief)).toEqual([
      ['Client One', 'OT - Clinic', 'Ann', '2027-01-11', '09:00', 120],
      ['Client Two', 'OT - Clinic', 'Bob', '2027-01-12', '10:00', 60],
    ]);
    expect((await lastAudit('schedule.draft_session_created')).metadata).toMatchObject({ weekStart: WEEK, clientId: other, staffId: bob });
    expect((await req('POST', `/api/schedule/weeks/${WEEK}/sessions`, h.scheduler!, { ...body, serviceId: speech })).json().error.code).toBe('service_not_taken');
    expect((await req('POST', `/api/schedule/weeks/${WEEK}/sessions`, h.scheduler!, { ...body, date: '2027-01-18' })).json().error.code).toBe('date_outside_week');
    expect((await req('POST', `/api/schedule/weeks/2027-02-01/sessions`, h.scheduler!, body)).statusCode).toBe(404);
  });

  it('moves a session to another therapist for this week only, leaving the standing session as it was', async () => {
    const before = await week();
    const s = before.sessions.find((x) => x.standingSessionId === standingMon)!;
    const res = await req('PUT', `/api/schedule/weeks/${WEEK}/sessions/${s.id}`, h.scheduler!, {
      serviceId: ot,
      staffId: bob,
      date: s.date,
      start: s.start,
      minutes: s.minutes,
      location: s.location,
      room: s.room,
      scope: 'week',
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as DraftWeek).sessions.find((x) => x.id === s.id)!.staffName).toBe('Bob');
    expect(await standing(standingMon)).toMatchObject({ staff_id: ann, starts_on: '2026-12-01', ends_on: null, deleted: false });
    expect((await lastAudit('schedule.draft_session_updated')).metadata).toEqual({ weekStart: WEEK, draftSessionId: s.id, changed: ['staff'], scope: 'week' });
  });

  it('changes the standing session from this date on with “from now on”', async () => {
    const s = (await week()).sessions.find((x) => x.standingSessionId === standingMon)!;
    // Moved to Tuesday at 10:00 with Bob from now on: the old one ends Jan 10, a new one starts Jan 11.
    const res = await req('PUT', `/api/schedule/weeks/${WEEK}/sessions/${s.id}`, h.scheduler!, {
      serviceId: ot,
      staffId: bob,
      date: '2027-01-12',
      start: '10:00',
      minutes: 120,
      location: 'Brampton',
      room: null,
      scope: 'from_now',
    });
    expect(res.statusCode).toBe(200);
    const moved = (res.json() as DraftWeek).sessions.find((x) => x.id === s.id)!;
    expect(moved.standingSessionId).not.toBe(standingMon);
    expect(await standing(standingMon)).toMatchObject({ ends_on: '2027-01-10', deleted: false });
    expect(await standing(moved.standingSessionId!)).toMatchObject({ staff_id: bob, weekday: 2, start: '10:00', starts_on: '2027-01-11', ends_on: null });
    expect((await lastAudit('schedule.draft_session_updated')).metadata).toMatchObject({ scope: 'from_now', standing: 'split' });
    // A session added by hand has no standing session to change.
    const added = (await week()).sessions.find((x) => x.standingSessionId === null)!;
    const bad = await req('PUT', `/api/schedule/weeks/${WEEK}/sessions/${added.id}`, h.scheduler!, {
      serviceId: ot,
      staffId: ann,
      date: added.date,
      start: added.start,
      minutes: added.minutes,
      location: null,
      room: null,
      scope: 'from_now',
    });
    expect(bad.json().error.code).toBe('not_standing');
  });

  it('removes a session for this week, or stops its standing session from now on', async () => {
    const list = (await week()).sessions;
    const handAdded = list.find((x) => x.standingSessionId === null)!;
    expect((await req('DELETE', `/api/schedule/weeks/${WEEK}/sessions/${handAdded.id}`, h.scheduler!)).statusCode).toBe(200);
    expect((await lastAudit('schedule.draft_session_deleted')).metadata).toEqual({ weekStart: WEEK, draftSessionId: handAdded.id, scope: 'week' });
    const fromStanding = list.find((x) => x.standingSessionId !== null)!;
    // Its standing session started on Jan 11 (the split above), so "from now on" removes it.
    const res = await req('DELETE', `/api/schedule/weeks/${WEEK}/sessions/${fromStanding.id}?scope=from_now`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    expect((res.json() as DraftWeek).sessions).toEqual([]);
    expect(await standing(fromStanding.standingSessionId!)).toMatchObject({ deleted: true });
    // The Wednesday one (linked to Clockify, never drafted) is untouched.
    expect(await standing(standingWed)).toMatchObject({ ends_on: null, deleted: false });
  });
});

describe('checks on draft sessions (step 6)', () => {
  // 2027-03-01 is a Monday; clinic time is UTC-5 that week.
  const W = '2027-03-01';
  const add = async (staff: string, c: string, date: string, start: string, place: { location?: string; room?: string } = {}) => {
    const res = await req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, {
      clientId: c,
      serviceId: ot,
      staffId: staff,
      date,
      start,
      minutes: 60,
      location: place.location ?? 'Brampton',
      room: place.room ?? null,
    });
    expect(res.statusCode).toBe(201);
  };
  const entryAt = (project: string, user: string, start: string, end: string, location: string | null = null, room: string | null = null) =>
    t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, location, room, raw, source_hash)
       VALUES ($1, $2, $3, $4, 'OT - Clinic', $5, $6, $7, $8, '{}', 'h')`,
      [WS, `e${++entry}`, project, user, start, end, location, room],
    );
  const kinds = (d: DraftWeek) => Object.fromEntries(d.sessions.map((s) => [`${s.staffName} ${s.date} ${s.start}`, s.warnings]));

  beforeAll(async () => {
    // Ann works Mon–Fri 9–5 at Brampton; Bob has no hours set.
    const sched = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [ann])).rows[0]!.id;
    for (const wd of [1, 2, 3, 4, 5]) {
      await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time) VALUES ($1, $2, 'Brampton', $3, '09:00', '17:00')`, [
        ann,
        sched,
        wd,
      ]);
    }
    await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, status) VALUES ($1, 'vacation', '2027-03-02', '2027-03-02', 'approved')`, [ann]);
    // Brampton may already exist (seeded by a migration); add a one-person room to it.
    const loc =
      (await t.db.query<{ id: string }>(`SELECT id FROM locations WHERE lower(clockify_value) = 'brampton' AND deleted_at IS NULL`)).rows[0]?.id ??
      (await t.db.query<{ id: string }>(`INSERT INTO locations (name, clockify_value) VALUES ('Brampton', 'Brampton') RETURNING id`)).rows[0]!.id;
    await t.db.query(`INSERT INTO rooms (location_id, name, clockify_value, capacity) VALUES ($1, 'Draft Test Room', 'Draft Test Room', 1)`, [loc]);
    // Thursday 10:30 local: someone else with Client One; Thursday 10:00: Ann with Client Two. Monday 13:00: Bob in the test room.
    await entryAt('p1', 'u-cat', '2027-03-04T15:30:00Z', '2027-03-04T16:30:00Z');
    await entryAt('p2', 'u-ann', '2027-03-04T15:00:00Z', '2027-03-04T16:00:00Z');
    await entryAt('p2', 'u-bob', '2027-03-01T18:00:00Z', '2027-03-01T19:00:00Z', 'Brampton', 'Draft Test Room');
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'empty' })).statusCode).toBe(201);
  });

  it('warns about hours, location, time off, double-booking, room space and booking status', async () => {
    await add(ann, client, '2027-03-01', '08:00');
    await add(ann, client, '2027-03-01', '10:00', { location: 'Mississauga' });
    await add(ann, client, '2027-03-01', '13:00', { room: 'Draft Test Room' });
    await add(ann, client, '2027-03-02', '10:00');
    await add(bob, other, '2027-03-03', '10:00');
    await add(bob, other, '2027-03-03', '10:30');
    await add(ann, client, '2027-03-04', '10:00');
    await t.db.query(`UPDATE staff SET booking_status = 'no_new_clients' WHERE id = $1`, [bob]);
    await add(bob, client, '2027-03-05', '15:00');
    // Clean, and only the no-hours note.
    await add(ann, client, '2027-03-05', '10:00');
    await add(bob, other, '2027-03-06', '10:00');

    const k = kinds(await week(W));
    expect(k['Ann 2027-03-01 08:00']).toEqual([{ kind: 'outside_hours', hours: [{ start: '09:00', end: '17:00' }] }]);
    expect(k['Ann 2027-03-01 10:00']).toEqual([{ kind: 'wrong_location', locations: ['Brampton'] }]);
    expect(k['Ann 2027-03-01 13:00']).toEqual([{ kind: 'room_full', capacity: 1 }]);
    expect(k['Ann 2027-03-02 10:00']).toEqual([{ kind: 'time_off', status: 'approved', startsOn: '2027-03-02', endsOn: '2027-03-02', hours: [] }]);
    // Bob has no hours (a note) and two overlapping drafts; he already sees Client Two, so no new-client warning.
    expect(k['Bob 2027-03-03 10:00']).toEqual([{ kind: 'no_hours' }, { kind: 'staff_booked', drafts: 1, clockify: 0 }]);
    expect(k['Bob 2027-03-03 10:30']).toEqual([{ kind: 'no_hours' }, { kind: 'staff_booked', drafts: 1, clockify: 0 }]);
    expect(k['Ann 2027-03-04 10:00']).toEqual([
      { kind: 'staff_booked', drafts: 0, clockify: 1 },
      { kind: 'client_booked', drafts: 0, clockify: 1 },
    ]);
    expect(k['Bob 2027-03-05 15:00']).toEqual([{ kind: 'no_hours' }, { kind: 'new_client' }]);
    expect(k['Ann 2027-03-05 10:00']).toEqual([]);
    expect(k['Bob 2027-03-06 10:00']).toEqual([{ kind: 'no_hours' }]);
    // The no-hours note isn't counted as one to check.
    expect((await lastAudit('schedule.week_viewed')).metadata).toEqual({ weekStart: W, sessions: 10, toCheck: 8 });
    await t.db.query(`UPDATE staff SET booking_status = 'open' WHERE id = $1`, [bob]);
  });

  it('shows time off approved after the draft was made straight away', async () => {
    await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, status) VALUES ($1, 'sick', '2027-03-01', '2027-03-01', 'approved')`, [ann]);
    const k = kinds(await week(W));
    for (const at of ['08:00', '10:00', '13:00']) expect(k[`Ann 2027-03-01 ${at}`]![0]).toMatchObject({ kind: 'time_off', status: 'approved', startsOn: '2027-03-01' });
  });
});
