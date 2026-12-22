import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES as R, type AgreedSchedule, type Caseload, type CaseloadSwitchPreview, type ClientDetail } from '@vitalhis/shared';
import { keptInstead, keptInsteadBetween, type FlagSet } from '../src/lib/client-flags.ts';
import { sessionWarnings } from '../src/lib/session-warnings.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** A therapist's caseload: switching clients to someone else from a day, and the issue when a kept therapist has left. */

const WS = 'ws-caseload';
const TZ = 'America/Toronto';
const pw = 'password-1234';
const plus = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const today = clinicToday(TZ);
/** The switch day, a Monday at least a week ahead; W1 is the Wednesday before it, W2 the one after. */
const FROM = (() => {
  let d = plus(today, 8);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = plus(d, 1);
  return d;
})();
const W1 = plus(FROM, -5);
const W2 = plus(FROM, 2);

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const client: Record<string, string> = {};
let sup: string;
let other: string;

const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, who = 'scheduler') => t.app.inject({ method, url, headers: h[who]!, payload });
const item = (c: string, to: string) => ({ clientId: client[c]!, serviceId: sup, toStaffId: id[to]! });
const caseload = async (who: string) => (await call('GET', `/api/staff/${id[who]}/caseload`)).json() as Caseload;
const doSwitch = (who: string, items: object[], sessions = 'move', from = FROM) => call('POST', `/api/staff/${id[who]}/caseload/switch`, { from, items, sessions });
const detail = async (c: string) => (await call('GET', `/api/clients/${client[c]}`)).json() as ClientDetail;
const agreed = async (c: string) => (await call('GET', `/api/clients/${client[c]}/agreed-schedule`)).json() as AgreedSchedule;
const one = async (sql: string, params: unknown[]) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const entry = (who: string, c: string, date: string) =>
  one(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
     VALUES ($1, gen_random_uuid()::text, $2, $3, 'ABA Supervision', ($4::date + time '10:00') AT TIME ZONE $5, ($4::date + time '11:00') AT TIME ZONE $5, '{}', 'h') RETURNING id`,
    [WS, `p-${c}`, `u-${who}`, date, TZ],
  );
const standing = (who: string, c: string) =>
  one(
    `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 3, '10:00', 60, $4) RETURNING id`,
    [client[c], sup, id[who], plus(today, -30)],
  );
/** A session of `who` with a client some days from today, marked with a type in Clockify. */
const seenOn = async (who: string, c: string, days: number, type: string | null = null, tags: string[] = []) => {
  const e = await entry(who, c, plus(today, days));
  await t.db.query(`UPDATE clockify_time_entries SET session_type = $2, tags = $3 WHERE id = $1`, [e, type, tags]);
  return e;
};
const kinds = async (entryId: string) => ((await sessionWarnings(t.db, [WS], TZ, { ids: [entryId] })).get(entryId) ?? []).map((w) => w.kind);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const role of ['scheduler', 'staff', 'owner'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  sup = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Supervision', 'client') RETURNING id`, [WS]);
  other = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Speech Therapy', 'client') RETURNING id`, [WS]);
  for (const s of ['Shay', 'Nia', 'Vi', 'Ola']) {
    id[s] = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${s}`, s]);
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[s], s === 'Ola' ? other : sup]);
  }
});
afterAll(async () => t?.close());

beforeEach(async () => {
  for (const x of ['session_coverage', 'draft_sessions', 'schedule_weeks', 'standing_sessions', 'clockify_time_entries', 'client_service_staff', 'client_services', 'staff_client_exclusions', 'clients']) await t.db.query(`DELETE FROM ${x}`);
  await t.db.query(`UPDATE staff SET active = true, last_day = NULL, last_day_done = NULL, booking_status = 'open'`);
  for (const c of ['a', 'b']) {
    client[c] = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${c}`, `Client ${c}`]);
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client[c], sup]);
    await t.db.query(`INSERT INTO client_service_staff (client_id, service_id, staff_id, keep) VALUES ($1, $2, $3, true)`, [client[c], sup, id.Shay]);
  }
});

