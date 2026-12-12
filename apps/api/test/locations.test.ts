import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countConcurrent, type Location, type RoomAvailability, type LocationsResponse, type LocationUsageResponse, type Room } from '@vitalhis/shared';
import type { ClockifyClient } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-locations';
const MISSING_ID = '00000000-0000-4000-8000-000000000000';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: 'sched-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };

let t: TestCtx;
let owner: Record<string, string>;
let scheduler: Record<string, string>;
let staff: Record<string, string>;

const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers = owner, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const list = async () => (await req('GET', '/api/locations')).json<LocationsResponse>();
const byName = (r: LocationsResponse, name: string) => r.locations.find((l) => l.name === name)!;

let n = 0;
/** A synced entry, in clinic time (Toronto, EST in November). */
async function entry(day: string, from: string, to: string, opts: { staff: string; client: string; location: string | null; room?: string; task?: string }) {
  n += 1;
  await t.db.query(
    `INSERT INTO clockify_time_entries
       (workspace_id, clockify_id, start_at, end_at, raw, source_hash, location, room, clockify_user_id, clockify_project_id, task_name)
     VALUES ($1, $2, ($3 || ' ' || $4)::timestamp AT TIME ZONE 'America/Toronto', ($3 || ' ' || $5)::timestamp AT TIME ZONE 'America/Toronto',
             '{}'::jsonb, $2, $6, $7, $8, $9, $10)`,
    [WS, `e${n}`, day, from, to, opts.location, opts.room ?? null, opts.staff, opts.client, opts.task ?? 'Therapy'],
  );
}

beforeAll(async () => {
  // Edits never reach Clockify here: a full room is refused before anything is written.
  const clockify = new Proxy({}, { get: () => () => Promise.reject(new Error('not used')) }) as ClockifyClient;
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLINIC_TIME_ZONE: 'America/Toronto' }, null, clockify);
  for (const u of [OWNER, SCHEDULER, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Admin time', 'internal')`, [WS]);
});
afterAll(async () => t?.close());

describe('countConcurrent', () => {
  const h = (x: number) => x * 3_600_000;
  it('counts an assistant, a supervisor or a dyad as one session', () => {
    const r = countConcurrent(
      [
        { start: h(9), end: h(10), staff: 'ana', client: 'kid1' },
        { start: h(9), end: h(10), staff: 'assistant', client: 'kid1' }, // same child
        { start: h(9), end: h(10), staff: 'ben', client: 'kid2' },
        { start: h(9), end: h(10), staff: 'ben', client: 'kid3' }, // dyad: same therapist
        { start: h(10), end: h(11), staff: 'ana', client: 'kid4' }, // back to back: not overlapping
      ],
      1,
    );
    expect(r).toEqual({ sessions: 3, peak: 2, peakAt: h(9), overMinutes: 60 });
  });
  it('handles nothing', () => {
    expect(countConcurrent([], 1)).toEqual({ sessions: 0, peak: 0, peakAt: null, overMinutes: 0 });
  });
});

describe('access', () => {
  it('lets roles with locations.read read, and only locations.edit write', async () => {
    expect((await req('GET', '/api/locations', scheduler)).statusCode).toBe(200);
    expect((await req('GET', '/api/locations', staff)).statusCode).toBe(403);
    expect((await req('POST', '/api/locations', scheduler, { name: 'X', clockifyValue: 'X', address: null })).statusCode).toBe(403);
    expect((await req('GET', '/api/locations/usage?from=2026-11-09&to=2026-11-15', staff)).statusCode).toBe(403);
  });
});

