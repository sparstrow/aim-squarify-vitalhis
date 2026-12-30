import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUPERVISION_HOURS, goalProgress, goalsInWeek, goalText, standingMinutesInWeek, supervisionNeeded, type AgreedSchedule, type ClientGoal } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-goals';
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct', role: 'accountant' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let other: string;
let ot: string;
let otHome: string;
let otDiscipline: string;
let speech: string;
let notTaken: string;
let admin: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const goal = (over: Record<string, unknown> = {}) => ({
  disciplineId: otDiscipline,
  unit: 'hours',
  amount: 6,
  sessionMinutes: 120,
  startsOn: '2027-01-04',
  endsOn: null,
  note: null,
  ...over,
});
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [OWNER, SCHEDULER, ACCOUNTANT, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const svc = async (name: string, kind: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, $3) RETURNING id`, [WS, name, kind])).rows[0]!.id;
  ot = await svc('OT - Clinic', 'client');
  otHome = await svc('OT - In home', 'client');
  speech = await svc('Speech Therapy', 'client');
  notTaken = await svc('ABA Direct', 'client');
  admin = await svc('Admin Hours', 'internal');
  const cl = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!.id;
  client = await cl('p1', 'Client One');
  other = await cl('p2', 'Client Two');
  // OT has a discipline; Speech has none.
  otDiscipline = (await t.db.query<{ id: string }>(`SELECT id FROM disciplines WHERE name = 'OT' AND deleted_at IS NULL`)).rows[0]!.id;
  await t.db.query(`UPDATE services SET discipline_id = $2 WHERE id = ANY($1::uuid[])`, [[ot, otHome], otDiscipline]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) SELECT $1, unnest($2::uuid[]), 'user'`, [client, [ot, speech, admin]]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [other, speech]);
});
afterAll(async () => t?.close());

