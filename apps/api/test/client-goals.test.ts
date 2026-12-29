import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { goalProgress, goalsInWeek, goalText, type ClientGoal } from '@vitalhis/shared';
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
let speech: string;
let notTaken: string;
let admin: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const goal = (over: Record<string, unknown> = {}) => ({
  serviceId: ot,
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
  speech = await svc('Speech Therapy', 'client');
  notTaken = await svc('ABA Direct', 'client');
  admin = await svc('Admin Hours', 'internal');
  const cl = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!.id;
  client = await cl('p1', 'Client One');
  other = await cl('p2', 'Client Two');
  // OT has a discipline; Speech has none.
  await t.db.query(`UPDATE services SET discipline_id = (SELECT id FROM disciplines WHERE name = 'OT' AND deleted_at IS NULL) WHERE id = $1`, [ot]);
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
        { id: ot, name: 'OT - Clinic', discipline: 'OT' },
        { id: speech, name: 'Speech Therapy', discipline: null },
      ],
      goals: [],
    });
    expect(await lastAudit('client.goals_viewed')).toMatchObject({ entity_id: client, metadata: { goals: 0 } });
    expect((await req('GET', '/api/clients/00000000-0000-4000-8000-000000000000/agreed-schedule', h.scheduler!)).statusCode).toBe(404);
  });

  it('adds goals in hours or sessions, and audits ids and counts only', async () => {
    const res = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, goal({ note: 'Agreed at intake' }));
    expect(res.statusCode).toBe(201);
    expect(res.json().goals).toEqual([
      expect.objectContaining({ serviceId: ot, serviceName: 'OT - Clinic', unit: 'hours', amount: 6, sessionMinutes: 120, startsOn: '2027-01-04', endsOn: null, note: 'Agreed at intake' }),
    ]);
    const a = await lastAudit('client.goal_created');
    expect(a.entity_id).toBe(client);
    expect(a.metadata).toEqual({ goalId: res.json().goals[0].id, serviceId: ot, ended: 0 });
    expect(JSON.stringify(a.metadata)).not.toContain('intake');

    const s = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, goal({ serviceId: speech, unit: 'sessions', amount: 2, sessionMinutes: 45 }));
    expect(s.statusCode).toBe(201);
    expect(s.json().goals.map((g: ClientGoal) => g.serviceName)).toEqual(['OT - Clinic', 'Speech Therapy']);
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
    await bad(goal({ serviceId: notTaken, startsOn: '2028-01-03' }), 400, 'service_not_taken');
    await bad(goal({ serviceId: admin, startsOn: '2028-01-03' }), 400, 'service_not_taken');
    // Same start date as the current OT goal: can't replace it.
    await bad(goal(), 409, 'goal_overlap');
    // A dated goal starting before the current one would cut into it: refused.
    await bad(goal({ startsOn: '2026-12-01', endsOn: '2027-01-10' }), 409, 'goal_overlap');
  });

  it('a renewal from a later date ends the current goal the day before', async () => {
    const res = await req('POST', `/api/clients/${client}/goals`, h.scheduler!, goal({ amount: 8, startsOn: '2027-03-01' }));
    expect(res.statusCode).toBe(201);
    const ots = res.json().goals.filter((g: ClientGoal) => g.serviceId === ot);
    expect(ots.map((g: ClientGoal) => [g.amount, g.startsOn, g.endsOn])).toEqual([
      [8, '2027-03-01', null],
      [6, '2027-01-04', '2027-02-28'],
    ]);
    expect((await lastAudit('client.goal_updated')).metadata).toMatchObject({ changed: ['endsOn'], replacedBy: 'new_goal' });
    expect((await lastAudit('client.goal_created')).metadata).toMatchObject({ ended: 1 });
  });

  it('edits and deletes a goal, refusing an edit that would overlap', async () => {
    const sched = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.owner!)).json();
    const first = sched.goals.find((g: ClientGoal) => g.serviceId === ot && g.endsOn === '2027-02-28');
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
    expect((await req('PUT', `/api/clients/${other}/goals/${edit.json().goals[0].id}`, h.scheduler!, goal({ serviceId: speech }))).statusCode).toBe(404);
  });

  it('lists the goals in effect in a week for every client', async () => {
    await req('POST', `/api/clients/${other}/goals`, h.scheduler!, goal({ serviceId: speech, unit: 'sessions', amount: 1, sessionMinutes: null, startsOn: '2027-01-06', endsOn: '2027-01-06' }));
    const week = async (weekStart: string) => (await req('POST', '/api/schedule/goals/week', h.scheduler!, { weekStart })).json().goals as ClientGoal[];
    // Jan 4 – 10: client's Speech goal and the other client's one-day goal (OT's first goal was deleted).
    expect((await week('2027-01-04')).map((g) => [g.clientId, g.serviceName]).sort()).toEqual(
      [
        [client, 'Speech Therapy'],
        [other, 'Speech Therapy'],
      ].sort(),
    );
    // Mar 1 – 7: the renewed OT goal and Speech.
    expect((await week('2027-03-01')).map((g) => g.serviceName).sort()).toEqual(['OT - Clinic', 'Speech Therapy']);
    expect(await week('2026-11-30')).toEqual([]);
    expect(await lastAudit('schedule.week_goals_viewed')).toMatchObject({ metadata: { weekStart: '2026-11-30', goals: 0, clients: 0 } });
  });
});

describe('goal progress', () => {
  const g = (unit: 'hours' | 'sessions', amount: number, sessionMinutes: number | null) => ({ unit, amount, sessionMinutes });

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
    const base = { clientId: 'c', serviceId: 's', serviceName: 'OT  - clinic', unit: 'hours' as const, sessionMinutes: null, note: null };
    const goals: ClientGoal[] = [
      { ...base, id: '1', amount: 6, startsOn: '2027-01-04', endsOn: '2027-01-06' },
      { ...base, id: '2', amount: 8, startsOn: '2027-01-07', endsOn: null },
    ];
    expect(goalsInWeek(goals, '2027-01-04', '2027-01-10').get('c:ot - clinic')?.id).toBe('2');
    expect(goalsInWeek(goals, '2026-12-28', '2027-01-03').size).toBe(0);
  });
});