describe('GET /api/locations', () => {
  it('starts with the clinic’s locations, units and rooms', async () => {
    const r = await list();
    expect(r.locations.map((l) => l.name)).toEqual(['Brampton', 'Mississauga']);
    const miss = byName(r, 'Mississauga');
    expect(miss.units).toEqual([]);
    expect(miss.rooms.map((x) => [x.name, x.capacity])).toEqual([
      ['Advanced Learners Room', 4],
      ['Little Learners Room', 3],
      ['Sensory Motor Room', 2],
    ]);
    const ot = r.disciplines.find((d) => d.name === 'OT')!.id;
    expect(miss.rooms.find((x) => x.name === 'Sensory Motor Room')!.disciplineIds).toEqual([ot]);
    const bram = byName(r, 'Brampton');
    expect(bram.units.map((u) => u.name)).toEqual(['Unit 212', 'Unit 215']);
    expect(bram.rooms).toHaveLength(11);
    expect(bram.rooms.filter((x) => x.unitId === bram.units[1]!.id)).toHaveLength(7);
  });

  it('lists the values found in Clockify and which ones match', async () => {
    await entry('2026-11-02', '09:00', '10:00', { staff: 's1', client: 'c1', location: 'mississauga', room: 'Little Learners' });
    await entry('2026-11-02', '09:00', '10:00', { staff: 's2', client: 'c2', location: 'Brampton', room: 'Room 1' });
    await entry('2026-11-02', '09:00', '10:00', { staff: 's3', client: 'c3', location: 'Oakville' });
    await entry('2026-11-02', '09:00', '10:00', { staff: 's4', client: 'c4', location: null });
    await entry('2026-11-02', '09:00', '10:00', { staff: 's5', client: 'c5', location: 'Oakville', task: 'Admin time' }); // not a session
    const r = await list();
    const miss = byName(r, 'Mississauga');
    expect(r.clockify.locationValues).toEqual(
      expect.arrayContaining([
        { value: 'mississauga', sessions: 1, location: null, matchId: miss.id },
        { value: 'Oakville', sessions: 1, location: null, matchId: null },
      ]),
    );
    expect(r.clockify.roomValues).toEqual(
      expect.arrayContaining([
        { value: 'Little Learners', sessions: 1, location: 'mississauga', matchId: miss.rooms.find((x) => x.name === 'Little Learners Room')!.id },
        { value: 'Room 1', sessions: 1, location: 'Brampton', matchId: null },
      ]),
    );
    expect(r.clockify.sessionsWithoutLocation).toBe(1);
  });
});