describe('who is kept on a day', () => {
  const s = (startsOn: string | null, endsOn: string | null) => [{ id: 'x', name: 'ABA Supervision', startsOn, endsOn }];
  const set: FlagSet = { notice: false, kept: [{ id: '1', name: 'Shay', services: s(null, '2027-01-03') }, { id: '2', name: 'Nia', services: s('2027-01-04', null) }] };
  it('changes over on the switch day', () => {
    expect(keptInstead(set, '1', { id: 'x' }, R, '2027-01-03')).toBeNull();
    expect(keptInstead(set, '1', { id: 'x' }, R, '2027-01-04')).toEqual(['Nia']);
    expect(keptInstead(set, '2', { id: 'x' }, R, '2027-01-03')).toEqual(['Shay']);
    expect(keptInstead(set, '2', { id: 'x' }, R, '2027-01-04')).toBeNull();
  });
  it('sees a switch ahead for something that carries on', () => {
    expect(keptInsteadBetween(set, '1', { id: 'x' }, R, '2026-12-20', null)).toEqual(['Nia']);
    expect(keptInsteadBetween(set, '1', { id: 'x' }, R, '2026-12-20', '2027-01-03')).toBeNull();
    expect(keptInsteadBetween(set, '2', { id: 'x' }, R, '2027-01-04', null)).toBeNull();
  });
});

describe('the caseload', () => {
  it('lists the clients per service and who could take over', async () => {
    const c = await caseload('Shay');
    expect(c.rows.map((r) => [r.clientName, r.serviceName, r.keep, r.endsOn])).toEqual([['Client a', 'ABA Supervision', true, null], ['Client b', 'ABA Supervision', true, null]]);
    // Ola doesn't offer supervision.
    expect(c.others.map((o) => o.name)).toEqual(['Nia', 'Vi']);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.caseload_viewed' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, [id.Shay]);
    expect(rows[0]!.metadata).toEqual({ count: 2 });
  });
  it('needs schedule planning access', async () => {
    expect((await call('GET', `/api/staff/${id.Shay}/caseload`, undefined, 'staff')).statusCode).toBe(403);
    const body = { from: FROM, items: [item('a', 'Nia')] };
    expect((await call('POST', `/api/staff/${id.Shay}/caseload/switch-preview`, body, 'staff')).statusCode).toBe(403);
    expect((await call('POST', `/api/staff/${id.Shay}/caseload/switch`, { ...body, sessions: 'move' }, 'staff')).statusCode).toBe(403);
  });
});

