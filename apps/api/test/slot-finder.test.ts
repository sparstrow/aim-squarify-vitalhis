import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SlotCandidate, SlotFinderOptions, SlotFinderResult } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-slot-finder';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-04-06 is a Tuesday; clinic time is America/Toronto (UTC-4 in April). The slot is 4:30–6:30 PM.
const TUE = '2027-04-06';
const NEXT_TUE = '2027-04-13';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let inHome: string;
let one: string;
const id: Record<string, string> = {};

const find = (headers: Record<string, string>, body: Record<string, unknown>) =>
  t.app.inject({ method: 'POST', url: '/api/slot-finder', headers, payload: { date: TUE, start: '16:30', end: '18:30', serviceId: inHome, ...body } });
const by = (r: SlotFinderResult, name: string) => r.candidates.find((c) => c.name === name) as SlotCandidate;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  await t.db.query(`UPDATE clinic_settings SET where_they_work = true`);
  inHome = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'ABA Direct - In home', 'client', true) RETURNING id`, [WS])).rows[0]!.id;
  one = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One') RETURNING id`, [WS])).rows[0]!.id;
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [one, inHome]);

  const staff = async (name: string, opts: { offers?: boolean; hours?: [string, string] | null; extra?: string } = {}) => {
    const sid = (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`,
        [WS, `u-${name.toLowerCase()}`, name],
      )
    ).rows[0]!.id;
    id[name] = sid;
    if (opts.offers !== false) await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, inHome]);
    const hours = opts.hours === undefined ? (['09:00', '19:00'] as [string, string]) : opts.hours;
    if (hours) {
      const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
      await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, 2, $3, $4)`, [sid, sch, hours[0], hours[1]]);
    }
    if (opts.extra) await t.db.query(`UPDATE staff SET ${opts.extra} WHERE id = $1`, [sid]);
    return sid;
  };
  const entry = async (user: string, project: string, start: string, end: string) =>
    t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, gen_random_uuid()::text, $2, $3, 'ABA Direct - In home', $4, $5, '{}', 'h')`,
      [WS, project, `u-${user.toLowerCase()}`, start, end],
    );

  await staff('Ann'); // fits, and already sees Client One
  await entry('Ann', 'p1', '2027-04-05T14:00:00Z', '2027-04-05T15:00:00Z');
  await staff('Bob', { hours: ['09:00', '17:00'] }); // stops at 5 PM
  await staff('Cara'); // booked then
  await entry('Cara', 'p2', '2027-04-06T21:00:00Z', '2027-04-06T22:00:00Z');
  await staff('Dee', { extra: 'max_week_hours = 3' }); // 1.5 h booked + 2 h = over 3
  await entry('Dee', 'p2', '2027-04-05T13:00:00Z', '2027-04-05T14:30:00Z');
  await staff('Eve', { offers: false }); // doesn't offer it
  await staff('Finn'); // on Client One's avoid list
  await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [id.Finn, one]);
  await staff('Gus', { extra: `booking_status = 'not_bookable'` });
  await staff('Hal'); // away the second Tuesday
  await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on) VALUES ($1, 'vacation', $2, $2)`, [id.Hal, NEXT_TUE]);
  await staff('Ivy', { extra: `work_settings = '{clinic}'` }); // clinic only
  await staff('Jo', { hours: null }); // no hours set
  await staff('Kai', { extra: `booking_status = 'no_new_clients'` }); // keeps their own clients only
  await staff('Lou', { extra: 'active = false' }); // inactive: not listed
});
afterAll(async () => t?.close());

