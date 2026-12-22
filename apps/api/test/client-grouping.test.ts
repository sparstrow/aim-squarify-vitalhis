import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_NAME_RULES as R,
  fitsSiblingTrip,
  groupingIssues,
  nameRulesSchema,
  therapyKind,
  type AgreedSchedule,
  type ClientDetail,
  type ClientProposalResponse,
  type CoverResult,
  type DraftWeek,
  type GroupSession,
  type SiblingOptions,
} from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-group';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-04-05 is a Monday; clinic time is America/Toronto.
const MON = '2027-04-05';
const WED = '2027-04-07';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const client: Record<string, string> = {};
const svc: Record<string, string> = {};

const req = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, headers = h.scheduler!, payload?: object) => t.app.inject({ method, url, headers, payload });
const detail = async (name: string) => (await req('GET', `/api/clients/${client[name]}`)).json() as ClientDetail;
const sessionDays = async (name: string, value: string | null) =>
  expect((await req('PUT', `/api/clients/${client[name]}/session-days`, h.scheduler!, { sessionDays: value })).statusCode).toBe(200);
const link = (a: string, b: string, headers = h.scheduler!) => req('POST', `/api/clients/${client[a]}/siblings`, headers, { siblingId: client[b] });
const unlink = (a: string, b: string) => req('DELETE', `/api/clients/${client[a]}/siblings/${client[b]}`);
const siblingNames = async (name: string) => (await detail(name)).grouping.siblings.map((s) => s.name);

async function staff(name: string, service: string) {
  const sid = (
    await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name])
  ).rows[0]!.id;
  id[name] = sid;
  await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, svc[service]]);
  const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
  await t.db.query(
    `INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) SELECT $1, $2, d, '08:00', '19:00' FROM generate_series(1, 5) d`,
    [sid, sch],
  );
}
const standing = (name: string, service: string, who: string, weekday: number, start: string, minutes: number) =>
  t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, $5, $6, '2027-01-01')`, [
    client[name],
    svc[service],
    id[who],
    weekday,
    start,
    minutes,
  ]);
const clearStanding = () => t.db.query(`DELETE FROM standing_sessions`);
/** Grouping warnings per standing session, as "weekday start: kinds". */
const checks = async (name: string) =>
  ((await req('GET', `/api/clients/${client[name]}/agreed-schedule`)).json() as AgreedSchedule).standing.map((s) => [
    `${s.weekday} ${s.start}`,
    s.warnings.flatMap((w) =>
      w.kind === 'sibling_apart' ? [`apart:${w.names.join(',')}`] : w.kind === 'not_stacked' ? ['not_stacked'] : w.kind === 'split_days' ? [`split:${w.reason}`] : [],
    ),
  ]);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const [key, name] of [
    ['aba', 'ABA Direct - Clinic'],
    ['ot', 'Occupational Therapy - Clinic'],
    ['speech', 'Speech Therapy - Clinic'],
  ] as const)
    svc[key] = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  for (const c of ['a', 'b', 'c', 'd'])
    client[c] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${c}`, `Client ${c}`])).rows[0]!.id;
  await staff('Ann', 'aba');
  await staff('Bea', 'aba');
  await staff('Oli', 'ot');
  await staff('Sue', 'speech');
});
afterAll(async () => t?.close());

