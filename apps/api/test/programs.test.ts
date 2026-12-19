import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProgramClientServices, ProgramDetail, ProgramListResponse, ProgramOptions } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-programs';
const OTHER_WS = 'ws-other';
const PW = 'password-1234';

const SCHEDULER = { email: 'sched@example.test', name: 'Sched User', role: 'scheduler' as const, password: PW };
const NO_BILL = { email: 'nobill@example.test', name: 'NoBill Admin', role: 'admin_no_billing' as const, password: PW };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct User', role: 'accountant' as const, password: PW };
const THERAPIST = { email: 'therapist@example.test', name: 'Therapist User', role: 'staff' as const, password: PW };
const THERAPIST_UNLINKED = { email: 'unlinked@example.test', name: 'Unlinked Therapist', role: 'staff' as const, password: PW };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let therapistUserId: string;

// Made-up test fixtures.
let campProject: string;
let clientA: string;
let clientB: string;
let clientC: string;
let archivedClient: string;
let otherWsClient: string;

let staffAnn: string;
let staffBob: string;
let inactiveStaff: string;
let otherWsStaff: string;

let svcCamp: string;
let svcOt: string;
let svcSpeech: string;
let svcInternal: string;
let svcInactive: string;
let otherWsSvc: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

let entrySeq = 0;
async function insertEntry(workspaceId: string, projectId: string, userId: string, clockifyId?: string, deleted = false) {
  const cid = clockifyId ?? `prog-entry-${++entrySeq}`;
  const { rows } = await t.db.query<{ id: string }>(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, deleted_in_source_at, raw, source_hash)
     VALUES ($1, $2, $3, $4, 'OT - Clinic', '2027-07-05T13:00:00Z', '2027-07-05T16:00:00Z', $5, '{}', 'h')
     RETURNING id`,
    [workspaceId, cid, projectId, userId, deleted ? new Date().toISOString() : null],
  );
  return { id: rows[0]!.id, clockifyId: cid };
}

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const [key, u] of [
    ['scheduler', SCHEDULER],
    ['noBill', NO_BILL],
    ['accountant', ACCOUNTANT],
    ['therapist', THERAPIST],
    ['unlinked', THERAPIST_UNLINKED],
  ] as const) {
    const createdId = await createUser(t.db, u, { userId: null, via: 'cli' });
    if (key === 'therapist') therapistUserId = createdId;
    h[key] = await signIn(t, u.email, u.password);
  }

  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Main Clinic'), ($2, 'Other Clinic')`, [WS, OTHER_WS]);

  const mkSvc = async (ws: string, name: string, kind: 'client' | 'internal' = 'client', active = true) =>
    (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, active) VALUES ($1, $2, $3, $4) RETURNING id`, [ws, name, kind, active])).rows[0]!.id;
  svcCamp = await mkSvc(WS, 'Camp Group', 'internal', true);
  svcOt = await mkSvc(WS, 'OT Session', 'client', true);
  svcSpeech = await mkSvc(WS, 'Speech Session', 'client', true);
  svcInternal = await mkSvc(WS, 'Team Prep', 'internal', true);
  svcInactive = await mkSvc(WS, 'Old Service', 'client', false);
  otherWsSvc = await mkSvc(OTHER_WS, 'Other Service', 'client', true);

  const mkClient = async (ws: string, proj: string, name: string, archived = false) =>
    (
      await t.db.query<{ id: string }>(
        `INSERT INTO clients (workspace_id, clockify_project_id, name, archived) VALUES ($1, $2, $3, $4) RETURNING id`,
        [ws, proj, name, archived],
      )
    ).rows[0]!.id;
  campProject = await mkClient(WS, 'p-camp', 'Maple Camp Project');
  clientA = await mkClient(WS, 'p-a', 'Riley Fox');
  clientB = await mkClient(WS, 'p-b', 'Sam Birch');
  clientC = await mkClient(WS, 'p-c', 'Taylor Pine');
  archivedClient = await mkClient(WS, 'p-arch', 'Archived Client', true);
  otherWsClient = await mkClient(OTHER_WS, 'p-other', 'Other Workspace Client');

  await t.db.query(
    `INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user'), ($1, $3, 'user'), ($1, $4, 'user'), ($1, $5, 'user')`,
    [clientA, svcOt, svcSpeech, svcInternal, svcInactive],
  );
  // Soft-deleted client service should not show in client services options.
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source, deleted_at) VALUES ($1, $2, 'user', now())`, [clientB, svcOt]);
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [clientB, svcSpeech]);

  const mkStaff = async (ws: string, uid: string, name: string, active = true, linkedUserId: string | null = null) =>
    (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active, user_id) VALUES ($1, $2, $3, now(), $4, $5) RETURNING id`,
        [ws, uid, name, active, linkedUserId],
      )
    ).rows[0]!.id;
  staffAnn = await mkStaff(WS, 'u-ann', 'Jordan Cedar', true, therapistUserId);
  staffBob = await mkStaff(WS, 'u-bob', 'Morgan Oak', true);
  inactiveStaff = await mkStaff(WS, 'u-old', 'Casey Elm', false);
  otherWsStaff = await mkStaff(OTHER_WS, 'u-other', 'Other Staff', true);
});

