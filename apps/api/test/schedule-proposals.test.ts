import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClientProposalResponse, ScheduleProposal } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-proposals';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// The week of Monday 2027-04-05; clinic time is America/Toronto.
const WEEK = '2027-04-05';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const svc: Record<string, string> = {};
const id: Record<string, string> = {};
let client: string;
let proposal: ScheduleProposal;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [SCHEDULER, STAFF]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const name of ['OT - Clinic', 'Speech - Clinic', 'PT - Clinic'])
    svc[name] = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  client = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'New Client') RETURNING id`, [WS])).rows[0]!.id;
  for (const s of Object.values(svc)) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, s]);
  // Goals: OT 6 h in 2 h sessions; Speech 1 × 1 h; PT 1 × 1 h (no one offers PT).
  await t.db.query(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'hours', 6, 120, '2027-01-01')`, [client, svc['OT - Clinic']]);
  await t.db.query(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, 60, '2027-01-01')`, [client, svc['Speech - Clinic']]);
  await t.db.query(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, 60, '2027-01-01')`, [client, svc['PT - Clinic']]);

  const staff = async (name: string, service: string, days: number[]) => {
    const sid = (
      await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name])
    ).rows[0]!.id;
    id[name] = sid;
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [sid, svc[service]]);
    const sch = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
    for (const d of days) await t.db.query(`INSERT INTO staff_availability (staff_id, schedule_id, weekday, start_time, end_time) VALUES ($1, $2, $3, '09:00', '19:00')`, [sid, sch, d]);
  };
  await staff('Ann', 'OT - Clinic', [1, 3, 5]); // can take all three OT sessions
  await staff('Bob', 'OT - Clinic', [1, 3]); // preferred, but only two days
  await staff('Cara', 'Speech - Clinic', [3]);
  await t.db.query(`INSERT INTO client_preferred_staff (client_id, staff_id) VALUES ($1, $2)`, [client, id.Bob]);
});
afterAll(async () => t?.close());

