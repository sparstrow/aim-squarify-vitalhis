import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CoverResult, Recommendation, SlotFinderResult } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/**
 * Recommend, Slot Finder and Sick-day cover give the same answer about who can take a session: Kim's on
 * Tuesday at 10, whose therapist Sam is off. Each therapist is the only one offering the service in turn.
 */
const WS = 'ws-same';
const pw = 'password-1234';
const W = '2027-02-01'; // a Monday; clinic time is UTC-5
const TUE = '2027-02-02';
const CANCELLED = 'Cancellation - More than 24hr Notice (Non-Billable)';

let t: TestCtx;
let h: Record<string, string>;
const id: Record<string, string> = {};
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const run = (sql: string, params: unknown[] = []) => t.db.query(sql, params);
const post = async <T,>(url: string, payload: object) => {
  const res = await t.app.inject({ method: 'POST', url, headers: h, payload });
  expect(res.statusCode).toBe(200);
  return res.json<T>();
};
const entry = (staff: string, client: string, start: string, hours = 1, more: { status?: string; room?: string; service?: string } = {}) =>
  one(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash, session_status, location, room)
     VALUES ($1, gen_random_uuid()::text, $2, $3, $8, $4::timestamptz, $4::timestamptz + make_interval(hours => $5), '{}', 'h', $6, 'Main', $7) RETURNING id`,
    [WS, `p-${client}`, `u-${staff}`, `${start}-05:00`, hours, more.status ?? null, more.room ?? null, more.service ?? 'OT - Clinic'],
  );
const standing = (client: string, staff: string) =>
  run(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) VALUES ($1, $2, $3, 2, '10:00', 60, 'Main', '2027-01-04')`, [id[client], id.ot, id[staff]]);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  await createUser(t.db, { email: 's@example.test', name: 'S', role: 'scheduler', password: pw }, { userId: null, via: 'cli' });
  h = await signIn(t, 's@example.test', pw);
  await run(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  for (const c of ['Kim', 'Lee', 'Max', 'Sib']) {
    id[c] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, `p-${c}`, c]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[c], id.ot]);
  }
  for (const s of ['Sam', 'Away', 'Cancelled', 'Hours', 'Full', 'Busy', 'Off']) {
    id[s] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${s}`, s]);
    const schedule = await one(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [id[s]]);
    for (const d of [1, 2, 3, 4, 5]) await run(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, $3, '09:00', '17:00')`, [id[s], schedule, d]);
  }
  await run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', 'approved', $3, $3), ($2, 'vacation', 'approved', $3, $3)`, [id.Sam, id.Off, TUE]);
  await standing('Lee', 'Away'); // Lee is away that day
  await run(`INSERT INTO client_time_off (client_id, reason, starts_on, ends_on) VALUES ($1, 'vacation', $2, $2)`, [id.Lee, TUE]);
  await entry('Cancelled', 'Max', `${TUE}T10:00:00`, 1, { status: CANCELLED });
  // At most 5 hours a week: 4 booked but cancelled, or 5 really booked.
  await run(`UPDATE staff SET max_week_hours = 5 WHERE id = ANY($1::uuid[])`, [[id.Hours, id.Full]]);
  await entry('Hours', 'Max', '2027-02-04T10:00:00', 5, { status: CANCELLED });
  await entry('Full', 'Max', '2027-02-05T10:00:00', 5);
  await entry('Busy', 'Max', `${TUE}T10:30:00`);
});
afterAll(async () => t?.close());

const slot = (more: object = {}) => post<SlotFinderResult>('/api/slot-finder', { date: TUE, start: '10:00', end: '11:00', serviceId: id.ot, location: 'Main', clientId: id.Kim, ...more });

