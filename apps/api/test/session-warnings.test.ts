import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { multiLocationDays, travelBlockGaps, travelGapConflict, travelGapText, type AvailabilityCheck, type AvailabilityCheckMany, type DraftWarning, type SessionWarnings, type AgreedSchedule, type SessionWarningsList, type UpcomingWarnings, type AppointmentsFacetsResponse, type AppointmentsQuery, type AppointmentsResponse } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-warn';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const get = (url: string, headers: Record<string, string>) => t.app.inject({ method: 'GET', url, headers });
const lastAudit = async (action: string) => (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
// A Monday two to three weeks from today (clinic time), so every date is in the future.
let today = '';
let M = '';
const day = (n: number) => addDays(M, n);

let entry = 0;
const session = async (project: string, user: string, date: string, start: string, minutes: number, place: { location?: string; room?: string } = {}, task = 'OT - Clinic') => {
  const { rows } = await t.db.query<{ id: string }>(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, location, room, raw, source_hash)
     VALUES ($1, $2, $3, $4, $5, ($6::date + $7::time) AT TIME ZONE $9, ($6::date + $7::time) AT TIME ZONE $9 + make_interval(mins => $8), $10, $11, '{}', 'h') RETURNING id`,
    [WS, `w${++entry}`, project, user, task, date, start, minutes, t.config.timeZone, place.location ?? 'Brampton', place.room ?? null],
  );
  return rows[0]!.id;
};
const warnings = async (id: string) => {
  const res = await get(`/api/appointments/${id}/warnings`, h.scheduler!);
  expect(res.statusCode).toBe(200);
  return (res.json() as SessionWarnings).warnings;
};
const kinds = (w: DraftWarning[]) => w.map((x) => x.kind);

const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  today = clinicToday(t.config.timeZone);
  M = addDays(today, 14);
  while (new Date(`${M}T00:00:00Z`).getUTCDay() !== 1) M = addDays(M, 1);

  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client')`, [WS]);
  for (const [p, name] of [
    ['p1', 'Client One'],
    ['p2', 'Client Two'],
    ['p3', 'Client Three'],
  ]) {
    await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3)`, [WS, p, name]);
  }
  const staff: Record<string, string> = {};
  for (const [u, name] of [
    ['u-ann', 'Ann'],
    ['u-bob', 'Bob'],
    ['u-cat', 'Cat'],
  ]) {
    staff[u!] = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!.id;
    // Everyone works Mon-Fri 9-17 at Brampton.
    const sched = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [staff[u!]])).rows[0]!.id;
    for (const wd of [1, 2, 3, 4, 5]) {
      await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time) VALUES ($1, $2, 'Brampton', $3, '09:00', '17:00')`, [staff[u!], sched, wd]);
    }
  }
  await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, status) VALUES ($1, 'vacation', $2, $2, 'approved')`, [staff['u-ann'], day(1)]);
  await t.db.query(`INSERT INTO clinic_holidays (name, on_date, location_id, repeats_yearly) VALUES ('Founders Day', $1, NULL, false)`, [day(4)]);
  const loc =
    (await t.db.query<{ id: string }>(`SELECT id FROM locations WHERE lower(clockify_value) = 'brampton' AND deleted_at IS NULL`)).rows[0]?.id ??
    (await t.db.query<{ id: string }>(`INSERT INTO locations (name, clockify_value) VALUES ('Brampton', 'Brampton') RETURNING id`)).rows[0]!.id;
  await t.db.query(`INSERT INTO rooms (location_id, name, clockify_value, capacity) VALUES ($1, 'Warn Test Room', 'Warn Test Room', 1)`, [loc]);

  ids.outside = await session('p1', 'u-ann', day(0), '08:00', 60);
  ids.clean = await session('p2', 'u-ann', day(0), '10:00', 60);
  ids.off = await session('p1', 'u-ann', day(1), '10:00', 60);
  ids.dbl1 = await session('p1', 'u-ann', day(2), '10:00', 60);
  ids.dbl2 = await session('p2', 'u-ann', day(2), '10:30', 60);
  ids.room1 = await session('p1', 'u-bob', day(3), '10:00', 60, { room: 'Warn Test Room' });
  ids.room2 = await session('p2', 'u-cat', day(3), '10:00', 60, { room: 'Warn Test Room' });
  ids.holiday = await session('p3', 'u-bob', day(4), '10:00', 60);
  // Not client sessions: a running timer, an internal task.
  const running = await t.db.query<{ id: string }>(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
     VALUES ($1, 'run1', 'p1', 'u-ann', 'OT - Clinic', now(), NULL, '{}', 'h') RETURNING id`,
    [WS],
  );
  ids.running = running.rows[0]!.id;
  ids.admin = await session('p1', 'u-ann', day(0), '14:00', 60, {}, 'Admin');
  // Cat works Mondays at Brampton until 11:15 and at Mississauga after (hours at both locations).
  await t.db.query(`UPDATE staff_availability SET end_time = '11:15' WHERE staff_id = $1 AND weekday = 1`, [staff['u-cat']]);
  await t.db.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time)
     SELECT staff_id, schedule_id, 'Mississauga', 1, '11:15', '17:00' FROM staff_availability WHERE staff_id = $1 AND weekday = 1 LIMIT 1`,
    [staff['u-cat']],
  );
  // Travel: Cat at Brampton 10-11, Mississauga 11:30-12:30 (30 min apart), Mississauga 14:30-15:30 (2 h later).
  ids.travelA = await session('p3', 'u-cat', day(7), '10:00', 60, { location: 'Brampton' });
  ids.travelB = await session('p2', 'u-cat', day(7), '11:30', 60, { location: 'Mississauga' });
  ids.travelC = await session('p3', 'u-cat', day(7), '14:30', 60, { location: 'Mississauga' });
});
afterAll(async () => t?.close());

describe('travel between locations', () => {
  const put = (travelGapMinutes: number) => t.app.inject({ method: 'PUT', url: '/api/settings', headers: h.admin!, payload: { travelGapMinutes } });
  beforeAll(async () => {
    await createUser(t.db, { email: 'admin@example.test', name: 'Admin', role: 'admin', password: pw }, { userId: null, via: 'cli' });
    h.admin = await signIn(t, 'admin@example.test', pw);
  });

  it('flags a session at another location closer than the travel time, on both sides', async () => {
    expect(await warnings(ids.travelA!)).toEqual([{ kind: 'travel_gap', gap: 30, needed: 45, location: 'Mississauga', side: 'after' }]);
    expect(await warnings(ids.travelB!)).toEqual([{ kind: 'travel_gap', gap: 30, needed: 45, location: 'Brampton', side: 'before' }]);
  });

  it('leaves it alone with enough time, or at the same location', async () => {
    expect(await warnings(ids.travelC!)).toEqual([]);
  });

  it('follows the setting: a shorter time clears it, 0 turns it off, and bad values are refused', async () => {
    expect((await put(30)).statusCode).toBe(200);
    expect(await warnings(ids.travelA!)).toEqual([]);
    expect((await put(240)).statusCode).toBe(200);
    expect((await warnings(ids.travelC!)).map((w) => w.kind)).toEqual(['travel_gap']);
    expect((await put(0)).statusCode).toBe(200);
    expect(await warnings(ids.travelA!)).toEqual([]);
    expect((await put(241)).statusCode).toBe(400);
    expect((await put(-1)).statusCode).toBe(400);
    expect((await put(45)).statusCode).toBe(200);
  });

  it('one location per day: any session at another location that day is flagged, however far apart, and it is audited', async () => {
    const cat = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u-cat'`)).rows[0]!.id;
    const set = (headers: Record<string, string>, oneLocationPerDay: boolean) => t.app.inject({ method: 'PUT', url: `/api/staff/${cat}/availability/preference`, headers, payload: { oneLocationPerDay } });
    expect((await set(h.staff!, true)).statusCode).toBe(403);
    const res = await set(h.admin!, true);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ oneLocationPerDay: true });
    expect(await warnings(ids.travelC!)).toEqual([{ kind: 'travel_gap', gap: 210, needed: 45, location: 'Brampton', side: 'before', oneLocation: true }]);
    // The other day is not affected.
    expect(await warnings(ids.room2!)).toEqual([{ kind: 'room_full', capacity: 1 }]);
    // It holds even with the travel time off.
    expect((await put(0)).statusCode).toBe(200);
    expect((await warnings(ids.travelA!)).map((w) => w.kind)).toEqual(['travel_gap']);
    expect((await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.details_updated' ORDER BY id DESC LIMIT 1`)).rows[0]).toEqual({ metadata: { changed: ['oneLocationPerDay'], oneLocationPerDay: true } });
    // Back off.
    expect((await set(h.admin!, false)).json()).toMatchObject({ oneLocationPerDay: false });
    expect(await warnings(ids.travelC!)).toEqual([]);
    expect((await put(45)).statusCode).toBe(200);
  });

  it('finds tight hours at two locations in a day', () => {
    const b = (location: string, start: string, end: string) => ({ location, weekday: 2, start, end });
    expect(travelBlockGaps([b('Brampton', '09:00', '12:00'), b('Mississauga', '12:30', '17:00')], 45)).toEqual([{ weekday: 2, from: '12:00', to: '12:30', gap: 30 }]);
    expect(travelBlockGaps([b('Brampton', '09:00', '12:00'), b('Mississauga', '12:45', '17:00')], 45)).toEqual([]);
    expect(travelBlockGaps([b('Brampton', '09:00', '12:00'), b(' brampton ', '12:00', '17:00')], 45)).toEqual([]);
    expect(travelBlockGaps([b('Brampton', '09:00', '12:00'), b('Mississauga', '12:00', '17:00')], 0)).toEqual([]);
    expect(multiLocationDays([b('Brampton', '09:00', '12:00'), b('Mississauga', '13:00', '17:00'), { location: 'Brampton', weekday: 3, start: '09:00', end: '12:00' }])).toEqual([2]);
  });
});