describe('client goals (agreed schedule)', () => {
  it('is for schedule.plan only (owner, admin, scheduler), not accountants or therapists', async () => {
    for (const r of ['accountant', 'staff']) {
      expect((await req('GET', `/api/clients/${client}/agreed-schedule`, h[r]!)).statusCode).toBe(403);
      expect((await req('POST', `/api/clients/${client}/goals`, h[r]!, goal())).statusCode).toBe(403);
      expect((await req('POST', '/api/schedule/goals/week', h[r]!, { weekStart: '2027-01-04' })).statusCode).toBe(403);
    }
  });

  it('starts empty, offering only the client services the client takes', async () => {
    const res = await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      noticeBeforeChange: false,
      clientStartDate: null,
      assistant: { serviceIds: [], preferred: [], providerStaffIds: [] },
      serviceLocations: { services: [], suggested: [], options: expect.any(Array) },
      clientId: client,
      projectId: 'p1',
      standing: [],
      staff: [],
      timeOff: [],
      excludedStaffIds: [],
      genderBlockedStaffIds: [],
      availability: [],
      serviceStaff: [],
      missing: { therapistServiceIds: expect.toSatisfy((x: string[]) => x.length === 2 && x.includes(ot) && x.includes(speech)), locationServiceIds: expect.toSatisfy((x: string[]) => x.length === 2 && x.includes(ot) && x.includes(speech)), locationStandingIds: [], roomStandingIds: [] },
      services: [
        { id: ot, name: 'OT - Clinic', discipline: 'OT', disciplineId: otDiscipline },
        { id: speech, name: 'Speech Therapy', discipline: null, disciplineId: null },
      ],
      disciplines: [{ id: otDiscipline, name: 'OT', goal: true, serviceIds: [ot, otHome] }],
      goals: [],
      supervision: [],
    });
    expect(await lastAudit('client.goals_viewed')).toMatchObject({ entity_id: client, metadata: { goals: 0 } });
    expect((await req('GET', '/api/clients/00000000-0000-4000-8000-000000000000/agreed-schedule', h.scheduler!)).statusCode).toBe(404);
  });

  it('adds goals in hours or sessions, and audits ids and counts only', async () => {
    const res = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, goal({ note: 'Agreed at intake' }));
    expect(res.statusCode).toBe(201);
    expect(res.json().goals).toEqual([
      expect.objectContaining({ disciplineId: otDiscipline, serviceId: null, name: 'OT', services: [{ id: ot, name: 'OT - Clinic' }, { id: otHome, name: 'OT - In home' }], unit: 'hours', amount: 6, sessionMinutes: 120, startsOn: '2027-01-04', endsOn: null, note: 'Agreed at intake' }),
    ]);
    const a = await lastAudit('client.goal_created');
    expect(a.entity_id).toBe(client);
    expect(a.metadata).toEqual({ goalId: res.json().goals[0].id, disciplineId: otDiscipline, serviceId: null, ended: 0 });
    expect(JSON.stringify(a.metadata)).not.toContain('intake');

    const s = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, goal({ disciplineId: null, serviceId: speech, unit: 'sessions', amount: 2, sessionMinutes: 45 }));
    expect(s.statusCode).toBe(201);
    expect(s.json().goals.map((g: ClientGoal) => g.name)).toEqual(['OT', 'Speech Therapy']);
  });

  it('refuses bad input, services not taken, internal services and overlapping dates', async () => {
    const bad = async (body: unknown, status: number, code?: string) => {
      const res = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, body);
      expect(res.statusCode).toBe(status);
      if (code) expect(res.json().error.code).toBe(code);
    };
    await bad(goal({ amount: 6.1 }), 400);
    await bad(goal({ unit: 'sessions', amount: 1.5 }), 400);
    await bad(goal({ amount: 0 }), 400);
    // The session length is typed: whole 5 minutes, 5 minutes to 12 hours.
    for (const sessionMinutes of [0, 47, 725]) await bad(goal({ sessionMinutes }), 400);
    await bad(goal({ startsOn: '2027-02-01', endsOn: '2027-01-01' }), 400);
    await bad(goal({ note: 'x'.repeat(201) }), 400);
    await bad(goal({ disciplineId: null, serviceId: notTaken, startsOn: '2028-01-03' }), 400, 'service_not_taken');
    // One or the other, and by discipline when the service has one.
    await bad(goal({ serviceId: speech, startsOn: '2028-01-03' }), 400);
    await bad(goal({ disciplineId: null, startsOn: '2028-01-03' }), 400);
    await bad(goal({ disciplineId: null, serviceId: ot, startsOn: '2028-01-03' }), 400, 'goal_by_discipline');
    await bad(goal({ disciplineId: '00000000-0000-4000-8000-000000000000', startsOn: '2028-01-03' }), 400, 'discipline_not_offered');
    await bad(goal({ disciplineId: null, serviceId: admin, startsOn: '2028-01-03' }), 400, 'service_not_taken');
    // Same start date as the current OT goal: can't replace it.
    await bad(goal(), 409, 'goal_overlap');
    // A dated goal starting before the current one would cut into it: refused.
    await bad(goal({ startsOn: '2026-12-01', endsOn: '2027-01-10' }), 409, 'goal_overlap');
  });

  it('takes a goal for a discipline before any of its services, only when the clinic offers it', async () => {
    const id = async (name: string) => (await t.db.query<{ id: string }>(`SELECT id FROM disciplines WHERE name = $1 AND deleted_at IS NULL`, [name])).rows[0]!.id;
    const aba = await id('ABA');
    const nobody = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p-new', 'New') RETURNING id`, [WS])).rows[0]!.id;
    const add = () => req('POST', `/api/clients/${nobody}/goals`, h.scheduler!, goal({ disciplineId: aba }));
    expect((await add()).json().error.code).toBe('discipline_not_offered');
    // Supervision alone has no weekly goal.
    const supervision = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, 'ABA Supervision', 'client', $2) RETURNING id`, [WS, aba])).rows[0]!.id;
    expect((await add()).json().error.code).toBe('discipline_not_offered');
    await t.db.query(`UPDATE services SET discipline_id = $2 WHERE id = $1`, [notTaken, aba]);
    const res = await add();
    expect(res.statusCode).toBe(201);
    const s = res.json() as AgreedSchedule;
    expect(s.services).toEqual([]);
    expect(s.goals.map((g) => g.name)).toEqual(['ABA']);
    expect(s.disciplines.map((d) => [d.name, d.goal, d.serviceIds])).toEqual([
      ['ABA', true, [notTaken, supervision]],
      ['OT', true, [ot, otHome]],
    ]);
    // Back as it was for the tests below.
    expect((await req('DELETE', `/api/clients/${nobody}/goals/${s.goals[0]!.id}`, h.scheduler!)).statusCode).toBe(200);
    await t.db.query(`DELETE FROM services WHERE id = $1`, [supervision]);
    await t.db.query(`UPDATE services SET discipline_id = NULL WHERE id = $1`, [notTaken]);
  });

  it('a renewal from a later date ends the current goal the day before', async () => {
    const res = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, goal({ amount: 8, startsOn: '2027-03-01' }));
    expect(res.statusCode).toBe(201);
    const ots = res.json().goals.filter((g: ClientGoal) => g.disciplineId === otDiscipline);
    expect(ots.map((g: ClientGoal) => [g.amount, g.startsOn, g.endsOn])).toEqual([
      [8, '2027-03-01', null],
      [6, '2027-01-04', '2027-02-28'],
    ]);
    expect((await lastAudit('client.goal_updated')).metadata).toMatchObject({ changed: ['endsOn'], replacedBy: 'new_goal' });
    expect((await lastAudit('client.goal_created')).metadata).toMatchObject({ ended: 1 });
  });

  it('edits and deletes a goal, refusing an edit that would overlap', async () => {
    const sched = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.owner!)).json();
    const first = sched.goals.find((g: ClientGoal) => g.disciplineId === otDiscipline && g.endsOn === '2027-02-28');
    const clash = await req('PUT', `/api/clients/${client}/goals/${first.id}`, h.scheduler!, goal({ startsOn: '2027-01-04', endsOn: '2027-03-05' }));
    expect(clash.statusCode).toBe(409);

    const edit = await req('PUT', `/api/clients/${client}/goals/${first.id}`, h.scheduler!, goal({ amount: 5, endsOn: '2027-02-28', note: 'Agreed at intake' }));
    expect(edit.statusCode).toBe(200);
    expect(edit.json().goals.find((g: ClientGoal) => g.id === first.id)).toMatchObject({ amount: 5 });
    expect((await lastAudit('client.goal_updated')).metadata).toEqual({ goalId: first.id, changed: ['amount'] });

    const del = await req('DELETE', `/api/clients/${client}/goals/${first.id}`, h.scheduler!);
    expect(del.statusCode).toBe(200);
    expect(del.json().goals.some((g: ClientGoal) => g.id === first.id)).toBe(false);
    const { rows } = await t.db.query(`SELECT deleted_at FROM client_goals WHERE id = $1`, [first.id]);
    expect(rows[0].deleted_at).not.toBeNull();
    expect((await lastAudit('client.goal_deleted')).metadata).toEqual({ goalId: first.id });
    expect((await req('DELETE', `/api/clients/${client}/goals/${first.id}`, h.scheduler!)).statusCode).toBe(404);
    // Another client's goal can't be reached through this client.
    expect((await req('PUT', `/api/clients/${other}/goals/${edit.json().goals[0].id}`, h.scheduler!, goal({ disciplineId: null, serviceId: speech }))).statusCode).toBe(404);
  });

  it('lists the goals in effect in a week for every client', async () => {
    await req('POST', `/api/clients/${other}/goals`, h.scheduler!, goal({ disciplineId: null, serviceId: speech, unit: 'sessions', amount: 1, sessionMinutes: null, startsOn: '2027-01-06', endsOn: '2027-01-06' }));
    const week = async (weekStart: string) => (await req('POST', '/api/schedule/goals/week', h.scheduler!, { weekStart })).json().goals as ClientGoal[];
    // Jan 4 – 10: client's Speech goal and the other client's one-day goal (OT's first goal was deleted).
    expect((await week('2027-01-04')).map((g) => [g.clientId, g.name]).sort()).toEqual(
      [
        [client, 'Speech Therapy'],
        [other, 'Speech Therapy'],
      ].sort(),
    );
    // Mar 1 – 7: the renewed OT goal and Speech.
    expect((await week('2027-03-01')).map((g) => g.name).sort()).toEqual(['OT', 'Speech Therapy']);
    expect(await week('2026-11-30')).toEqual([]);
    expect(await lastAudit('schedule.week_goals_viewed')).toMatchObject({ metadata: { weekStart: '2026-11-30', goals: 0, clients: 0 } });
  });
});

describe('a goal for a whole discipline', () => {
  let kid: string;
  let aba: string;
  const svc: Record<string, string> = {};
  const schedule = async () => (await req('GET', `/api/clients/${kid}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;

  beforeAll(async () => {
    aba = (await t.db.query<{ id: string }>(`SELECT id FROM disciplines WHERE name = 'ABA' AND deleted_at IS NULL`)).rows[0]!.id;
    for (const name of ['Therapy ABA - Clinic', 'Therapy ABA - In home', 'ABA Supervision', 'Assessment - ABA', 'Cancellation Fee - ABA Clinic'])
      svc[name] = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, discipline_id) VALUES ($1, $2, 'client', $3) RETURNING id`, [WS, name, aba])).rows[0]!.id;
    kid = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p-kid', 'Kid') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) SELECT $1, unnest($2::uuid[]), 'user'`, [kid, Object.values(svc).slice(0, 4)]);
  });

  it('counts sessions at the clinic and at home together, not supervision, assessments or fees', async () => {
    const res = await req('POST', `/api/clients/${kid}/goals`, h.scheduler!, goal({ disciplineId: aba, amount: 9, sessionMinutes: 180, startsOn: '2026-01-05' }));
    expect(res.statusCode).toBe(201);
    const g = (res.json() as AgreedSchedule).goals[0]!;
    expect(g.services.map((s) => s.name)).toEqual(['Therapy ABA - Clinic', 'Therapy ABA - In home']);
    const row = (serviceId: string, minutes: number) => ({ serviceId, minutes, startsOn: '2026-01-05', endsOn: null });
    const week = standingMinutesInWeek([row(svc['Therapy ABA - Clinic']!, 360), row(svc['Therapy ABA - In home']!, 180), row(svc['ABA Supervision']!, 60)], g, '2026-02-02', '2026-02-08');
    expect(goalProgress(g, week)).toMatchObject({ status: 'met', booked: 9 });
  });

  it('counts the supervision recorded this month against what the goal calls for', async () => {
    const now = new Date();
    const record = (task: string, minutes: number, over: { status?: string; ago?: number; running?: boolean } = {}) => {
      const end = new Date(now.getTime() - (over.ago ?? 0) * 86_400_000 - 1000);
      return t.db.query(
        `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, clockify_project_id, task_name, session_status, start_at, end_at, raw, source_hash)
         VALUES ($1, $2, 'u-sup', 'p-kid', $3, $4, $5, $6, '{}', 'x')`,
        [WS, `sup-${Math.random()}`, task, over.status ?? null, new Date(end.getTime() - minutes * 60_000), over.running ? null : end],
      );
    };
    expect((await schedule()).supervision).toEqual([{ disciplineId: aba, month: expect.stringMatching(/^\d{4}-\d{2}$/), needed: 4, done: 0 }]);
    await record('ABA Supervision', 1);
    await record('ABA Supervision', 1, { running: true });
    await record('ABA Supervision', 1, { status: 'Cancellation' });
    await record('ABA Supervision', 1, { ago: 40 });
    await record('Therapy ABA - Clinic', 1);
    expect((await schedule()).supervision[0]!.done).toBe(0.02);
    // The clinic's own table (Settings).
    const put = await req('PUT', '/api/settings', h.owner!, { supervisionHours: { bands: [{ limit: 'up_to', weekHours: 9, monthHours: 5 }], above: 7 } });
    expect(put.statusCode).toBe(200);
    expect((await schedule()).supervision[0]!.needed).toBe(5);
    expect((await req('PUT', '/api/settings', h.owner!, { supervisionHours: { bands: [{ limit: 'up_to', weekHours: 9, monthHours: 5 }, { limit: 'under', weekHours: 6, monthHours: 5 }], above: 7 } })).statusCode).toBe(400);
    expect([2.75, 3, 6, 6.5, 9, 9.25, 14.75, 15, 30].map((n) => supervisionNeeded(DEFAULT_SUPERVISION_HOURS, n))).toEqual([2, 3, 3, 4, 4, 6, 6, 8, 8]);
  });

  it('can’t tell the hours of supervision from sessions of no agreed length', async () => {
    const g = (await schedule()).goals[0]!;
    await req('PUT', `/api/clients/${kid}/goals/${g.id}`, h.scheduler!, goal({ disciplineId: aba, unit: 'sessions', amount: 2, sessionMinutes: null, startsOn: '2026-01-05' }));
    expect((await schedule()).supervision[0]!.needed).toBeNull();
  });
});

