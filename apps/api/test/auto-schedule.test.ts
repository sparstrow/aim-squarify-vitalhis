import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { draftToCheck, type DraftUndoResult, type DraftWeek, type Recommendation, type RecommendOption } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

/**
 * Auto scheduling. "Scenario N" is row N of the Scenarios table in docs/auto-scheduling/README.md: a
 * confirmed scenario gets a test here with its number.
 */
const WS = 'ws-auto';
const pw = 'password-1234';
const W = '2027-02-01'; // a Monday
const day = (n: number) => `2027-02-0${n}`; // 1 = Monday

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const run = (sql: string, params: unknown[] = []) => t.db.query(sql, params);
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, headers = h.scheduler!) =>
  t.app.inject({ method, url: `/api/schedule/weeks/${W}${path}`, headers, ...(payload ? { payload } : {}) });
const look = async (person?: object) => (await req('POST', '/recommend', person ? { person } : undefined)).json<Recommendation>();
const week = async () => (await req('GET', '')).json<DraftWeek>();
const apply = (o: RecommendOption, person?: object) => req('POST', '/recommend/apply', { strategy: o.strategy, signature: o.signature, ...(person ? { person } : {}) });
const undo = async () => req('POST', `/recommend/${(await week()).undo!.id}/undo`);
const brief = (o: RecommendOption | undefined) => o?.changes.map((c) => `${c.clientName}: ${c.before ? `${c.before.staffName} ${c.before.date.slice(-1)} ${c.before.start}` : '-'} > ${c.after ? `${c.after.staffName} ${c.after.date.slice(-1)} ${c.after.start}` : '-'}`);
const plan = (w: DraftWeek) => w.sessions.map((s) => [s.clientName, s.staffName, s.date, s.start, s.minutes, s.location, s.room].join('|')).sort();
const lastAudit = async (action: string) => (await run(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;

async function draft(client: string, staff: string, d: number, start: string, more: { minutes?: number; location?: string | null; room?: string | null; service?: string; standing?: string } = {}) {
  return one(
    `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes, location, room, standing_session_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [id.week, id[client], id[more.service ?? 'ot'], id[staff], day(d), start, more.minutes ?? 60, more.location ?? null, more.room ?? null, more.standing ?? null],
  );
}
const windows = (client: string, weekdays: number[], from: string, to: string) =>
  Promise.all(weekdays.map((d) => run(`INSERT INTO client_availability (client_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)`, [id[client], d, from, to])));
const recurring = (client: string, staff: string, weekday: number, start: string, service = 'ot', minutes = 60) =>
  one(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, $5, $6, '2027-01-04') RETURNING id`, [id[client], id[service], id[staff], weekday, start, minutes]);
/** Away on a day. `told`: when the family said so. */
const away = (client: string, d: number, told?: string) =>
  run(`INSERT INTO client_time_off (client_id, reason, starts_on, ends_on, created_at, updated_at) VALUES ($1, 'vacation', $2, $2, coalesce($3::timestamptz, now()), coalesce($3::timestamptz, now()))`, [id[client], day(d), told ?? null]);
const off = (staff: string, d: number, status = 'approved') => run(`INSERT INTO staff_time_off (staff_id, kind, status, starts_on, ends_on) VALUES ($1, 'vacation', $3, $2, $2)`, [id[staff], day(d), status]);
const goal = (client: string, amount: number, sessionMinutes: number | null = 60) =>
  run(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'hours', $3, $4, '2027-01-04')`, [id[client], id.ot, amount, sessionMinutes]);
const prefers = (client: string, staff: string, keep = false) => run(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep) VALUES ($1, $2, $3, $4)`, [id[client], id.ot, id[staff], keep]);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const role of ['scheduler', 'staff'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  await run(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  id.aba = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct - Clinic', 'client') RETURNING id`, [WS]);
  id.sup = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Supervision', 'client') RETURNING id`, [WS]);
  for (const name of ['Kim', 'Lee', 'Max']) {
    id[name] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, `p-${name}`, name]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id[name], id.ot]);
  }
  // Ann, Bob and Cat offer OT and work Monday to Friday, 9 to 5.
  for (const name of ['Ann', 'Bob', 'Cat']) {
    id[name] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name]);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[name], id.ot]);
    const schedule = await one(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [id[name]]);
    for (const d of [1, 2, 3, 4, 5]) await run(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, $3, '09:00', '17:00')`, [id[name], schedule, d]);
  }
});
afterAll(async () => t?.close());
beforeEach(async () => {
  for (const table of ['schedule_recommendations', 'draft_sessions', 'schedule_weeks', 'staff_time_off', 'client_availability', 'client_goals', 'client_service_staff', 'client_time_off', 'clockify_time_entries', 'clinic_holidays', 'standing_sessions'])
    await run(`DELETE FROM ${table}`);
  await run(`DELETE FROM staff_services WHERE service_id = ANY($1::uuid[])`, [[id.aba, id.sup]]);
  await run(`UPDATE clients SET sibling_group = NULL`);
  await run(`UPDATE clinic_settings SET mark_client_away_sessions = true`);
  await run(`UPDATE staff SET min_week_hours = NULL, max_week_hours = NULL`);
  await run(`UPDATE clients SET dyad = NULL, notice_before_change = false`);
  await run(`UPDATE services SET dyad_allowed = false`);
  await run(`UPDATE client_services SET on_hold = false`);
  await run(`DELETE FROM client_service_pauses`);
  await run(`UPDATE client_services SET location_id = NULL`);
  await run(`DELETE FROM client_services WHERE service_id = ANY($1::uuid[])`, [[id.aba, id.sup]]);
  id.week = await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'standing') RETURNING id`, [W]);
});