describe('warnings on one session', () => {
  it('finds time off, outside hours, a double booking, a full room and a closed day', async () => {
    expect(await warnings(ids.outside!)).toEqual([{ kind: 'outside_hours', hours: [{ start: '09:00', end: '17:00' }] }]);
    expect(await warnings(ids.off!)).toEqual([{ kind: 'time_off', status: 'approved', startsOn: day(1), endsOn: day(1), hours: [] }]);
    expect(await warnings(ids.dbl1!)).toEqual([{ kind: 'staff_booked', drafts: 0, clockify: 1 }]);
    expect(await warnings(ids.dbl2!)).toEqual([{ kind: 'staff_booked', drafts: 0, clockify: 1 }]);
    expect(await warnings(ids.room1!)).toEqual([{ kind: 'room_full', capacity: 1 }]);
    expect(await warnings(ids.room2!)).toEqual([{ kind: 'room_full', capacity: 1 }]);
    expect(await warnings(ids.holiday!)).toEqual([{ kind: 'clinic_closed', name: 'Founders Day' }]);
  });

  it('never clashes with itself, and has none for a clean session or non-client work', async () => {
    expect(await warnings(ids.clean!)).toEqual([]);
    expect(await warnings(ids.running!)).toEqual([]);
    expect(await warnings(ids.admin!)).toEqual([]);
  });

  it('finds one after the client’s last day, and one ahead for a client who stopped service', async () => {
    const left = (lastDay: string | null, status = 'active') => t.db.query(`UPDATE clients SET last_day = $1, care_status = $2 WHERE clockify_project_id = 'p2'`, [lastDay, status]);
    const past = await session('p2', 'u-ann', day(-21), '10:00', 60);
    await left(day(0));
    expect(await warnings(ids.clean!)).toEqual([]); // on the last day itself
    expect(await warnings(ids.dbl2!)).toContainEqual({ kind: 'client_left', lastDay: day(0) });
    await left(null, 'discharged');
    expect(await warnings(ids.clean!)).toEqual([{ kind: 'client_left', lastDay: null }]);
    expect(await warnings(past)).toEqual([]);
    // On hold: what's ahead, not what they had. A last day that has passed says more.
    await left(null, 'on_hold');
    expect(await warnings(ids.clean!)).toEqual([{ kind: 'client_on_hold' }]);
    expect(await warnings(past)).toEqual([]);
    await left(day(-7), 'on_hold');
    expect(await warnings(ids.clean!)).toEqual([{ kind: 'client_left', lastDay: day(-7) }]);
    await left(null);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = $1`, [past]);
  });

  it('is gone when the cause is: time off declined', async () => {
    await t.db.query(`UPDATE staff_time_off SET status = 'declined' WHERE starts_on = $1`, [day(1)]);
    expect(await warnings(ids.off!)).toEqual([]);
    await t.db.query(`UPDATE staff_time_off SET status = 'approved' WHERE starts_on = $1`, [day(1)]);
  });

  it('is 404 for an unknown or deleted session, 400 for a bad id', async () => {
    expect((await get('/api/appointments/00000000-0000-4000-8000-000000000000/warnings', h.scheduler!)).statusCode).toBe(404);
    expect((await get('/api/appointments/nope/warnings', h.scheduler!)).statusCode).toBe(400);
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = $1`, [ids.admin]);
    expect((await get(`/api/appointments/${ids.admin}/warnings`, h.scheduler!)).statusCode).toBe(404);
  });

  it('audits with the warning count only', async () => {
    await warnings(ids.dbl1!);
    const a = await lastAudit('appointment.warnings_viewed');
    expect(a).toMatchObject({ entity_type: 'clockify_time_entries', entity_id: ids.dbl1, metadata: { count: 1 } });
  });
});