afterAll(async () => t?.close());

describe('programs & events (step 1)', () => {
  let programId: string;
  let day1Id: string;
  let day2Id: string;
  let planVersion: string;

  it('serves options filtered to active/unarchived in configured workspaces and guards client services with billing.status', async () => {
    const optRes = await req('GET', '/api/programs/options', h.scheduler!);
    expect(optRes.statusCode).toBe(200);
    const opts = optRes.json() as ProgramOptions;
    expect(opts.clients.map((c) => c.id)).toEqual(expect.arrayContaining([campProject, clientA, clientB, clientC]));
    expect(opts.clients.map((c) => c.id)).not.toContain(archivedClient);
    expect(opts.clients.map((c) => c.id)).not.toContain(otherWsClient);
    expect(opts.projects).toEqual(opts.clients);
    expect(opts.staff.map((s) => s.id)).toEqual(expect.arrayContaining([staffAnn, staffBob]));
    expect(opts.staff.map((s) => s.id)).not.toContain(inactiveStaff);
    expect(opts.staff.map((s) => s.id)).not.toContain(otherWsStaff);
    expect(opts.services.map((s) => s.id)).toEqual(expect.arrayContaining([svcCamp, svcOt, svcSpeech, svcInternal]));
    expect(opts.services.map((s) => s.id)).not.toContain(svcInactive);
    expect(opts.services.map((s) => s.id)).not.toContain(otherWsSvc);
    expect(Array.isArray(opts.locations)).toBe(true);

    // Client services: only non-deleted, active, kind='client' services for that client.
    const csRes = await req('GET', `/api/programs/options/clients/${clientA}/services`, h.scheduler!);
    expect(csRes.statusCode).toBe(200);
    const cs = csRes.json() as ProgramClientServices;
    expect(cs.services.map((s) => s.id)).toEqual([svcOt, svcSpeech]);

    const csB = (await req('GET', `/api/programs/options/clients/${clientB}/services`, h.scheduler!)).json() as ProgramClientServices;
    expect(csB.services.map((s) => s.id)).toEqual([svcSpeech]);

    // admin_no_billing has schedule.plan, can load /options, but CANNOT load client services (needs billing.status).
    expect((await req('GET', '/api/programs/options', h.noBill!)).statusCode).toBe(200);
    expect((await req('GET', `/api/programs/options/clients/${clientA}/services`, h.noBill!)).statusCode).toBe(403);
    // therapist and accountant lack schedule.plan.
    expect((await req('GET', '/api/programs/options', h.therapist!)).statusCode).toBe(403);
    expect((await req('GET', '/api/programs/options', h.accountant!)).statusCode).toBe(403);
  });

  it('creates, edits, saves plan with stable ids, has no default billing, and rejects duplicate dates / version conflicts / bad choices', async () => {
    const createRes = await req('POST', '/api/programs', h.scheduler!, {
      name: '  Summer Camp  ',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-1',
      tagName: 'Camp',
      location: 'Brampton',
      room: 'Room 1',
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json() as ProgramDetail;
    programId = created.id;
    expect(created).toMatchObject({
      name: 'Summer Camp',
      canEdit: true,
      project: { clientId: campProject, name: 'Maple Camp Project' },
      service: { id: svcCamp, name: 'Camp Group' },
      tag: { id: 'tag-1', name: 'Camp' },
      location: 'Brampton',
      room: 'Room 1',
      clients: [],
      days: [],
    });

    // Reject bad choices on create/patch without echoing input.
    const badCreate = await req('POST', '/api/programs', h.scheduler!, { name: 'Bad', clientId: archivedClient });
    expect(badCreate.statusCode).toBe(400);
    expect(badCreate.json().error.code).toBe('bad_choice');
    expect(badCreate.body).not.toContain(archivedClient);

    // PATCH details.
    const patchRes = await req('PATCH', `/api/programs/${programId}`, h.scheduler!, { name: 'Summer Camp 2027', room: 'Room 2' });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json() as ProgramDetail;
    expect(patched.name).toBe('Summer Camp 2027');
    expect(patched.room).toBe('Room 2');
    expect(patched.location).toBe('Brampton');

    // Duplicate dates rejected by Zod (400).
    const dupRes = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: patched.version,
      clients: [],
      days: [
        { date: '2027-07-05', start: '09:00', minutes: 180, label: null, staffIds: [staffAnn], clients: [] },
        { date: '2027-07-05', start: '13:00', minutes: 120, label: null, staffIds: [staffBob], clients: [] },
      ],
    });
    expect(dupRes.statusCode).toBe(400);

    // Day client not in roster rejected (400).
    const orphanClientRes = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: patched.version,
      clients: [],
      days: [{ date: '2027-07-05', start: '09:00', minutes: 180, label: null, staffIds: [], clients: [{ clientId: clientA }] }],
    });
    expect(orphanClientRes.statusCode).toBe(400);

    // Past midnight rejected (400).
    const midnightRes = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: patched.version,
      clients: [],
      days: [{ date: '2027-07-05', start: '23:00', minutes: 90, label: null, staffIds: [], clients: [] }],
    });
    expect(midnightRes.statusCode).toBe(400);

    // Bad staff/client/service ids rejected with 400 'bad_choice'.
    const badStaff = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: patched.version,
      clients: [{ clientId: clientA }],
      days: [{ date: '2027-07-05', start: '09:00', minutes: 180, label: null, staffIds: [inactiveStaff], clients: [] }],
    });
    expect(badStaff.statusCode).toBe(400);
    expect(badStaff.json().error.code).toBe('bad_choice');

    // Save initial plan: clientA has NO billing passed (must stay null, NO default), clientB is prepaid, clientC is session.
    const save1 = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: patched.version,
      clients: [
        { clientId: clientA },
        { clientId: clientB, billing: 'prepaid' },
        { clientId: clientC, billing: 'session' },
      ],
      days: [
        {
          date: '2027-07-05',
          start: '09:00',
          minutes: 180,
          label: 'Day 1',
          staffIds: [staffAnn, staffBob],
          clients: [
            { clientId: clientA },
            { clientId: clientB, staffId: staffBob, serviceId: svcOt }, // prepaid -> staffId & serviceId must be stored null
          ],
        },
        {
          date: '2027-07-06',
          start: '09:30',
          minutes: 180,
          label: 'Day 2',
          staffIds: [staffBob],
          clients: [{ clientId: clientC, staffId: staffBob, serviceId: svcOt }],
        },
      ],
    });
    expect(save1.statusCode).toBe(200);
    const d1 = save1.json() as ProgramDetail;
    expect(d1.version).not.toBe(patched.version);
    expect(d1.clients).toEqual([
      { clientId: clientA, name: 'Riley Fox', billing: null },
      { clientId: clientB, name: 'Sam Birch', billing: 'prepaid' },
      { clientId: clientC, name: 'Taylor Pine', billing: 'session' },
    ]);
    expect(d1.days).toHaveLength(2);
    day1Id = d1.days[0]!.id;
    day2Id = d1.days[1]!.id;
    // Prepaid client has null staffId and serviceId stored.
    expect(d1.days[0]!.clients.find((c) => c.clientId === clientB)).toMatchObject({ staffId: null, serviceId: null, serviceName: null, booked: false, entryId: null });
    expect(d1.days[1]!.clients[0]).toMatchObject({
      clientId: clientC,
      staffId: staffBob,
      serviceId: svcOt,
      serviceName: 'OT Session',
      booked: false,
      entryId: null,
      bookError: null,
    });

    // Version conflict with stale version -> 409 'changed'.
    const staleRes = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: patched.version,
      clients: [],
      days: [],
    });
    expect(staleRes.statusCode).toBe(409);
    expect(staleRes.json().error.code).toBe('changed');

    // Record underlying row ids to verify diff keeps them stable across saves.
    const beforeRows = await t.db.query<{ id: string }>(`SELECT id FROM program_day_staff WHERE day_id = $1 AND staff_id = $2 AND deleted_at IS NULL`, [day1Id, staffAnn]);
    const beforePdsId = beforeRows.rows[0]!.id;
    const beforePdc = await t.db.query<{ id: string }>(
      `SELECT pdc.id FROM program_day_clients pdc JOIN program_clients pc ON pc.id = pdc.program_client_id
        WHERE pdc.day_id = $1 AND pc.client_id = $2 AND pdc.deleted_at IS NULL`,
      [day2Id, clientC],
    );
    const beforePdcId = beforePdc.rows[0]!.id;

    // Second save: omit billing on clientB/clientC (must keep stored), set clientA to session, update label.
    const save2 = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: d1.version,
      clients: [{ clientId: clientA, billing: 'session' }, { clientId: clientB }, { clientId: clientC }],
      days: [
        {
          id: day1Id,
          date: '2027-07-05',
          start: '09:00',
          minutes: 180,
          label: 'Kickoff',
          staffIds: [staffAnn, staffBob],
          clients: [
            { clientId: clientA, staffId: staffAnn, serviceId: svcSpeech },
            { clientId: clientB },
          ],
        },
        {
          id: day2Id,
          date: '2027-07-06',
          start: '09:30',
          minutes: 180,
          label: 'Day 2',
          staffIds: [staffBob],
          clients: [{ clientId: clientC }], // omitted staffId/serviceId keeps stored values
        },
      ],
    });
    expect(save2.statusCode).toBe(200);
    const d2 = save2.json() as ProgramDetail;
    planVersion = d2.version;
    expect(d2.days[0]!.id).toBe(day1Id);
    expect(d2.days[1]!.id).toBe(day2Id);
    expect(d2.clients.find((c) => c.clientId === clientB)!.billing).toBe('prepaid');
    expect(d2.clients.find((c) => c.clientId === clientC)!.billing).toBe('session');
    expect(d2.days[1]!.clients[0]).toMatchObject({ staffId: staffBob, serviceId: svcOt });

    const afterPds = await t.db.query<{ id: string }>(`SELECT id FROM program_day_staff WHERE day_id = $1 AND staff_id = $2 AND deleted_at IS NULL`, [day1Id, staffAnn]);
    expect(afterPds.rows[0]!.id).toBe(beforePdsId);
    const afterPdc = await t.db.query<{ id: string }>(
      `SELECT pdc.id FROM program_day_clients pdc JOIN program_clients pc ON pc.id = pdc.program_client_id
        WHERE pdc.day_id = $1 AND pc.client_id = $2 AND pdc.deleted_at IS NULL`,
      [day2Id, clientC],
    );
    expect(afterPdc.rows[0]!.id).toBe(beforePdcId);
  });

  it('scopes therapists (appointments.read_own) to own days, 404s others, and omits all hidden keys', async () => {
    // Create a second program where therapist Ann is NOT assigned at all.
    const otherProg = (await req('POST', '/api/programs', h.scheduler!, { name: 'Bob Only Workshop' })).json() as ProgramDetail;
    await req('PUT', `/api/programs/${otherProg.id}/plan`, h.scheduler!, {
      version: otherProg.version,
      clients: [{ clientId: clientC, billing: 'prepaid' }],
      days: [{ date: '2027-08-01', start: '10:00', minutes: 120, label: null, staffIds: [staffBob], clients: [{ clientId: clientC }] }],
    });

    // Therapist (linked to staffAnn) is on Day 1 of programId (in program_day_staff AND session therapist for clientA), NOT on Day 2, and NOT on otherProg.
    const listRes = await req('GET', '/api/programs', h.therapist!);
    expect(listRes.statusCode).toBe(200);
    const list = listRes.json() as ProgramListResponse;
    expect(list.programs).toHaveLength(1);
    expect(list.programs[0]).toEqual({
      id: programId,
      name: 'Summer Camp 2027',
      firstDate: '2027-07-05',
      lastDate: '2027-07-05',
      dayCount: 1,
      staffCount: 2,
      clientCount: 2,
      bookedState: 'none',
    });

    // Other program -> 404.
    expect((await req('GET', `/api/programs/${otherProg.id}`, h.therapist!)).statusCode).toBe(404);
    // Unlinked therapist -> empty list, 404 on detail.
    expect(((await req('GET', '/api/programs', h.unlinked!)).json() as ProgramListResponse).programs).toEqual([]);
    expect((await req('GET', `/api/programs/${programId}`, h.unlinked!)).statusCode).toBe(404);

    // Detail for therapist: ONLY Day 1, ONLY clients on Day 1 (clientA & clientB, NOT clientC), null project/service/tag, and NO hidden keys in raw JSON.
    const detailRes = await req('GET', `/api/programs/${programId}`, h.therapist!);
    expect(detailRes.statusCode).toBe(200);
    const raw = JSON.parse(detailRes.body) as Record<string, unknown>;
    expect(raw.canEdit).toBe(false);
    expect(raw.project).toBeNull();
    expect(raw.service).toBeNull();
    expect(raw.tag).toBeNull();

    const rawClients = raw.clients as Record<string, unknown>[];
    expect(rawClients.map((c) => c.clientId)).toEqual([clientA, clientB]);
    for (const c of rawClients) {
      expect(Object.keys(c).sort()).toEqual(['clientId', 'name']);
    }

    const rawDays = raw.days as Record<string, unknown>[];
    expect(rawDays).toHaveLength(1);
    expect(rawDays[0]!.id).toBe(day1Id);
    for (const s of rawDays[0]!.staff as Record<string, unknown>[]) {
      expect(Object.keys(s).sort()).toEqual(['booked', 'name', 'staffId']);
    }
    for (const c of rawDays[0]!.clients as Record<string, unknown>[]) {
      expect(Object.keys(c).sort()).toEqual(['clientId', 'name']);
    }

    // Therapist also sees a day where they are ONLY assigned as session therapist in program_day_clients (not in program_day_staff).
    const sessionOnlyProg = (await req('POST', '/api/programs', h.scheduler!, { name: 'Session Only Day' })).json() as ProgramDetail;
    await req('PUT', `/api/programs/${sessionOnlyProg.id}/plan`, h.scheduler!, {
      version: sessionOnlyProg.version,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [
        {
          date: '2027-08-10',
          start: '10:00',
          minutes: 60,
          label: null,
          staffIds: [staffBob],
          clients: [{ clientId: clientA, staffId: staffAnn, serviceId: svcOt }],
        },
      ],
    });
    const sessionOnlyRes = await req('GET', `/api/programs/${sessionOnlyProg.id}`, h.therapist!);
    expect(sessionOnlyRes.statusCode).toBe(200);
    expect((sessionOnlyRes.json() as ProgramDetail).days).toHaveLength(1);

    // Clean up helper programs so later assertions stay tidy.
    expect((await req('DELETE', `/api/programs/${otherProg.id}`, h.scheduler!)).statusCode).toBe(204);
    expect((await req('DELETE', `/api/programs/${sessionOnlyProg.id}`, h.scheduler!)).statusCode).toBe(204);
  });

  it('hides billing fields from roles without billing.status, refuses setting them (403 billing_only), and preserves stored values on save', async () => {
    const getRes = await req('GET', `/api/programs/${programId}`, h.noBill!);
    expect(getRes.statusCode).toBe(200);
    const raw = JSON.parse(getRes.body) as Record<string, unknown>;
    expect(raw.canEdit).toBe(true);
    expect(raw.project).toEqual({ clientId: campProject, name: 'Maple Camp Project' });
    for (const c of raw.clients as Record<string, unknown>[]) {
      expect(Object.keys(c).sort()).toEqual(['clientId', 'name']);
    }
    for (const d of raw.days as Record<string, unknown>[]) {
      for (const s of d.staff as Record<string, unknown>[]) {
        expect(Object.keys(s).sort()).toEqual(['bookError', 'booked', 'entryId', 'name', 'staffId']);
      }
      for (const c of d.clients as Record<string, unknown>[]) {
        expect(Object.keys(c).sort()).toEqual(['clientId', 'name']);
      }
    }

    // Sending billing (even null), staffId, or serviceId -> 403 'billing_only'.
    for (const badPayload of [
      { version: planVersion, clients: [{ clientId: clientA, billing: 'prepaid' }], days: [] },
      { version: planVersion, clients: [{ clientId: clientA, billing: null }], days: [] },
      {
        version: planVersion,
        clients: [{ clientId: clientA }],
        days: [{ date: '2027-07-05', start: '09:00', minutes: 180, label: null, staffIds: [], clients: [{ clientId: clientA, staffId: staffAnn }] }],
      },
      {
        version: planVersion,
        clients: [{ clientId: clientA }],
        days: [{ date: '2027-07-05', start: '09:00', minutes: 180, label: null, staffIds: [], clients: [{ clientId: clientA, serviceId: null }] }],
      },
    ]) {
      const r = await req('PUT', `/api/programs/${programId}/plan`, h.noBill!, badPayload);
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('billing_only');
    }

    // Saving WITHOUT billing fields succeeds and preserves stored billing/staffId/serviceId.
    const saveRes = await req('PUT', `/api/programs/${programId}/plan`, h.noBill!, {
      version: planVersion,
      clients: [{ clientId: clientA }, { clientId: clientB }, { clientId: clientC }],
      days: [
        {
          id: day1Id,
          date: '2027-07-05',
          start: '09:00',
          minutes: 180,
          label: 'Kickoff edited by noBill',
          staffIds: [staffAnn, staffBob],
          clients: [{ clientId: clientA }, { clientId: clientB }],
        },
        {
          id: day2Id,
          date: '2027-07-06',
          start: '09:30',
          minutes: 180,
          label: 'Day 2',
          staffIds: [staffBob],
          clients: [{ clientId: clientC }],
        },
      ],
    });
    expect(saveRes.statusCode).toBe(200);
    const savedNoBill = saveRes.json() as ProgramDetail;
    planVersion = savedNoBill.version;
    expect(savedNoBill.days[0]!.label).toBe('Kickoff edited by noBill');

    // Verify as scheduler that all stored billing values survived untouched.
    const check = (await req('GET', `/api/programs/${programId}`, h.scheduler!)).json() as ProgramDetail;
    expect(check.clients).toEqual([
      { clientId: clientA, name: 'Riley Fox', billing: 'session' },
      { clientId: clientB, name: 'Sam Birch', billing: 'prepaid' },
      { clientId: clientC, name: 'Taylor Pine', billing: 'session' },
    ]);
    expect(check.days[0]!.clients.find((c) => c.clientId === clientA)).toMatchObject({ staffId: staffAnn, serviceId: svcSpeech });
    expect(check.days[1]!.clients[0]).toMatchObject({ clientId: clientC, staffId: staffBob, serviceId: svcOt });
  });

  it('protects booked rows (therapist & client), hides client-booking wording from noBill, and unprotects once deleted_in_source_at is set', async () => {
    // Insert live Clockify entries for: Ann on Day 1, Bob on Day 1, Bob on Day 2 (all 3 therapist slots!),
    // AND clientC on Day 2 (leaving clientA on Day 1 unbooked).
    const teAnn1 = await insertEntry(WS, 'p-camp', 'u-ann');
    const teBob1 = await insertEntry(WS, 'p-camp', 'u-bob');
    const teBob2 = await insertEntry(WS, 'p-camp', 'u-bob');
    const teClientC2 = await insertEntry(WS, 'p-c', 'u-bob');

    await t.db.query(`UPDATE program_day_staff SET clockify_entry_id = $1 WHERE day_id = $2 AND staff_id = $3 AND deleted_at IS NULL`, [
      teAnn1.clockifyId,
      day1Id,
      staffAnn,
    ]);
    await t.db.query(`UPDATE program_day_staff SET clockify_entry_id = $1 WHERE day_id = $2 AND staff_id = $3 AND deleted_at IS NULL`, [
      teBob1.clockifyId,
      day1Id,
      staffBob,
    ]);
    await t.db.query(`UPDATE program_day_staff SET clockify_entry_id = $1 WHERE day_id = $2 AND staff_id = $3 AND deleted_at IS NULL`, [
      teBob2.clockifyId,
      day2Id,
      staffBob,
    ]);
    await t.db.query(
      `UPDATE program_day_clients pdc SET clockify_entry_id = $1
         FROM program_clients pc
        WHERE pdc.program_client_id = pc.id AND pdc.day_id = $2 AND pc.client_id = $3 AND pdc.deleted_at IS NULL`,
      [teClientC2.clockifyId, day2Id, clientC],
    );

    // bookedState: for scheduler 4 of 5 slots booked -> 'some'; for noBill 3 of 3 therapist slots booked -> 'all'!
    const schedList = (await req('GET', '/api/programs', h.scheduler!)).json() as ProgramListResponse;
    expect(schedList.programs.find((p) => p.id === programId)!.bookedState).toBe('some');
    const noBillList = (await req('GET', '/api/programs', h.noBill!)).json() as ProgramListResponse;
    expect(noBillList.programs.find((p) => p.id === programId)!.bookedState).toBe('all');

    // Detail returns our clockify_time_entries.id UUID as entryId.
    const detail = (await req('GET', `/api/programs/${programId}`, h.scheduler!)).json() as ProgramDetail;
    expect(detail.days[0]!.staff.find((s) => s.staffId === staffAnn)).toMatchObject({ booked: true, entryId: teAnn1.id, bookError: null });
    expect(detail.days[1]!.clients[0]).toMatchObject({ clientId: clientC, booked: true, entryId: teClientC2.id, bookError: null });

    // 1. Can't change project/service/location/room/tag when therapist rows are booked (409 'booked'), but CAN rename.
    const patchBlocked = await req('PATCH', `/api/programs/${programId}`, h.scheduler!, { location: 'Mississauga' });
    expect(patchBlocked.statusCode).toBe(409);
    expect(patchBlocked.json().error.code).toBe('booked');
    expect(patchBlocked.json().error.message.toLowerCase()).toContain('delete its session first');

    const renameOk = await req('PATCH', `/api/programs/${programId}`, h.scheduler!, { name: 'Summer Camp 2027 (Renamed)' });
    expect(renameOk.statusCode).toBe(200);
    planVersion = (renameOk.json() as ProgramDetail).version;

    // 2. Can't delete a program with booked rows.
    const delBlocked = await req('DELETE', `/api/programs/${programId}`, h.scheduler!);
    expect(delBlocked.statusCode).toBe(409);
    expect(delBlocked.json().error.code).toBe('booked');

    const basePlan = () => ({
      version: planVersion,
      clients: [{ clientId: clientA }, { clientId: clientB }, { clientId: clientC }],
      days: [
        {
          id: day1Id,
          date: '2027-07-05',
          start: '09:00',
          minutes: 180,
          label: 'Kickoff',
          staffIds: [staffAnn, staffBob],
          clients: [{ clientId: clientA }, { clientId: clientB }],
        },
        {
          id: day2Id,
          date: '2027-07-06',
          start: '09:30',
          minutes: 180,
          label: 'Day 2',
          staffIds: [staffBob],
          clients: [{ clientId: clientC }],
        },
      ],
    });

    // 3. Can't remove a booked therapist from a day.
    const remStaff = basePlan();
    remStaff.days[0]!.staffIds = [staffBob];
    const rRemStaff = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, remStaff);
    expect(rRemStaff.statusCode).toBe(409);
    expect(rRemStaff.json().error.code).toBe('booked');

    // 4. Can't change date/start/minutes of a day with a booked row.
    const chgTime = basePlan();
    chgTime.days[0]!.minutes = 240;
    const rChgTime = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, chgTime);
    expect(rChgTime.statusCode).toBe(409);
    expect(rChgTime.json().error.code).toBe('booked');

    // 5. Can't change a booked client's billing, staffId or serviceId.
    const chgBilling = basePlan();
    chgBilling.clients = [{ clientId: clientA }, { clientId: clientB }, { clientId: clientC, billing: 'prepaid' } as never];
    const rChgBill = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, chgBilling);
    expect(rChgBill.statusCode).toBe(409);
    expect(rChgBill.json().error.code).toBe('booked');

    const chgClientStaff = basePlan();
    chgClientStaff.days[1]!.clients = [{ clientId: clientC, staffId: staffAnn } as never];
    const rChgCs = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, chgClientStaff);
    expect(rChgCs.statusCode).toBe(409);
    expect(rChgCs.json().error.code).toBe('booked');

    // 6. Removing a booked client as admin_no_billing must NOT reveal the client has a billed session.
    const remClient = basePlan();
    remClient.days[1]!.clients = [];
    const rRemClientNoBill = await req('PUT', `/api/programs/${programId}/plan`, h.noBill!, remClient);
    expect(rRemClientNoBill.statusCode).toBe(409);
    expect(rRemClientNoBill.json().error.code).toBe('booked');
    expect(rRemClientNoBill.json().error.message).toMatch(/^This day is already booked/);
    expect(rRemClientNoBill.json().error.message.toLowerCase()).not.toContain('client');

    // 7. Mark Clockify entries deleted_in_source_at -> reads as not booked AND becomes unprotected!
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = ANY($1::uuid[])`, [
      [teAnn1.id, teBob1.id, teBob2.id, teClientC2.id],
    ]);

    const afterDelDetail = (await req('GET', `/api/programs/${programId}`, h.scheduler!)).json() as ProgramDetail;
    expect(afterDelDetail.days[0]!.staff.every((s) => !s.booked && s.entryId === null)).toBe(true);
    expect(afterDelDetail.days[1]!.clients[0]).toMatchObject({ booked: false, entryId: null });

    // Now PATCH location works and changing day time / removing therapist / changing client billing works!
    const patchNow = await req('PATCH', `/api/programs/${programId}`, h.scheduler!, { location: 'Mississauga' });
    expect(patchNow.statusCode).toBe(200);
    planVersion = (patchNow.json() as ProgramDetail).version;

    const editNow = basePlan();
    editNow.days[0]!.minutes = 240;
    editNow.days[0]!.staffIds = [staffBob];
    editNow.clients = [{ clientId: clientA }, { clientId: clientB }, { clientId: clientC, billing: 'prepaid' } as never];
    const rEditNow = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, editNow);
    expect(rEditNow.statusCode).toBe(200);
    const updatedAfter = rEditNow.json() as ProgramDetail;
    planVersion = updatedAfter.version;
    // Switching clientC from session to prepaid cleared its staffId and serviceId to null.
    expect(updatedAfter.days[1]!.clients[0]).toMatchObject({ clientId: clientC, staffId: null, serviceId: null });
  });

  it('refuses a therapist on the client’s avoid list as their session therapist (409 client_excluded)', async () => {
    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'family_request')`, [staffBob, clientA]);
    const res = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: planVersion,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [
        {
          id: day1Id,
          date: '2027-07-05',
          start: '09:00',
          minutes: 180,
          label: null,
          staffIds: [staffBob], // camp therapist on the day is fine
          clients: [{ clientId: clientA, staffId: staffBob, serviceId: svcOt }], // session therapist -> excluded!
        },
      ],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('client_excluded');
  });

  it('enforces 403 for roles without access and deletes cleanly when unbooked', async () => {
    // Accountant can read (canEdit=false) but cannot mutate.
    const acctGet = await req('GET', `/api/programs/${programId}`, h.accountant!);
    expect(acctGet.statusCode).toBe(200);
    expect((acctGet.json() as ProgramDetail).canEdit).toBe(false);
    expect((await req('POST', '/api/programs', h.accountant!, { name: 'Nope' })).statusCode).toBe(403);
    expect((await req('PATCH', `/api/programs/${programId}`, h.accountant!, { name: 'Nope' })).statusCode).toBe(403);
    expect((await req('DELETE', `/api/programs/${programId}`, h.accountant!)).statusCode).toBe(403);

    // A role stripped of both appointments.read and appointments.read_own gets 403 on GET too.
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'accountant' AND permission IN ('appointments.read', 'appointments.read_own')`);
    expect((await req('GET', '/api/programs', h.accountant!)).statusCode).toBe(403);
    expect((await req('GET', `/api/programs/${programId}`, h.accountant!)).statusCode).toBe(403);

    // Delete the unbooked program cleanly -> 204, then 404 on GET, and children soft-deleted.
    expect((await req('DELETE', `/api/programs/${programId}`, h.scheduler!)).statusCode).toBe(204);
    expect((await req('GET', `/api/programs/${programId}`, h.scheduler!)).statusCode).toBe(404);
    const liveChildren = await t.db.query<{ c: number }>(
      `SELECT (SELECT count(*) FROM program_days WHERE program_id = $1 AND deleted_at IS NULL)
            + (SELECT count(*) FROM program_clients WHERE program_id = $1 AND deleted_at IS NULL)
            + (SELECT count(*) FROM program_day_staff pds JOIN program_days d ON d.id = pds.day_id WHERE d.program_id = $1 AND pds.deleted_at IS NULL)
            + (SELECT count(*) FROM program_day_clients pdc JOIN program_days d ON d.id = pdc.day_id WHERE d.program_id = $1 AND pdc.deleted_at IS NULL) AS c`,
      [programId],
    );
    expect(Number(liveChildren.rows[0]!.c)).toBe(0);
  });

  it('writes all program audit events with ids and counts only (never names or labels)', async () => {
    const { rows } = await t.db.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_log
        WHERE action IN ('programs.viewed', 'program.viewed', 'program.options_viewed', 'program.created', 'program.updated', 'program.deleted')`,
    );
    const actions = new Set(rows.map((r) => r.action));
    for (const expected of ['programs.viewed', 'program.viewed', 'program.options_viewed', 'program.created', 'program.updated', 'program.deleted']) {
      expect(actions.has(expected)).toBe(true);
    }
    const serialized = JSON.stringify(rows);
    for (const forbiddenText of ['Summer Camp', 'Riley Fox', 'Sam Birch', 'Taylor Pine', 'Jordan Cedar', 'Morgan Oak', 'Kickoff', 'Brampton', 'Mississauga']) {
      expect(serialized).not.toContain(forbiddenText);
    }
  });
});