describe('the grouping rules', () => {
  const s = (kind: GroupSession['kind'], day: string, start: number, end: number, over: Partial<GroupSession> = {}): GroupSession => ({
    kind,
    day,
    start,
    end,
    location: 'Clinic',
    assistant: false,
    ...over,
  });
  const kinds = (me: GroupSession, sessionDays: 'stack' | 'split' | null, mine: GroupSession[], siblings: GroupSession[][] = []) =>
    groupingIssues(
      me,
      { sessionDays, sessions: mine },
      siblings.map((sessions, i) => ({ name: `S${i}`, sessions })),
    ).map((i) => (i.kind === 'split_days' ? i.reason : i.kind));

  it('knows the therapies by discipline or service name', () => {
    expect(['ABA Direct - Clinic', 'Occupational Therapy', 'Assessment - OT', 'Speech Therapy', 'SLP', 'Parent meeting'].map((n) => therapyKind(R, n))).toEqual([
      'aba',
      'ot',
      'ot',
      'speech',
      'speech',
      'other',
    ]);
    expect(therapyKind(R, 'OT', 'Feeding group')).toBe('ot');
    // The clinic's own words (Settings, Clockify names); rules saved before they existed get the defaults.
    expect(therapyKind({ therapyWords: { ...R.therapyWords, ot: ['Sensory'] } }, 'Sensory play')).toBe('ot');
    const { therapyWords: _, ...older } = R;
    expect(nameRulesSchema.parse(older)).toEqual(R);
  });

  it('counts sessions back to back at one place as one visit', () => {
    const ot = s('ot', '1', 720, 780);
    expect(kinds(ot, 'stack', [s('aba', '1', 540, 720), ot])).toEqual([]);
    expect(kinds(ot, 'stack', [s('aba', '1', 540, 690), ot])).toEqual(['not_stacked']);
    expect(kinds(ot, 'stack', [s('aba', '1', 540, 720, { location: 'Home' }), ot])).toEqual(['not_stacked']);
    // Through a chain, and never when it's their only session.
    expect(kinds(ot, 'stack', [s('aba', '1', 540, 660), s('speech', '1', 660, 720), ot])).toEqual([]);
    expect(kinds(ot, 'stack', [ot])).toEqual([]);
  });

  it('keeps OT and speech together and away from ABA', () => {
    const ot = s('ot', '1', 540, 600);
    const speech = s('speech', '1', 600, 660);
    expect(kinds(ot, 'split', [ot, speech, s('aba', '2', 540, 720)])).toEqual([]);
    expect(kinds(ot, 'split', [ot, speech, s('aba', '1', 780, 900)])).toEqual(['aba_same_day']);
    expect(kinds(ot, 'split', [ot, s('speech', '2', 540, 600)])).toEqual(['apart']);
    // With OT twice and speech once, the second OT has nothing to join: not warned.
    expect(kinds(ot, 'split', [ot, s('ot', '2', 540, 600), s('speech', '2', 600, 660)])).toEqual([]);
  });

  it('knows whether a time is on the way to the sibling’s pick-up', () => {
    const theirs = [s('aba', '1', 540, 720)];
    const fits = (me: GroupSession, mine: GroupSession[] = []) => fitsSiblingTrip(me, [...mine, me], theirs);
    expect(fits(s('aba', '1', 540, 720))).toBe(true);
    expect(fits(s('ot', '1', 660, 720))).toBe(true);
    // Arriving earlier or later is fine; leaving early or late is not.
    expect(fits(s('aba', '1', 480, 720))).toBe(true);
    expect(fits(s('ot', '1', 600, 660))).toBe(false);
    expect(fits(s('ot', '1', 600, 660), [s('aba', '1', 540, 600)])).toBe(true);
    expect(fits(s('aba', '1', 540, 780))).toBe(false);
    expect(fits(s('aba', '2', 540, 660))).toBe(false);
    expect(fitsSiblingTrip(s('aba', '2', 540, 660), [], [])).toBe(true);
  });

  it('expects the sibling on fewer days to have the other’s pick-up', () => {
    const me = s('aba', '1', 540, 660);
    // Any services, as long as the last end is the same.
    const theirs = [s('ot', '1', 540, 600), s('speech', '1', 600, 660), s('aba', '2', 540, 660)];
    expect(kinds(me, null, [me], [theirs])).toEqual([]);
    const ot = s('ot', '1', 600, 660);
    expect(kinds(ot, null, [s('aba', '1', 540, 600), ot], [theirs])).toEqual([]);
    // A different arrival is fine when they leave together.
    expect(kinds(me, null, [me], [[s('aba', '1', 600, 660)]])).toEqual([]);
    expect(kinds(me, null, [me], [[s('aba', '1', 480, 660)]])).toEqual([]);
    // Back to back, or leaving at different times, leaves a child waiting.
    expect(kinds(me, null, [me], [[s('aba', '1', 660, 720)]])).toEqual(['sibling_apart']);
    expect(kinds(me, null, [me], [[s('aba', '1', 540, 720)]])).toEqual(['sibling_apart']);
    expect(kinds(me, null, [me], [[s('aba', '1', 540, 600)]])).toEqual(['sibling_apart']);
    // Not at another place, or at home when the other is at the clinic.
    expect(kinds(me, null, [me], [[s('aba', '1', 540, 660, { location: 'Other' })]])).toEqual(['sibling_apart']);
    expect(kinds({ ...me, setting: 'clinic' }, null, [], [[s('aba', '1', 540, 660, { setting: 'in_home' })]])).toEqual(['sibling_apart']);
    // The one with more days isn't warned about the other's quieter week; a sibling with none is ignored.
    expect(kinds(me, null, [me, s('aba', '2', 540, 660)], [[s('aba', '3', 540, 660)]])).toEqual([]);
    expect(kinds(me, null, [me], [[]])).toEqual([]);
    const helper = s('other', '1', 900, 960, { assistant: true });
    expect(kinds(helper, 'stack', [me, helper], [theirs])).toEqual([]);
  });
});