describe('sessions with warnings in a range', () => {
  const list = async (from: string, to: string) => get(`/api/appointments/warnings?from=${from}&to=${to}`, h.scheduler!);

  it('lists only the sessions that have a warning, with counts per kind', async () => {
    const res = await list(today, day(6));
    expect(res.statusCode).toBe(200);
    const body = res.json() as SessionWarningsList;
    expect([...body.ids].sort()).toEqual([ids.outside, ids.off, ids.dbl1, ids.dbl2, ids.room1, ids.room2, ids.holiday].sort());
    expect(body.kinds).toEqual({ outside_hours: 1, time_off: 1, staff_booked: 2, room_full: 2, clinic_closed: 1 });
    // The list agrees with each session's own check.
    for (const id of body.ids) expect((await warnings(id)).length).toBeGreaterThan(0);
  });

  it('only covers the range asked for', async () => {
    const body = (await list(day(1), day(1))).json() as SessionWarningsList;
    expect(body.ids).toEqual([ids.off]);
    expect(((await list(day(5), day(6))).json() as SessionWarningsList).ids).toEqual([]);
  });

  it('refuses a past start, a reversed or invalid range, and more than 12 weeks', async () => {
    expect((await list(addDays(today, -1), day(1))).json().error.code).toBe('from_in_past');
    expect((await list(day(2), day(1))).json().error.code).toBe('bad_range');
    expect((await list('2027-02-30', '2027-03-01')).statusCode).toBe(400);
    expect((await get('/api/appointments/warnings?from=today', h.scheduler!)).statusCode).toBe(400);
    expect((await list(today, addDays(today, 84))).json().error.code).toBe('range_too_long');
    expect((await list(today, addDays(today, 83))).statusCode).toBe(200);
  });

  it('audits the range and counts, never names', async () => {
    await list(today, day(6));
    const a = await lastAudit('appointment.warnings_listed');
    expect(a.metadata).toEqual({ from: today, to: day(6), checked: 8, count: 7 });
    expect(JSON.stringify(a)).not.toMatch(/Client|Ann|Bob/);
  });
});