describe('what it recommends', () => {
  it('adds sessions where the client has the service, and only lists one that is somewhere else', async () => {
    const east = await one(`INSERT INTO locations (name, clockify_value) VALUES ('East Clinic', 'East') RETURNING id`);
    await run(`UPDATE client_services SET location_id = $2 WHERE client_id = $1`, [id.Kim, east]);
    await windows('Kim', [1, 2], '09:00', '12:00');
    await goal('Kim', 2);
    const other = await draft('Kim', 'Ann', 1, '10:00', { location: 'West' });
    const r = await look();
    expect(r.options.length).toBeGreaterThan(0);
    for (const o of r.options) {
      expect(o.changes.map((c) => [c.before, c.after?.location])).toEqual([[null, 'East']]);
      expect(o.unsolved).toEqual([expect.objectContaining({ sessionId: other, reason: 'other_location' })]);
    }
  });

  it('leaves a draft with no problem alone', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    expect(await look()).toEqual({ weekStart: W, problems: 0, options: [], unsolved: [] });
  });

  it('Scenario 26: a week a recurring session is off gets nothing, and a goal for 2 weeks counts both', async () => {
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    await prefers('Kim', 'Ann');
    const s = await recurring('Kim', 'Ann', 1, '10:00');
    const on = (monday: string) => run(`UPDATE standing_sessions SET every_weeks = 2, anchor_week = $2 WHERE id = $1`, [s, monday]);
    await run(`INSERT INTO client_goals (client_id, service_id, unit, amount, every_weeks, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, 2, 60, '2027-01-04')`, [id.Kim, id.ot]);
    // On this week: added as agreed.
    await on('2027-01-18');
    expect(brief((await look()).options[0])).toEqual(['Kim: - > Ann 1 10:00']);
    // Off this week: next week's counts, so nothing is missing.
    await on('2027-01-25');
    expect(await look()).toMatchObject({ problems: 0, options: [] });
    // A weekly goal is short in the week off, and Ann is free then.
    await run(`UPDATE client_goals SET every_weeks = 1`);
    expect((await look()).options[0]!.changes).toHaveLength(1);
  });

  it('Scenario 27: a draft in a week its recurring session is off is left to a person', async () => {
    const s = await recurring('Kim', 'Ann', 1, '10:00');
    const kim = await draft('Kim', 'Ann', 1, '10:00', { standing: s });
    expect((await week()).sessions.find((d) => d.id === kim)!.warnings.map((w) => w.kind)).not.toContain('off_week');
    await run(`UPDATE standing_sessions SET every_weeks = 2, anchor_week = '2027-01-25' WHERE id = $1`, [s]);
    expect((await week()).sessions.find((d) => d.id === kim)!.warnings.map((w) => w.kind)).toContain('off_week');
    expect((await look()).options.flatMap((o) => o.changes)).toEqual([]);
  });

  it('Scenario 1: a therapist on approved time off is replaced, at the same time first', async () => {
    const kim = await draft('Kim', 'Ann', 1, '10:00');
    await draft('Lee', 'Bob', 1, '10:00'); // Bob is busy then, and his session has no problem: it stays.
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    await off('Ann', 1);
    const r = await look();
    expect(r.problems).toBe(1);
    expect(r.options[0]).toMatchObject({ strategy: 'fewest_changes', solved: 1, families: 1, unsolved: [] });
    expect(brief(r.options[0])).toEqual(['Kim: Ann 1 10:00 > Cat 1 10:00']);
    expect(r.options[0]!.changes[0]).toMatchObject({ kind: 'change', sessionId: kim, why: [{ kind: 'time_off', status: 'approved' }], notes: ['new_to_client'] });
    expect(r.options.flatMap((o) => o.changes).some((c) => c.clientName === 'Lee')).toBe(false);
  });

  it('keeps a therapist the family knows, when that option puts them first', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await prefers('Kim', 'Ann');
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    await off('Ann', 1);
    const r = await look();
    const of = (s: string) => brief(r.options.find((o) => o.strategy === s));
    expect(of('fewest_changes')).toEqual(['Kim: Ann 1 10:00 > Bob 1 10:00']);
    expect(of('familiar')).toEqual(['Kim: Ann 1 10:00 > Ann 2 10:00']);
  });

  it('gives it to someone under their weekly hours, never past their maximum', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await off('Ann', 1);
    await run(`UPDATE staff SET min_week_hours = 10 WHERE name = 'Cat'`);
    const r = await look();
    expect(brief(r.options.find((o) => o.strategy === 'even_hours') ?? r.options[0])).toEqual(['Kim: Ann 1 10:00 > Cat 1 10:00']);
    await run(`UPDATE staff SET min_week_hours = NULL, max_week_hours = 0.5 WHERE name IN ('Bob', 'Cat')`);
    expect((await look()).unsolved).toMatchObject([{ reason: 'no_client_times', place: { staffName: 'Ann' } }]);
  });

  it('Scenario 2: fills a weekly goal inside the times the client can come', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await goal('Kim', 3);
    await windows('Kim', [1, 2, 4], '10:00', '12:00');
    const [o] = (await look()).options;
    expect(brief(o)).toEqual(['Kim: - > Ann 2 10:00', 'Kim: - > Ann 4 10:00']);
    expect(o!.changes[0]).toMatchObject({ kind: 'add', sessionId: null, goal: { unit: 'hours', booked: 1, target: 3 } });
    // Nothing says when they can come: say so instead of guessing.
    await run(`DELETE FROM client_availability`);
    expect(await look()).toMatchObject({ problems: 1, options: [], unsolved: [{ reason: 'no_client_times', goal: { booked: 1, target: 3 } }] });
  });

  it('Scenario 2: counts what is in Clockify or not drafted yet, and never brings back a removed session', async () => {
    await goal('Kim', 2);
    await windows('Kim', [1, 2], '10:00', '11:00');
    // Not drafted, and somebody else's: only what belongs to who is asked about is added.
    await recurring('Kim', 'Ann', 1, '10:00');
    await run(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'e1', 'p-Kim', 'u-Bob', 'OT - Clinic', '2027-02-02T15:00:00Z', '2027-02-02T16:00:00Z', '{}', 'h')`,
      [WS],
    );
    // The recurring session is added, and with the one in Clockify the goal is met.
    expect(brief((await look()).options[0])).toEqual(['Kim: - > Ann 1 10:00']);
    await run(`DELETE FROM clockify_time_entries`);
    const gone = await draft('Kim', 'Ann', 2, '10:00');
    await run(`UPDATE draft_sessions SET deleted_at = now() WHERE id = $1`, [gone]);
    expect((await look()).options[0]).toMatchObject({ changes: [{ standingSessionId: expect.any(String) }], unsolved: [{ reason: 'nobody_free', goal: { booked: 1, target: 2 } }] });
  });

  it('Scenario 3: a double booking, and a session outside the therapist’s hours', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await draft('Lee', 'Ann', 1, '10:00');
    await draft('Max', 'Bob', 3, '17:00');
    await windows('Max', [3], '12:00', '18:00');
    const r = await look();
    // One of the two moves, which solves both.
    expect(r).toMatchObject({ problems: 3 });
    expect(r.options[0]).toMatchObject({ solved: 3, unsolved: [] });
    expect(r.options[0]!.changes).toHaveLength(2);
    expect(brief(r.options[0])!.at(-1)).toBe('Max: Bob 3 17:00 > Bob 3 16:00');
  });

  it('Scenario 4: a closed day moves to another day the client can come', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await windows('Kim', [1, 3], '10:00', '12:00');
    await run(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [day(1)]);
    expect(brief((await look()).options[0])).toEqual(['Kim: Ann 1 10:00 > Ann 3 10:00']);
    await run(`DELETE FROM client_availability WHERE weekday = 3`);
    expect((await look()).unsolved).toMatchObject([{ reason: 'nobody_free' }]);
  });

  it('Scenario 17: a recurring session on a closed day stays there as a holiday, is added when missing, and nothing is made up', async () => {
    await run(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [day(1)]);
    await windows('Kim', [1, 3], '10:00', '12:00');
    await goal('Kim', 1);
    const standing = await recurring('Kim', 'Ann', 1, '10:00');
    const missing = (await look()).options[0]!;
    expect(brief(missing)).toEqual(['Kim: - > Ann 1 10:00']);
    expect(missing).toMatchObject({ unsolved: [], changes: [{ why: [{ kind: 'clinic_closed', name: 'Closed', marked: true }] }] });
    await draft('Kim', 'Ann', 1, '10:00', { standing });
    expect(await look()).toMatchObject({ problems: 0, options: [], unsolved: [] });
  });

  it('Scenario 17: a recurring session with a problem isn’t solved by moving it to the closed day', async () => {
    await run(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [day(1)]);
    await draft('Kim', 'Ann', 2, '10:00', { standing: await recurring('Kim', 'Ann', 2, '10:00') });
    await windows('Kim', [1, 2], '10:00', '11:00');
    for (const s of ['Ann', 'Bob', 'Cat']) await off(s, 2);
    expect(await look()).toMatchObject({ options: [], unsolved: [{ reason: 'nobody_free' }] });
  });

  it('Scenario 5: a client who may only see one therapist isn’t given another', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await prefers('Kim', 'Ann', true);
    await off('Ann', 1);
    expect(await look()).toMatchObject({ options: [], unsolved: [{ reason: 'only_them', clientName: 'Kim' }] });
  });

  it('Scenario 6: a client who is away keeps the session, as cancelled, and isn’t given another; a paused service is left out', async () => {
    await draft('Kim', 'Ann', 1, '10:00', { standing: await recurring('Kim', 'Ann', 1, '10:00') });
    await goal('Kim', 1);
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    await away('Kim', 1);
    await draft('Lee', 'Bob', 2, '10:00');
    await run(`INSERT INTO client_service_pauses (client_id, service_id, starts_on) SELECT client_id, service_id, '2026-01-01' FROM client_services WHERE client_id = $1`, [id.Lee]);
    const [o] = (await look()).options;
    expect(o!.changes.map((c) => [c.clientName, c.kind, c.why[0]!.kind])).toEqual([['Lee', 'remove', 'service_held']]);
    expect(o!.unsolved).toEqual([]);
    const kim = (await week()).sessions.find((s) => s.clientName === 'Kim')!;
    expect(kim.warnings).toEqual([{ kind: 'client_away', reason: 'vacation', marked: true }]);
    // The therapist is free then: somebody else can have the time.
    await draft('Max', 'Ann', 1, '10:00');
    expect((await week()).sessions.find((s) => s.clientName === 'Max')!.warnings).toEqual([]);
    // The clinic can leave these out instead.
    await run(`UPDATE clinic_settings SET mark_client_away_sessions = false`);
    expect((await look()).options[0]!.changes.map((c) => [c.clientName, c.kind])).toContainEqual(['Kim', 'remove']);
  });

  it('Scenario 6: a session added by hand while the client is away isn’t cancelled for them, but suggested to leave out', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await away('Kim', 1);
    expect((await week()).sessions[0]!.warnings).toEqual([{ kind: 'client_away', reason: 'vacation' }]);
    expect((await look()).options[0]!.changes.map((c) => c.kind)).toEqual(['remove']);
  });

  it('Scenario 6: told too late to cancel for free, a person decides', async () => {
    await draft('Kim', 'Ann', 1, '10:00', { standing: await recurring('Kim', 'Ann', 1, '10:00') }); // 3 p.m. UTC
    await away('Kim', 1, '2027-01-31T20:00:00Z');
    expect(await look()).toMatchObject({ options: [], unsolved: [{ clientName: 'Kim', reason: 'late_notice', why: [{ kind: 'client_away', reason: 'vacation' }] }] });
  });

  it('Scenario 7: never makes two clients a dyad by itself', async () => {
    await run(`UPDATE services SET dyad_allowed = true`);
    await run(`UPDATE clients SET dyad = 'yes'`);
    await draft('Kim', 'Ann', 1, '10:00');
    await draft('Lee', 'Bob', 1, '10:00');
    await draft('Max', 'Cat', 1, '10:00');
    await off('Ann', 1);
    expect(await look()).toMatchObject({ options: [], unsolved: [{ clientName: 'Kim' }] });
  });

  it('Scenario 8: supervision during an ABA session is fine: no warning, and it goes where there is one', async () => {
    for (const s of ['Ann', 'Bob']) await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[s], id.aba]);
    for (const s of ['Bob', 'Cat']) await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[s], id.sup]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user'), ($1, $3, 'user') ON CONFLICT DO NOTHING`, [id.Kim, id.aba, id.sup]);
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    await draft('Kim', 'Ann', 2, '13:00', { minutes: 180, service: 'aba' });
    await draft('Kim', 'Cat', 2, '14:00', { service: 'sup' });
    expect((await week()).sessions.map((s) => s.warnings)).toEqual([[], []]);
    expect((await look()).problems).toBe(0);
    // The supervisor is away: another one, at the same time.
    await off('Cat', 2);
    expect(brief((await look()).options[0])).toEqual(['Kim: Cat 2 14:00 > Bob 2 14:00']);
    // Supervision is never booked to meet a goal: supervisors record it as it happens.
    await run(`DELETE FROM draft_sessions WHERE service_id = $1`, [id.sup]);
    await run(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, 60, '2027-01-04')`, [id.Kim, id.sup]);
    expect(await look()).toMatchObject({ problems: 0, options: [], unsolved: [] });
    await run(`DELETE FROM draft_sessions`);
    // Supervision of another therapy, or two supervisors at once, is a double booking.
    await draft('Kim', 'Ann', 2, '13:00');
    await draft('Kim', 'Cat', 2, '13:00', { service: 'sup' });
    expect((await week()).sessions.every((s) => s.warnings.some((w) => w.kind === 'client_booked'))).toBe(true);
  });

  it('Scenario 8: any other two therapists at once are both left alone and listed, and only a missing one replaced', async () => {
    await draft('Kim', 'Ann', 1, '10:00', { minutes: 120 });
    await draft('Kim', 'Bob', 1, '11:00');
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    expect(await look()).toMatchObject({ problems: 2, options: [], unsolved: [{ reason: 'two_at_once' }, { reason: 'two_at_once' }] });
    await off('Bob', 1);
    expect(brief((await look()).options[0])).toEqual(['Kim: Bob 1 11:00 > Cat 1 11:00']);
  });

  it('Scenario 20: the therapist is away and nobody else can take it: says who is free somewhere else, and changes nothing', async () => {
    const ot = await one(`SELECT id FROM disciplines WHERE name = 'OT' AND deleted_at IS NULL`);
    const home = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'OT - In home', 'client', $2) RETURNING id`, [WS, ot]);
    await run(`UPDATE services SET discipline_id = $2 WHERE id = $1`, [id.ot, ot]);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id.Ann, home]);
    // Ann goes to their home, and nobody else does.
    const session = await one(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '10:00', 60) RETURNING id`, [id.week, id.Kim, home, id.Ann, day(1)]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id.Kim, home]);
    expect(await look()).toMatchObject({ problems: 0 });
    await off('Ann', 1);
    expect(await look()).toMatchObject({ options: [], unsolved: [{ sessionId: session, offers: [{ serviceName: 'OT - Clinic', staff: ['Bob', 'Cat'] }] }] });
    // Somebody booked then isn't free for it.
    await draft('Lee', 'Bob', 1, '10:00');
    expect((await look()).unsolved[0]!.offers).toEqual([{ serviceName: 'OT - Clinic', location: null, staff: ['Cat'] }]);
    // Only a problem because of the therapist's time off gets one.
    await run(`DELETE FROM staff_time_off`);
    expect((await look()).unsolved).toEqual([]);
    await run(`DELETE FROM draft_sessions`);
    await run(`DELETE FROM client_services WHERE service_id = $1`, [home]);
    await run(`DELETE FROM staff_services WHERE service_id = $1`, [home]);
    await run(`DELETE FROM services WHERE id = $1`, [home]);
    await run(`UPDATE services SET discipline_id = NULL WHERE id = $1`, [id.ot]);
  });

  it('A goal for a whole discipline is filled with the service they have most, or another one when nothing fits', async () => {
    const ot = await one(`SELECT id FROM disciplines WHERE name = 'OT' AND deleted_at IS NULL`);
    const home = await one(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'OT - In home', 'client', $2) RETURNING id`, [WS, ot]);
    await run(`UPDATE services SET discipline_id = $2 WHERE id = $1`, [id.ot, ot]);
    await run(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id.Kim, home]);
    await run(`INSERT INTO client_goals (client_id, discipline_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'hours', 2, 60, '2027-01-04')`, [id.Kim, ot]);
    await windows('Kim', [1, 2], '10:00', '11:00');
    await draft('Kim', 'Ann', 1, '10:00');
    const added = async () => (await look()).options[0]?.changes.map((c) => [c.kind, c.serviceName, c.after!.date.slice(-1)]);
    expect(await added()).toEqual([['add', 'OT - Clinic', '2']]);
    // Only somebody who goes to homes is free then.
    await run(`DELETE FROM staff_services WHERE staff_id = $1 AND service_id = $2`, [id.Cat, id.ot]);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id.Cat, home]);
    await off('Ann', 2);
    await off('Bob', 2);
    expect(await added()).toEqual([['add', 'OT - In home', '2']]);
    // Both services together meet it.
    await one(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '10:00', 60) RETURNING id`, [id.week, id.Kim, home, id.Cat, day(2)]);
    expect(await look()).toMatchObject({ problems: 0 });
    await run(`DELETE FROM client_goals`);
    await run(`DELETE FROM draft_sessions`);
    await run(`DELETE FROM client_services WHERE service_id = $1`, [home]);
    await run(`DELETE FROM staff_services WHERE service_id = $1`, [home]);
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id.Cat, id.ot]);
    await run(`DELETE FROM services WHERE id = $1`, [home]);
    await run(`UPDATE services SET discipline_id = NULL WHERE id = $1`, [id.ot]);
  });

  it('Scenario 9: a session that only doesn’t suit the siblings is left alone, keeps its warning and is always listed', async () => {
    const family = '11111111-1111-4111-8111-111111111111';
    await run(`UPDATE clients SET sibling_group = $1 WHERE id = ANY($2::uuid[])`, [family, [id.Kim, id.Lee]]);
    await draft('Kim', 'Ann', 1, '10:00');
    await draft('Lee', 'Bob', 1, '13:00');
    await windows('Kim', [1, 2, 3], '09:00', '17:00');
    await windows('Lee', [1, 2, 3], '09:00', '17:00');
    const listed = [{ clientName: 'Kim', reason: 'grouping', why: [{ kind: 'sibling_apart', names: ['Lee'] }] }, { clientName: 'Lee', reason: 'grouping', why: [{ kind: 'sibling_apart', names: ['Kim'] }] }];
    expect(await look()).toMatchObject({ problems: 2, options: [], unsolved: listed });
    expect((await week()).sessions.every((s) => draftToCheck(s.warnings))).toBe(true);
    // Also next to something it does change.
    await draft('Max', 'Cat', 2, '10:00');
    await off('Cat', 2);
    const [o] = (await look()).options;
    expect(o!.changes.map((c) => c.clientName)).toEqual(['Max']);
    expect(o!.unsolved).toMatchObject(listed);
  });

  it('Scenario 10: recurring sessions the week doesn’t have are added first, also when somebody is away', async () => {
    await recurring('Kim', 'Ann', 1, '10:00');
    await recurring('Lee', 'Ann', 2, '10:00');
    const max = await recurring('Max', 'Bob', 3, '10:00');
    await off('Ann', 1);
    await away('Lee', 2);
    const [o] = (await look()).options;
    // Kim's therapist is away: somebody covers (Cat, as Bob has Max already). Lee is away: it goes in all the same, as cancelled.
    expect(brief(o)).toEqual(['Kim: - > Cat 1 10:00', 'Lee: - > Ann 2 10:00', 'Max: - > Bob 3 10:00']);
    expect(o!.changes.map((c) => c.notes.includes('recurring'))).toEqual([false, true, true]);
    expect(o!.changes[2]).toMatchObject({ kind: 'add', sessionId: null, standingSessionId: max });
    expect(o!.unsolved).toEqual([]);
    const after = (await apply(o!)).json<DraftWeek>();
    expect(after.sessions.every((s) => s.standingSessionId)).toBe(true);
    expect((await look()).problems).toBe(0);
    // Undone, it's offered again; taken off by a person, it isn't.
    await undo();
    expect(brief((await look()).options[0])).toEqual(brief(o));
    await run(`UPDATE draft_sessions SET deleted_at = now(), week_id = $2 WHERE id = $1`, [await draft('Max', 'Bob', 3, '10:00', { standing: max }), id.week]);
    expect(brief((await look()).options[0])).toHaveLength(2);
  });

  it('Scenario 10: a copied week, or a session in Clockify, isn’t doubled', async () => {
    await recurring('Kim', 'Ann', 1, '10:00');
    await recurring('Lee', 'Bob', 2, '10:00');
    await recurring('Max', 'Bob', 3, '10:00');
    await draft('Kim', 'Ann', 1, '10:00');
    await draft('Lee', 'Bob', 2, '11:00'); // moved that week
    await run(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash, session_status)
       VALUES ($1, 'e2', 'p-Max', 'u-Bob', 'OT - Clinic', '2027-02-03T15:00:00Z', '2027-02-03T16:00:00Z', '{}', 'h', 'Cancellation - More than 24hr Notice')`,
      [WS],
    );
    expect(await look()).toEqual({ weekStart: W, problems: 0, options: [], unsolved: [] });
  });

  it('Scenario 11: in a double booking the recurring session stays, and the other one moves', async () => {
    const kim = await recurring('Kim', 'Ann', 1, '10:00');
    await draft('Kim', 'Ann', 1, '10:00', { standing: kim });
    await draft('Lee', 'Ann', 1, '10:00');
    expect(brief((await look()).options[0])).toEqual(['Lee: Ann 1 10:00 > Bob 1 10:00']);
    // Nowhere for the other one: both are listed, and the recurring one still stays.
    await off('Bob', 1);
    await off('Cat', 1);
    expect(await look()).toMatchObject({ options: [], unsolved: expect.arrayContaining([expect.objectContaining({ clientName: 'Kim', reason: 'recurring_first' })]) });
  });

  it('Scenario 12: a session moved from its recurring time goes back when the new place doesn’t work', async () => {
    const kim = await recurring('Kim', 'Ann', 1, '10:00');
    await draft('Kim', 'Bob', 2, '13:00', { standing: kim });
    expect((await look()).problems).toBe(0);
    await off('Bob', 2);
    const [o] = (await look()).options;
    expect(brief(o)).toEqual(['Kim: Bob 2 13:00 > Ann 1 10:00']);
    expect(o!.changes[0]!.notes).toContain('recurring');
  });

  it('Scenario 15: a session after the client’s last day is left out, never moved or made up after it', async () => {
    const standing = await recurring('Kim', 'Ann', 3, '10:00');
    const late = await draft('Kim', 'Ann', 3, '10:00', { standing });
    await goal('Kim', 2);
    await windows('Kim', [1, 2, 3, 4, 5], '09:00', '17:00');
    await run(`UPDATE clients SET last_day = $2 WHERE id = $1`, [id.Kim, day(1)]);
    const [o] = (await look()).options;
    expect(o!.changes.filter((c) => c.kind !== 'add')).toMatchObject([{ kind: 'remove', sessionId: late, why: [{ kind: 'client_left', lastDay: day(1) }] }]);
    expect(o!.changes.filter((c) => c.kind === 'add').every((c) => c.after!.date <= day(1))).toBe(true);
    expect((await run(`SELECT 1 FROM standing_sessions WHERE id = $1 AND deleted_at IS NULL AND ends_on IS NULL`, [standing])).rowCount).toBe(1);
    await run(`UPDATE clients SET last_day = NULL WHERE id = $1`, [id.Kim]);
  });

  it('Scenario 16: a session of a client on hold is left out, and the recurring one stays', async () => {
    const standing = await recurring('Kim', 'Ann', 3, '10:00');
    const kept = await draft('Kim', 'Ann', 3, '10:00', { standing });
    await run(`UPDATE clients SET care_status = 'on_hold' WHERE id = $1`, [id.Kim]);
    const [o] = (await look()).options;
    expect(o!.changes).toMatchObject([{ kind: 'remove', sessionId: kept, why: [{ kind: 'client_on_hold' }] }]);
    expect((await run(`SELECT 1 FROM standing_sessions WHERE id = $1 AND deleted_at IS NULL AND ends_on IS NULL`, [standing])).rowCount).toBe(1);
    await run(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [id.Kim]);
  });

  it('Scenario 13: supervision with no session at the same time is paperwork: no warning, and it stays', async () => {
    await run(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2), ($3, $4)`, [id.Ann, id.aba, id.Bob, id.sup]);
    await draft('Kim', 'Ann', 2, '13:00', { minutes: 180, service: 'aba' });
    await draft('Kim', 'Bob', 4, '09:00', { service: 'sup' });
    expect((await week()).sessions.map((s) => s.warnings)).toEqual([[], []]);
    expect(await look()).toMatchObject({ problems: 0, options: [] });
  });

  it('leaves time off that isn’t approved to a person', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await off('Ann', 1, 'pending');
    expect(await look()).toMatchObject({ options: [], unsolved: [{ reason: 'time_off_pending' }] });
  });

  it('says when the family wants to hear first, and respects a time held for another client', async () => {
    await run(`UPDATE clients SET notice_before_change = true WHERE id = $1`, [id.Kim]);
    await draft('Kim', 'Ann', 1, '10:00');
    await off('Ann', 1);
    // Bob has a recurring session then that nobody has drafted yet.
    await recurring('Lee', 'Bob', 1, '10:30');
    const [o] = (await look({ kind: 'client', id: id.Kim })).options;
    expect(brief(o)).toEqual(['Kim: Ann 1 10:00 > Cat 1 10:00']);
    expect(o!.changes[0]!.notes).toContain('tell_family');
  });

  it('works for one client or one therapist only, and gives the same answer every time', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await draft('Lee', 'Bob', 2, '10:00');
    await off('Ann', 1);
    await off('Bob', 2);
    expect(brief((await look({ kind: 'client', id: id.Kim })).options[0])).toEqual(['Kim: Ann 1 10:00 > Cat 1 10:00']);
    expect(brief((await look({ kind: 'staff', id: id.Bob })).options[0])).toEqual(['Lee: Bob 2 10:00 > Cat 2 10:00']);
    expect(await look()).toEqual(await look());
    const kim = { kind: 'client', id: id.Kim };
    await apply((await look(kim)).options[0]!, kim);
    expect((await week()).undo).toMatchObject({ changes: 1, person: kim });
  });
});

describe('using one, and undoing it', () => {
  async function messy() {
    await draft('Kim', 'Ann', 1, '10:00', { location: 'Main' });
    await draft('Lee', 'Bob', 2, '10:00');
    await goal('Max', 1);
    await windows('Max', [4], '09:00', '12:00');
    await off('Ann', 1);
    await run(`INSERT INTO client_service_pauses (client_id, service_id, starts_on) SELECT client_id, service_id, '2026-01-01' FROM client_services WHERE client_id = $1`, [id.Lee]);
  }

  it('changes the draft only, and one undo puts it back exactly', async () => {
    await messy();
    const before = plan(await week());
    const offered = await look();
    const [o] = offered.options;
    expect(o!.changes.map((c) => c.kind)).toEqual(['change', 'remove', 'add']);
    const res = await apply(o!);
    expect(res.statusCode).toBe(200);
    const after = res.json<DraftWeek>();
    expect(after.sessions.some((s) => draftToCheck(s.warnings))).toBe(false);
    expect(after.undo).toMatchObject({ strategy: 'fewest_changes', changes: 3, person: null });
    expect((await look()).problems).toBe(0);
    expect(await lastAudit('schedule.recommendation_applied')).toMatchObject({ weekStart: W, strategy: 'fewest_changes', changed: 1, added: 1, removed: 1, unsolved: 0 });

    const undone = (await undo()).json<DraftUndoResult>();
    expect(undone).toMatchObject({ restored: 3, kept: 0, undo: null });
    expect(plan(undone)).toEqual(before);
    // Asked again, it offers the same: what was undone isn't something a person took off.
    expect(await look()).toEqual(offered);
    expect(await lastAudit('schedule.recommendation_undone')).toMatchObject({ restored: 3, kept: 0 });
    expect((await run(`SELECT count(*)::int AS n FROM audit_log WHERE action LIKE 'schedule.recommendation%' AND metadata::text ~ 'Kim|Ann'`)).rows[0].n).toBe(0);
  });

  it('undo leaves what somebody changed since, or what is in Clockify', async () => {
    await messy();
    const [o] = (await look()).options;
    const after = (await apply(o!)).json<DraftWeek>();
    const kim = after.sessions.find((s) => s.clientName === 'Kim')!;
    const max = after.sessions.find((s) => s.clientName === 'Max')!;
    await req('PUT', `/sessions/${kim.id}`, { serviceId: id.ot, staffId: kim.staffId, date: kim.date, start: '11:00', minutes: 60, location: null, room: null, scope: 'week' });
    await run(`UPDATE draft_sessions SET clockify_entry_id = 'c1' WHERE id = $1`, [max.id]);
    const undone = (await undo()).json<DraftUndoResult>();
    expect(undone).toMatchObject({ restored: 1, kept: 2 });
    expect(undone.sessions.map((s) => `${s.clientName} ${s.start}`)).toEqual(['Kim 11:00', 'Lee 10:00', 'Max 09:00']);
  });

  it('undo doesn’t double a recurring session that was added to the week again since', async () => {
    await draft('Kim', 'Ann', 3, '10:00', { standing: await recurring('Kim', 'Ann', 3, '10:00') });
    await run(`UPDATE clients SET care_status = 'on_hold' WHERE id = $1`, [id.Kim]);
    expect((await apply((await look()).options[0]!)).json<DraftWeek>().sessions).toEqual([]);
    await run(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [id.Kim]);
    expect((await req('POST', '/fill', { person: { kind: 'client', id: id.Kim } })).json<DraftWeek>().added).toBe(1);
    const undone = (await undo()).json<DraftUndoResult>();
    expect(undone).toMatchObject({ restored: 0, kept: 1 });
    expect(undone.sessions).toHaveLength(1);
  });

  it('undoes one after the other, newest first', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await off('Ann', 1);
    await apply((await look()).options[0]!);
    const first = (await week()).undo!.id;
    await draft('Lee', 'Ann', 1, '12:00');
    await apply((await look()).options[0]!);
    expect((await req('POST', `/recommend/${first}/undo`)).json().error.code).toBe('nothing_to_undo');
    await undo();
    expect((await week()).undo!.id).toBe(first);
    await undo();
    expect((await week()).undo).toBeNull();
    expect((await week()).sessions.every((s) => s.staffName === 'Ann')).toBe(true);
  });

  it('refuses an option the schedule has moved on from', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await off('Ann', 1);
    const [o] = (await look()).options;
    expect(brief(o)).toEqual(['Kim: Ann 1 10:00 > Bob 1 10:00']);
    await off('Bob', 1);
    const res = await apply(o!);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('draft_changed');
    expect((await week()).sessions[0]!.staffName).toBe('Ann');
  });

  it('checks access, the week and the person', async () => {
    await draft('Kim', 'Ann', 1, '10:00');
    await off('Ann', 1);
    const [o] = (await look()).options;
    expect(await lastAudit('schedule.recommendation_viewed')).toEqual({ weekStart: W, problems: 1, options: 1 });
    for (const [path, body] of [['/recommend', {}], ['/recommend/apply', { strategy: o!.strategy, signature: o!.signature }], [`/recommend/${id.Kim}/undo`, {}]] as const) {
      expect((await req('POST', path, body, h.staff)).statusCode).toBe(403);
      expect((await req('POST', path, body, CSRF)).statusCode).toBe(401);
    }
    expect((await look({ kind: 'client', id: id.Ann }) as unknown as { error: { code: string } }).error.code).toBe('person_not_found');
    expect((await req('POST', '/recommend/apply', { strategy: 'magic', signature: o!.signature })).statusCode).toBe(400);
    await run(`UPDATE schedule_weeks SET publishing_at = now()`);
    expect((await apply(o!)).json().error.code).toBe('publish_running');
    await run(`UPDATE schedule_weeks SET publishing_at = NULL, status = 'ready'`);
    expect((await apply(o!)).json().error.code).toBe('week_ready');
    expect((await req('POST', '/recommend')).json().error.code).toBe('week_ready');
  });
});
