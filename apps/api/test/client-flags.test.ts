import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES as R, type AgreedSchedule, type AvailabilityCheck, type AvailabilityCheckMany, type ClientDetail, type CoverResult, type DraftWeek, type SlotFinderResult } from '@vitalhis/shared';
import { keptFor, keptInstead, type FlagSet } from '../src/lib/client-flags.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-flags';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-04-06 is a Tuesday; clinic time is America/Toronto (UTC-4 in April).
const TUE = '2027-04-06';
const at = (hhmm: string) => `${TUE} ${hhmm} America/Toronto`;
const iso = (hhmm: string) => `${TUE}T${hhmm}:00-04:00`;

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const client: Record<string, string> = {};
let aba: string;
let speech: string;

const putFlags = (headers: Record<string, string>, name: string, body: unknown) =>
  t.app.inject({ method: 'PUT', url: `/api/clients/${client[name]}/flags`, headers, payload: body as object });
const putStaff = (headers: Record<string, string>, name: string, rows: unknown[]) =>
  t.app.inject({ method: 'PUT', url: `/api/clients/${client[name]}/service-staff`, headers, payload: { rows } });
/** Notice on or off, and the therapists kept for ABA (the rows replace what's there). */
const flags = async (name: string, keep: string[] = [], notice = false) => {
  expect((await putFlags(h.scheduler!, name, { noticeBeforeChange: notice })).statusCode).toBe(200);
  const rows = keep.map((s) => ({ serviceId: aba, staffId: id[s], keep: true, note: null }));
  expect((await putStaff(h.scheduler!, name, rows)).statusCode).toBe(200);
};
const cover = async () => (await t.app.inject({ method: 'POST', url: '/api/cover', headers: h.scheduler!, payload: { staffId: id.Sam, date: TUE } })).json() as CoverResult;