describe('switching', () => {
  it('hands over on the day, and flags only the wrong therapist on each side of it', async () => {
    const before = await entry('Shay', 'a', W1);
    const after = await entry('Shay', 'a', W2);
    const early = await entry('Nia', 'a', W1);
    const right = await entry('Nia', 'a', W2);
    expect(await kinds(after)).not.toContain('keep_therapist');
    const res = await doSwitch('Shay', [item('a', 'Nia')]);
    expect(res.statusCode).toBe(200);
    expect((res.json() as Caseload).rows.find((r) => r.clientId === client.a)).toMatchObject({ endsOn: plus(FROM, -1), next: [{ name: 'Nia', startsOn: FROM }] });
    expect((await caseload('Nia')).rows).toMatchObject([{ clientName: 'Client a', keep: true, startsOn: FROM, endsOn: null }]);
    expect(await kinds(before)).not.toContain('keep_therapist');
    expect(await kinds(after)).toContain('keep_therapist');
    expect(await kinds(early)).toContain('keep_therapist');
    expect(await kinds(right)).not.toContain('keep_therapist');
    // The profile still shows who has them today.
    expect((await detail('a')).flags.keptStaff.map((k) => k.name)).toEqual(['Shay']);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.therapist_switched' AND entity_id = $1`, [client.a]);
    expect(rows[0]!.metadata).toMatchObject({ fromStaffId: id.Shay, toStaffId: id.Nia, from: FROM, sessions: 'move' });
  });

  it('previews what is planned with the old therapist from that day', async () => {
    await entry('Shay', 'a', W1);
    const e = await entry('Shay', 'a', W2);
    await standing('Shay', 'a');
    const body = { from: FROM, items: [item('a', 'Nia'), item('b', 'Vi')] };
    const p = (await call('POST', `/api/staff/${id.Shay}/caseload/switch-preview`, body, 'owner')).json() as CaseloadSwitchPreview;
    expect(p.items).toMatchObject([{ booked: 1, bookedLate: 0, standing: 1, refusal: null }, { booked: 0, standing: 0, refusal: null }]);
    expect(p.bookedIds).toEqual([e]);
  });

  it('moves the standing session and its drafts, and links what is booked', async () => {
    const sid = await standing('Shay', 'a');
    const monday = FROM;
    const week = await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'standing') RETURNING id`, [monday]);
    const draft = await one(
      `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, $6, '10:00', 60) RETURNING id`,
      [week, sid, client.a, sup, id.Shay, W2],
    );
    expect((await doSwitch('Shay', [item('a', 'Nia')])).statusCode).toBe(200);
    const s = (await agreed('a')).standing;
    expect(s.map((x) => [x.staffId, x.startsOn, x.endsOn]).sort((x, y) => (x[1]! < y[1]! ? -1 : 1))).toEqual([[id.Shay, plus(today, -30), plus(FROM, -1)], [id.Nia, FROM, null]]);
    for (const x of s) expect(x.warnings.map((w) => w.kind)).not.toContain('keep_therapist');
    const { rows } = await t.db.query(`SELECT staff_id, standing_session_id FROM draft_sessions WHERE id = $1`, [draft]);
    expect(rows[0]).toEqual({ staff_id: id.Nia, standing_session_id: s.find((x) => x.staffId === id.Nia)!.id });
  });

  it('keeps or ends the standing session when asked', async () => {
    await standing('Shay', 'a');
    await standing('Shay', 'b');
    expect((await doSwitch('Shay', [item('a', 'Nia')], 'keep')).statusCode).toBe(200);
    const kept = (await agreed('a')).standing;
    expect(kept).toHaveLength(1);
    // Fine today, but it carries on past the switch.
    expect(kept[0]!.warnings).toContainEqual({ kind: 'keep_therapist', names: ['Nia'] });
    expect((await doSwitch('Shay', [item('b', 'Nia')], 'delete')).statusCode).toBe(200);
    expect((await agreed('b')).standing.map((x) => x.endsOn)).toEqual([plus(FROM, -1)]);
  });

  it('can be changed to someone else, and back', async () => {
    await doSwitch('Shay', [item('a', 'Nia')]);
    expect((await doSwitch('Shay', [item('a', 'Vi')])).statusCode).toBe(409);
    expect((await doSwitch('Nia', [item('a', 'Vi')])).statusCode).toBe(200);
    expect((await caseload('Nia')).rows).toEqual([]);
    expect((await caseload('Vi')).rows).toMatchObject([{ startsOn: FROM }]);
    expect((await doSwitch('Vi', [item('a', 'Shay')])).statusCode).toBe(200);
    // As if nothing had been switched.
    expect((await caseload('Shay')).rows.find((r) => r.clientId === client.a)).toMatchObject({ startsOn: null, endsOn: null });
  });

  it('refuses all of it when one client can’t go to the therapist picked', async () => {
    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [id.Nia, client.b]);
    const items = [item('a', 'Nia'), item('b', 'Nia')];
    const p = (await call('POST', `/api/staff/${id.Shay}/caseload/switch-preview`, { from: FROM, items })).json() as CaseloadSwitchPreview;
    expect(p.items.map((i) => i.refusal)).toEqual([null, 'client_excluded']);
    expect((await doSwitch('Shay', items)).statusCode).toBe(409);
    expect((await caseload('Nia')).rows).toEqual([]);
    await t.db.query(`UPDATE staff SET last_day = $2 WHERE id = $1`, [id.Vi, plus(FROM, -1)]);
    expect((await doSwitch('Shay', [item('a', 'Vi')])).statusCode).toBe(409);
  });

  it('refuses a past day, the same therapist, and one who doesn’t offer the service', async () => {
    expect((await doSwitch('Shay', [item('a', 'Nia')], 'move', plus(today, -1))).statusCode).toBe(400);
    expect((await doSwitch('Shay', [item('a', 'Shay')])).statusCode).toBe(400);
    expect((await doSwitch('Shay', [item('a', 'Ola')])).statusCode).toBe(400);
  });

  it('leaves the planned dates alone when the service is saved from the profile', async () => {
    await doSwitch('Shay', [item('a', 'Nia')]);
    const rows = (await agreed('a')).serviceStaff;
    expect(rows.map((r) => [r.staffName, r.startsOn, r.endsOn])).toEqual([['Shay', null, plus(FROM, -1)], ['Nia', FROM, null]]);
    const input = rows.map((r) => ({ serviceId: r.serviceId, staffId: r.staffId, keep: r.keep, note: 'Handover booked' }));
    expect((await call('PUT', `/api/clients/${client.a}/service-staff`, { rows: input })).statusCode).toBe(200);
    expect((await agreed('a')).serviceStaff.map((r) => [r.startsOn, r.endsOn])).toEqual([[null, plus(FROM, -1)], [FROM, null]]);
  });

  it('lets someone whose time ended be added again', async () => {
    await t.db.query(`UPDATE client_service_staff SET ends_on = $2 WHERE client_id = $1`, [client.a, plus(today, -1)]);
    expect((await agreed('a')).serviceStaff).toEqual([]);
    const res = await call('PUT', `/api/clients/${client.a}/service-staff`, { rows: [{ serviceId: sup, staffId: id.Shay, keep: true, note: null }] });
    expect(res.statusCode).toBe(200);
    expect((await agreed('a')).serviceStaff).toMatchObject([{ staffName: 'Shay', endsOn: null }]);
  });
});

describe('when the therapist has left', () => {
  const details = (lastDay: string | null) => call('PUT', `/api/staff/${id.Shay}/details`, { jobTitle: null, clinicStartOn: null, careerStart: null, lastDay }, 'owner');
  const missing = async () => {
    const res = await call('POST', '/api/clients/query', { tab: 'all', filter: { match: 'all', items: [{ match: 'any', conditions: [{ field: 'missing', op: 'is', values: ['therapistLeft'] }] }] } });
    return res.json() as { total: number };
  };

  it('is an issue on the client until someone takes over', async () => {
    expect((await detail('a')).therapistLeft).toEqual([]);
    const saved = (await details(plus(today, 5))).json() as { lastDayEffects: { clientsToHandOver: number } };
    expect(saved.lastDayEffects.clientsToHandOver).toBe(2);
    // Still here until the last day has passed.
    expect((await detail('a')).therapistLeft).toEqual([]);
    await details(plus(today, -1));
    const d = await detail('a');
    expect(d.therapistLeft).toEqual([{ serviceId: sup, serviceName: 'ABA Supervision', staffId: id.Shay, staffName: 'Shay', lastDay: plus(today, -1) }]);
    expect(d.missing).toContain('therapistLeft');
    expect((await missing()).total).toBe(2);
    expect((await doSwitch('Shay', [item('a', 'Nia')], 'move', today)).statusCode).toBe(200);
    expect((await detail('a')).therapistLeft).toEqual([]);
    expect((await missing()).total).toBe(1);
  });

  it('isn’t one when a switch is planned, the service ended, they stopped service, or they are only preferred', async () => {
    await t.db.query(`UPDATE staff SET active = false WHERE id = $1`, [id.Shay]);
    expect((await detail('a')).therapistLeft).toHaveLength(1);
    await doSwitch('Shay', [item('a', 'Nia')]);
    expect((await detail('a')).therapistLeft).toEqual([]);
    await t.db.query(`UPDATE client_services SET ended_on = $2 WHERE client_id = $1`, [client.b, plus(today, -1)]);
    expect((await detail('b')).therapistLeft).toEqual([]);
    await t.db.query(`UPDATE client_services SET ended_on = NULL WHERE client_id = $1`, [client.b]);
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE id = $1`, [client.b]);
    expect((await detail('b')).therapistLeft).toEqual([]);
    await t.db.query(`UPDATE clients SET care_status = 'active' WHERE id = $1`, [client.b]);
    await t.db.query(`UPDATE client_service_staff SET keep = false WHERE client_id = $1`, [client.b]);
    expect((await detail('b')).therapistLeft).toEqual([]);
  });

  it('is still one when the one taking over has left too', async () => {
    await doSwitch('Shay', [item('a', 'Nia')], 'move', today);
    await t.db.query(`UPDATE staff SET active = false WHERE id = ANY($1::uuid[])`, [[id.Shay, id.Nia]]);
    expect((await detail('a')).therapistLeft.map((x) => x.staffName)).toEqual(['Nia']);
  });
});

