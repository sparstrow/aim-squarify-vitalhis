import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  pairing,
  type AgreedSchedule,
  type AvailabilityCheck,
  type AvailabilityCheckMany,
  type CoverResult,
  type DraftWeek,
  type DyadSide,
  type ServicesCatalog,
  type ServiceUpdateResult,
} from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-dyad';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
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
let abaHome: string;
let speech: string;

const setDyad = (headers: Record<string, string>, name: string, dyad: unknown) =>
  t.app.inject({ method: 'PUT', url: `/api/clients/${client[name]}/dyad`, headers, payload: { dyad } });
const dyad = async (name: string, value: string | null) => expect((await setDyad(h.scheduler!, name, value)).statusCode).toBe(200);
const cover = async () => (await t.app.inject({ method: 'POST', url: '/api/cover', headers: h.scheduler!, payload: { staffId: id.Sam, date: TUE } })).json() as CoverResult;

async function staff(name: string) {
  const sid = (
    await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name])
  ).rows[0]!.id;
  id[name] = sid;
  for (const svc of [aba, abaHome, speech]) await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, svc]);
  const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
  await t.db.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) SELECT $1, $2, d, '08:00', '19:00' FROM generate_series(1, 5) d`,
    [sid, sch],
  );
}
const entry = async (who: string, name: string, start: string, end: string, task = 'ABA Direct - Clinic') =>
  (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, gen_random_uuid()::text, $2, $3, $4, $5, $6, '{}', 'h') RETURNING id`,
      [WS, `p-${name}`, `u-${who}`, task, at(start), at(end)],
    )
  ).rows[0]!.id;
const clearEntries = () => t.db.query(`DELETE FROM clockify_time_entries WHERE workspace_id = $1`, [WS]);
const standing = async (who: string, name: string, weekday: number, serviceId = aba) =>
  t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, '09:00', 60, '2027-01-01')`, [
    client[name],
    serviceId,
    id[who],
    weekday,
  ]);
const standingChecks = async (name: string) =>
  ((await t.app.inject({ method: 'GET', url: `/api/clients/${client[name]}/agreed-schedule`, headers: h.scheduler! })).json() as AgreedSchedule).standing.map((s) =>
    s.warnings.map((w) => (w.kind === 'dyad_refused' ? `${w.kind}:${w.by.join(',')}` : w.kind)).filter((k) => k !== 'outside_availability'),
  );

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [ADMIN, SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  aba = (
    await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'ABA Direct - Clinic', 'client', true) RETURNING id`, [WS])
  ).rows[0]!.id;
  abaHome = (
    await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'ABA Direct - In home', 'client', true) RETURNING id`, [WS])
  ).rows[0]!.id;
  speech = (
    await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'Speech Therapy', 'client', false) RETURNING id`, [WS])
  ).rows[0]!.id;
  for (const c of ['a', 'b', 'c', 'd', 'e'])
    client[c] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${c}`, `Client ${c}`])).rows[0]!.id;
  for (const s of ['Sam', 'Leo', 'Tess', 'Kim']) await staff(s);
});
afterAll(async () => t?.close());

describe('the dyad rules', () => {
  const side = (who: string, over: Partial<DyadSide> = {}): DyadSide => ({
    client: who,
    dyad: 'yes',
    assistant: false,
    service: 'ABA Direct - Clinic',
    dyadService: true,
    start: 540,
    end: 600,
    location: 'Clinic',
    ...over,
  });

  it('takes two clients who are both yes', () => {
    expect(pairing(side('a'), [])).toBeNull();
    expect(pairing(side('a'), [side('b')])).toEqual({ kind: 'dyad' });
    expect(pairing(side('a'), [side('b', { start: 555, end: 585 })])).toEqual({ kind: 'dyad' });
    expect(pairing(side('a'), [side('b', { service: 'aba direct - clinic' })])).toEqual({ kind: 'dyad' });
  });

  it('calls everything else a double-booking', () => {
    const clash = { kind: 'clash', refused: [] };
    expect(pairing(side('a'), [side('b', { dyad: null })])).toEqual(clash);
    expect(pairing(side('a'), [side('a')])).toEqual(clash);
    expect(pairing(side('a'), [side('b', { start: 570, end: 630 })])).toEqual(clash);
    expect(pairing(side('a'), [side('b', { location: 'Home' })])).toEqual(clash);
    expect(pairing(side('a'), [side('b', { assistant: true })])).toEqual(clash);
    expect(pairing(side('a'), [side('x', { client: null })])).toEqual(clash);
    expect(pairing(side('a', { service: 'Speech Therapy', dyadService: false }), [side('b', { service: 'Speech Therapy', dyadService: false })])).toEqual(clash);
    expect(pairing(side('a'), [side('b', { service: 'ABA Direct - In home', dyadService: true })])).toEqual(clash);
    // Never three at once, but two one after the other are fine.
    expect(pairing(side('a'), [side('b'), side('c')])).toEqual(clash);
    expect(pairing(side('a'), [side('b', { end: 570 }), side('c', { start: 570 })])).toEqual({ kind: 'dyad' });
  });

  it('says who refused', () => {
    expect(pairing(side('a'), [side('b', { dyad: 'no_parents' })])).toEqual({ kind: 'clash', refused: ['parents'] });
    expect(pairing(side('a', { dyad: 'no_clinician' }), [side('b', { dyad: 'no_parents' })])).toEqual({ kind: 'clash', refused: ['parents', 'clinician'] });
    // A second booking of the same client isn't a pairing, so nobody "refused" it.
    expect(pairing(side('a', { dyad: 'no_parents' }), [side('a', { dyad: 'no_parents' })])).toEqual({ kind: 'clash', refused: [] });
  });
});

describe('the dyad setting', () => {
  it('needs client editing, and only takes the choices offered', async () => {
    expect((await setDyad(CSRF, 'a', 'yes')).statusCode).toBe(401);
    expect((await setDyad(h.staff!, 'a', 'yes')).statusCode).toBe(403);
    expect((await setDyad(h.scheduler!, 'a', 'maybe')).statusCode).toBe(400);
  });

  it('saves, shows on the client and is audited without the value', async () => {
    expect((await setDyad(h.scheduler!, 'd', 'no_clinician')).json()).toMatchObject({ dyad: 'no_clinician' });
    expect((await setDyad(h.scheduler!, 'd', null)).json()).toMatchObject({ dyad: null });
    const { rows } = await t.db.query<{ entity_id: string; metadata: Record<string, unknown> }>(
      `SELECT entity_id, metadata FROM audit_log WHERE action = 'client.updated' ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0]).toEqual({ entity_id: client.d, metadata: { changed: ['dyad'] } });
  });
});

