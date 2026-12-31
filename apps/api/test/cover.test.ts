import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CoverResult, CoverSession, CoverStaff } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-cover';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-04-06 is a Tuesday; clinic time is America/Toronto (UTC-4 in April).
const TUE = '2027-04-06';
const at = (hhmm: string) => `${TUE} ${hhmm} America/Toronto`;

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const client: Record<string, string> = {};
let aba: string;
let assist: string;

const look = (headers: Record<string, string>, staffId: string, date = TUE) => t.app.inject({ method: 'POST', url: '/api/cover', headers, payload: { staffId, date } });
const get = async (staff: string, date = TUE) => (await look(h.scheduler!, id[staff]!, date)).json() as CoverResult;
const session = (r: CoverResult, name: string) => r.sessions.find((s) => s.clientName === name) as CoverSession;
const names = (s: CoverSession, group: 'fits' | 'almost') => s.candidates.filter((c) => c.group === group).map((c) => c.name);
const problems = (s: CoverSession, name: string) => s.candidates.find((c) => c.name === name)?.problems.map((p) => p.kind);

async function staff(name: string, services: string[] = [aba]) {
  const sid = (
    await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name])
  ).rows[0]!.id;
  id[name] = sid;
  for (const s of services) await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, s]);
  const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
  await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, 2, '08:00', '19:00')`, [sid, sch]);
  return sid;
}
const entry = async (who: string, who2: string, start: string, end: string, opts: { task?: string; status?: string } = {}) =>
  t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, session_status, raw, source_hash)
     VALUES ($1, gen_random_uuid()::text, $2, $3, $4, $5, $6, $7, '{}', 'h')`,
    [WS, `p-${who2}`, `u-${who}`, opts.task ?? 'ABA Direct - Clinic', at(start), at(end), opts.status ?? null],
  );