describe('setting grouping on a client', () => {
  it('needs client editing', async () => {
    expect((await req('PUT', `/api/clients/${client.a}/session-days`, CSRF, { sessionDays: 'stack' })).statusCode).toBe(401);
    expect((await req('PUT', `/api/clients/${client.a}/session-days`, h.staff!, { sessionDays: 'stack' })).statusCode).toBe(403);
    expect((await link('a', 'b', h.staff!)).statusCode).toBe(403);
    expect((await req('GET', `/api/clients/${client.a}/sibling-options`, h.staff!)).statusCode).toBe(403);
    expect((await req('PUT', `/api/clients/${client.a}/session-days`, h.scheduler!, { sessionDays: 'weekly' })).statusCode).toBe(400);
  });

  it('links siblings both ways, merges families and unlinks', async () => {
    expect((await link('a', 'a')).statusCode).toBe(400);
    expect((await link('a', 'b')).statusCode).toBe(200);
    expect(await siblingNames('a')).toEqual(['Client b']);
    expect(await siblingNames('b')).toEqual(['Client a']);
    await link('c', 'd');
    await link('a', 'c');
    expect(await siblingNames('a')).toEqual(['Client b', 'Client c', 'Client d']);
    const options = (await req('GET', `/api/clients/${client.a}/sibling-options`)).json() as SiblingOptions;
    expect(options.clients).toEqual([]);

    expect((await unlink('a', 'c')).statusCode).toBe(200);
    expect((await unlink('a', 'd')).statusCode).toBe(200);
    expect((await unlink('a', 'd')).statusCode).toBe(404);
    expect(await siblingNames('a')).toEqual(['Client b']);
    expect(await siblingNames('c')).toEqual([]);
    // Taking the last one out leaves nobody linked.
    await unlink('a', 'b');
    const { rows } = await t.db.query(`SELECT 1 FROM clients WHERE sibling_group IS NOT NULL`);
    expect(rows).toEqual([]);
    const audit = await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = 'client.updated' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]!.metadata).toEqual({ changed: ['siblings'] });
  });

  it('saves the session days', async () => {
    await sessionDays('a', 'split');
    expect((await detail('a')).grouping).toEqual({ sessionDays: 'split', siblings: [] });
    await sessionDays('a', null);
    expect((await detail('a')).grouping.sessionDays).toBeNull();
  });
});