async function staff(name: string) {
  const sid = (
    await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name])
  ).rows[0]!.id;
  id[name] = sid;
  await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2), ($1, $3)`, [sid, aba, speech]);
  const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
  await t.db.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) SELECT $1, $2, d, '08:00', '19:00' FROM generate_series(1, 5) d`,
    [sid, sch],
  );
}
const entry = async (who: string, name: string, start: string, end: string) =>
  (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, gen_random_uuid()::text, $2, $3, 'ABA Direct - Clinic', $4, $5, '{}', 'h') RETURNING id`,
      [WS, `p-${name}`, `u-${who}`, at(start), at(end)],
    )
  ).rows[0]!.id;
const clearEntries = () => t.db.query(`DELETE FROM clockify_time_entries WHERE workspace_id = $1`, [WS]);
const schedule = async (name: string) =>
  (await t.app.inject({ method: 'GET', url: `/api/clients/${client[name]}/agreed-schedule`, headers: h.scheduler! })).json() as AgreedSchedule;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  aba = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'ABA Direct - Clinic', 'client', true) RETURNING id`, [WS])).rows[0]!.id;
  speech = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Speech Therapy - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
  for (const c of ['a', 'b', 'e']) {
    client[c] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${c}`, `Client ${c}`])).rows[0]!.id;
    for (const s of [aba, speech]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client[c], s]);
  }
  for (const s of ['Sam', 'Leo', 'Tess', 'Kim']) await staff(s);
});
afterAll(async () => t?.close());

describe('who a client keeps', () => {
  const set: FlagSet = { notice: false, kept: [{ id: '1', name: 'Leo', services: [{ id: 's-aba', name: 'ABA Direct - Clinic' }] }] };

  it('applies only to the services they are kept for, and never to assistants', () => {
    expect(keptInstead(set, '2', { id: 's-aba' }, R, TUE)).toEqual(['Leo']);
    expect(keptInstead(set, '2', { name: 'aba direct -  clinic' }, R, TUE)).toEqual(['Leo']);
    expect(keptInstead(set, '1', { id: 's-aba' }, R, TUE)).toBeNull();
    expect(keptFor(set, { id: 's-speech', name: 'Speech' }, R, TUE)).toBeNull();
    expect(keptFor(set, { name: 'Therapist Assistant' }, R, TUE)).toBeNull();
    // Nothing known about the service: warn.
    expect(keptInstead(set, '2', {}, R, TUE)).toEqual(['Leo']);
    expect(keptFor(undefined, { id: 's-aba' }, R, TUE)).toBeNull();
  });
});

describe('setting the flags', () => {
  const on = { noticeBeforeChange: true };

  it('needs client editing, and takes only the notice flag', async () => {
    expect((await putFlags(CSRF, 'a', on)).statusCode).toBe(401);
    expect((await putFlags(h.staff!, 'a', on)).statusCode).toBe(403);
    // Keeping a therapist is per service now: the old fields are refused.
    expect((await putFlags(h.scheduler!, 'a', { ...on, keepTherapist: true, keptStaffIds: [] })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: `/api/clients/${client.a}/kept-staff-options`, headers: h.scheduler! })).statusCode).toBe(404);
  });

  it('saves and audits without names', async () => {
    const saved = (await putFlags(h.scheduler!, 'a', on)).json() as ClientDetail;
    expect(saved.flags).toEqual({ noticeBeforeChange: true, keepTherapist: false, keptStaff: [] });
    const off = (await putFlags(h.scheduler!, 'a', { noticeBeforeChange: false })).json() as ClientDetail;
    expect(off.flags.noticeBeforeChange).toBe(false);
    const { rows } = await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = 'client.updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]!.metadata).toEqual({ changed: ['flags'] });
  });
});

describe('keeping a therapist for a service', () => {
  const row = (staff: string, service = aba, keep = true) => ({ serviceId: service, staffId: id[staff], keep, note: null });

  it('is saved per service, and shows on the profile', async () => {
    expect((await putStaff(h.staff!, 'a', [row('Leo')])).statusCode).toBe(403);
    // Leo kept for ABA, Tess only preferred for Speech.
    const res = await putStaff(h.scheduler!, 'a', [row('Leo'), row('Tess', speech, false)]);
    expect(res.statusCode).toBe(200);
    const detail = (await t.app.inject({ method: 'GET', url: `/api/clients/${client.a}`, headers: h.scheduler! })).json() as ClientDetail;
    expect(detail.flags).toMatchObject({ keepTherapist: true, keptStaff: [{ id: id.Leo, name: 'Leo', services: ['ABA Direct - Clinic'] }] });
    await putStaff(h.scheduler!, 'a', []);
  });

  it('rules others out for that service only', async () => {
    await putStaff(h.scheduler!, 'a', [row('Leo')]);
    const many = async (who: string, service: string) =>
      (
        await t.app.inject({
          method: 'POST',
          url: '/api/staff-availability/check-many',
          headers: h.scheduler!,
          payload: { staffId: id[who], projectId: 'p-a', service, sessions: [{ start: iso('09:00'), end: iso('10:00') }] },
        })
      ).json() as AvailabilityCheckMany;
    expect((await many('Kim', 'ABA Direct - Clinic')).keep).toEqual(['Leo']);
    expect((await many('Kim', 'Speech Therapy - Clinic')).keep).toBeNull();
    await putStaff(h.scheduler!, 'a', []);
  });
});

describe('sick-day cover', () => {
  beforeAll(async () => {
    await clearEntries();
    await entry('Sam', 'a', '09:00', '10:00');
  });
  const one = async () => (await cover()).sessions[0]!;
  const names = (s: CoverResult['sessions'][number]) => s.candidates.map((c) => c.name);
  const others = (s: CoverResult['sessions'][number]) => s.others.map((c) => [c.name, c.group, c.problems.map((p) => p.kind)]);

  it('lists everyone when nothing is flagged', async () => {
    const s = await one();
    expect(names(s)).toEqual(['Kim', 'Leo', 'Tess']);
    expect(s).toMatchObject({ notice: false, keptOnly: null, others: [] });
  });

  it('suggests only the kept therapist, and says the family wants notice', async () => {
    await flags('a', ['Leo'], true);
    const s = await one();
    expect(names(s)).toEqual(['Leo']);
    expect(s).toMatchObject({ notice: true, keptOnly: ['Leo'] });
    // The others are listed apart: only the family's wish is in their way.
    expect(others(s)).toEqual([
      ['Kim', 'almost', ['keep_therapist']],
      ['Tess', 'almost', ['keep_therapist']],
    ]);
  });

  it('suggests nobody when the kept therapist is the one away, and says who could if the family agrees', async () => {
    await flags('a', ['Sam']);
    const s = await one();
    expect(names(s)).toEqual([]);
    expect(s).toMatchObject({ keptOnly: [], dyads: [] });
    expect(s.others.map((c) => c.name)).toEqual(['Kim', 'Leo', 'Tess']);
    expect(s.others[0]!.problems).toEqual([{ kind: 'keep_therapist', dates: [], names: ['Sam'] }]);

    // Booked then as well: more than one thing in the way.
    const busy = await entry('Kim', 'x', '09:00', '10:00');
    expect(others(await one()).find(([n]) => n === 'Kim')).toEqual(['Kim', 'cant', expect.arrayContaining(['booked', 'keep_therapist'])]);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = $1`, [busy]);
  });

  it('only makes dyads that keep everyone’s therapist', async () => {
    for (const c of ['a', 'b', 'e']) await t.db.query(`UPDATE clients SET dyad = 'yes' WHERE id = $1`, [client[c]]);
    await entry('Leo', 'b', '09:00', '10:00');
    await entry('Tess', 'e', '09:00', '10:00');
    await entry('Kim', 'x', '09:00', '10:00');
    const short = async () => (await one()).dyads.map((d) => (d.kind === 'join' ? `${d.staffName} joins` : `${d.helperName} takes ${d.movedClientName}, ${d.staffName} free`));

    await flags('a', ['Leo']);
    expect(await short()).toEqual(['Leo joins', 'Tess takes Client b, Leo free']);
    // Client b keeps Leo too, so their session can't move to Tess to free Leo.
    await flags('b', ['Leo']);
    expect(await short()).toEqual(['Leo joins']);
    await flags('b');
  });

  it('shows the flag as what’s in the way in the Slot Finder', async () => {
    await clearEntries();
    await flags('a', ['Leo']);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/slot-finder',
      headers: h.scheduler!,
      payload: { date: TUE, start: '09:00', end: '10:00', serviceId: aba, clientId: client.a },
    });
    const by = Object.fromEntries((res.json() as SlotFinderResult).candidates.map((c) => [c.name, c.problems]));
    expect(by.Leo).toEqual([]);
    expect(by.Tess).toEqual([{ kind: 'keep_therapist', dates: [], names: ['Leo'] }]);
  });
});