describe('schedule proposals: recommend and adjust', () => {
  it('needs schedule.plan; starts with no proposal', async () => {
    expect((await req('GET', `/api/clients/${client}/proposal`, h.staff!)).statusCode).toBe(403);
    expect((await req('POST', `/api/clients/${client}/proposal`, h.staff!, {})).statusCode).toBe(403);
    const res = await req('GET', `/api/clients/${client}/proposal`, h.scheduler!);
    expect(res.json()).toEqual({ proposal: null });
  });

  it('starts a proposal (one open at a time)', async () => {
    const res = await req('POST', `/api/clients/${client}/proposal`, h.scheduler!, { weekOf: WEEK });
    expect(res.statusCode).toBe(201);
    proposal = (res.json() as ClientProposalResponse).proposal!;
    expect(proposal).toMatchObject({ status: 'drafting', version: { number: 1, status: 'drafting', weekOf: WEEK }, sessions: [], hasAvailability: false });
    expect(proposal.goals.map((g) => [g.serviceName, g.planned, g.met])).toEqual([
      ['OT - Clinic', 0, false],
      ['PT - Clinic', 0, false],
      ['Speech - Clinic', 0, false],
    ]);
    expect(await lastAudit('proposal.created')).toEqual({ version: 1 });
    expect((await req('POST', `/api/clients/${client}/proposal`, h.scheduler!, {})).statusCode).toBe(409);
  });

  it('asks for the client’s availability before recommending', async () => {
    const res = await req('POST', `/api/proposals/${proposal.id}/recommend`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    const p = (res.json() as ClientProposalResponse).proposal!;
    expect(p.sessions).toEqual([]);
    expect(p.goals.every((g) => g.note === 'Add when they can come first.')).toBe(true);
  });

  it('recommends a week inside their times: one therapist per service, the same time each day', async () => {
    for (const [weekday, start, end] of [
      [1, '15:00', '19:00'],
      [3, '15:00', '19:00'],
      [5, '14:00', '18:00'],
    ] as const)
      await t.db.query(`INSERT INTO client_availability (client_id, weekday, start_time, end_time, setting) VALUES ($1, $2, $3, $4, 'clinic')`, [client, weekday, start, end]);
    const res = await req('POST', `/api/proposals/${proposal.id}/recommend`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    proposal = (res.json() as ClientProposalResponse).proposal!;
    expect(proposal.sessions.map((s) => [s.weekday, s.start, s.end, s.serviceName, s.staffName])).toEqual([
      [1, '15:00', '17:00', 'OT - Clinic', 'Ann'],
      [3, '15:00', '17:00', 'OT - Clinic', 'Ann'],
      [3, '17:00', '18:00', 'Speech - Clinic', 'Cara'],
      [5, '15:00', '17:00', 'OT - Clinic', 'Ann'],
    ]);
    expect(proposal.sessions.every((s) => !s.problems.length && !s.outsideAvailability && !s.clash.client && !s.clash.staff)).toBe(true);
    // Bob also fits the Monday and Wednesday slots.
    expect(proposal.sessions[0]!.otherFits).toBe(1);
    expect(proposal.goals.map((g) => [g.serviceName, g.planned, g.met, g.note])).toEqual([
      ['OT - Clinic', 6, true, null],
      ['PT - Clinic', 0, false, 'No therapist who offers this service is free in the times they can come.'],
      ['Speech - Clinic', 1, true, null],
    ]);
    expect(await lastAudit('proposal.recommended')).toEqual({ version: 1, sessions: 4, goals: 3, goalsMet: 2 });
  });

  it('changes a session and re-checks it', async () => {
    const fri = proposal.sessions.find((s) => s.weekday === 5)!;
    // Bob doesn't work Fridays.
    let res = await req('PUT', `/api/proposals/${proposal.id}/sessions/${fri.id}`, h.scheduler!, { weekday: 5, start: '15:00', end: '17:00', serviceId: svc['OT - Clinic'], staffId: id.Bob });
    expect(res.statusCode).toBe(200);
    let s = (res.json() as ClientProposalResponse).proposal!.sessions.find((x) => x.id === fri.id)!;
    expect(s.staffName).toBe('Bob');
    expect(s.problems.map((p) => p.kind)).toEqual(['outside_hours']);
    expect(await lastAudit('proposal.session_changed')).toEqual({ change: 'updated', sessionId: fri.id });
    // Tuesday is outside when the client can come.
    res = await req('PUT', `/api/proposals/${proposal.id}/sessions/${fri.id}`, h.scheduler!, { weekday: 2, start: '15:00', end: '17:00', serviceId: svc['OT - Clinic'], staffId: id.Ann });
    s = (res.json() as ClientProposalResponse).proposal!.sessions.find((x) => x.id === fri.id)!;
    expect(s.outsideAvailability).toBe(true);
    // A service the client doesn't take.
    const other = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Music', 'client') RETURNING id`, [WS])).rows[0]!.id;
    res = await req('PUT', `/api/proposals/${proposal.id}/sessions/${fri.id}`, h.scheduler!, { weekday: 2, start: '15:00', end: '17:00', serviceId: other, staffId: null });
    expect(res.statusCode).toBe(400);
    expect((await req('PUT', `/api/proposals/${proposal.id}/sessions/${fri.id}`, h.scheduler!, { weekday: 2, start: '17:00', end: '15:00', serviceId: svc['OT - Clinic'] })).statusCode).toBe(400);
  });

  it('adds and removes sessions; flags a clash', async () => {
    let res = await req('POST', `/api/proposals/${proposal.id}/sessions`, h.scheduler!, { weekday: 1, start: '16:00', end: '17:00', serviceId: svc['Speech - Clinic'], staffId: null });
    expect(res.statusCode).toBe(201);
    let p = (res.json() as ClientProposalResponse).proposal!;
    const added = p.sessions.find((s) => s.weekday === 1 && s.start === '16:00')!;
    expect(added).toMatchObject({ staffId: null, setting: 'clinic', clash: { client: true, staff: false } });
    expect(p.goals.find((g) => g.serviceName === 'Speech - Clinic')!.planned).toBe(2);
    expect(await lastAudit('proposal.session_changed')).toEqual({ change: 'added', sessionId: added.id });
    res = await req('DELETE', `/api/proposals/${proposal.id}/sessions/${added.id}`, h.scheduler!);
    p = (res.json() as ClientProposalResponse).proposal!;
    expect(p.sessions.some((s) => s.id === added.id)).toBe(false);
    expect(await lastAudit('proposal.session_changed')).toEqual({ change: 'removed', sessionId: added.id });
    expect((await req('DELETE', `/api/proposals/${proposal.id}/sessions/${added.id}`, h.scheduler!)).statusCode).toBe(404);
  });

  it('reads it back, audited', async () => {
    const res = await req('GET', `/api/clients/${client}/proposal`, h.scheduler!);
    expect((res.json() as ClientProposalResponse).proposal!.sessions).toHaveLength(4);
    expect(await lastAudit('proposal.viewed')).toEqual({ version: 1, sessions: 4 });
  });

  it('checks four weeks: a therapist leaving in week three isn’t recommended', async () => {
    await t.db.query(`UPDATE staff SET last_day = '2027-04-20' WHERE id = $1`, [id.Ann]);
    const res = await req('POST', `/api/proposals/${proposal.id}/recommend`, h.scheduler!);
    const p = (res.json() as ClientProposalResponse).proposal!;
    expect(p.sessions.filter((s) => s.serviceName === 'OT - Clinic').map((s) => [s.weekday, s.staffName])).toEqual([
      [1, 'Bob'],
      [3, 'Bob'],
    ]);
    expect(p.goals.find((g) => g.serviceName === 'OT - Clinic')).toMatchObject({ planned: 4, met: false, note: 'Placed 2 of 3: no therapist is free for the rest in the times they can come.' });
    await t.db.query(`UPDATE staff SET last_day = NULL WHERE id = $1`, [id.Ann]);
  });
});
