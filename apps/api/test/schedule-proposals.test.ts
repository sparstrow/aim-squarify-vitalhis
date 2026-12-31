import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClientProposalResponse, ProposalAccepted, ProposalList, ProposalProposeCheck, ProposalSpotCheck, ScheduleProposal, SlotFinderResult } from '@vitalhis/shared';
import { clinicToday } from '../src/lib/clinic-time.ts';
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
  await t.db.query(`INSERT INTO client_service_staff (client_id, service_id, staff_id) VALUES ($1, $2, $3)`, [client, svc['OT - Clinic'], id.Bob]);
});
afterAll(async () => t?.close());

describe('schedule proposals: recommend and adjust', () => {
  it('needs schedule.plan; starts with no proposal', async () => {
    expect((await req('GET', `/api/clients/${client}/proposal`, h.staff!)).statusCode).toBe(403);
    expect((await req('POST', `/api/clients/${client}/proposal`, h.staff!, {})).statusCode).toBe(403);
    const res = await req('GET', `/api/clients/${client}/proposal`, h.scheduler!);
    expect(res.json()).toEqual({ proposal: null, last: null });
  });

  it('starts a proposal (one open at a time)', async () => {
    const res = await req('POST', `/api/clients/${client}/proposal`, h.scheduler!, { weekOf: WEEK });
    expect(res.statusCode).toBe(201);
    proposal = (res.json() as ClientProposalResponse).proposal!;
    expect(proposal).toMatchObject({ status: 'drafting', version: { number: 1, status: 'drafting', weekOf: WEEK }, sessions: [], hasAvailability: false });
    expect(proposal.goals.map((g) => [g.name, g.planned, g.met])).toEqual([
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
    expect(proposal.goals.map((g) => [g.name, g.planned, g.met, g.note])).toEqual([
      ['OT - Clinic', 6, true, null],
      ['PT - Clinic', 0, false, 'No therapist who offers this service is free in the times they can come.'],
      ['Speech - Clinic', 1, true, null],
    ]);
    expect(await lastAudit('proposal.recommended')).toEqual({ version: 1, sessions: 4, goals: 3, goalsMet: 2, toSort: 0 });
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

  it('checks another day and time for a session without saving it', async () => {
    const s = proposal.sessions.find((x) => x.weekday === 1)!;
    const check = (body: object, who = h.scheduler!) => req('POST', `/api/proposals/${proposal.id}/sessions/${s.id}/check`, who, body);
    const at = async (weekday: number, start: string, end: string) => ((await check({ weekday, start, end })).json() as ProposalSpotCheck).session;
    // Free there, and inside the times they can come.
    const free = await at(1, '17:00', '19:00');
    expect(free).toMatchObject({ id: s.id, start: '17:00', end: '19:00', problems: [], weekly: 'free', outsideAvailability: false, clash: { client: false, staff: false } });
    expect(await lastAudit('proposal.spot_checked')).toEqual({ sessionId: s.id });
    // Tuesday: not the therapist's day, nor a time they can come. Wednesday at 3: on top of another session of this schedule.
    const tuesday = await at(2, '15:00', '17:00');
    expect(tuesday.outsideAvailability).toBe(true);
    expect(tuesday.problems.map((p) => p.kind)).toEqual(['outside_hours']);
    expect((await at(3, '15:00', '17:00')).clash).toEqual({ client: true, staff: true });
    // The same answer as saving it there gives, and nothing was saved by asking.
    const now = ((await req('GET', `/api/clients/${client}/proposal`, h.scheduler!)).json() as ClientProposalResponse).proposal!.sessions.find((x) => x.id === s.id)!;
    expect([now.weekday, now.start]).toEqual([1, '15:00']);
    expect((await check({ weekday: 1, start: '17:05', end: '19:00' })).statusCode).toBe(400);
    expect((await check({ weekday: 1, start: '17:00', end: '19:00' }, h.staff!)).statusCode).toBe(403);
    expect((await req('POST', `/api/proposals/${proposal.id}/sessions/${client}/check`, h.scheduler!, { weekday: 1, start: '17:00', end: '19:00' })).statusCode).toBe(404);
  });

  it('adds and removes sessions; flags a clash', async () => {
    let res = await req('POST', `/api/proposals/${proposal.id}/sessions`, h.scheduler!, { weekday: 1, start: '16:00', end: '17:00', serviceId: svc['Speech - Clinic'], staffId: null });
    expect(res.statusCode).toBe(201);
    let p = (res.json() as ClientProposalResponse).proposal!;
    const added = p.sessions.find((s) => s.weekday === 1 && s.start === '16:00')!;
    expect(added).toMatchObject({ staffId: null, setting: 'clinic', clash: { client: true, staff: false } });
    expect(p.goals.find((g) => g.name === 'Speech - Clinic')!.planned).toBe(2);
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
    expect(p.goals.find((g) => g.name === 'OT - Clinic')).toMatchObject({ planned: 4, met: false, note: 'Placed 2 of 3: no therapist is free for the rest in the times they can come.' });
    await t.db.query(`UPDATE staff SET last_day = NULL WHERE id = $1`, [id.Ann]);
  });
});

describe('schedule proposals: propose, reply, versions', () => {
  let other: string;
  const addDays = (iso: string, n: number) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  beforeAll(async () => {
    other = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p2', 'Other Client') RETURNING id`, [WS])).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [other, svc['OT - Clinic']]);
    await t.db.query(`INSERT INTO client_goals (client_id, service_id, unit, amount, session_minutes, starts_on) VALUES ($1, $2, 'sessions', 1, 60, '2027-01-01')`, [other, svc['OT - Clinic']]);
    const res = await req('GET', `/api/clients/${client}/proposal`, h.scheduler!);
    proposal = (res.json() as ClientProposalResponse).proposal!;
  });

  it('needs a therapist on every session to propose', async () => {
    const res = await req('POST', `/api/proposals/${proposal.id}/sessions`, h.scheduler!, { weekday: 5, start: '14:00', end: '15:00', serviceId: svc['OT - Clinic'] });
    const open = (res.json() as ClientProposalResponse).proposal!.sessions.find((s) => s.staffId === null)!;
    const bad = await req('POST', `/api/proposals/${proposal.id}/propose`, h.scheduler!);
    expect(bad.statusCode).toBe(409);
    expect(bad.json().error.code).toBe('missing_therapist');
    await req('DELETE', `/api/proposals/${proposal.id}/sessions/${open.id}`, h.scheduler!);
  });

  it('proposes: frozen, slots held for the hold days', async () => {
    expect((await req('POST', `/api/proposals/${proposal.id}/propose`, h.staff!)).statusCode).toBe(403);
    const res = await req('POST', `/api/proposals/${proposal.id}/propose`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    proposal = (res.json() as ClientProposalResponse).proposal!;
    expect(proposal).toMatchObject({ status: 'proposed', version: { number: 1, status: 'proposed' }, holdUntil: addDays(clinicToday('America/Toronto'), 14) });
    expect(await lastAudit('proposal.proposed')).toEqual({ version: 1, sessions: proposal.sessions.length, holdDays: 14 });
    const s = proposal.sessions[0]!;
    const frozen = await req('PUT', `/api/proposals/${proposal.id}/sessions/${s.id}`, h.scheduler!, { weekday: 4, start: s.start, end: s.end, serviceId: s.serviceId, staffId: s.staffId });
    expect(frozen.statusCode).toBe(409);
    expect((await req('POST', `/api/proposals/${proposal.id}/recommend`, h.scheduler!)).statusCode).toBe(409);
  });

  it('holds the slots for other clients: Slot Finder and booking warn', async () => {
    const mon = proposal.sessions.find((s) => s.weekday === 1 && s.serviceName === 'OT - Clinic')!;
    const find = async (clientId: string) =>
      (
        await req('POST', '/api/slot-finder', h.scheduler!, { date: WEEK, start: mon.start, end: mon.end, serviceId: svc['OT - Clinic'], clientId })
      ).json() as SlotFinderResult;
    const forOther = (await find(other)).candidates.find((c) => c.staffId === mon.staffId)!;
    expect(forOther.problems.map((p) => p.kind)).toEqual(['on_hold']);
    expect(forOther.group).toBe('almost');
    expect((await find(client)).candidates.find((c) => c.staffId === mon.staffId)!.group).toBe('fits');
    // Booking form: Monday at the same time (Toronto is UTC-4 in April).
    const hour = Number(mon.start.slice(0, 2)) + 4;
    const sessions = [{ start: `2027-04-12T${hour}:00:00Z`, end: `2027-04-12T${hour + 1}:00:00Z` }];
    const check = async (projectId: string) =>
      (await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId: mon.staffId, projectId, sessions })).json().results[0].onHold;
    expect(await check('p2')).toBe(true);
    expect(await check('p1')).toBe(false);
    // A group program account can take another client then, so nothing is held on it.
    await t.db.query(`UPDATE clinic_settings SET group_staff_ids = ARRAY[$1::uuid]`, [mon.staffId]);
    expect(await check('p2')).toBe(false);
    expect((await find(other)).candidates.find((c) => c.staffId === mon.staffId)!.problems).toEqual([]);
    await t.db.query(`UPDATE clinic_settings SET group_staff_ids = '{}'`);
  });

  it('asks before proposing a time that is on hold for another client', async () => {
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user') ON CONFLICT DO NOTHING`, [other, svc['OT - Clinic']]);
    const mon = proposal.sessions.find((s) => s.weekday === 1 && s.serviceName === 'OT - Clinic')!;
    const theirs = ((await req('POST', `/api/clients/${other}/proposal`, h.scheduler!, { weekOf: WEEK })).json() as ClientProposalResponse).proposal!;
    const url = `/api/proposals/${theirs.id}`;
    const put = { weekday: 1, start: mon.start, end: mon.end, serviceId: svc['OT - Clinic'], staffId: mon.staffId };
    const added = ((await req('POST', `${url}/sessions`, h.scheduler!, put)).json() as ClientProposalResponse).proposal!.sessions[0]!;
    expect((await req('POST', `${url}/propose-check`, h.staff!)).statusCode).toBe(403);
    const check = async () => ((await req('POST', `${url}/propose-check`, h.scheduler!)).json() as ProposalProposeCheck).held;
    expect(await check()).toEqual([{ sessionId: added.id, clientId: client, clientName: 'New Client', start: mon.start, end: mon.end, holdUntil: proposal.holdUntil }]);
    expect(await lastAudit('proposal.holds_checked')).toEqual({ version: 1, held: 1, clients: 1 });
    const refused = await req('POST', `${url}/propose`, h.scheduler!);
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, 'times_on_hold']);
    // Right after it: nothing in the way.
    const after = (n: string) => `${Number(n.slice(0, 2)) + 2}:00`;
    await req('PUT', `${url}/sessions/${added.id}`, h.scheduler!, { ...put, start: after(mon.start), end: after(mon.end) });
    expect(await check()).toEqual([]);
    await req('PUT', `${url}/sessions/${added.id}`, h.scheduler!, put);
    // A hold that ran out doesn't count; one that runs to today does.
    const until = (d: string) => t.db.query(`UPDATE schedule_proposals SET hold_until = $2 WHERE id = $1`, [proposal.id, d]);
    const today = clinicToday('America/Toronto');
    await until(addDays(today, -1));
    expect(await check()).toEqual([]);
    await until(today);
    expect(await check()).toHaveLength(1);
    await until(proposal.holdUntil!);
    // Seen, and proposed anyway.
    expect((await req('POST', `${url}/propose`, h.scheduler!, { anyway: true })).statusCode).toBe(200);
    expect(await lastAudit('proposal.proposed')).toEqual({ version: 1, sessions: 1, holdDays: 14, held: 1 });
    // Gone again, for the tests after this one.
    await t.db.query(`UPDATE schedule_proposals SET deleted_at = now(), status = 'withdrawn', hold_until = NULL WHERE id = $1`, [theirs.id]);
  });

  it('records changes requested: the note stays out of the audit log, the hold ends', async () => {
    const cant = proposal.sessions[0]!;
    expect((await req('POST', `/api/proposals/${proposal.id}/reply`, h.scheduler!, { reply: 'accepted' })).statusCode).toBe(400);
    const res = await req('POST', `/api/proposals/${proposal.id}/reply`, h.scheduler!, { reply: 'changes_requested', note: 'Mondays are hard', cantDo: [cant.id] });
    expect(res.statusCode).toBe(200);
    proposal = (res.json() as ClientProposalResponse).proposal!;
    expect(proposal).toMatchObject({ status: 'changes_requested', version: { status: 'changes_requested' }, holdUntil: null });
    expect(proposal.sessions.find((s) => s.id === cant.id)!.cantDo).toBe(true);
    const meta = await lastAudit('proposal.reply_recorded');
    expect(meta).toEqual({ version: 1, reply: 'changes_requested', sessionsMarked: 1, note: true });
    expect(JSON.stringify(meta)).not.toContain('Mondays');
    expect((await req('POST', `/api/proposals/${proposal.id}/reply`, h.scheduler!, { reply: 'declined' })).statusCode).toBe(409);
  });

  it('makes version 2 from version 1, keeping the history', async () => {
    const res = await req('POST', `/api/proposals/${proposal.id}/versions`, h.scheduler!);
    expect(res.statusCode).toBe(201);
    proposal = (res.json() as ClientProposalResponse).proposal!;
    expect(proposal).toMatchObject({ status: 'drafting', version: { number: 2, status: 'drafting' } });
    expect(proposal.history).toHaveLength(1);
    expect(proposal.history[0]).toMatchObject({ number: 1, status: 'changes_requested', replyNote: 'Mondays are hard' });
    expect(proposal.history[0]!.sessions.filter((s) => s.cantDo)).toHaveLength(1);
    const flagged = proposal.sessions.find((s) => s.cantDo)!;
    expect(flagged).toBeTruthy();
    expect(await lastAudit('proposal.version_created')).toEqual({ version: 2 });
    // Changing it clears the flag.
    const put = await req('PUT', `/api/proposals/${proposal.id}/sessions/${flagged.id}`, h.scheduler!, {
      weekday: 2,
      start: flagged.start,
      end: flagged.end,
      serviceId: flagged.serviceId,
      staffId: flagged.staffId,
    });
    expect((put.json() as ClientProposalResponse).proposal!.sessions.find((s) => s.id === flagged.id)!.cantDo).toBe(false);
  });

  it('lists proposals and clients waiting for a schedule', async () => {
    const res = await req('GET', '/api/schedule-proposals', h.scheduler!);
    expect(res.statusCode).toBe(200);
    const items = (res.json() as ProposalList).items;
    expect(items.map((i) => [i.clientName, i.status, i.version])).toEqual([
      ['New Client', 'drafting', 2],
      ['Other Client', 'needs_schedule', null],
    ]);
    expect(await lastAudit('proposal.list_viewed')).toEqual({ items: 2 });
    expect((await req('GET', '/api/schedule-proposals', h.staff!)).statusCode).toBe(403);
  });

  it('withdraws; a new proposal can then be started', async () => {
    const res = await req('POST', `/api/proposals/${proposal.id}/withdraw`, h.scheduler!);
    expect(res.json()).toEqual({ proposal: null });
    expect(await lastAudit('proposal.withdrawn')).toEqual({ version: 2 });
    const items = ((await req('GET', '/api/schedule-proposals', h.scheduler!)).json() as ProposalList).items;
    expect(items.find((i) => i.clientName === 'New Client')!.status).toBe('withdrawn');
    expect((await req('POST', `/api/clients/${client}/proposal`, h.scheduler!, {})).statusCode).toBe(201);
  });
});

describe('schedule proposals: delete', () => {
  const statusOf = async (name: string) => ((await req('GET', '/api/schedule-proposals', h.scheduler!)).json() as ProposalList).items.find((i) => i.clientName === name)?.status;
  const get = async (clientId: string) => (await req('GET', `/api/clients/${clientId}/proposal`, h.scheduler!)).json() as ClientProposalResponse;
  let id2: string;
  let c2: string;
  beforeAll(async () => {
    c2 = (await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE name = 'Other Client'`)).rows[0]!.id;
    id2 = ((await req('POST', `/api/clients/${c2}/proposal`, h.scheduler!, {})).json() as ClientProposalResponse).proposal!.id;
  });

  it('deletes one the family never got: the client needs a schedule again', async () => {
    expect((await get(c2)).proposal).toMatchObject({ id: id2, canDelete: true });
    expect(await statusOf('Other Client')).toBe('drafting');
    expect((await req('DELETE', `/api/proposals/${id2}`, h.staff!)).statusCode).toBe(403);
    const res = await req('DELETE', `/api/proposals/${id2}`, h.scheduler!);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ proposal: null, last: null });
    expect(await lastAudit('proposal.deleted')).toEqual({ version: 1, sessions: 0 });
    expect(await statusOf('Other Client')).toBe('needs_schedule');
    // Hidden, not erased.
    expect((await t.db.query(`SELECT 1 FROM schedule_proposals WHERE id = $1 AND deleted_at IS NOT NULL`, [id2])).rowCount).toBe(1);
    expect((await req('DELETE', `/api/proposals/${id2}`, h.scheduler!)).statusCode).toBe(404);
  });

  it('also one that was withdrawn without being offered', async () => {
    const again = ((await req('POST', `/api/clients/${c2}/proposal`, h.scheduler!, {})).json() as ClientProposalResponse).proposal!.id;
    await req('POST', `/api/proposals/${again}/withdraw`, h.scheduler!);
    expect((await get(c2)).last).toMatchObject({ id: again, status: 'withdrawn', canDelete: true });
    expect((await req('DELETE', `/api/proposals/${again}`, h.scheduler!)).statusCode).toBe(200);
    expect(await statusOf('Other Client')).toBe('needs_schedule');
  });

  it('never one that was marked as proposed, also when it’s withdrawn or being changed', async () => {
    const p = ((await req('POST', `/api/clients/${c2}/proposal`, h.scheduler!, { weekOf: WEEK })).json() as ClientProposalResponse).proposal!;
    await req('POST', `/api/proposals/${p.id}/sessions`, h.scheduler!, { weekday: 1, start: '10:00', end: '11:00', serviceId: svc['OT - Clinic'], staffId: id.Ann });
    const refused = async () => {
      const res = await req('DELETE', `/api/proposals/${p.id}`, h.scheduler!);
      expect([res.statusCode, res.json().error.code]).toEqual([409, 'already_proposed']);
    };
    expect(((await req('POST', `/api/proposals/${p.id}/propose`, h.scheduler!)).json() as ClientProposalResponse).proposal!.canDelete).toBe(false);
    await refused();
    await req('POST', `/api/proposals/${p.id}/reply`, h.scheduler!, { reply: 'changes_requested' });
    // Version 2 is a draft, but the family got version 1.
    expect(((await req('POST', `/api/proposals/${p.id}/versions`, h.scheduler!)).json() as ClientProposalResponse).proposal!).toMatchObject({ status: 'drafting', canDelete: false });
    await refused();
    await req('POST', `/api/proposals/${p.id}/withdraw`, h.scheduler!);
    await refused();
    expect((await get(c2)).last).toMatchObject({ status: 'withdrawn', canDelete: false });
    expect(await statusOf('Other Client')).toBe('withdrawn');
  });
});

describe('schedule proposals: accept', () => {
  beforeAll(async () => {
    // A fresh one planned in April, when the goals are in effect.
    const open = ((await req('GET', `/api/clients/${client}/proposal`, h.scheduler!)).json() as ClientProposalResponse).proposal!;
    await req('POST', `/api/proposals/${open.id}/withdraw`, h.scheduler!);
    proposal = ((await req('POST', `/api/clients/${client}/proposal`, h.scheduler!, { weekOf: WEEK })).json() as ClientProposalResponse).proposal!;
    proposal = ((await req('POST', `/api/proposals/${proposal.id}/recommend`, h.scheduler!)).json() as ClientProposalResponse).proposal!;
  });

  it('only a proposed schedule can be accepted', async () => {
    const res = await req('POST', `/api/proposals/${proposal.id}/accept`, h.scheduler!, { startDate: WEEK });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('not_proposed');
    proposal = ((await req('POST', `/api/proposals/${proposal.id}/propose`, h.scheduler!)).json() as ClientProposalResponse).proposal!;
    expect(proposal.status).toBe('proposed');
  });

  it('keeps how often a session comes, and counts it for the goal', async () => {
    const s = proposal.sessions[proposal.sessions.length - 1]!;
    // Changing a proposed one starts from a new version, so look at the saved row.
    await t.db.query(`UPDATE schedule_proposal_sessions SET every_weeks = 2 WHERE id = $1`, [s.id]);
    const view = ((await req('GET', `/api/clients/${client}/proposal`, h.scheduler!)).json() as ClientProposalResponse).proposal!;
    expect(view.sessions.find((x) => x.id === s.id)!.everyWeeks).toBe(2);
    const goal = (p: typeof proposal) => p.goals.find((g) => g.services.some((x) => x.id === s.serviceId))!;
    const share = goal(view).unit === 'hours' ? (Number(s.end.slice(0, 2)) - Number(s.start.slice(0, 2))) / 2 : 0.5;
    expect(goal(proposal).planned - goal(view).planned).toBeCloseTo(share);
  });

  it('takes the location from the client’s service, and says when it has none', async () => {
    const place = async (name: string) => (await t.db.query<{ id: string }>(`INSERT INTO locations (name, clockify_value) VALUES ($1, $1) RETURNING id`, [name])).rows[0]!.id;
    const west = await place('West Clinic');
    const read = async () => ((await req('GET', `/api/clients/${client}/proposal`, h.scheduler!)).json() as ClientProposalResponse).proposal!;
    const answers = async () => (await read()).sessions.map((s) => [s.serviceName, s.location, s.needsLocation]);
    const ot = ['OT - Clinic', 'West Clinic', false];
    expect((await answers()).every(([, location, needs]) => location === null && needs)).toBe(true);
    const put = (serviceId: string, locationId: string | null) => req('PUT', `/api/clients/${client}/service-locations`, h.scheduler!, { locations: [{ serviceId, locationId }] });
    expect((await put(svc['OT - Clinic']!, west)).statusCode).toBe(200);
    expect(await answers()).toEqual([ot, ot, ['Speech - Clinic', null, true], ot]);
    // No fixed location is an answer too.
    await put(svc['Speech - Clinic']!, null);
    expect(await answers()).toEqual([ot, ot, ['Speech - Clinic', null, false], ot]);
    // The therapist is checked against it.
    const { rows } = await t.db.query<{ id: string }>(`UPDATE staff_availability SET location = 'East Clinic' WHERE staff_id = $1 AND weekday = 1 RETURNING id`, [id.Ann]);
    const monday = (await read()).sessions.find((s) => s.weekday === 1)!;
    expect(monday.problems.map((p) => p.kind)).toContain('wrong_location');
    await t.db.query(`UPDATE staff_availability SET location = NULL WHERE id = $1`, [rows[0]!.id]);
  });

  it('checks again from the start date without saving', async () => {
    expect((await req('POST', `/api/proposals/${proposal.id}/accept-check`, h.staff!, { startDate: WEEK })).statusCode).toBe(403);
    expect((await req('POST', `/api/proposals/${proposal.id}/accept-check`, h.scheduler!, { startDate: '2020-01-06' })).statusCode).toBe(400);
    const res = await req('POST', `/api/proposals/${proposal.id}/accept-check`, h.scheduler!, { startDate: '2027-04-21' });
    const view = (res.json() as ClientProposalResponse).proposal!;
    expect(view.version.weekOf).toBe('2027-04-19');
    expect(view.sessions).toHaveLength(proposal.sessions.length);
    expect(view.status).toBe('proposed');
  });

  it('accepts: standing sessions from the start date, holds ended, Accepted', async () => {
    // The gender rule came in the way since it was proposed: refused, nothing made.
    await t.db.query(`UPDATE staff SET gender = 'male' WHERE id = $1`, [proposal.sessions[0]!.staffId]);
    await t.db.query(`UPDATE clients SET gender = 'female' WHERE id = $1`, [client]);
    const refused = await req('POST', `/api/proposals/${proposal.id}/accept`, h.scheduler!, { startDate: WEEK });
    expect([refused.statusCode, refused.json().error.code]).toEqual([409, 'gender_rule']);
    await t.db.query(`UPDATE staff SET gender = NULL`);
    await t.db.query(`UPDATE clients SET gender = NULL`);
    const res = await req('POST', `/api/proposals/${proposal.id}/accept`, h.scheduler!, { startDate: WEEK });
    expect(res.statusCode).toBe(200);
    const n = proposal.sessions.length;
    expect(res.json() as ProposalAccepted).toEqual({ standingSessions: n, startDate: WEEK });
    const at = await t.db.query(`SELECT DISTINCT s.name, ss.location FROM standing_sessions ss JOIN services s ON s.id = ss.service_id WHERE ss.client_id = $1 AND ss.deleted_at IS NULL ORDER BY s.name`, [client]);
    expect(at.rows).toEqual([{ name: 'OT - Clinic', location: 'West Clinic' }, { name: 'Speech - Clinic', location: null }]);
    const { rows } = await t.db.query<{ staff_id: string; weekday: number; start: string; minutes: number; starts_on: string; every_weeks: number; anchor: string | null }>(
      `SELECT staff_id, every_weeks, to_char(anchor_week, 'YYYY-MM-DD') AS anchor, weekday, left(start_time::text, 5) AS start, minutes, to_char(starts_on, 'YYYY-MM-DD') AS starts_on
         FROM standing_sessions WHERE client_id = $1 AND deleted_at IS NULL ORDER BY weekday, start_time`,
      [client],
    );
    expect(rows).toHaveLength(n);
    expect(rows.every((r) => r.starts_on === WEEK)).toBe(true);
    // The one that is every 2 weeks is on from its first week; the rest are every week.
    expect(rows.map((r) => [r.every_weeks, r.anchor])).toEqual([...rows.slice(1).map(() => [1, null]), [2, WEEK]]);
    const ot = rows.find((r) => r.weekday === 1 && r.staff_id === id.Ann)!;
    expect(ot).toMatchObject({ start: '15:00', minutes: 120 });
    expect(await lastAudit('proposal.accepted')).toEqual({ version: 1, standingSessions: n, startDate: WEEK });
    const { rows: p } = await t.db.query(`SELECT status, hold_until FROM schedule_proposals WHERE id = $1`, [proposal.id]);
    expect(p[0]).toEqual({ status: 'accepted', hold_until: null });
    const back = (await req('GET', `/api/clients/${client}/proposal`, h.scheduler!)).json() as ClientProposalResponse;
    expect(back).toMatchObject({ proposal: null, last: { status: 'accepted', version: 1, startDate: WEEK } });
    const items = ((await req('GET', '/api/schedule-proposals', h.scheduler!)).json() as ProposalList).items;
    expect(items.find((i) => i.clientName === 'New Client')!.status).toBe('accepted');
    expect((await req('POST', `/api/proposals/${proposal.id}/accept`, h.scheduler!, { startDate: WEEK })).statusCode).toBe(404);
  });
});