describe('warnings', () => {
  beforeAll(async () => {
    await clearEntries();
    await flags('a', ['Leo'], true);
  });
  const standing = async (who: string) =>
    (
      await t.db.query<{ id: string }>(
        `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 1, '09:00', 60, '2027-01-01') RETURNING id`,
        [client.a, aba, id[who]],
      )
    ).rows[0]!.id;

  it('marks standing sessions with someone else, and tells the form about notice', async () => {
    const other = await standing('Kim');
    const s = await schedule('a');
    expect(s.noticeBeforeChange).toBe(true);
    expect(s.standing[0]!.warnings).toContainEqual({ kind: 'keep_therapist', names: ['Leo'] });
    expect((await schedule('b')).noticeBeforeChange).toBe(false);
    await t.db.query(`DELETE FROM standing_sessions WHERE id = $1`, [other]);
  });

  it('marks a draft given to someone else, and one moved from its standing session', async () => {
    const regular = await standing('Leo');
    const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ('2027-04-05', 'empty') RETURNING id`)).rows[0]!.id;
    const draft = async (who: string, date: string, start: string, standingId: string | null) =>
      (
        await t.db.query<{ id: string }>(
          `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, $6, $7, 60) RETURNING id`,
          [week, standingId, client.a, aba, id[who], date, start],
        )
      ).rows[0]!.id;
    const asAgreed = await draft('Leo', '2027-04-05', '09:00', regular);
    const extra = await draft('Kim', '2027-04-07', '09:00', null);
    const warnings = async () => {
      const res = (await t.app.inject({ method: 'GET', url: '/api/schedule/weeks/2027-04-05', headers: h.scheduler! })).json() as DraftWeek;
      return (draftId: string) => res.sessions.find((s) => s.id === draftId)!.warnings.map((w) => w.kind).filter((k) => k === 'keep_therapist' || k === 'tell_family');
    };
    let of = await warnings();
    expect(of(asAgreed)).toEqual([]);
    expect(of(extra)).toEqual(['keep_therapist']);
    await t.db.query(`UPDATE draft_sessions SET start_time = '11:00' WHERE id = $1`, [asAgreed]);
    of = await warnings();
    expect(of(asAgreed)).toEqual(['tell_family']);
  });

  it('tells the booking and editing forms', async () => {
    const many = async (who: string, service: string) =>
      (
        await t.app.inject({
          method: 'POST',
          url: '/api/staff-availability/check-many',
          headers: h.scheduler!,
          payload: { staffId: id[who], projectId: 'p-a', service, sessions: [{ start: iso('09:00'), end: iso('10:00') }] },
        })
      ).json() as AvailabilityCheckMany;
    expect((await many('Kim', 'ABA Direct - Clinic')).keep).toEqual(['Leo']);
    expect((await many('Leo', 'ABA Direct - Clinic')).keep).toBeNull();
    expect((await many('Kim', 'Therapist Assistant')).keep).toBeNull();

    const appointmentId = await entry('Kim', 'a', '09:00', '10:00');
    const check = async (start: string, end: string) =>
      (await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: h.scheduler!, payload: { appointmentId, start: iso(start), end: iso(end) } })).json() as AvailabilityCheck;
    expect(await check('09:00', '10:00')).toMatchObject({ keep: ['Leo'], notice: false });
    expect(await check('11:00', '12:00')).toMatchObject({ notice: true });
  });
});

describe('migration 0057, from the old lists', () => {
  it('puts each preferred and kept therapist on the services they offer', async () => {
    await t.db.query(`DELETE FROM client_service_staff WHERE client_id = $1`, [client.e]);
    // The old model: Tess preferred (with a note), Leo kept, "keep this therapist" on.
    await t.db.query(`INSERT INTO client_preferred_staff (client_id, staff_id, note) VALUES ($1, $2, 'Settles well')`, [client.e, id.Tess]);
    await t.db.query(`INSERT INTO client_kept_staff (client_id, staff_id) VALUES ($1, $2)`, [client.e, id.Leo]);
    await t.db.query(`UPDATE clients SET keep_therapist = true WHERE id = $1`, [client.e]);
    // A service Leo doesn't offer, which the client takes: nothing is copied for it.
    const other = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client.e, other]);

    const sql = readFileSync(new URL('../migrations/0057_client_service_staff.sql', import.meta.url), 'utf8');
    await t.db.query(sql.slice(sql.indexOf('-- Preferred therapists')));

    const { rows } = await t.db.query<{ service_id: string; staff_id: string; keep: boolean; note: string | null }>(
      `SELECT service_id, staff_id, keep, note FROM client_service_staff WHERE client_id = $1 AND deleted_at IS NULL ORDER BY keep, staff_id, service_id`,
      [client.e],
    );
    const by = (who: string) => rows.filter((r) => r.staff_id === id[who]).map((r) => [r.service_id === aba ? 'aba' : r.service_id === speech ? 'speech' : 'other', r.keep, r.note]);
    expect(by('Tess').sort()).toEqual([['aba', false, 'Settles well'], ['speech', false, 'Settles well']]);
    expect(by('Leo').sort()).toEqual([['aba', true, null], ['speech', true, null]]);
    await t.db.query(`DELETE FROM client_service_staff WHERE client_id = $1`, [client.e]);
  });
});