describe('slot finder', () => {
  it('needs schedule.plan, and checks the times', async () => {
    expect((await find(h.staff!, {})).statusCode).toBe(403);
    expect((await find(h.scheduler!, { end: '16:00' })).statusCode).toBe(400);
    expect((await find(h.scheduler!, { start: '16:10' })).statusCode).toBe(400);
    expect((await find(h.scheduler!, { serviceId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
  });

  it('groups every active therapist with the reason, best first', async () => {
    const res = await find(h.scheduler!, {});
    expect(res.statusCode).toBe(200);
    const r = res.json() as SlotFinderResult;
    expect(r.dates).toEqual([TUE]);
    expect(r.service).toMatchObject({ name: 'ABA Direct - In home', setting: 'in_home' });
    expect(r.client).toBeNull();
    expect(r.candidates.map((c) => c.name)).not.toContain('Lou');

    expect(r.candidates.filter((c) => c.group === 'fits').map((c) => c.name).sort()).toEqual(['Ann', 'Finn', 'Hal', 'Kai']);
    expect(by(r, 'Bob')).toMatchObject({ group: 'almost', problems: [{ kind: 'outside_hours', dates: [TUE], hours: [{ start: '09:00', end: '17:00' }] }] });
    expect(by(r, 'Cara')).toMatchObject({ group: 'almost', problems: [{ kind: 'booked', dates: [TUE] }] });
    expect(by(r, 'Dee')).toMatchObject({ group: 'almost', weekHours: 1.5, maxWeekHours: 3, problems: [{ kind: 'over_max', weekHours: 3.5, max: 3 }] });
    expect(by(r, 'Ivy')).toMatchObject({ group: 'almost', problems: [{ kind: 'wrong_setting', setting: 'in_home' }] });
    expect(by(r, 'Jo')).toMatchObject({ group: 'almost', problems: [{ kind: 'no_hours' }] });
    expect(by(r, 'Eve')).toMatchObject({ group: 'cant', problems: [{ kind: 'no_service' }] });
    expect(by(r, 'Gus')).toMatchObject({ group: 'cant', problems: [{ kind: 'not_bookable' }] });
    // Nothing is audited without a client.
    expect((await t.db.query(`SELECT 1 FROM audit_log WHERE action = 'slot_finder.searched'`)).rowCount).toBe(0);
  });

  it('every week: counts the days that fit', async () => {
    const r = (await find(h.scheduler!, { weeks: 2 })).json() as SlotFinderResult;
    expect(r.dates).toEqual([TUE, NEXT_TUE]);
    expect(by(r, 'Ann')).toMatchObject({ group: 'fits', fitsDays: 2 });
    expect(by(r, 'Hal')).toMatchObject({ group: 'almost', fitsDays: 1, problems: [{ kind: 'time_off', dates: [NEXT_TUE], status: 'approved' }] });
    expect(by(r, 'Cara')).toMatchObject({ fitsDays: 1, problems: [{ kind: 'booked', dates: [TUE] }] });
  });

  it('with a client: their avoid list and new clients count, they come first, and it is audited', async () => {
    const r = (await find(h.scheduler!, { clientId: one })).json() as SlotFinderResult;
    expect(r.client).toEqual({ id: one, name: 'Client One', takesService: true, away: [], booked: [], outside: [], grouping: [] });
    expect(r.candidates[0]!.name).toBe('Ann');
    expect(by(r, 'Ann')).toMatchObject({ group: 'fits', seesClient: true });
    expect(by(r, 'Finn')).toMatchObject({ group: 'cant', problems: [{ kind: 'excluded' }] });
    expect(by(r, 'Kai')).toMatchObject({ group: 'almost', problems: [{ kind: 'new_client' }] });
    const audit = (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'slot_finder.searched'`)).rows;
    expect(audit).toEqual([{ entity_type: 'client', entity_id: one, metadata: { days: 1, fits: 2, almost: 6, dyads: 0 } }]);
  });

  it('options: services, clients, locations and draft weeks, audited with counts', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/slot-finder/options', headers: h.staff! })).statusCode).toBe(403);
    await t.db.query(`INSERT INTO locations (name, clockify_value) VALUES ('Main', 'Main Clinic')`);
    await t.db.query(`INSERT INTO schedule_weeks (week_start, source) VALUES ('2027-04-05', 'empty')`);
    const res = await t.app.inject({ method: 'GET', url: '/api/slot-finder/options', headers: h.scheduler! });
    expect(res.statusCode).toBe(200);
    expect(res.json() as SlotFinderOptions).toEqual({
      services: [{ id: inHome, name: 'ABA Direct - In home' }],
      clients: [{ id: one, name: 'Client One', projectId: 'p1' }],
      locations: expect.arrayContaining([{ name: 'Main', value: 'Main Clinic' }]),
      draftWeeks: ['2027-04-05'],
    });
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'slot_finder.options_viewed'`)).rows;
    expect(audit).toEqual([{ metadata: { clients: 1, services: 1 } }]);
  });

  it('a location: hours somewhere else are an almost', async () => {
    await t.db.query(`UPDATE staff_availability SET location = 'West Clinic' WHERE staff_id = $1`, [id.Ann]);
    const r = (await find(h.scheduler!, { location: 'Main Clinic' })).json() as SlotFinderResult;
    expect(by(r, 'Ann')).toMatchObject({ group: 'almost', problems: [{ kind: 'wrong_location', locations: ['West Clinic'] }] });
    expect(by(r, 'Hal')).toMatchObject({ group: 'fits' });
  });

  it('another client’s standing session counts as booked from its start date', async () => {
    const two = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p9', 'Client Two') RETURNING id`, [WS])).rows[0]!.id;
    const ss = (
      await t.db.query<{ id: string }>(
        `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 2, '17:00', 60, $4) RETURNING id`,
        [two, inHome, id.Ann, NEXT_TUE],
      )
    ).rows[0]!.id;
    const r = (await find(h.scheduler!, { weeks: 2 })).json() as SlotFinderResult;
    expect(by(r, 'Ann')).toMatchObject({ fitsDays: 1, problems: [{ kind: 'booked', dates: [NEXT_TUE] }] });
    // Client Two's own standing session isn't in their way.
    const mine = (await find(h.scheduler!, { weeks: 2, clientId: two })).json() as SlotFinderResult;
    expect(by(mine, 'Ann').problems.filter((p) => p.kind === 'booked')).toEqual([]);
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE id = $1`, [ss]);
  });
});

describe('dyad offers', () => {
  it('says who they are booked with when both clients can be in a dyad', async () => {
    await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name, dyad) VALUES ($1, 'p2', 'Client Two', 'yes')`, [WS]);
    const offer = async () => by((await find(h.scheduler!, { clientId: one })).json() as SlotFinderResult, 'Cara');
    // Client One hasn't said yes yet.
    expect((await offer()).dyadWith).toBeUndefined();
    await t.db.query(`UPDATE clients SET dyad = 'yes' WHERE id = $1`, [one]);
    const cara = await offer();
    expect(cara.group).toBe('almost');
    expect(cara.dyadWith).toEqual({ clientName: 'Client Two', start: '17:00', end: '18:00' });
    const audit = await t.db.query<{ metadata: { dyads: number } }>(`SELECT metadata FROM audit_log WHERE action = 'slot_finder.searched' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]!.metadata.dyads).toBe(1);
  });
});

describe('travel between locations', () => {
  const makeZed = async (name: string, location: string) => {
    const sid = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name.toLowerCase()}`, name])).rows[0]!.id;
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, inHome]);
    const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
    await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, 2, '09:00', '19:00')`, [sid, sch]);
    // 3–4:30 PM local (UTC-4) at `location`: 0 min before a 4:30 slot.
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, location, raw, source_hash)
       VALUES ($1, gen_random_uuid()::text, 'p2', $2, 'ABA Direct - In home', '2027-04-06T19:00:00Z', '2027-04-06T20:15:00Z', $3, '{}', 'h')`,
      [WS, `u-${name.toLowerCase()}`, location],
    );
  };

  it('a session at another location too close before the slot is an almost, with the details', async () => {
    await makeZed('Zed', 'Brampton');
    await makeZed('Zoe', 'Mississauga');
    const r = (await find(h.scheduler!, { location: 'Mississauga' })).json() as SlotFinderResult;
    expect(by(r, 'Zed')).toMatchObject({ group: 'almost', problems: [{ kind: 'travel_gap', dates: [TUE], travel: { location: 'Brampton', gap: 15, needed: 45, side: 'before' } }] });
    expect(by(r, 'Zoe').problems.map((p) => p.kind)).not.toContain('travel_gap');
  });

  it('is not checked when the slot has no location, or the setting is 0', async () => {
    const any = (await find(h.scheduler!, {})).json() as SlotFinderResult;
    expect(by(any, 'Zed').problems.map((p) => p.kind)).not.toContain('travel_gap');
    await t.db.query(`UPDATE clinic_settings SET travel_gap_minutes = 0`);
    const off = (await find(h.scheduler!, { location: 'Mississauga' })).json() as SlotFinderResult;
    expect(by(off, 'Zed').problems.map((p) => p.kind)).not.toContain('travel_gap');
    await t.db.query(`UPDATE clinic_settings SET travel_gap_minutes = 45`);
  });

  it('a clinic session too close to an in-home slot is an almost, with or without a location', async () => {
    await makeZed('Zara', 'Mississauga');
    // Zara is at the clinic until 4:15 PM; Zoe's session until then is in-home.
    await t.db.query(`UPDATE clockify_time_entries SET task_name = 'OT - Clinic' WHERE workspace_id = $1 AND clockify_user_id = 'u-zara'`, [WS]);
    for (const location of ['Mississauga', null]) {
      const r = (await find(h.scheduler!, { location })).json() as SlotFinderResult;
      expect(by(r, 'Zara')).toMatchObject({ group: 'almost', problems: [{ kind: 'travel_gap', dates: [TUE], travel: { location: 'Mississauga', gap: 15, needed: 30, side: 'before', other: 'clinic' } }] });
      expect(by(r, 'Zoe').problems.map((p) => p.kind)).not.toContain('travel_gap');
    }
    await t.db.query(`UPDATE clinic_settings SET in_home_travel_minutes = 15`);
    expect(by((await find(h.scheduler!, { location: null })).json() as SlotFinderResult, 'Zara').problems.map((p) => p.kind)).not.toContain('travel_gap');
    await t.db.query(`UPDATE clinic_settings SET in_home_travel_minutes = 30`);
  });
});