describe('goal progress', () => {
  const g = (unit: 'hours' | 'sessions', amount: number, sessionMinutes: number | null) => ({ unit, amount, sessionMinutes, everyWeeks: 1 as const });

  it('counts hours with a few minutes of slack, and notes sessions of another length', () => {
    expect(goalProgress(g('hours', 6, 120), [120, 120, 120])).toMatchObject({ status: 'met', booked: 6, lengthDiffers: false });
    expect(goalProgress(g('hours', 6, 120), [120, 118, 121])).toMatchObject({ status: 'met' });
    // The clinic's own tolerance (Settings).
    expect(goalProgress(g('hours', 6, 120), [120, 118, 121], 0)).toMatchObject({ status: 'short', lengthDiffers: true });
    expect(goalProgress(g('hours', 6, 120), [120, 120, 90], 30)).toMatchObject({ status: 'met', lengthDiffers: false });
    expect(goalProgress(g('hours', 6, 120), [120, 120])).toMatchObject({ status: 'short', booked: 4 });
    expect(goalProgress(g('hours', 6, 120), [60, 60, 60, 60, 60, 60])).toMatchObject({ status: 'met', lengthDiffers: true });
    expect(goalProgress(g('hours', 6, null), [60, 60, 60, 60, 60, 60, 60])).toMatchObject({ status: 'over', lengthDiffers: false });
  });

  it('counts sessions', () => {
    expect(goalProgress(g('sessions', 2, 45), [45, 45])).toMatchObject({ status: 'met', booked: 2 });
    expect(goalProgress(g('sessions', 2, 45), [45])).toMatchObject({ status: 'short' });
    expect(goalProgress(g('sessions', 2, 45), [45, 45, 60])).toMatchObject({ status: 'over', lengthDiffers: true });
  });

  it('describes a goal in words', () => {
    expect(goalText(g('hours', 6, 120))).toBe('6 h a week · 2 h sessions (3 a week)');
    expect(goalText(g('hours', 6, null))).toBe('6 h a week');
    expect(goalText(g('hours', 2.5, 90))).toBe('2.5 h a week · 1.5 h sessions');
    expect(goalText(g('sessions', 1, 45))).toBe('1 session a week · 45 min each');
  });

  it('picks the goal in effect in a week, the later one when it changes mid-week', () => {
    const base = { clientId: 'c', disciplineId: 'd', serviceId: null, name: 'OT', services: [{ id: 's', name: 'OT  - clinic' }], unit: 'hours' as const, everyWeeks: 1 as const, sessionMinutes: null, note: null };
    const goals: ClientGoal[] = [
      { ...base, id: '1', amount: 6, startsOn: '2027-01-04', endsOn: '2027-01-06' },
      { ...base, id: '2', amount: 8, startsOn: '2027-01-07', endsOn: null },
    ];
    expect(goalsInWeek(goals, '2027-01-04', '2027-01-10').get('c:d')?.id).toBe('2');
    expect(goalsInWeek(goals, '2026-12-28', '2027-01-03').size).toBe(0);
  });
});