describe('which clients are really theirs', () => {
  const groups = async (who = 'Vi') => (await caseload(who)).rows.map((r) => [r.clientName, r.group, r.listed]);
  const setWeeks = (n: number) => t.db.query(`INSERT INTO clinic_settings (id, regular_weeks) VALUES (true, $1) ON CONFLICT (id) DO UPDATE SET regular_weeks = $1`, [n]);
  afterAll(() => setWeeks(0));

  it('a standing session makes a client regular, listed or not; an ended one doesn’t', async () => {
    await standing('Vi', 'a');
    const r = (await caseload('Vi')).rows;
    expect(r).toMatchObject([{ clientName: 'Client a', group: 'regular', listed: false, standing: [{ weekday: 3, start: '10:00', minutes: 60 }], keep: false }]);
    await t.db.query(`UPDATE standing_sessions SET ends_on = $1`, [plus(today, -1)]);
    expect(await groups()).toEqual([]);
  });

  it('sessions without one are to check, coverage is only coverage, and listed ones with nothing are idle', async () => {
    for (const d of [-3, -10, -17, -24]) await seenOn('Vi', 'a', d);
    for (const d of [-3, -10]) await seenOn('Vi', 'b', d, 'Coverage');
    await seenOn('Vi', 'b', -40, null, ['Coverage']);
    const rows = (await caseload('Vi')).rows;
    expect(rows).toMatchObject([
      { clientName: 'Client a', group: 'no_standing', listed: false, weeksSeen: 4, coverage: null, lastOn: plus(today, -3), nextOn: null },
      { clientName: 'Client b', group: 'coverage', listed: false, weeksSeen: 0, coverage: { count: 3, minutes: 180, lastOn: plus(today, -3), for: [] } },
    ]);
    expect(await groups('Shay')).toEqual([['Client a', 'idle', true], ['Client b', 'idle', true]]);
  });

  it('says who was covered, and leaves cancelled coverage and old sessions out', async () => {
    const e = await seenOn('Vi', 'a', -5, 'Coverage');
    await t.db.query(`INSERT INTO session_coverage (entry_id, covered_staff_id) VALUES ($1, $2)`, [e, id.Shay]);
    const x = await seenOn('Vi', 'a', -6, 'Coverage');
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Therapist Cancellation' WHERE id = $1`, [x]);
    await seenOn('Vi', 'b', -50);
    expect((await caseload('Vi')).rows).toMatchObject([{ clientName: 'Client a', group: 'coverage', coverage: { count: 1, for: ['Shay'] } }]);
  });

  it('a client marked Only them can be switched even when only covered', async () => {
    await seenOn('Shay', 'a', -5, 'Coverage');
    expect(await groups('Shay')).toEqual([['Client a', 'no_standing', true], ['Client b', 'idle', true]]);
  });

  it('the setting is off by default; on, enough weeks make a client regular, and coverage never does', async () => {
    for (const d of [-3, -10, -24]) await seenOn('Vi', 'a', d);
    for (const d of [-3, -10, -17, -24]) await seenOn('Vi', 'b', d, 'Coverage');
    expect((await caseload('Vi')).regularWeeks).toBe(0);
    expect((await groups()).map((g) => g[1])).toEqual(['no_standing', 'coverage']);
    await setWeeks(3);
    expect((await groups()).map((g) => g[1])).toEqual(['regular', 'coverage']);
    await setWeeks(4);
    expect((await groups()).map((g) => g[1])).toEqual(['no_standing', 'coverage']);
    // The week with nothing in it had a day the whole clinic was closed: not held against the client.
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date) VALUES ('Closed', $1)`, [plus(today, -17)]);
    expect((await groups()).map((g) => g[1])).toEqual(['regular', 'coverage']);
    await t.db.query(`DELETE FROM clinic_holidays`);
    await setWeeks(0);
  });

  it('a client who isn’t listed can be switched, and the new therapist is listed from that day', async () => {
    await standing('Vi', 'a');
    expect((await doSwitch('Vi', [item('a', 'Nia')])).statusCode).toBe(200);
    expect((await caseload('Nia')).rows).toMatchObject([{ clientName: 'Client a', listed: true, keep: false, startsOn: FROM, group: 'regular' }]);
    // Someone they have never seen still can't be.
    expect((await doSwitch('Ola', [item('b', 'Nia')])).statusCode).toBe(409);
  });

  it('a last day counts the clients to hand over, and the ones to check, without coverage', async () => {
    await standing('Vi', 'a');
    await seenOn('Vi', 'b', -3, 'Coverage');
    const put = (lastDay: string | null) => call('PUT', `/api/staff/${id.Vi}/details`, { jobTitle: null, clinicStartOn: null, careerStart: null, lastDay }, 'owner');
    expect((await put(plus(today, 20))).json().lastDayEffects).toMatchObject({ clientsToHandOver: 1, clientsToCheck: 0 });
    await put(null);
    await seenOn('Vi', 'b', -4);
    expect((await put(plus(today, 20))).json().lastDayEffects).toMatchObject({ clientsToHandOver: 1, clientsToCheck: 1 });
  });
});