describe('sick-day cover with dyads', () => {
  const short = (r: CoverResult) =>
    r.sessions[0]!.dyads.map((d) => (d.kind === 'join' ? `${d.staffName} +${d.withClientName}` : `${d.helperName} takes ${d.movedClientName}+${d.withClientName}, ${d.staffName} free`));

  beforeAll(async () => {
    await clearEntries();
    for (const c of ['a', 'b', 'e']) await dyad(c, 'yes');
    await entry('Sam', 'a', '09:00', '10:00');
    await entry('Leo', 'b', '09:00', '10:00');
    await entry('Tess', 'e', '09:00', '10:00');
    await entry('Kim', 'd', '09:00', '10:00'); // not set: never part of a suggestion
  });

  it('suggests joining a session, or moving one so its therapist is free', async () => {
    const r = await cover();
    expect(r.sessions[0]!.clientDyad).toBe('yes');
    expect(short(r)).toEqual(['Leo +Client b', 'Tess +Client e', 'Tess takes Client b+Client e, Leo free', 'Leo takes Client e+Client b, Tess free']);
    const { rows } = await t.db.query<{ metadata: { clients: number } }>(`SELECT metadata FROM audit_log WHERE action = 'cover.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]!.metadata.clients).toBe(3);
  });

  it('doesn’t join a client who isn’t set to yes, but can still free someone', async () => {
    await dyad('a', null);
    expect(short(await cover())).toEqual(['Tess takes Client b+Client e, Leo free', 'Leo takes Client e+Client b, Tess free']);
    await dyad('a', 'yes');
  });

  it('never pairs a client whose family said no', async () => {
    await dyad('b', 'no_parents');
    expect(short(await cover())).toEqual(['Tess +Client e']);
    await dyad('b', 'yes');
  });

  it('needs the other session to last the whole of the one being covered', async () => {
    await t.db.query(`UPDATE clockify_time_entries SET end_at = $2 WHERE workspace_id = $1 AND clockify_project_id = 'p-e'`, [WS, at('09:30')]);
    const r = await cover();
    // Tess's short session can move into Leo's, not the other way round.
    expect(short(r)).toEqual(['Leo +Client b', 'Leo takes Client e+Client b, Tess free']);
  });

  it('suggests nothing when somebody is free', async () => {
    await t.db.query(`DELETE FROM clockify_time_entries WHERE workspace_id = $1 AND clockify_project_id = 'p-d'`, [WS]);
    const s = (await cover()).sessions[0]!;
    expect(s.candidates.filter((c) => c.group === 'fits').map((c) => c.name)).toEqual(['Kim']);
    expect(s.dyads).toEqual([]);
  });
});

describe('double-booking warnings', () => {
  it('shows a standing dyad, and who refused one', async () => {
    await dyad('a', 'yes');
    await dyad('b', 'yes');
    await dyad('c', 'no_parents');
    await standing('Kim', 'a', 1);
    await standing('Kim', 'b', 1);
    await standing('Leo', 'c', 3);
    await standing('Leo', 'e', 3);
    expect(await standingChecks('a')).toEqual([['dyad']]);
    expect(await standingChecks('c')).toEqual([['therapist_clash', 'dyad_refused:parents']]);
  });

  it('does the same in a week’s draft', async () => {
    const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ('2027-04-05', 'empty') RETURNING id`)).rows[0]!.id;
    for (const [who, name, date] of [
      ['Kim', 'a', '2027-04-07'],
      ['Kim', 'b', '2027-04-07'],
      ['Leo', 'c', '2027-04-08'],
      ['Leo', 'e', '2027-04-08'],
    ] as const)
      await t.db.query(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '09:00', 60)`, [
        week,
        client[name],
        aba,
        id[who],
        date,
      ]);
    const res = (await t.app.inject({ method: 'GET', url: '/api/schedule/weeks/2027-04-05', headers: h.scheduler! })).json() as DraftWeek;
    const kinds = (name: string) => res.sessions.find((s) => s.clientId === client[name])!.warnings.map((w) => w.kind);
    expect(kinds('a')).toContain('dyad');
    expect(kinds('a')).not.toContain('staff_booked');
    expect(kinds('c')).toEqual(expect.arrayContaining(['staff_booked', 'dyad_refused']));
  });

  it('tells the booking and editing forms', async () => {
    await clearEntries();
    await entry('Leo', 'b', '09:00', '10:00');
    const many = async (name: string, service = 'ABA Direct - Clinic') =>
      (
        await t.app.inject({
          method: 'POST',
          url: '/api/staff-availability/check-many',
          headers: h.scheduler!,
          payload: { staffId: id.Leo, projectId: `p-${name}`, service, sessions: [{ start: iso('09:00'), end: iso('10:00') }] },
        })
      ).json() as AvailabilityCheckMany;
    expect((await many('a')).results[0]).toMatchObject({ booked: 1, dyad: 'ok' });
    expect((await many('c')).results[0]).toMatchObject({ booked: 1, dyad: ['parents'] });
    expect((await many('d')).results[0]).toMatchObject({ booked: 1, dyad: null });
    // Different service (even one that allows dyads) or a non-dyad service is a clash.
    expect((await many('a', 'ABA Direct - In home')).results[0]).toMatchObject({ booked: 1, dyad: null });
    expect((await many('a', 'Speech Therapy')).results[0]).toMatchObject({ booked: 1, dyad: null });

    const appointmentId = await entry('Leo', 'a', '09:00', '10:00');
    const one = (
      await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: h.scheduler!, payload: { appointmentId, start: iso('09:00'), end: iso('10:00') } })
    ).json() as AvailabilityCheck;
    expect(one).toMatchObject({ booked: 1, dyad: 'ok' });
    // Editing the service to another service turns the overlap into a double-booking.
    const changedService = (
      await t.app.inject({
        method: 'POST',
        url: '/api/staff-availability/check',
        headers: h.scheduler!,
        payload: { appointmentId, start: iso('09:00'), end: iso('10:00'), service: 'ABA Direct - In home' },
      })
    ).json() as AvailabilityCheck;
    expect(changedService).toMatchObject({ booked: 1, dyad: null });
  });

  it('requires the same dyad-allowed service across standing sessions, drafts and cover', async () => {
    await dyad('a', 'yes');
    await dyad('b', 'yes');
    await dyad('e', 'yes');

    // Standing sessions: two Yes clients on Speech (dyad_allowed false) = clash; Clinic + In home = clash.
    await t.db.query(`DELETE FROM standing_sessions WHERE client_id = ANY($1::uuid[])`, [[client.a, client.b]]);
    await standing('Kim', 'a', 1, aba);
    await standing('Kim', 'b', 1, aba);
    await standing('Kim', 'a', 2, speech);
    await standing('Kim', 'b', 2, speech);
    await standing('Kim', 'a', 4, aba);
    await standing('Kim', 'b', 4, abaHome);
    expect(await standingChecks('a')).toEqual([['dyad'], ['therapist_clash'], ['therapist_clash']]);

    // Week draft: Speech + Speech = staff_booked; Clinic + In home = staff_booked.
    const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ('2027-04-12', 'empty') RETURNING id`)).rows[0]!.id;
    for (const [who, name, date, svc] of [
      ['Kim', 'a', '2027-04-12', aba],
      ['Kim', 'b', '2027-04-12', aba],
      ['Kim', 'a', '2027-04-13', speech],
      ['Kim', 'b', '2027-04-13', speech],
      ['Kim', 'a', '2027-04-15', aba],
      ['Kim', 'b', '2027-04-15', abaHome],
    ] as const)
      await t.db.query(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '09:00', 60)`, [
        week,
        client[name],
        svc,
        id[who],
        date,
      ]);
    const draft = (await t.app.inject({ method: 'GET', url: '/api/schedule/weeks/2027-04-12', headers: h.scheduler! })).json() as DraftWeek;
    const draftKinds = (date: string) => draft.sessions.find((s) => s.clientId === client.a && s.date === date)!.warnings.map((w) => w.kind);
    expect(draftKinds('2027-04-12')).toContain('dyad');
    expect(draftKinds('2027-04-12')).not.toContain('staff_booked');
    expect(draftKinds('2027-04-13')).toContain('staff_booked');
    expect(draftKinds('2027-04-13')).not.toContain('dyad');
    expect(draftKinds('2027-04-15')).toContain('staff_booked');
    expect(draftKinds('2027-04-15')).not.toContain('dyad');

    // Sick-day cover: never suggests a Speech dyad or a Clinic + In home dyad.
    await clearEntries();
    await entry('Sam', 'a', '09:00', '10:00', 'Speech Therapy');
    await entry('Leo', 'b', '09:00', '10:00', 'Speech Therapy');
    await entry('Tess', 'e', '09:00', '10:00', 'Speech Therapy');
    await entry('Kim', 'd', '09:00', '10:00', 'Speech Therapy');
    expect((await cover()).sessions[0]!.dyads).toEqual([]);

    await clearEntries();
    await entry('Sam', 'a', '09:00', '10:00', 'ABA Direct - Clinic');
    await entry('Leo', 'b', '09:00', '10:00', 'ABA Direct - In home');
    await entry('Tess', 'e', '09:00', '10:00', 'ABA Direct - In home');
    await entry('Kim', 'd', '09:00', '10:00', 'Speech Therapy');
    // Neither Leo nor Tess can take Client a as a join (Clinic vs In home), but Tess CAN take Client b+Client e (both In home) so Leo is free to take Client a!
    const cross = (await cover()).sessions[0]!.dyads;
    expect(cross.some((d) => d.kind === 'join')).toBe(false);
    expect(cross.some((d) => d.kind === 'free')).toBe(true);
  });
});

describe('which services allow dyads', () => {
  it('returns dyadAllowed in the catalog and toggles it via PATCH with an audit', async () => {
    const catalog = async () =>
      ((await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: h.admin! })).json() as ServicesCatalog).services;
    const byId = async (sid: string) => (await catalog()).find((s) => s.id === sid)!;

    expect((await byId(aba)).dyadAllowed).toBe(true);
    expect((await byId(abaHome)).dyadAllowed).toBe(true);
    expect((await byId(speech)).dyadAllowed).toBe(false);

    // Toggle Speech on, then back off.
    const on = await t.app.inject({ method: 'PATCH', url: `/api/services/${speech}`, headers: h.admin!, payload: { dyadAllowed: true } });
    expect(on.statusCode).toBe(200);
    expect(on.json() as ServiceUpdateResult).toMatchObject({ id: speech, dyadAllowed: true });
    expect((await byId(speech)).dyadAllowed).toBe(true);

    const { rows: auditOn } = await t.db.query<{ entity_id: string; metadata: Record<string, unknown> }>(
      `SELECT entity_id, metadata FROM audit_log WHERE action = 'service.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [speech],
    );
    expect(auditOn[0]).toEqual({ entity_id: speech, metadata: { changed: ['dyadAllowed'], dyadAllowed: true } });

    const off = await t.app.inject({ method: 'PATCH', url: `/api/services/${speech}`, headers: h.admin!, payload: { dyadAllowed: false } });
    expect(off.statusCode).toBe(200);
    expect(off.json() as ServiceUpdateResult).toMatchObject({ id: speech, dyadAllowed: false });
    expect((await byId(speech)).dyadAllowed).toBe(false);

    const { rows: auditOff } = await t.db.query<{ entity_id: string; metadata: Record<string, unknown> }>(
      `SELECT entity_id, metadata FROM audit_log WHERE action = 'service.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [speech],
    );
    expect(auditOff[0]).toEqual({ entity_id: speech, metadata: { changed: ['dyadAllowed'], dyadAllowed: false } });
  });
});