describe('upcoming warnings on a profile', () => {
  const upcoming = (body: object, headers = h.scheduler!) => t.app.inject({ method: 'POST', url: '/api/appointments/warnings/upcoming', headers, payload: body });
  const settings = async (payload: object) => expect((await t.app.inject({ method: 'PUT', url: '/api/settings', headers: h.admin!, payload })).statusCode).toBe(200);
  const idOf = async (table: 'clients' | 'staff', name: string) => (await t.db.query<{ id: string }>(`SELECT id FROM ${table} WHERE name = $1 AND workspace_id = $2`, [name, WS])).rows[0]!.id;

  it('lists a therapist’s or a client’s sessions with something to check, soonest first', async () => {
    const ann = (await upcoming({ staffId: await idOf('staff', 'Ann') })).json() as UpcomingWarnings;
    expect(ann.weeks).toBe(4);
    expect(ann.sessions.map((s) => s.id)).toEqual([ids.outside, ids.off, ids.dbl1, ids.dbl2]);
    expect(ann.checked).toBe(5);
    expect(ann.sessions[0]).toMatchObject({ clientId: await idOf('clients', 'Client One'), clientName: 'Client One', staffId: await idOf('staff', 'Ann'), staffName: 'Ann', serviceName: 'OT - Clinic', location: 'Brampton', warnings: [{ kind: 'outside_hours' }] });
    const one = (await upcoming({ clientId: await idOf('clients', 'Client One') })).json() as UpcomingWarnings;
    expect(one.sessions.map((s) => s.id)).toEqual([ids.outside, ids.off, ids.dbl1, ids.room1]);
  });

  it('looks as many weeks ahead as the clinic set', async () => {
    const staffId = await idOf('staff', 'Ann');
    await settings({ warningWeeks: 1 });
    expect((await upcoming({ staffId })).json()).toMatchObject({ weeks: 1, to: addDays(today, 6), checked: 0, sessions: [] });
    await settings({ warningWeeks: 4 });
    expect((await t.app.inject({ method: 'PUT', url: '/api/settings', headers: h.admin!, payload: { warningWeeks: 13 } })).statusCode).toBe(400);
  });

  it('leaves out past, deleted and cancelled sessions', async () => {
    const staffId = await idOf('staff', 'Ann');
    const past = await session('p1', 'u-ann', addDays(today, -7), '06:00', 60);
    const gone = await session('p1', 'u-ann', day(0), '06:00', 60);
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = $1`, [gone]);
    const cancelled = await session('p1', 'u-ann', day(0), '07:00', 30);
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Cancellation - 24hr' WHERE id = $1`, [cancelled]);
    const got = ((await upcoming({ staffId })).json() as UpcomingWarnings).sessions.map((s) => s.id);
    for (const id of [past, gone, cancelled]) expect(got).not.toContain(id);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [[past, gone, cancelled]]);
  });

  it('is for schedule.plan only, one person at a time, and audited with counts', async () => {
    const staffId = await idOf('staff', 'Ann');
    expect((await upcoming({ staffId }, h.staff!)).statusCode).toBe(403);
    expect((await upcoming({ staffId }, {})).statusCode).toBeGreaterThanOrEqual(401);
    expect((await upcoming({})).statusCode).toBe(400);
    expect((await upcoming({ staffId, clientId: staffId })).statusCode).toBe(400);
    expect((await upcoming({ clientId: staffId })).statusCode).toBe(404);
    await upcoming({ staffId });
    const a = await lastAudit('appointment.warnings_listed');
    expect(a).toMatchObject({ entity_type: 'staff', entity_id: staffId, metadata: { weeks: 4, checked: 5, count: 4 } });
    expect(JSON.stringify(a)).not.toMatch(/Client|Ann|Bob/);
  });

  it('follows the checks the clinic switched off: hours, location, pending time off and client times', async () => {
    const ann = await idOf('staff', 'Ann');
    const client = await idOf('clients', 'Client Two');
    const book = async (start: string, location = 'Brampton') => {
      const { rows } = await t.db.query<{ s: Date; e: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS s, ($1::date + $2::time) AT TIME ZONE $3 + interval '1 hour' AS e`, [day(8), start, t.config.timeZone]);
      const res = await t.app.inject({
        method: 'POST', url: '/api/staff-availability/check-many', headers: h.scheduler!,
        payload: { staffId: ann, projectId: 'p2', location, sessions: [{ start: rows[0]!.s.toISOString(), end: rows[0]!.e.toISOString() }] },
      });
      expect(res.statusCode).toBe(200);
      return res.json().results[0] as { conflict: { kind: string } | null; hoursSet: boolean; outsideAvailability: boolean };
    };
    // A standing session with the same problems: before the hours, and before the client can come.
    const service = (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE workspace_id = $1 AND name = 'OT - Clinic'`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, service]);
    const standing = async (start: string, location: string) =>
      (await t.db.query<{ id: string }>(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) VALUES ($1, $2, $3, 2, $4, 60, $5, $6) RETURNING id`, [client, service, ann, start, location, day(8)])).rows[0]!.id;
    const early = await standing('07:00', 'Brampton');
    const elsewhere = await standing('14:00', 'Mississauga');
    const agreed = async (id: string) =>
      ((await get(`/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule).standing.find((s) => s.id === id)!.warnings.map((w) => w.kind);
    await t.db.query(`INSERT INTO client_availability (client_id, weekday, start_time, end_time) VALUES ($1, 2, '10:00', '16:00')`, [client]);

    const s1 = await session('p2', 'u-ann', day(8), '07:30', 60);
    const s2 = await session('p2', 'u-ann', day(8), '14:00', 60, { location: 'Mississauga' });
    expect(kinds(await warnings(s1))).toEqual(['outside_hours', 'outside_availability']);
    expect(kinds(await warnings(s2))).toEqual(['wrong_location']);
    expect(await agreed(early)).toEqual(['outside_hours', 'outside_availability']);
    expect(await agreed(elsewhere)).toContain('wrong_location');
    expect(await book('07:30')).toMatchObject({ conflict: { kind: 'outside_hours' }, outsideAvailability: true });
    expect((await book('12:00', 'Mississauga')).conflict?.kind).toBe('wrong_location');

    await settings({ checkHours: false });
    expect(kinds(await warnings(s1))).toEqual(['outside_availability']);
    expect(kinds(await warnings(s2))).toEqual(['wrong_location']);
    expect(await agreed(early)).toEqual(['outside_availability']);
    expect((await book('07:30')).conflict).toBeNull();
    await settings({ checkClientAvailability: false });
    expect(await warnings(s1)).toEqual([]);
    expect(await agreed(early)).toEqual([]);
    expect((await book('07:30')).outsideAvailability).toBe(false);
    await settings({ checkWorkLocation: false });
    expect(await warnings(s2)).toEqual([]);
    expect(await agreed(elsewhere)).not.toContain('wrong_location');
    expect((await book('12:00', 'Mississauga')).conflict).toBeNull();

    // Requested time off can be left out; approved time off never.
    const off = (await t.db.query<{ id: string }>(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, status) VALUES ($1, 'vacation', $2, $2, 'pending') RETURNING id`, [ann, day(8)])).rows[0]!.id;
    expect(kinds(await warnings(s1))).toEqual(['time_off']);
    await settings({ checkPendingTimeOff: false });
    expect(await warnings(s1)).toEqual([]);
    expect((await book('12:00')).conflict).toBeNull();
    await t.db.query(`UPDATE staff_time_off SET status = 'approved' WHERE id = $1`, [off]);
    expect(kinds(await warnings(s1))).toEqual(['time_off']);
    expect((await book('12:00')).conflict?.kind).toBe('time_off');

    // Back as it was.
    await settings({ checkHours: true, checkWorkLocation: true, checkPendingTimeOff: true, checkClientAvailability: true });
    await t.db.query(`DELETE FROM staff_time_off WHERE id = $1`, [off]);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [[s1, s2]]);
    await t.db.query(`DELETE FROM standing_sessions WHERE id = ANY($1::uuid[])`, [[early, elsewhere]]);
    await t.db.query(`DELETE FROM client_availability WHERE client_id = $1`, [client]);
  });
});

describe('warnings on the appointments list', () => {
  const instant = async (date: string) => (await t.db.query<{ at: Date }>(`SELECT $1::date::timestamp AT TIME ZONE $2 AS at`, [date, t.config.timeZone])).rows[0]!.at.toISOString();
  const post = async (url: string, from: string, to: string, body: Partial<AppointmentsQuery>, headers: Record<string, string>) =>
    t.app.inject({ method: 'POST', url, headers, payload: { from: await instant(from), to: await instant(addDays(to, 1)), ...body } });
  const query = async (from: string, to: string, body: Partial<AppointmentsQuery>) => {
    const res = await post('/api/appointments/query', from, to, body, h.scheduler!);
    expect(res.statusCode).toBe(200);
    return res.json() as AppointmentsResponse;
  };
  const only = (field: 'warnings', op: 'is' | 'is_not' | 'is_empty' | 'is_not_empty', values: string[] = []): Partial<AppointmentsQuery> => ({ filter: { match: 'all', items: [{ field, op, values }] } });
  // Clockify's names, which the sessions above were made without.
  beforeAll(() => t.db.query(`UPDATE clockify_time_entries e SET project_name = c.name FROM clients c WHERE c.clockify_project_id = e.clockify_project_id`));
  const idsOf = (r: AppointmentsResponse) => r.appointments.map((a) => a.id).sort();

  it('shows each session’s warnings and counts the sessions that have one', async () => {
    const r = await query(day(0), day(4), { warnings: 'show' });
    expect(r.summary).toMatchObject({ count: 8, withWarnings: 7 });
    for (const a of r.appointments) expect(a.warnings).toEqual(await warnings(a.id));
    expect(r.appointments.find((a) => a.id === ids.clean)!.warnings).toEqual([]);
    // Not asked for: nothing is checked or sent.
    const plain = await query(day(0), day(4), {});
    expect(plain.summary.withWarnings).toBeUndefined();
    expect(plain.appointments.every((a) => a.warnings === undefined)).toBe(true);
  });

  it('follows the dates, search and filters, in the number and the list', async () => {
    expect((await query(day(2), day(2), { warnings: 'show' })).summary).toMatchObject({ count: 2, withWarnings: 2 });
    expect((await query(day(0), day(4), { warnings: 'show', search: 'Client Two' })).summary).toMatchObject({ count: 3, withWarnings: 2 });
    const three: Partial<AppointmentsQuery> = { filter: { match: 'all', items: [{ field: 'client', op: 'is', values: ['Client Three'] }] } };
    expect((await query(day(0), day(4), { warnings: 'show', ...three })).summary).toMatchObject({ count: 1, withWarnings: 1 });
    const flagged = await query(day(0), day(4), { warnings: 'only' });
    expect(flagged.summary).toMatchObject({ count: 7, withWarnings: 7 });
    expect(flagged.tabCounts.all).toBe(7);
    expect(idsOf(flagged)).toEqual([ids.outside, ids.off, ids.dbl1, ids.dbl2, ids.room1, ids.room2, ids.holiday].sort());
  });

  it('checks past sessions too, and leaves cancelled ones unchecked', async () => {
    const past = addDays(M, -28);
    const early = await session('p1', 'u-ann', past, '06:00', 60);
    const cancelled = await session('p1', 'u-ann', past, '07:00', 60);
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Cancellation - 24hr' WHERE id = $1`, [cancelled]);
    const r = await query(past, past, { warnings: 'show' });
    expect(r.summary).toMatchObject({ count: 2, withWarnings: 1 });
    expect(kinds(r.appointments.find((a) => a.id === early)!.warnings!)).toEqual(['outside_hours']);
    expect(r.appointments.find((a) => a.id === cancelled)!.warnings).toBeUndefined();
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [[early, cancelled]]);
  });

  it('filters by kind and sorts by how many, also in groups and with a clock-time sort', async () => {
    const on = (body: Partial<AppointmentsQuery>) => query(day(0), day(4), body);
    expect(idsOf(await on(only('warnings', 'is', ['room_full'])))).toEqual([ids.room1, ids.room2].sort());
    expect(idsOf(await on(only('warnings', 'is', ['room_full', ''])))).toEqual([ids.room1, ids.room2, ids.clean].sort());
    expect((await on(only('warnings', 'is_not', ['room_full']))).summary.count).toBe(6);
    expect(idsOf(await on(only('warnings', 'is_empty')))).toEqual([ids.clean]);
    expect((await on(only('warnings', 'is_not_empty'))).summary.count).toBe(7);
    // The closed day gets a second problem: most first, none last, whichever way it is sorted.
    const second = await session('p3', 'u-bob', day(4), '18:00', 60);
    const asc = (await on({ sort: { key: 'warnings', dir: 'asc' } })).appointments.map((a) => a.id);
    expect(asc[0]).toBe(second);
    expect(asc.at(-1)).toBe(ids.clean);
    expect((await on({ sort: { key: 'warnings', dir: 'desc' } })).appointments.at(-1)!.id).toBe(ids.clean);
    const grouped = await on({ warnings: 'only', groupBy: 'date', sort: { key: 'warnings', dir: 'asc' } });
    expect(grouped.groups!.map((g) => g.count)).toEqual([2, 2, 2, 1, 1]);
    expect(grouped.appointments).toHaveLength(8);
    expect((await on({ warnings: 'only', groupBy: 'date', sort: { key: 'startTime', dir: 'asc' } })).appointments).toHaveLength(8);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = $1`, [second]);
  });

  it('counts each kind for the filter menu', async () => {
    const f = (await post('/api/appointments/facets', day(0), day(4), {}, h.scheduler!)).json() as AppointmentsFacetsResponse;
    expect(Object.fromEntries(f.warnings!.filter((b) => b.count).map((b) => [b.value ?? '', b.count]))).toEqual({ outside_hours: 1, time_off: 1, staff_booked: 2, room_full: 2, clinic_closed: 1, '': 1 });
  });

  it('exports the warnings, and only the sessions that have one', async () => {
    const all = await t.app.inject({ method: 'POST', url: '/api/appointments/export', headers: h.admin!, payload: { scope: 'all', columns: ['date', 'warnings'], query: { from: await instant(day(0)), to: await instant(day(5)), warnings: 'only', sort: { key: 'warnings', dir: 'asc' } } } });
    expect(all.statusCode).toBe(200);
    expect((await lastAudit('appointments.exported')).metadata).toMatchObject({ count: 7, warnings: 'only', columns: ['date', 'warnings'] });
    const picked = await t.app.inject({ method: 'POST', url: '/api/appointments/export', headers: h.admin!, payload: { scope: 'selected', columns: ['date', 'warnings'], ids: [ids.dbl1] } });
    expect(picked.statusCode).toBe(200);
  });

  it('is refused without schedule.plan, and audited with counts only', async () => {
    expect((await post('/api/appointments/query', day(0), day(4), { warnings: 'show' }, h.staff!)).statusCode).toBe(403);
    expect((await post('/api/appointments/query', day(0), day(4), { warnings: 'only' }, h.staff!)).statusCode).toBe(403);
    expect((await post('/api/appointments/query', day(0), day(4), only('warnings', 'is_not_empty'), h.staff!)).statusCode).toBe(403);
    // Sorting by them falls back to the usual order, and the filter menu leaves them out.
    const sorted = await post('/api/appointments/query', day(0), day(4), { sort: { key: 'warnings', dir: 'asc' } }, h.staff!);
    expect(sorted.statusCode).toBe(200);
    expect(sorted.body).not.toMatch(/"warnings"/);
    expect((await post('/api/appointments/facets', day(0), day(4), {}, h.staff!)).json().warnings).toBeUndefined();
    await query(day(0), day(4), { warnings: 'only' });
    const a = await lastAudit('appointments.viewed');
    expect(a.metadata).toMatchObject({ warnings: 'only', withWarnings: 7, count: 7 });
    expect(JSON.stringify(a)).not.toMatch(/Client|Ann|Bob/);
  });
});

describe('travel between the clinic and in-home', () => {
  const HOME = 'ABA Direct - In home';
  const d = () => day(8);
  const only = (w: DraftWarning[]) => w.filter((x) => x.kind === 'travel_gap');
  const put = (payload: object) => t.app.inject({ method: 'PUT', url: '/api/settings', headers: h.admin!, payload });
  const s: Record<string, string> = {};
  beforeAll(async () => {
    await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') ON CONFLICT DO NOTHING`, [WS, HOME]);
    // Bob, all at "Brampton" or no location: clinic 9-10, in-home 10-11, in-home 11-12, clinic 12:10-13, in-home 13:20-14:20.
    s.clinic = await session('p1', 'u-bob', d(), '09:00', 60);
    s.home = await session('p2', 'u-bob', d(), '10:00', 60, {}, HOME);
    s.homeNoPlace = await session('p3', 'u-bob', d(), '11:00', 60, { location: '' }, HOME);
    s.later = await session('p1', 'u-bob', d(), '12:10', 50);
    s.inTime = await session('p2', 'u-bob', d(), '13:20', 60, {}, HOME);
  });
  afterAll(async () => void (await t.db.query(`DELETE FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [Object.values(s)])));

  it('flags them closer than the setting on both sides, even at the same location or with none', async () => {
    expect(only(await warnings(s.clinic!))).toEqual([{ kind: 'travel_gap', gap: 0, needed: 20, location: 'Brampton', side: 'after', other: 'in_home' }]);
    expect(only(await warnings(s.home!))).toEqual([{ kind: 'travel_gap', gap: 0, needed: 20, location: 'Brampton', side: 'before', other: 'clinic' }]);
    expect(only(await warnings(s.homeNoPlace!))).toEqual([{ kind: 'travel_gap', gap: 10, needed: 20, location: 'Brampton', side: 'after', other: 'clinic' }]);
    expect(only(await warnings(s.later!))).toEqual([{ kind: 'travel_gap', gap: 10, needed: 20, location: null, side: 'before', other: 'in_home' }]);
  });

  it('leaves exactly enough time alone, and follows its own setting', async () => {
    expect(only(await warnings(s.inTime!))).toEqual([]);
    expect((await put({ inHomeTravelMinutes: 21 })).statusCode).toBe(200);
    expect(only(await warnings(s.inTime!))).toEqual([{ kind: 'travel_gap', gap: 20, needed: 21, location: 'Brampton', side: 'before', other: 'clinic' }]);
    // The time between locations doesn't turn it off; its own 0 does.
    expect((await put({ inHomeTravelMinutes: 20, travelGapMinutes: 0 })).statusCode).toBe(200);
    expect(only(await warnings(s.home!))).toHaveLength(1);
    expect((await put({ inHomeTravelMinutes: 0, travelGapMinutes: 45 })).statusCode).toBe(200);
    expect(only(await warnings(s.home!))).toEqual([]);
    expect((await put({ inHomeTravelMinutes: 20 })).statusCode).toBe(200);
  });

  it('is in the booking and session form checks', async () => {
    const at = async (time: string) => (await t.db.query<{ at: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS at`, [d(), time, t.config.timeZone])).rows[0]!.at.toISOString();
    const bob = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u-bob'`)).rows[0]!.id;
    const many = async (service: string) =>
      ((await t.app.inject({ method: 'POST', url: '/api/staff-availability/check-many', headers: h.scheduler!, payload: { staffId: bob, location: null, projectId: null, service, sessions: [{ start: await at('14:20'), end: await at('15:00') }] } })).json() as AvailabilityCheckMany).results[0]!.travel;
    expect(await many('OT - Clinic')).toEqual({ gap: 0, needed: 20, location: 'Brampton', side: 'before', other: 'in_home' });
    expect(await many(HOME)).toBeNull();
    const one = await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: h.scheduler!, payload: { appointmentId: s.inTime, start: await at('13:15'), end: await at('14:15'), location: 'Brampton' } });
    expect((one.json() as AvailabilityCheck).travel).toEqual({ gap: 15, needed: 20, location: 'Brampton', side: 'before', other: 'clinic' });
  });

  it('is on recurring sessions', async () => {
    const id = async (sql: string, v: string) => (await t.db.query<{ id: string }>(sql, [v])).rows[0]!.id;
    const bob = await id(`SELECT id FROM staff WHERE clockify_user_id = $1`, 'u-bob');
    const [c1, c2] = [await id(`SELECT id FROM clients WHERE clockify_project_id = $1`, 'p1'), await id(`SELECT id FROM clients WHERE clockify_project_id = $1`, 'p2')];
    const add = async (client: string, service: string, start: string, location: string | null) =>
      t.db.query(
        `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) SELECT $1, id, $2, 3, $3, 60, $4, $5 FROM services WHERE name = $6 AND workspace_id = $7`,
        [client, bob, start, location, today, service, WS],
      );
    await add(c1, 'OT - Clinic', '09:00', 'Brampton');
    await add(c2, HOME, '10:15', null);
    const travel = async (client: string) => {
      const res = await get(`/api/clients/${client}/agreed-schedule`, h.scheduler!);
      expect(res.statusCode).toBe(200);
      return (res.json() as AgreedSchedule).standing.flatMap((x) => x.warnings.filter((w) => w.kind === 'travel_gap'));
    };
    expect(await travel(c1)).toEqual([{ kind: 'travel_gap', gap: 15, needed: 20, location: null, side: 'after', other: 'in_home' }]);
    expect(await travel(c2)).toEqual([{ kind: 'travel_gap', gap: 15, needed: 20, location: 'Brampton', side: 'before', other: 'clinic' }]);
    await t.db.query(`DELETE FROM standing_sessions WHERE staff_id = $1`, [bob]);
  });

  it('needs the longer time when the locations differ too, and says which', () => {
    const needs = { locations: 45, inHome: 20 };
    const at = (location: string | null, setting: 'clinic' | 'in_home' | 'online' | null, start = 0, end = 60) => ({ location, setting, start, end });
    const check = (gap: number, place: ReturnType<typeof at>, other: ReturnType<typeof at>, one: object | null = null, n = needs) => travelGapConflict({ startMin: 60 + gap, endMin: 120 + gap }, place, [other], n, one);
    // Another location: 45, said as a location.
    expect(check(40, at('Mississauga', 'in_home'), at('Brampton', 'clinic'))).toEqual({ gap: 40, needed: 45, location: 'Brampton', side: 'before' });
    // The locations' check is off: the in-home one still counts.
    expect(check(10, at('Mississauga', 'in_home'), at('Brampton', 'clinic'), null, { locations: 0, inHome: 20 })).toEqual({ gap: 10, needed: 20, location: 'Brampton', side: 'before', other: 'clinic' });
    // Two homes, online, and a service that names no setting: nothing to go by at the same location.
    for (const setting of ['in_home', 'online', null] as const) expect(check(0, at('Brampton', setting), at('Brampton', 'in_home'))).toBeNull();
    // One location per day doesn't replace it.
    expect(check(10, at('Brampton', 'in_home'), at('Brampton', 'clinic'), {})).toEqual({ gap: 10, needed: 20, location: 'Brampton', side: 'before', other: 'clinic' });
    expect(travelGapText({ gap: 0, needed: 20, location: 'Brampton', side: 'after', other: 'in_home' })).toBe('Right before an in-home session: 20 min needed to travel');
    expect(travelGapText({ gap: 10, needed: 20, location: 'Brampton', side: 'before', other: 'clinic' })).toBe('Only 10 min after a clinic session at Brampton: 20 min needed to travel');
    expect(travelGapText({ gap: 20, needed: 45, location: 'Mississauga', side: 'before' })).toBe('Only 20 min after a session at Mississauga: 45 min needed to travel');
  });
});

describe('access', () => {
  it('is for schedule.plan only: therapists get nothing', async () => {
    expect((await get(`/api/appointments/${ids.dbl1}/warnings`, h.staff!)).statusCode).toBe(403);
    expect((await get(`/api/appointments/warnings?from=${today}&to=${day(6)}`, h.staff!)).statusCode).toBe(403);
    expect((await get(`/api/appointments/${ids.dbl1}/warnings`, {})).statusCode).toBe(401);
  });
});