const standing = async (who: string, who2: string, start: string) =>
  t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 2, $4, 60, '2027-01-01')`, [
    client[who2],
    aba,
    id[who],
    start,
  ]);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const service = async (name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  aba = await service('ABA Direct - Clinic');
  assist = await service('Therapy Assistance');
  for (const c of ['one', 'two', 'three', 'four', 'other', 'gone'])
    client[c] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${c}`, `Client ${c}`])).rows[0]!.id;

  // Sam is sick. Their day: One at 9, Two at 1 (the family is away), Three cancelled, an assistant session with Four.
  await staff('Sam', [aba, assist]);
  await entry('Sam', 'one', '09:00', '10:00');
  await entry('Sam', 'two', '13:00', '14:00');
  await entry('Sam', 'three', '15:00', '16:00', { status: 'Cancellation - More than 24hr Notice (Non-Billable)' });
  await entry('Sam', 'four', '17:00', '18:00', { task: 'Therapy Assistance' });
  await t.db.query(`INSERT INTO client_time_off (client_id, starts_on, ends_on, reason) VALUES ($1, $2, $2, 'sick')`, [client.two, TUE]);
  await standing('Sam', 'gone', '11:00'); // neither booked nor drafted

  await staff('Ann'); // free, and already sees One
  await entry('Ann', 'one', '11:00', '12:00');
  await staff('Bea'); // One's preferred therapist
  await t.db.query(`INSERT INTO client_service_staff (client_id, service_id, staff_id) VALUES ($1, $2, $3)`, [client.one, aba, id.Bea]);
  await staff('Cal'); // already booked at 9
  await entry('Cal', 'other', '09:00', '10:00');
  await staff('Dan'); // their 9:00 was cancelled, so they're free
  await entry('Dan', 'other', '09:00', '10:00', { status: 'Cancellation - More than 24hr Notice (Non-Billable)' });
  await staff('Eli'); // on One's avoid list
  await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [id.Eli, client.one]);
  await staff('Fay'); // also off today
  await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on) VALUES ($1, 'sick', $2, $2)`, [id.Fay, TUE]);
  await staff('Gil'); // a standing 9:00 whose client is away today
  await standing('Gil', 'two', '09:00');
  await t.db.query(`UPDATE client_time_off SET starts_on = $2, ends_on = $2 WHERE client_id = $1`, [client.two, TUE]);
  await staff('Hana'); // a standing 9:00 that does happen
  await standing('Hana', 'other', '09:00');
  await staff('Ivo'); // drafted at 9 in an unpublished week
  const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ('2027-04-05', 'empty') RETURNING id`)).rows[0]!.id;
  await t.db.query(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '09:00', 60)`, [
    week,
    client.other,
    aba,
    id.Ivo,
    TUE,
  ]);
  await staff('Joy', [assist]); // assistant only, preferred for Four
  await t.db.query(`INSERT INTO client_preferred_assistants (client_id, staff_id) VALUES ($1, $2)`, [client.four, id.Joy]);
});
afterAll(async () => t?.close());

describe('the same therapy somewhere else that day', () => {
  // A Tuesday with nothing else on it.
  const D = '2027-05-04';
  const svc: Record<string, string> = {};
  const abaWays = async () => {
    const res = await look(h.scheduler!, id.Pat!, D);
    expect(res.statusCode).toBe(200);
    return (res.json() as CoverResult).sessions[0]!;
  };

  beforeAll(async () => {
    const d = (await t.db.query<{ id: string }>(`SELECT id FROM disciplines WHERE name = 'ABA' AND deleted_at IS NULL`)).rows[0]!.id;
    for (const name of ['Therapy ABA - Clinic', 'Therapy ABA - In home', 'Therapy ABA - Online', 'Assessment - ABA', 'ABA Supervision'])
      svc[name] = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, $2, 'client', $3) RETURNING id`, [WS, name, d])).rows[0]!.id;
    client.home = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p-home', 'Client home') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id) VALUES ($1, $2)`, [client.home, svc['Therapy ABA - In home']]);
    await staff('Pat', [svc['Therapy ABA - In home']!]);
    await staff('Quinn', Object.values(svc));
    // Quinn goes to no homes.
    await t.db.query(`DELETE FROM staff_services WHERE staff_id = $1 AND service_id = $2`, [id.Quinn, svc['Therapy ABA - In home']]);
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, tags, raw, source_hash)
       VALUES ($1, 'home-1', 'p-home', 'u-Pat', 'Therapy ABA - In home', $2, $3, '{}', '{}', 'h')`,
      [WS, `${D} 09:00 America/Toronto`, `${D} 10:00 America/Toronto`],
    );
  });

  it('suggests the clinic for a session at home, with who is free, and never supervision, assessments or a place they don’t go', async () => {
    const s = await abaWays();
    expect(names(s, 'fits')).toEqual([]);
    expect(s.otherWays.map((w) => [w.serviceName, w.setting, w.taken, w.location, w.candidates.map((c) => c.name)])).toEqual([['Therapy ABA - Clinic', 'clinic', false, null, ['Quinn']]]);
    // Without See dollar values, no price.
    expect(s.otherWays[0]!.price).toBeNull();
  });

  it('puts the services they take first, online too, and leaves out one on pause or with nobody free', async () => {
    await t.db.query(`INSERT INTO client_services (client_id, service_id) VALUES ($1, $2)`, [client.home, svc['Therapy ABA - Online']]);
    expect((await abaWays()).otherWays.map((w) => [w.serviceName, w.taken])).toEqual([['Therapy ABA - Online', true], ['Therapy ABA - Clinic', false]]);
    await t.db.query(`INSERT INTO client_service_pauses (client_id, service_id, starts_on) VALUES ($1, $2, '2027-01-01')`, [client.home, svc['Therapy ABA - Online']]);
    expect((await abaWays()).otherWays.map((w) => w.serviceName)).toEqual(['Therapy ABA - Clinic']);
    // Back by then, or ended before.
    await t.db.query(`UPDATE client_service_pauses SET resumed_on = $2 WHERE client_id = $1`, [client.home, D]);
    expect((await abaWays()).otherWays).toHaveLength(2);
    await t.db.query(`UPDATE client_services SET ended_on = '2027-05-03' WHERE client_id = $1 AND service_id = $2`, [client.home, svc['Therapy ABA - Online']]);
    expect((await abaWays()).otherWays.map((w) => w.serviceName)).toEqual(['Therapy ABA - Clinic']);
    await t.db.query(`INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on) VALUES ($1, 'sick', $2, $2)`, [id.Quinn, D]);
    expect((await abaWays()).otherWays).toEqual([]);
  });

  afterAll(() => t.db.query(`UPDATE staff SET active = false WHERE id = ANY($1::uuid[])`, [[id.Pat, id.Quinn]]));
});

describe('sick-day cover', () => {
  it('needs Plan schedules', async () => {
    expect((await look(CSRF, id.Sam!)).statusCode).toBe(401);
    expect((await look(h.staff!, id.Sam!)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/cover/staff', headers: h.staff })).statusCode).toBe(403);
  });

  it('lists the therapists to pick from', async () => {
    const res = (await t.app.inject({ method: 'GET', url: '/api/cover/staff', headers: h.scheduler })).json() as CoverStaff;
    expect(res.staff.map((s) => s.name)).toContain('Sam');
  });

  it('refuses a bad date and an unknown therapist', async () => {
    expect((await look(h.scheduler!, id.Sam!, 'tomorrow')).statusCode).toBe(400);
    expect((await look(h.scheduler!, client.one!)).statusCode).toBe(404);
  });

  it('lists the day’s sessions, leaving out the cancelled one', async () => {
    const r = await get('Sam');
    expect(r.sessions.map((s) => [s.clientName, s.start, s.end, s.source])).toEqual([
      ['Client one', '09:00', '10:00', 'booked'],
      ['Client two', '13:00', '14:00', 'booked'],
      ['Client four', '17:00', '18:00', 'booked'],
    ]);
    expect(r.cancelled).toBe(1);
    expect(r.standingNotBooked).toBe(1);
    // Booked and then deleted: nobody expects it that week.
    await t.db.query(`INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash, deleted_in_source_at)
      VALUES ($1, 'gone-entry', 'p-gone', 'u-Sam', 'ABA Direct - Clinic', $2, $3, '{}', 'h', now())`, [WS, at('11:00'), at('12:00')]);
    await t.db.query(`INSERT INTO draft_sessions (client_id, service_id, staff_id, on_date, start_time, minutes, standing_session_id, clockify_entry_id)
      SELECT client_id, service_id, staff_id, $2, start_time, minutes, id, 'gone-entry' FROM standing_sessions WHERE client_id = $1`, [client.gone, TUE]);
    expect((await get('Sam')).standingNotBooked).toBe(0);
    await t.db.query(`DELETE FROM draft_sessions WHERE clockify_entry_id = 'gone-entry'`);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE clockify_id = 'gone-entry'`);
    // Nor a client who stopped: the recurring session is only a record.
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE id = $1`, [client.gone]);
    expect((await get('Sam')).standingNotBooked).toBe(0);
    await t.db.query(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [client.gone]);
    expect((await get('Sam')).standingNotBooked).toBe(1);
    expect(session(r, 'Client two').clientAway).toBe(true);
    expect(session(r, 'Client one').clientAway).toBe(false);
  });

  it('offers who is free, preferred first and then those who see the client', async () => {
    const one = session(await get('Sam'), 'Client one');
    expect(names(one, 'fits').slice(0, 2)).toEqual(['Bea', 'Ann']);
    // Dan's session then was cancelled, and Gil's standing client is away: both are free.
    expect(names(one, 'fits').sort()).toEqual(['Ann', 'Bea', 'Dan', 'Gil']);
    expect(problems(one, 'Cal')).toEqual(['booked']);
    expect(problems(one, 'Hana')).toEqual(['booked']);
    expect(problems(one, 'Ivo')).toEqual(['booked']);
    expect(problems(one, 'Fay')).toEqual(['time_off']);
    // Not on the avoid list, not the sick therapist, and not someone who doesn't offer it.
    const all = one.candidates.map((c) => c.name);
    expect(all).not.toContain('Eli');
    expect(all).not.toContain('Sam');
    expect(all).not.toContain('Joy');
    // They're listed apart, with why.
    expect(one.others.map((c) => [c.name, c.group, c.problems.map((p) => p.kind)])).toEqual([
      ['Eli', 'cant', ['excluded']],
      ['Joy', 'cant', ['no_service']],
    ]);
  });

  it('puts a preferred assistant first for an assistant session', async () => {
    const four = session(await get('Sam'), 'Client four');
    expect(four.candidates.map((c) => c.name)).toEqual(['Joy']);
    expect(four.candidates[0]!.preferred).toBe(true);
  });

  it('shows who else is off, and marks sessions outside part-day time off', async () => {
    await t.db.query(
      `WITH off AS (INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on) VALUES ($1, 'sick', $2, $2) RETURNING id)
       INSERT INTO staff_time_off_hours (time_off_id, start_time, end_time) SELECT id, '08:00', '12:00' FROM off`,
      [id.Sam, TUE],
    );
    const r = await get('Sam');
    expect(r.timeOff).toEqual([{ status: 'approved', hours: [{ start: '08:00', end: '12:00' }] }]);
    expect(r.alsoOff.map((o) => o.name)).toEqual(['Fay']);
    expect(session(r, 'Client one').outsideTimeOff).toBe(false);
    expect(session(r, 'Client two').outsideTimeOff).toBe(true);
    await t.db.query(`UPDATE staff_time_off SET deleted_at = now() WHERE staff_id = $1`, [id.Sam]);
  });

  it('lists sessions that are only in a draft', async () => {
    const r = await get('Ivo');
    expect(r.sessions.map((s) => [s.clientName, s.start, s.end, s.source])).toEqual([['Client other', '09:00', '10:00', 'draft']]);
  });

  it('has nothing to cover on a day with nothing booked', async () => {
    const r = await get('Ann', '2027-04-07');
    expect(r.sessions).toEqual([]);
    expect(r.cancelled).toBe(0);
  });

  it('audits each look with ids and counts only', async () => {
    await get('Sam');
    const { rows } = await t.db.query<{ entity_type: string; entity_id: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'cover.viewed' ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0]).toMatchObject({ entity_type: 'staff', entity_id: id.Sam, metadata: { date: TUE, sessions: 3, clients: 3 } });
    expect(JSON.stringify(rows[0]!.metadata)).not.toContain('Client');
  });
});