describe('who can take a session', () => {
  it.each([
    ['Away', true, 'their own client is away then'],
    ['Cancelled', true, 'their session then was cancelled'],
    ['Hours', true, 'cancelled sessions add no weekly hours'],
    ['Full', false, 'at their weekly maximum'],
    ['Busy', false, 'booked then'],
    ['Off', false, 'on time off'],
  ])('%s: %s everywhere (%s)', async (name, can) => {
    await run(`DELETE FROM staff_services`);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[name], id.ot]);

    const seen = (await slot()).candidates.find((c) => c.name === name)!;
    expect([seen.group === 'fits', seen.problems]).toEqual([can, can ? [] : expect.anything()]);

    const booked = await entry('Sam', 'Kim', `${TUE}T10:00:00`);
    const cover = await post<CoverResult>('/api/cover', { staffId: id.Sam, date: TUE });
    expect(cover.sessions[0]!.candidates.some((c) => c.name === name && c.group === 'fits')).toBe(can);
    await run(`DELETE FROM clockify_time_entries WHERE id = $1`, [booked]);

    const week = await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'standing') RETURNING id`, [W]);
    await run(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location) VALUES ($1, $2, $3, $4, $5, '10:00', 60, 'Main')`, [week, id.Kim, id.ot, id.Sam, TUE]);
    const r = await post<Recommendation>(`/api/schedule/weeks/${W}/recommend`, { person: { kind: 'client', id: id.Kim } });
    expect(r.options.some((o) => o.changes.some((c) => c.after?.staffId === id[name]))).toBe(can);
    await run(`DELETE FROM draft_sessions`);
    await run(`DELETE FROM schedule_weeks`);
  });

  it('cover: a drafted session whose client is away keeps nobody busy', async () => {
    await run(`DELETE FROM staff_services`);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id.Away, id.ot]);
    const booked = await entry('Sam', 'Kim', `${TUE}T10:00:00`);
    const week = await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'standing') RETURNING id`, [W]);
    await run(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '10:00', 60)`, [week, id.Lee, id.ot, id.Away, TUE]);
    expect((await post<CoverResult>('/api/cover', { staffId: id.Sam, date: TUE })).sessions[0]!.candidates.map((c) => [c.name, c.group])).toEqual([['Away', 'fits']]);
    await run(`DELETE FROM draft_sessions`);
    await run(`DELETE FROM schedule_weeks`);
    await run(`DELETE FROM clockify_time_entries WHERE id = $1`, [booked]);
  });
});

describe('rooms and siblings', () => {
  it('says when every room is full, not counting cancelled sessions, and when a cover needs another room', async () => {
    const loc = await one(`INSERT INTO locations (name, clockify_value) VALUES ('Main', 'Main') RETURNING id`);
    expect((await slot()).noRoom).toEqual([]); // no rooms set up: nothing to check
    await run(`INSERT INTO rooms (location_id, name, clockify_value, capacity) VALUES ($1, 'Gym', 'Gym', 1)`, [loc]);
    expect((await slot()).noRoom).toEqual([]);
    const other = await entry('Busy', 'Max', `${TUE}T10:00:00`, 1, { room: 'Gym' });
    expect((await slot()).noRoom).toEqual([TUE]);
    expect((await slot({ weeks: 2 })).noRoom).toEqual([TUE]);
    const kim = await entry('Sam', 'Kim', `${TUE}T10:00:00`, 1, { room: 'Gym' });
    const full = async () => (await post<CoverResult>('/api/cover', { staffId: id.Sam, date: TUE })).sessions[0]!.roomFull;
    expect(await full()).toBe(true);
    await run(`UPDATE clockify_time_entries SET session_status = $2 WHERE id = $1`, [other, CANCELLED]);
    expect(await full()).toBe(false);
    await run(`DELETE FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [[other, kim]]);
    expect((await slot()).noRoom).toEqual([]);
  });

  it('says when the time doesn’t suit a sibling’s pick-up', async () => {
    await run(`UPDATE clients SET sibling_group = '11111111-1111-4111-8111-111111111111' WHERE id = ANY($1::uuid[])`, [[id.Kim, id.Sib]]);
    const sib = await entry('Busy', 'Sib', `${TUE}T13:00:00`);
    expect((await slot()).client!.grouping).toEqual([{ text: 'Different pick-up from Sib', dates: [TUE] }]);
    expect((await slot({ start: '13:00', end: '14:00' })).client!.grouping).toEqual([]);
    await run(`UPDATE clockify_time_entries SET session_status = $2 WHERE id = $1`, [sib, CANCELLED]);
    expect((await slot()).client!.grouping).toEqual([]);
  });
});
