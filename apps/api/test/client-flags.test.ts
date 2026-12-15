import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, AvailabilityCheck, AvailabilityCheckMany, ClientDetail, CoverResult, DraftWeek, KeptStaffOptions, SlotFinderResult } from '@vitalhis/shared';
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

const putFlags = (headers: Record<string, string>, name: string, body: unknown) =>
  t.app.inject({ method: 'PUT', url: `/api/clients/${client[name]}/flags`, headers, payload: body as object });
const flags = async (name: string, keep: string[] = [], notice = false) =>
  expect((await putFlags(h.scheduler!, name, { noticeBeforeChange: notice, keepTherapist: keep.length > 0, keptStaffIds: keep.map((s) => id[s]) })).statusCode).toBe(200);
const cover = async () => (await t.app.inject({ method: 'POST', url: '/api/cover', headers: h.scheduler!, payload: { staffId: id.Sam, date: TUE } })).json() as CoverResult;

async function staff(name: string) {
  const sid = (
    await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name])
  ).rows[0]!.id;
  id[name] = sid;
  await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, aba]);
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
  aba = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct - Clinic', 'client') RETURNING id`, [WS])).rows[0]!.id;
  for (const c of ['a', 'b', 'e'])
    client[c] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${c}`, `Client ${c}`])).rows[0]!.id;
  for (const s of ['Sam', 'Leo', 'Tess', 'Kim']) await staff(s);
});
afterAll(async () => t?.close());

describe('who a client keeps', () => {
  const set: FlagSet = { notice: false, kept: [{ id: '1', name: 'Leo', services: [{ id: 's-aba', name: 'ABA Direct - Clinic' }] }] };

  it('applies only to services their therapists offer, and never to assistants', () => {
    expect(keptInstead(set, '2', { id: 's-aba' })).toEqual(['Leo']);
    expect(keptInstead(set, '2', { name: 'aba direct -  clinic' })).toEqual(['Leo']);
    expect(keptInstead(set, '1', { id: 's-aba' })).toBeNull();
    expect(keptFor(set, { id: 's-speech', name: 'Speech' })).toBeNull();
    expect(keptFor(set, { name: 'Therapist Assistant' })).toBeNull();
    // Nothing known about the service: warn.
    expect(keptInstead(set, '2', {})).toEqual(['Leo']);
    expect(keptFor(undefined, { id: 's-aba' })).toBeNull();
  });
});

describe('setting the flags', () => {
  const on = { noticeBeforeChange: true, keepTherapist: false, keptStaffIds: [] };

  it('needs client editing', async () => {
    expect((await putFlags(CSRF, 'a', on)).statusCode).toBe(401);
    expect((await putFlags(h.staff!, 'a', on)).statusCode).toBe(403);
    const options = await t.app.inject({ method: 'GET', url: `/api/clients/${client.a}/kept-staff-options`, headers: h.staff! });
    expect(options.statusCode).toBe(403);
  });

  it('offers the therapists to pick', async () => {
    const res = (await t.app.inject({ method: 'GET', url: `/api/clients/${client.a}/kept-staff-options`, headers: h.scheduler! })).json() as KeptStaffOptions;
    expect(res.staff.map((s) => s.name)).toEqual(['Kim', 'Leo', 'Sam', 'Tess']);
  });

  it('needs someone to keep, who isn’t on the avoid list', async () => {
    expect((await putFlags(h.scheduler!, 'a', { ...on, keepTherapist: true })).statusCode).toBe(400);
    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [id.Kim, client.a]);
    expect((await putFlags(h.scheduler!, 'a', { ...on, keepTherapist: true, keptStaffIds: [id.Kim] })).statusCode).toBe(409);
    await t.db.query(`DELETE FROM staff_client_exclusions WHERE client_id = $1`, [client.a]);
    expect((await putFlags(h.scheduler!, 'a', { ...on, keepTherapist: true, keptStaffIds: [client.b] })).statusCode).toBe(400);
  });

  it('saves, removes, and audits without names', async () => {
    const saved = (await putFlags(h.scheduler!, 'a', { noticeBeforeChange: true, keepTherapist: true, keptStaffIds: [id.Leo, id.Tess] })).json() as ClientDetail;
    expect(saved.flags).toEqual({ noticeBeforeChange: true, keepTherapist: true, keptStaff: [{ id: id.Leo, name: 'Leo' }, { id: id.Tess, name: 'Tess' }] });
    const off = (await putFlags(h.scheduler!, 'a', { noticeBeforeChange: false, keepTherapist: false, keptStaffIds: [id.Leo] })).json() as ClientDetail;
    expect(off.flags).toEqual({ noticeBeforeChange: false, keepTherapist: false, keptStaff: [] });
    const { rows } = await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = 'client.updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]!.metadata).toEqual({ changed: ['flags'], kept: 0 });
  });
});

describe('sick-day cover', () => {
  beforeAll(async () => {
    await clearEntries();
    await entry('Sam', 'a', '09:00', '10:00');
  });
  const one = async () => (await cover()).sessions[0]!;
  const names = (s: CoverResult['sessions'][number]) => s.candidates.map((c) => c.name);

  it('lists everyone when nothing is flagged', async () => {
    const s = await one();
    expect(names(s)).toEqual(['Kim', 'Leo', 'Tess']);
    expect(s).toMatchObject({ notice: false, keptOnly: null });
  });

  it('suggests only the kept therapist, and says the family wants notice', async () => {
    await flags('a', ['Leo'], true);
    const s = await one();
    expect(names(s)).toEqual(['Leo']);
    expect(s).toMatchObject({ notice: true, keptOnly: ['Leo'], cantCount: 2 });
  });

  it('suggests nobody when the kept therapist is the one away', async () => {
    await flags('a', ['Sam']);
    const s = await one();
    expect(names(s)).toEqual([]);
    expect(s).toMatchObject({ keptOnly: [], dyads: [] });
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