describe('locations, units and rooms', () => {
  let loc: Location;
  let unitId: string;
  let room: Room;

  it('creates a location and rejects a duplicate name in any case', async () => {
    const res = await req('POST', '/api/locations', owner, { name: 'Oakville', clockifyValue: '  Oakville ', address: '1 Main St' });
    expect(res.statusCode).toBe(201);
    loc = res.json();
    expect(loc).toMatchObject({ name: 'Oakville', clockifyValue: 'Oakville', address: '1 Main St', rooms: [], hours: [] });
    const dup = await req('POST', '/api/locations', owner, { name: 'oakville', clockifyValue: 'Oak 2', address: null });
    expect(dup.statusCode).toBe(409);
    expect(dup.body).not.toContain('oakville');
    expect((await req('POST', '/api/locations', owner, { name: 'Oak 2', clockifyValue: 'OAKVILLE', address: null })).statusCode).toBe(409);
  });

  it('updates a location', async () => {
    const res = await req('PUT', `/api/locations/${loc.id}`, owner, { name: 'Oakville Centre', clockifyValue: 'Oakville', address: '' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Oakville Centre', address: null });
    expect((await req('PUT', `/api/locations/${MISSING_ID}`, owner, { name: 'A', clockifyValue: 'A', address: null })).statusCode).toBe(404);
  });

  it('adds, renames and checks units', async () => {
    const res = await req('POST', `/api/locations/${loc.id}/units`, owner, { name: 'Suite 1' });
    expect(res.statusCode).toBe(201);
    unitId = res.json().id;
    expect((await req('POST', `/api/locations/${loc.id}/units`, owner, { name: 'suite 1' })).statusCode).toBe(409);
    const ren = await req('PUT', `/api/locations/${loc.id}/units/${unitId}`, owner, { name: 'Suite 100' });
    expect(ren.json()).toEqual({ id: unitId, locationId: loc.id, name: 'Suite 100' });
  });

  it('adds and edits rooms, checking unit, disciplines and Clockify value', async () => {
    const { disciplines } = await list();
    const aba = disciplines.find((d) => d.name === 'ABA')!.id;
    const body = { name: 'Blue Room', unitId, clockifyValue: 'Blue', capacity: 2, disciplineIds: [aba, aba] };
    const res = await req('POST', `/api/locations/${loc.id}/rooms`, owner, body);
    expect(res.statusCode).toBe(201);
    room = res.json();
    expect(room).toMatchObject({ name: 'Blue Room', unitId, capacity: 2, disciplineIds: [aba] });

    expect((await req('POST', `/api/locations/${loc.id}/rooms`, owner, { ...body, name: 'Other', clockifyValue: 'BLUE' })).statusCode).toBe(409);
    const otherUnit = byName(await list(), 'Brampton').units[0]!.id;
    expect((await req('POST', `/api/locations/${loc.id}/rooms`, owner, { ...body, clockifyValue: 'B2', unitId: otherUnit })).json().error.code).toBe('invalid_unit');
    expect((await req('POST', `/api/locations/${loc.id}/rooms`, owner, { ...body, clockifyValue: 'B3', disciplineIds: [MISSING_ID] })).json().error.code).toBe(
      'invalid_discipline',
    );
    expect((await req('POST', `/api/locations/${loc.id}/rooms`, owner, { ...body, clockifyValue: 'B4', capacity: 0 })).statusCode).toBe(400);
    // The same Clockify value is fine at another location.
    const brampton = byName(await list(), 'Brampton').id;
    expect((await req('POST', `/api/locations/${brampton}/rooms`, owner, { ...body, unitId: null })).statusCode).toBe(201);

    const upd = await req('PUT', `/api/locations/${loc.id}/rooms/${room.id}`, owner, { ...body, capacity: 3, disciplineIds: [] });
    expect(upd.json()).toMatchObject({ capacity: 3, disciplineIds: [] });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'room.updated' AND entity_id = $1`, [room.id]);
    expect(rows[0].metadata).toEqual({ locationId: loc.id, changed: ['capacity', 'disciplines'], capacity: 3 });
  });

  it('removing a unit keeps its rooms, directly under the location', async () => {
    expect((await req('DELETE', `/api/locations/${loc.id}/units/${unitId}`)).statusCode).toBe(204);
    const now = byName(await list(), 'Oakville Centre');
    expect(now.units).toEqual([]);
    expect(now.rooms[0]).toMatchObject({ id: room.id, unitId: null });
    expect((await req('DELETE', `/api/locations/${loc.id}/units/${unitId}`)).statusCode).toBe(404);
  });

  it('replaces hours and holidays', async () => {
    const body = {
      hours: [
        { weekday: 1, opens: '08:00', closes: '18:00' },
        { weekday: 6, opens: '09:00', closes: '13:00' },
      ],
      holidays: [{ name: 'Christmas Day', date: '2026-12-25', repeatsYearly: true }],
    };
    const res = await req('PUT', `/api/locations/${loc.id}/hours`, owner, body);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject(body);
    const twice = { ...body, hours: [...body.hours, { weekday: 1, opens: '19:00', closes: '20:00' }] };
    expect((await req('PUT', `/api/locations/${loc.id}/hours`, owner, twice)).statusCode).toBe(400);
    expect((await req('PUT', `/api/locations/${loc.id}/hours`, owner, { ...body, hours: [{ weekday: 2, opens: '18:00', closes: '08:00' }] })).statusCode).toBe(400);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'location.hours_updated'`);
    expect(rows[0].metadata).toEqual({ openDays: 2, holidays: 1 });
  });

  it('removes a room, then the location with everything in it', async () => {
    expect((await req('DELETE', `/api/locations/${loc.id}/rooms/${room.id}`)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/locations/${loc.id}/rooms/${room.id}`)).statusCode).toBe(404);
    await req('POST', `/api/locations/${loc.id}/rooms`, owner, { name: 'Red', unitId: null, clockifyValue: 'Red', capacity: 1, disciplineIds: [] });
    expect((await req('DELETE', `/api/locations/${loc.id}`)).statusCode).toBe(204);
    expect((await list()).locations.map((l) => l.id)).not.toContain(loc.id);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'location.deleted' AND entity_id = $1`, [loc.id]);
    expect(rows[0].metadata).toEqual({ rooms: 1, units: 0 });
    // The name is free again.
    expect((await req('POST', '/api/locations', owner, { name: 'Oakville Centre', clockifyValue: 'Oakville', address: null })).statusCode).toBe(201);
  });
});

describe('GET /api/locations/usage', () => {
  it('counts sessions and peaks per location, room and day', async () => {
    const day = '2026-11-10';
    const ll = { location: 'Mississauga', room: 'little  learners' };
    await entry(day, '10:00', '11:00', { staff: 's1', client: 'c1', ...ll });
    await entry(day, '10:00', '11:00', { staff: 's2', client: 'c1', ...ll }); // assistant with the same child
    await entry(day, '10:00', '11:00', { staff: 's3', client: 'c2', ...ll });
    await entry(day, '10:00', '11:00', { staff: 's3', client: 'c3', ...ll }); // dyad
    await entry(day, '10:30', '11:30', { staff: 's4', client: 'c4', ...ll });
    await entry(day, '10:30', '11:00', { staff: 's5', client: 'c5', ...ll });
    await entry(day, '10:00', '11:00', { staff: 's6', client: 'c6', ...ll, task: 'Admin time' }); // not a session
    await entry(day, '14:00', '15:00', { staff: 's7', client: 'c7', location: 'Mississauga' }); // no room
    await entry('2026-11-16', '10:00', '11:00', { staff: 's1', client: 'c1', ...ll }); // outside the range

    const res = await req('GET', '/api/locations/usage?from=2026-11-09&to=2026-11-15', scheduler);
    expect(res.statusCode).toBe(200);
    const body = res.json<LocationUsageResponse>();
    const r = await list();
    const miss = byName(r, 'Mississauga');
    const u = body.locations.find((l) => l.locationId === miss.id)!;
    expect(u.total).toEqual({ sessions: 5, peak: 4, peakAt: '2026-11-10T15:30:00.000Z', overCapacityMinutes: 0 });
    expect(u.withoutRoom).toBe(1);
    const llId = miss.rooms.find((x) => x.name === 'Little Learners Room')!.id;
    expect(u.rooms.find((x) => x.roomId === llId)).toEqual({ roomId: llId, sessions: 4, peak: 4, peakAt: '2026-11-10T15:30:00.000Z', overCapacityMinutes: 30 });
    expect(u.days).toHaveLength(7);
    expect(u.days.find((d) => d.date === day)).toEqual({ date: day, sessions: 5, peak: 4 });

    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'locations.usage_viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ from: '2026-11-09', to: '2026-11-15', sessions: 5 });
  });

  it('rejects a backwards or too long range', async () => {
    expect((await req('GET', '/api/locations/usage?from=2026-11-15&to=2026-11-09')).statusCode).toBe(400);
    expect((await req('GET', '/api/locations/usage?from=2026-01-01&to=2026-03-01')).statusCode).toBe(400);
  });
});

describe('rooms for a session being edited', () => {
  const day = '2026-11-20';
  const at = (hm: string) => new Date(`${day}T${hm}:00-05:00`).toISOString();
  let target: string;
  const ask = (over: Record<string, unknown> = {}, headers = scheduler) =>
    req('POST', '/api/locations/room-availability', headers, {
      appointmentId: target,
      start: at('10:00'),
      end: at('11:00'),
      location: 'mississauga',
      projectId: 'c9',
      service: null,
      ...over,
    });
  const room = (r: RoomAvailability, name: string) => r.rooms.find((x) => x.name === name)!;

  beforeAll(async () => {
    const ll = { location: 'Mississauga', room: 'Little Learners' };
    await entry(day, '10:00', '11:00', { staff: 'a1', client: 'k1', ...ll });
    await entry(day, '10:00', '11:00', { staff: 'a2', client: 'k2', ...ll });
    await entry(day, '10:30', '11:30', { staff: 'a3', client: 'k3', ...ll });
    await entry(day, '09:00', '10:00', { staff: 'a4', client: 'k4', location: 'Mississauga', room: 'Advanced Learners' }); // ends as ours starts
    await entry(day, '10:00', '11:00', { staff: 'a9', client: 'c9', location: 'Mississauga' });
    target = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = $1`, [`e${n}`])).rows[0]!.id;
    const speech = (await t.db.query<{ id: string }>(`SELECT id FROM disciplines WHERE name = 'Speech'`)).rows[0]!.id;
    await t.db.query(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'Speech Therapy', 'client', $2)`, [WS, speech]);
  });

  it('shows how full each room is at that time, and which are full', async () => {
    const res = await ask();
    expect(res.statusCode).toBe(200);
    const r = res.json<RoomAvailability>();
    expect(r.discipline).toBeNull();
    expect(room(r, 'Little Learners Room')).toMatchObject({ capacity: 3, inUse: 3, joins: false, full: true, fitsDiscipline: true });
    expect(room(r, 'Advanced Learners Room')).toMatchObject({ capacity: 4, inUse: 0, full: false });
  });

  it('lets a session join one already there (same child: an assistant or supervisor)', async () => {
    const r = (await ask({ projectId: 'k1' })).json<RoomAvailability>();
    expect(room(r, 'Little Learners Room')).toMatchObject({ inUse: 3, joins: true, full: false });
  });

  it('is not full before the others start', async () => {
    const r = (await ask({ start: at('08:00'), end: at('09:00') })).json<RoomAvailability>();
    expect(room(r, 'Little Learners Room')).toMatchObject({ inUse: 0, full: false });
  });

  it('marks which rooms are for the service’s discipline', async () => {
    const r = (await ask({ service: 'Speech Therapy' })).json<RoomAvailability>();
    expect(r.discipline?.name).toBe('Speech');
    expect(room(r, 'Little Learners Room').fitsDiscipline).toBe(true);
    expect(room(r, 'Sensory Motor Room').fitsDiscipline).toBe(false);
  });

  it('returns no rooms for an unknown location, and needs appointments.edit', async () => {
    expect((await ask({ location: 'Nowhere' })).json()).toEqual({ locationId: null, discipline: null, rooms: [] });
    expect((await ask({}, staff)).statusCode).toBe(403);
    expect((await ask({ appointmentId: MISSING_ID })).statusCode).toBe(404);
  });

  it('refuses to save a session into a full room', async () => {
    const res = await req('PATCH', `/api/appointments/${target}`, owner, {
      projectId: 'c9',
      taskId: null,
      start: at('10:00'),
      end: at('11:00'),
      billable: false,
      tagIds: [],
      location: 'Mississauga',
      room: 'Little Learners',
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('room_full');
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = $1`, [target]);
    expect(rows[0].metadata).toMatchObject({ reason: 'room_full' });
  });
});