describe('grouping warnings', () => {
  beforeAll(async () => {
    await link('a', 'b');
    await sessionDays('a', 'stack');
  });

  it('shows on standing sessions', async () => {
    await standing('a', 'aba', 'Ann', 1, '09:00', 180);
    await standing('a', 'ot', 'Oli', 1, '12:00', 60);
    await standing('a', 'speech', 'Sue', 2, '09:00', 60);
    await standing('b', 'aba', 'Bea', 1, '09:00', 240);
    await standing('b', 'aba', 'Bea', 3, '09:00', 120);
    expect(await checks('a')).toEqual([
      ['1 09:00', []],
      ['1 12:00', []],
      ['2 09:00', ['apart:Client b', 'not_stacked']],
    ]);
    // Client a comes on as many days as b, so both are expected to line up.
    expect(await checks('b')).toEqual([
      ['1 09:00', []],
      ['3 09:00', ['apart:Client a']],
    ]);
    await sessionDays('a', 'split');
    expect((await checks('a'))[1]).toEqual(['1 12:00', ['split:aba_same_day']]);
    await sessionDays('a', 'stack');
  });

  it('stops checking siblings when the clinic turns the rule off', async () => {
    await t.db.query(`UPDATE clinic_settings SET siblings_together = false`);
    expect((await checks('a'))[2]).toEqual(['2 09:00', ['not_stacked']]);
    expect((await checks('b'))[1]).toEqual(['3 09:00', []]);
    await t.db.query(`UPDATE clinic_settings SET siblings_together = true`);
    expect((await checks('b'))[1]).toEqual(['3 09:00', ['apart:Client a']]);
  });

  it('shows on a week’s draft, with what’s already in Clockify', async () => {
    const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'empty') RETURNING id`, [MON])).rows[0]!.id;
    const draft = async (name: string, service: string, who: string, date: string, start: string) =>
      (
        await t.db.query<{ id: string }>(
          `INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, $6, 60) RETURNING id`,
          [week, client[name], svc[service], id[who], date, start],
        )
      ).rows[0]!.id;
    const ot = await draft('a', 'ot', 'Oli', MON, '12:00');
    const speech = await draft('a', 'speech', 'Sue', WED, '09:00');
    const sibling = await draft('b', 'aba', 'Bea', WED, '14:00');
    // Booked in Clockify: ABA right before the OT draft.
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'e1', 'p-a', 'u-Ann', 'ABA Direct - Clinic', $2, $3, '{}', 'h')`,
      [WS, `${MON} 09:00 America/Toronto`, `${MON} 12:00 America/Toronto`],
    );
    const res = (await req('GET', `/api/schedule/weeks/${MON}`)).json() as DraftWeek;
    const of = (draftId: string) => res.sessions.find((s) => s.id === draftId)!.warnings.map((w) => w.kind).filter((k) => ['sibling_apart', 'not_stacked', 'split_days'].includes(k));
    expect(of(ot)).toEqual([]);
    expect(of(speech)).toEqual(['not_stacked']);
    expect(of(sibling)).toEqual(['sibling_apart']);
  });

  it('tells sick-day cover a sibling is there', async () => {
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'e2', 'p-b', 'u-Bea', 'ABA Direct - Clinic', $2, $3, '{}', 'h')`,
      [WS, `${MON} 10:00 America/Toronto`, `${MON} 11:00 America/Toronto`],
    );
    const res = (await req('POST', '/api/cover', h.scheduler!, { staffId: id.Ann, date: MON })).json() as CoverResult;
    expect(res.sessions.map((s) => [s.clientName, s.siblingsThen])).toEqual([['Client a', ['Client b']]]);
    const audit = await t.db.query<{ metadata: { clients: number } }>(`SELECT metadata FROM audit_log WHERE action = 'cover.viewed' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]!.metadata.clients).toBe(2);
  });
});

describe('recommending a week', () => {
  const recommended = async (name: string) => {
    const made = (await req('POST', `/api/clients/${client[name]}/proposal`, h.scheduler!, { weekOf: MON })).json() as ClientProposalResponse;
    const res = await req('POST', `/api/proposals/${made.proposal!.id}/recommend`, h.scheduler!);
    const sessions = (res.json() as ClientProposalResponse).proposal!.sessions.map((s) => [s.weekday, s.start, s.serviceName]);
    await req('POST', `/api/proposals/${made.proposal!.id}/withdraw`, h.scheduler!);
    return sessions;
  };

  beforeAll(async () => {
    await clearStanding();
    await t.db.query(`DELETE FROM clockify_time_entries WHERE workspace_id = $1`, [WS]);
    await t.db.query(`DELETE FROM draft_sessions`);
    {
      const c = 'c';
      for (const weekday of [1, 2, 3, 4, 5])
        await t.db.query(`INSERT INTO client_availability (client_id, weekday, start_time, end_time, setting) VALUES ($1, $2, '09:00', '18:00', 'clinic')`, [client[c], weekday]);
      for (const service of ['aba', 'ot']) {
        await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client[c], svc[service]]);
        await t.db.query(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, $3, '2027-01-01')`, [
          client[c],
          svc[service],
          service === 'aba' ? 120 : 60,
        ]);
      }
    }
    await standing('d', 'aba', 'Bea', 4, '14:00', 120);
  });

  it('takes the first times it finds when nothing is set', async () => {
    expect((await recommended('c')).map((s) => s[0])).toEqual([1, 1]);
  });

  it('tries the sibling’s day and time first, and stacks OT next to it', async () => {
    await link('c', 'd');
    await sessionDays('c', 'stack');
    const sessions = await recommended('c');
    const aba = sessions.find((s) => s[2] === 'ABA Direct - Clinic')!;
    const ot = sessions.find((s) => s[2] === 'Occupational Therapy - Clinic')!;
    expect(aba[0]).toBe(4);
    expect(ot[0]).toBe(4);
  });
});
