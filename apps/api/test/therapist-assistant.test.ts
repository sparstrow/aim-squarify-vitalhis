import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AgreedSchedule,
  AppointmentDetail,
  AppointmentsResponse,
  AssistantOptions,
  ClientProposalResponse,
  DraftWeek,
  SlotFinderResult,
} from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-assistant';
const OTHER_WS = 'ws-assistant-other';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

// 2027-03-01 is a Monday; clinic time is America/Toronto (UTC-5 in March before DST on Mar 14).
const W = '2027-03-01';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let staffUserId: string;
let client: string;
let speech: string;
let ot: string;
let notTaken: string;
let assistSvc: string;
let therapist: string;
let assistantA: string; // provides via staff_services
let assistantB: string; // provides via recent session (last 180d)
let oldAssistant: string; // session > 180d ago
let inactiveStaff: string;
let otherWsStaff: string;
let excludedAssistant: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

let entrySeq = 0;
async function addEntry(opts: {
  userId: string;
  userName: string;
  projectId: string;
  projectName: string;
  taskName: string;
  start: string;
  end: string;
  deleted?: boolean;
}) {
  entrySeq++;
  const cid = `e-assist-${entrySeq}`;
  const start = new Date(opts.start);
  const end = new Date(opts.end);
  const dur = Math.round((end.getTime() - start.getTime()) / 1000);
  const { rows } = await t.db.query<{ id: string }>(
    `INSERT INTO clockify_time_entries (
       workspace_id, clockify_id, clockify_user_id, user_name, clockify_project_id, project_name,
       task_name, start_at, end_at, duration_seconds, billable, deleted_in_source_at, raw, source_hash
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11, '{}'::jsonb, 'test')
     RETURNING id`,
    [WS, cid, opts.userId, opts.userName, opts.projectId, opts.projectName, opts.taskName, start, end, dur, opts.deleted ? new Date() : null],
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [ADMIN, SCHEDULER, STAFF]) {
    const id = await createUser(t.db, u, { userId: null, via: 'cli' });
    if (u.role === 'staff') staffUserId = id;
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic'), ($2, 'Other')`, [WS, OTHER_WS]);

  const mkService = async (name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  speech = await mkService('Speech Therapy - Clinic');
  ot = await mkService('OT - Clinic');
  notTaken = await mkService('ABA Direct - Clinic');
  assistSvc = await mkService('Therapy Assistance');

  client = (
    await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One') RETURNING id`, [WS])
  ).rows[0]!.id;
  for (const s of [speech, ot, assistSvc]) {
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, s]);
  }
  await t.db.query(
    `INSERT INTO client_rates (client_id, service_id, rate_cents, currency) VALUES ($1, $2, 16000, 'CAD'), ($1, $3, 15000, 'CAD'), ($1, $4, 4500, 'CAD')`,
    [client, speech, ot, assistSvc],
  );

  const mkStaff = async (ws: string, u: string, name: string, active = true, userId: string | null = null) =>
    (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active, user_id) VALUES ($1, $2, $3, now(), $4, $5) RETURNING id`,
        [ws, u, name, active, userId],
      )
    ).rows[0]!.id;

  therapist = await mkStaff(WS, 'u-therapist', 'Jordan', true, staffUserId);
  assistantA = await mkStaff(WS, 'u-assist-a', 'Alex');
  assistantB = await mkStaff(WS, 'u-assist-b', 'Zoe');
  oldAssistant = await mkStaff(WS, 'u-assist-old', 'Oldie');
  inactiveStaff = await mkStaff(WS, 'u-inactive', 'Inactive', false);
  otherWsStaff = await mkStaff(OTHER_WS, 'u-other', 'Other');
  excludedAssistant = await mkStaff(WS, 'u-excluded', 'Excluded');

  // Alex and Excluded provide Therapy Assistance via staff_services; Inactive also has it but is inactive.
  for (const st of [assistantA, excludedAssistant, inactiveStaff]) {
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source) VALUES ($1, $2, 'user')`, [st, assistSvc]);
  }
  // Zoe logged Therapy Assistance 10 days ago (inside 180d); Oldie logged it 200 days ago (outside 180d).
  const tenDaysAgoStart = new Date(Date.now() - 10 * 86_400_000);
  const tenDaysAgoEnd = new Date(tenDaysAgoStart.getTime() + 3600_000);
  await addEntry({
    userId: 'u-assist-b',
    userName: 'Zoe',
    projectId: 'p-other',
    projectName: 'Other Client',
    taskName: 'Therapy Assistance',
    start: tenDaysAgoStart.toISOString(),
    end: tenDaysAgoEnd.toISOString(),
  });
  const oldStart = new Date(Date.now() - 200 * 86_400_000);
  const oldEnd = new Date(oldStart.getTime() + 3600_000);
  await addEntry({
    userId: 'u-assist-old',
    userName: 'Oldie',
    projectId: 'p-other',
    projectName: 'Other Client',
    taskName: 'Therapy Assistance',
    start: oldStart.toISOString(),
    end: oldEnd.toISOString(),
  });
  await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'other')`, [excludedAssistant, client]);
});

afterAll(async () => t?.close());

describe('clinic settings assistantCoverage', () => {
  it('loads and saves assistantCoverage', async () => {
    const get = await req('GET', '/api/settings', h.scheduler!);
    expect(get.statusCode).toBe(200);
    expect(get.json().assistantCoverage).toBe('whole');

    const ok = await req('PUT', '/api/settings', h.admin!, { assistantCoverage: 'whole' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().assistantCoverage).toBe('whole');

    const bad = await req('PUT', '/api/settings', h.admin!, { assistantCoverage: 'half' });
    expect(bad.statusCode).toBe(400);
  });
});

describe('assistant services and preferred assistants', () => {
  it('enforces permissions and validation on PUT /api/clients/:id/assistant-services', async () => {
    expect((await req('PUT', `/api/clients/${client}/assistant-services`, h.staff!, { serviceIds: [speech] })).statusCode).toBe(403);
    // Duplicate service id
    expect((await req('PUT', `/api/clients/${client}/assistant-services`, h.scheduler!, { serviceIds: [speech, speech] })).statusCode).toBe(400);
    // Service client doesn't take
    expect((await req('PUT', `/api/clients/${client}/assistant-services`, h.scheduler!, { serviceIds: [notTaken] })).statusCode).toBe(400);
    // Never the assistant service itself
    expect((await req('PUT', `/api/clients/${client}/assistant-services`, h.scheduler!, { serviceIds: [assistSvc] })).statusCode).toBe(400);
    // Unknown client
    expect((await req('PUT', '/api/clients/00000000-0000-4000-8000-000000000000/assistant-services', h.scheduler!, { serviceIds: [] })).statusCode).toBe(404);
  });

  it('flags services, preserves existing rows, soft-deletes unticked, and lists providers', async () => {
    let res = await req('PUT', `/api/clients/${client}/assistant-services`, h.scheduler!, { serviceIds: [speech, ot] });
    expect(res.statusCode).toBe(200);
    let sched = res.json() as AgreedSchedule;
    expect(sched.assistant.serviceIds).toEqual([ot, speech]);
    // Providers: Alex (staff_services), Excluded (staff_services; active in workspace), Zoe (recent session); NOT Oldie, Inactive, Jordan
    expect(new Set(sched.assistant.providerStaffIds)).toEqual(new Set([assistantA, assistantB, excludedAssistant]));
    expect((await lastAudit('client.assistant_services_updated')).metadata).toEqual({
      serviceIds: [speech, ot],
      added: 2,
      removed: 0,
    });

    // Record original speech row id and created_at, then untick OT while keeping Speech.
    const before = (
      await t.db.query<{ id: string; created_at: Date }>(`SELECT id, created_at FROM client_assistant_services WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL`, [
        client,
        speech,
      ])
    ).rows[0]!;

    res = await req('PUT', `/api/clients/${client}/assistant-services`, h.scheduler!, { serviceIds: [speech] });
    expect(res.statusCode).toBe(200);
    sched = res.json() as AgreedSchedule;
    expect(sched.assistant.serviceIds).toEqual([speech]);

    // Speech row was kept intact (same id & created_at); OT row was soft-deleted.
    const afterSpeech = (
      await t.db.query<{ id: string; created_at: Date }>(`SELECT id, created_at FROM client_assistant_services WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL`, [
        client,
        speech,
      ])
    ).rows[0]!;
    expect(afterSpeech.id).toBe(before.id);
    expect(afterSpeech.created_at.toISOString()).toBe(before.created_at.toISOString());

    const otDeleted = await t.db.query(`SELECT deleted_at FROM client_assistant_services WHERE client_id = $1 AND service_id = $2`, [client, ot]);
    expect(otDeleted.rows).toHaveLength(1);
    expect(otDeleted.rows[0]!.deleted_at).not.toBeNull();
  });

  it('adds and removes preferred assistants with the same rules as preferred therapists', async () => {
    expect((await req('POST', `/api/clients/${client}/preferred-assistants`, h.staff!, { staffId: assistantB })).statusCode).toBe(403);
    expect((await req('POST', `/api/clients/${client}/preferred-assistants`, h.scheduler!, { staffId: inactiveStaff })).statusCode).toBe(404);
    expect((await req('POST', `/api/clients/${client}/preferred-assistants`, h.scheduler!, { staffId: otherWsStaff })).statusCode).toBe(404);

    const excl = await req('POST', `/api/clients/${client}/preferred-assistants`, h.scheduler!, { staffId: excludedAssistant });
    expect(excl.statusCode).toBe(409);
    expect(excl.json().error.code).toBe('client_excluded');

    const added = await req('POST', `/api/clients/${client}/preferred-assistants`, h.scheduler!, { staffId: assistantB, note: 'Great rapport' });
    expect(added.statusCode).toBe(201);
    expect((added.json() as AgreedSchedule).assistant.preferred).toEqual([{ staffId: assistantB, note: 'Great rapport' }]);
    const auditAdd = await lastAudit('client.preferred_assistant_added');
    expect(auditAdd.metadata).toEqual({ staffId: assistantB, note: true });

    // Cannot add twice
    expect((await req('POST', `/api/clients/${client}/preferred-assistants`, h.scheduler!, { staffId: assistantB })).statusCode).toBe(409);

    // Delete & soft-delete check
    const del = await req('DELETE', `/api/clients/${client}/preferred-assistants/${assistantB}`, h.scheduler!);
    expect(del.statusCode).toBe(200);
    expect((del.json() as AgreedSchedule).assistant.preferred).toEqual([]);
    expect((await lastAudit('client.preferred_assistant_removed')).metadata).toEqual({ staffId: assistantB });
    expect((await req('DELETE', `/api/clients/${client}/preferred-assistants/${assistantB}`, h.scheduler!)).statusCode).toBe(404);

    // Re-add Zoe as preferred for downstream tests.
    expect((await req('POST', `/api/clients/${client}/preferred-assistants`, h.scheduler!, { staffId: assistantB, note: null })).statusCode).toBe(201);
  });
});

describe('standing sessions, drafts, slot finder and schedule proposals', () => {
  it('raises needs_assistant on uncovered active standing sessions, never on ended ones, and does not raise client_clash with a covering assistant', async () => {
    // Ended standing session (in the past): no next date -> must NOT get needs_assistant.
    const endedRes = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: speech,
      staffId: therapist,
      weekday: 2,
      start: '09:00',
      minutes: 60,
      location: null,
      room: null,
      startsOn: '2024-01-01',
      endsOn: '2024-02-01',
    });
    expect(endedRes.statusCode).toBe(201);
    const endedRow = (endedRes.json() as AgreedSchedule).standing.find((s) => s.weekday === 2)!;
    expect(endedRow.checkedOn).toBeNull();
    expect(endedRow.warnings.some((w) => w.kind === 'needs_assistant')).toBe(false);

    // Active standing Speech session on Monday 10:00-11:00 -> uncovered -> needs_assistant.
    let res = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: speech,
      staffId: therapist,
      weekday: 1,
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
      startsOn: W,
      endsOn: null,
    });
    expect(res.statusCode).toBe(201);
    let monSpeech = (res.json() as AgreedSchedule).standing.find((s) => s.weekday === 1 && s.serviceId === speech)!;
    expect(monSpeech.warnings).toContainEqual({ kind: 'needs_assistant' });

    // Partial coverage (10:15-11:00) -> still needs_assistant, and NOT client_clash.
    res = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: assistSvc,
      staffId: assistantA,
      weekday: 1,
      start: '10:15',
      minutes: 45,
      location: null,
      room: null,
      startsOn: W,
      endsOn: null,
    });
    expect(res.statusCode).toBe(201);
    let sched = res.json() as AgreedSchedule;
    monSpeech = sched.standing.find((s) => s.weekday === 1 && s.serviceId === speech)!;
    const partialAssist = sched.standing.find((s) => s.weekday === 1 && s.serviceId === assistSvc)!;
    expect(monSpeech.warnings).toContainEqual({ kind: 'needs_assistant' });
    expect(monSpeech.warnings.some((w) => w.kind === 'client_clash')).toBe(false);
    expect(partialAssist.warnings.some((w) => w.kind === 'client_clash')).toBe(false);

    // Update assistant session to cover the full 10:00-11:00 -> clears needs_assistant and still no client_clash.
    res = await req('PUT', `/api/clients/${client}/standing-sessions/${partialAssist.id}`, h.scheduler!, {
      serviceId: assistSvc,
      staffId: assistantA,
      weekday: 1,
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
      startsOn: W,
      endsOn: null,
    });
    expect(res.statusCode).toBe(200);
    sched = res.json() as AgreedSchedule;
    monSpeech = sched.standing.find((s) => s.weekday === 1 && s.serviceId === speech)!;
    const fullAssist = sched.standing.find((s) => s.weekday === 1 && s.serviceId === assistSvc)!;
    expect(monSpeech.warnings.some((w) => w.kind === 'needs_assistant')).toBe(false);
    expect(monSpeech.warnings.some((w) => w.kind === 'client_clash')).toBe(false);
    expect(fullAssist.warnings.some((w) => w.kind === 'client_clash')).toBe(false);

    // Two therapist sessions (Speech + OT) at the same time STILL raise client_clash.
    res = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: ot,
      staffId: assistantB,
      weekday: 1,
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
      startsOn: W,
      endsOn: null,
    });
    expect(res.statusCode).toBe(201);
    sched = res.json() as AgreedSchedule;
    const monOt = sched.standing.find((s) => s.weekday === 1 && s.serviceId === ot)!;
    monSpeech = sched.standing.find((s) => s.weekday === 1 && s.serviceId === speech)!;
    expect(monSpeech.warnings).toContainEqual({ kind: 'client_clash', count: 1 });
    expect(monOt.warnings).toContainEqual({ kind: 'client_clash', count: 1 });
    // Assistant session still has no client_clash with either therapist session.
    expect(sched.standing.find((s) => s.id === fullAssist.id)!.warnings.some((w) => w.kind === 'client_clash')).toBe(false);

    // Remove the clashing OT standing session before drafting the week.
    expect((await req('DELETE', `/api/clients/${client}/standing-sessions/${monOt.id}`, h.scheduler!)).statusCode).toBe(200);
  });

  it('does not raise client_booked in draft checks for therapist + assistant (draft or Clockify), and does not add needs_assistant', async () => {
    const weekRes = await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'standing' });
    expect(weekRes.statusCode).toBe(201);
    const week = weekRes.json() as DraftWeek;
    const speechDraft = week.sessions.find((s) => s.serviceId === speech)!;
    const assistDraft = week.sessions.find((s) => s.serviceId === assistSvc)!;
    expect(speechDraft.warnings.some((w) => w.kind === 'client_booked')).toBe(false);
    expect(assistDraft.warnings.some((w) => w.kind === 'client_booked')).toBe(false);
    expect((speechDraft.warnings as { kind: string }[]).some((w) => w.kind === 'needs_assistant')).toBe(false);

    // Add a second therapist draft (OT) at the same time -> raises client_booked on Speech & OT, not on Assistant.
    const clashRes = await req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, {
      clientId: client,
      serviceId: ot,
      staffId: assistantB,
      date: W,
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
    });
    expect(clashRes.statusCode).toBe(201);
    const week2 = clashRes.json() as DraftWeek;
    expect(week2.sessions.find((s) => s.serviceId === speech)!.warnings).toContainEqual({ kind: 'client_booked', drafts: 1, clockify: 0 });
    expect(week2.sessions.find((s) => s.serviceId === ot)!.warnings).toContainEqual({ kind: 'client_booked', drafts: 1, clockify: 0 });
    expect(week2.sessions.find((s) => s.serviceId === assistSvc)!.warnings.some((w) => w.kind === 'client_booked')).toBe(false);

    // Draft therapist session + Clockify assistant session on Wed 10:00-11:00 -> NO client_booked.
    await addEntry({
      userId: 'u-assist-a',
      userName: 'Alex',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Therapy Assistance',
      start: '2027-03-03T15:00:00Z', // Wed 10:00 Toronto
      end: '2027-03-03T16:00:00Z',
    });
    const wedRes = await req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, {
      clientId: client,
      serviceId: speech,
      staffId: therapist,
      date: '2027-03-03',
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
    });
    expect(wedRes.statusCode).toBe(201);
    const wedSpeech = (wedRes.json() as DraftWeek).sessions.find((s) => s.date === '2027-03-03' && s.serviceId === speech)!;
    expect(wedSpeech.warnings.some((w) => w.kind === 'client_booked')).toBe(false);
  });

  it('does not treat therapist/assistant overlap as a client clash in slot finder or schedule proposals', async () => {
    // On 2027-03-03 10:00-11:00 Toronto, client p1 has a Therapy Assistance entry (Alex).
    // Slot finder for Speech -> client.booked is empty (not a clash); for Therapy Assistance -> booked!
    const sfSpeech = await req('POST', '/api/slot-finder', h.scheduler!, {
      date: '2027-03-03',
      weeks: 1,
      start: '10:00',
      end: '11:00',
      serviceId: speech,
      location: null,
      clientId: client,
    });
    expect(sfSpeech.statusCode).toBe(200);
    expect((sfSpeech.json() as SlotFinderResult).client!.booked).toEqual([]);

    const sfAssist = await req('POST', '/api/slot-finder', h.scheduler!, {
      date: '2027-03-03',
      weeks: 1,
      start: '10:00',
      end: '11:00',
      serviceId: assistSvc,
      location: null,
      clientId: client,
    });
    expect(sfAssist.statusCode).toBe(200);
    expect((sfAssist.json() as SlotFinderResult).client!.booked).toEqual(['2027-03-03']);

    // Schedule proposal: therapist session + assistant session at same time -> clash.client is false!
    const propRes = await req('POST', `/api/clients/${client}/proposal`, h.scheduler!, { weekOf: W });
    expect(propRes.statusCode).toBe(201);
    const propId = (propRes.json() as ClientProposalResponse).proposal!.id;
    await req('POST', `/api/proposals/${propId}/sessions`, h.scheduler!, {
      weekday: 4,
      start: '10:00',
      end: '11:00',
      serviceId: speech,
      staffId: therapist,
      location: null,
    });
    const withAssist = await req('POST', `/api/proposals/${propId}/sessions`, h.scheduler!, {
      weekday: 4,
      start: '10:00',
      end: '11:00',
      serviceId: assistSvc,
      staffId: assistantA,
      location: null,
    });
    expect(withAssist.statusCode).toBe(201);
    const propSessions = (withAssist.json() as ClientProposalResponse).proposal!.sessions;
    expect(propSessions.every((s) => s.clash.client === false)).toBe(true);
  });
});

describe('GET /api/appointments/assistant-options', () => {
  it('checks permissions, handles unknown clients, sorts preferred first, hides excluded, and gates rates on billing.read', async () => {
    expect((await req('GET', `/api/appointments/assistant-options?workspaceId=${WS}&clientId=p1`, h.staff!)).statusCode).toBe(403);
    expect((await req('GET', `/api/appointments/assistant-options?workspaceId=nope&clientId=p1`, h.scheduler!)).statusCode).toBe(404);

    // Unknown client -> empty serviceNames, empty rates, audited with null entityId
    const unk = await req('GET', `/api/appointments/assistant-options?workspaceId=${WS}&clientId=unknown-proj`, h.admin!);
    expect(unk.statusCode).toBe(200);
    const unkBody = unk.json() as AssistantOptions;
    expect(unkBody.serviceNames).toEqual([]);
    expect(unkBody.rates).toEqual({});
    expect(unkBody.coverage).toBe('whole');
    expect((await lastAudit('client.assistant_viewed')).entity_id).toBeNull();

    // Known client with scheduler (no billing.read) -> rates empty, Zoe (preferred) before Alex, Excluded omitted
    const schedRes = await req('GET', `/api/appointments/assistant-options?workspaceId=${WS}&clientId=p1`, h.scheduler!);
    expect(schedRes.statusCode).toBe(200);
    const schedBody = schedRes.json() as AssistantOptions;
    expect(schedBody.serviceNames).toEqual(['Speech Therapy - Clinic']);
    expect(schedBody.assistants).toEqual([
      { staffId: assistantB, name: 'Zoe', preferred: true },
      { staffId: assistantA, name: 'Alex', preferred: false },
    ]);
    expect(schedBody.rates).toEqual({});
    expect(schedBody.coverage).toBe('whole');
    const audit = await lastAudit('client.assistant_viewed');
    expect(audit.entity_id).toBe(client);
    expect(audit.metadata).toEqual({ flagged: 1, assistants: 2, rates: 0 });

    // Same client with admin (has billing.read) -> rates populated for flagged services + Therapy Assistance (not unflagged OT)
    const adminRes = await req('GET', `/api/appointments/assistant-options?workspaceId=${WS}&clientId=p1`, h.admin!);
    expect(adminRes.statusCode).toBe(200);
    const adminBody = adminRes.json() as AssistantOptions;
    expect(adminBody.rates).toEqual({
      'Speech Therapy - Clinic': 16000,
      'Therapy Assistance': 4500,
    });
    expect((await lastAudit('client.assistant_viewed')).metadata).toEqual({ flagged: 1, assistants: 2, rates: 2 });
  });
});

describe('assistantMissing on appointments query and detail', () => {
  let beforeFlagId: string;
  let sameDayUncoveredId: string;
  let coveredId: string;
  let assistCoverId: string;
  let partialUncoveredId: string;
  let sameStaffUncoveredId: string;
  let unflaggedOtId: string;
  let deletedAssistTargetId: string;

  beforeAll(async () => {
    // Pin the speech flag's created_at to 2027-03-10 15:00 America/Toronto (2027-03-10T20:00:00Z).
    await t.db.query(
      `UPDATE client_assistant_services SET created_at = '2027-03-10T20:00:00Z' WHERE client_id = $1 AND service_id = $2 AND deleted_at IS NULL`,
      [client, speech],
    );

    // 1. Starts 2027-03-09 23:00 Toronto = 2027-03-10T04:00:00Z (UTC date is Mar 10, clinic-local date is Mar 9 -> BEFORE flag date!).
    beforeFlagId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Speech Therapy - Clinic',
      start: '2027-03-10T04:00:00Z',
      end: '2027-03-10T05:00:00Z',
    });

    // 2. Starts 2027-03-10 09:00 Toronto = 2027-03-10T14:00:00Z (same clinic-local date as flag, earlier hour -> ON flag date, uncovered -> missing!).
    sameDayUncoveredId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Speech Therapy - Clinic',
      start: '2027-03-10T14:00:00Z',
      end: '2027-03-10T15:00:00Z',
    });

    // 3. Covered by another staff member's Therapy Assistance starting earlier and ending later.
    coveredId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Speech Therapy - Clinic',
      start: '2027-03-11T15:00:00Z',
      end: '2027-03-11T16:00:00Z',
    });
    assistCoverId = await addEntry({
      userId: 'u-assist-a',
      userName: 'Alex',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Therapy Assistance',
      start: '2027-03-11T14:45:00Z',
      end: '2027-03-11T16:15:00Z',
    });

    // 4. Partially covered (assistant starts 5 min late) -> still missing!
    partialUncoveredId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Speech Therapy - Clinic',
      start: '2027-03-12T15:00:00Z',
      end: '2027-03-12T16:00:00Z',
    });
    await addEntry({
      userId: 'u-assist-a',
      userName: 'Alex',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Therapy Assistance',
      start: '2027-03-12T15:05:00Z',
      end: '2027-03-12T16:00:00Z',
    });

    // 5. Same staff member logged Therapy Assistance -> does NOT count as another staff member -> missing!
    sameStaffUncoveredId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Speech Therapy - Clinic',
      start: '2027-03-13T15:00:00Z',
      end: '2027-03-13T16:00:00Z',
    });
    await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Therapy Assistance',
      start: '2027-03-13T15:00:00Z',
      end: '2027-03-13T16:00:00Z',
    });

    // 6. Unflagged service (OT) on same day -> NOT missing.
    unflaggedOtId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'OT - Clinic',
      start: '2027-03-10T16:00:00Z',
      end: '2027-03-10T17:00:00Z',
    });

    // 7. Assistant session was deleted in Clockify -> does NOT cover -> missing!
    deletedAssistTargetId = await addEntry({
      userId: 'u-therapist',
      userName: 'Jordan',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Speech Therapy - Clinic',
      start: '2027-03-14T15:00:00Z',
      end: '2027-03-14T16:00:00Z',
    });
    await addEntry({
      userId: 'u-assist-a',
      userName: 'Alex',
      projectId: 'p1',
      projectName: 'Client One',
      taskName: 'Therapy Assistance',
      start: '2027-03-14T15:00:00Z',
      end: '2027-03-14T16:00:00Z',
      deleted: true,
    });
  });

  it('sets assistantMissing accurately in POST /api/appointments/query', async () => {
    const res = await req('POST', '/api/appointments/query', h.scheduler!, {
      from: '2027-03-10T00:00:00Z',
      to: '2027-03-15T00:00:00Z',
    });
    expect(res.statusCode).toBe(200);
    const byId = new Map((res.json() as AppointmentsResponse).appointments.map((a) => [a.id, a]));

    expect(byId.get(beforeFlagId)!.assistantMissing).toBeUndefined();
    expect(byId.get(sameDayUncoveredId)!.assistantMissing).toBe(true);
    expect(byId.get(coveredId)!.assistantMissing).toBeUndefined();
    expect(byId.get(assistCoverId)!.assistantMissing).toBeUndefined();
    expect(byId.get(partialUncoveredId)!.assistantMissing).toBe(true);
    expect(byId.get(sameStaffUncoveredId)!.assistantMissing).toBe(true);
    expect(byId.get(unflaggedOtId)!.assistantMissing).toBeUndefined();
    expect(byId.get(deletedAssistTargetId)!.assistantMissing).toBe(true);

    // Therapist viewing own sessions (appointments.read_own) still sees covered session as covered.
    const ownRes = await req('POST', '/api/appointments/query', h.staff!, {
      from: '2027-03-10T00:00:00Z',
      to: '2027-03-15T00:00:00Z',
    });
    expect(ownRes.statusCode).toBe(200);
    const ownById = new Map((ownRes.json() as AppointmentsResponse).appointments.map((a) => [a.id, a]));
    expect(ownById.get(sameDayUncoveredId)!.assistantMissing).toBe(true);
    expect(ownById.get(coveredId)!.assistantMissing).toBeUndefined();
  });

  it('sets assistantMissing accurately in GET /api/appointments/:id', async () => {
    const missing = (await req('GET', `/api/appointments/${sameDayUncoveredId}`, h.scheduler!)).json() as AppointmentDetail;
    expect(missing.assistantMissing).toBe(true);

    const covered = (await req('GET', `/api/appointments/${coveredId}`, h.scheduler!)).json() as AppointmentDetail;
    expect(covered.assistantMissing).toBeUndefined();

    const before = (await req('GET', `/api/appointments/${beforeFlagId}`, h.scheduler!)).json() as AppointmentDetail;
    expect(before.assistantMissing).toBeUndefined();
  });
});
