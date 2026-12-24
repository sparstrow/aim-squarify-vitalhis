import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProgramBookResult, ProgramClientServices, ProgramDetail, ProgramListResponse, ProgramOptions } from '@vitalhis/shared';
import { buildApp } from '../src/app.ts';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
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
const syncRequests: { userId: string; delaySeconds?: number }[] = [];

class FakeClockify {
  creates: { workspaceId: string; userId: string; body: EntryUpdate }[] = [];
  projects: { id: string; name: string }[] = [
    { id: 'p-camp', name: 'Maple Camp Project' },
    { id: 'p-a', name: 'Riley Fox' },
    { id: 'p-b', name: 'Sam Birch' },
    { id: 'p-c', name: 'Taylor Pine' },
  ];
  tasksByProject = new Map<string, { id: string; name: string }[]>([
    ['p-camp', [{ id: 't-camp', name: 'Camp Group' }]],
    [
      'p-a',
      [
        { id: 't-a-ot', name: 'OT Session' },
        { id: 't-a-speech', name: 'Speech Session' },
      ],
    ],
    ['p-b', [{ id: 't-b-speech', name: 'Speech Session' }]],
    [
      'p-c',
      [
        { id: 't-c-ot', name: 'OT Session' },
        { id: 't-c-speech', name: 'Speech Session' },
      ],
    ],
  ]);
  failNext: ((userId: string, body: EntryUpdate) => Error | null) | null = null;
  onCreate: ((userId: string, body: EntryUpdate) => Promise<void> | void) | null = null;
  badMirrorNext = false;
  seq = 0;

  async listProjects() {
    return this.projects;
  }
  async listTasks(_ws: string, projectId: string) {
    return this.tasksByProject.get(projectId) ?? [];
  }
  statusDefault: string | null = null;
  async listCustomFields() {
    return [{ id: 'f-status', name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Scheduled'], defaultValue: this.statusDefault }];
  }
  async createEntry(workspaceId: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ workspaceId, userId, body });
    await this.onCreate?.(userId, body);
    const err = this.failNext?.(userId, body);
    if (err) throw err;
    const id = `c-prog-${++this.seq}`;
    if (this.badMirrorNext) {
      this.badMirrorNext = false;
      return {
        id,
        description: '',
        projectId: body.projectId,
        taskId: body.taskId,
        billable: body.billable,
        tagIds: body.tagIds,
        isLocked: false,
        timeInterval: { start: 'not-a-timestamp', end: 'not-a-timestamp' },
        customFieldValues: [],
      };
    }
    return {
      id,
      description: '',
      projectId: body.projectId,
      taskId: body.taskId,
      billable: body.billable,
      tagIds: body.tagIds,
      isLocked: false,
      timeInterval: { start: body.start, end: body.end },
      customFieldValues: body.customFields.map((c) => ({ ...c, name: 'x', type: 'TXT' })),
    };
  }
}

const fake = new FakeClockify();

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
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_LOCATION_FIELD_ID: 'f-loc', CLOCKIFY_ROOM_FIELD_ID: 'f-room', CLOCKIFY_STATUS_FIELD_ID: 'f-status' },
    {
      async requestClockifySync(userId, opts) {
        syncRequests.push({ userId, delaySeconds: opts?.delaySeconds });
      },
    },
    fake as unknown as ClockifyClient,
  );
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
      weekly: null,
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
        expect(Object.keys(s).sort()).toEqual(['bookError', 'booked', 'entryId', 'name', 'staffId', 'warnings']);
      }
      for (const c of d.clients as Record<string, unknown>[]) {
        expect(Object.keys(c).sort()).toEqual(['clientId', 'name', 'warnings']);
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

  it('refuses a male session therapist for a female client (409 gender_rule)', async () => {
    await t.db.query(`UPDATE staff SET gender = 'male' WHERE id = $1`, [staffBob]);
    await t.db.query(`UPDATE clients SET gender = 'female' WHERE id = $1`, [clientA]);
    const res = await req('PUT', `/api/programs/${programId}/plan`, h.scheduler!, {
      version: planVersion,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [{ id: day1Id, date: '2027-07-05', start: '09:00', minutes: 180, label: null, staffIds: [staffBob], clients: [{ clientId: clientA, staffId: staffBob, serviceId: svcOt }] }],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('gender_rule');
    await t.db.query(`UPDATE staff SET gender = NULL WHERE id = $1`, [staffBob]);
    await t.db.query(`UPDATE clients SET gender = NULL WHERE id = $1`, [clientA]);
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

describe('programs & events (step 2: review fixes, booking & checks)', () => {
  const createProg = async (payload: Record<string, unknown>) => {
    const res = await req('POST', '/api/programs', h.scheduler!, payload);
    expect(res.statusCode).toBe(201);
    return res.json() as ProgramDetail;
  };
  const savePlan = async (id: string, payload: Record<string, unknown>) => {
    const res = await req('PUT', `/api/programs/${id}/plan`, h.scheduler!, payload);
    expect(res.statusCode).toBe(200);
    return res.json() as ProgramDetail;
  };
  const book = (id: string, version: string, headers = h.scheduler!) =>
    req('POST', `/api/programs/${id}/book`, headers, { version });

  beforeAll(async () => {
    // Clear step 1's avoid-list entry so step 2 tests control their own exclusions explicitly.
    await t.db.query(`DELETE FROM staff_client_exclusions`);
    // Restore accountant's appointments.read removed at the end of step 1 tests.
    await t.db.query(`INSERT INTO role_permissions (role, permission) VALUES ('accountant', 'appointments.read') ON CONFLICT DO NOTHING`);
  });

  it('treats clockify_entry_id with no mirror row as booked & protected, skips it on book, and blocks PATCH location/room on booked client', async () => {
    const prog = await createProg({
      name: 'Unmirrored Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
      location: 'Brampton',
      room: 'Room 1',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [
        {
          date: '2027-09-06',
          start: '09:00',
          minutes: 120,
          label: null,
          staffIds: [staffAnn],
          clients: [{ clientId: clientA, staffId: staffBob, serviceId: svcOt }],
        },
      ],
    });
    const dayId = planned.days[0]!.id;

    // Set clockify_entry_id on client row ONLY (no mirror row in clockify_time_entries at all).
    await t.db.query(
      `UPDATE program_day_clients pdc SET clockify_entry_id = 'unmirrored-client-1'
         FROM program_clients pc
        WHERE pdc.program_client_id = pc.id AND pdc.day_id = $1 AND pc.client_id = $2`,
      [dayId, clientA],
    );

    const detail1 = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    expect(detail1.days[0]!.clients[0]).toMatchObject({ clientId: clientA, booked: true, entryId: null, bookError: null });
    expect(detail1.days[0]!.staff[0]).toMatchObject({ staffId: staffAnn, booked: false, entryId: null });

    // PATCH location/room MUST be refused with BOOKED_PROGRAM_MSG even when only a client row is booked!
    const patchLoc = await req('PATCH', `/api/programs/${prog.id}`, h.scheduler!, { location: 'Oakville' });
    expect(patchLoc.statusCode).toBe(409);
    expect(patchLoc.json().error.code).toBe('booked');
    expect(patchLoc.json().error.message).toBe('This program is already booked. Delete its session first.');

    const patchRoom = await req('PATCH', `/api/programs/${prog.id}`, h.scheduler!, { room: 'Room 9' });
    expect(patchRoom.statusCode).toBe(409);
    expect(patchRoom.json().error.code).toBe('booked');
    expect(patchRoom.json().error.message).toBe('This program is already booked. Delete its session first.');

    // PUT plan refuses removing or changing the unmirrored booked client, and DELETE refuses the program.
    const remClient = await req('PUT', `/api/programs/${prog.id}/plan`, h.scheduler!, {
      version: detail1.version,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [{ id: dayId, date: '2027-09-06', start: '09:00', minutes: 120, label: null, staffIds: [staffAnn], clients: [] }],
    });
    expect(remClient.statusCode).toBe(409);
    expect(remClient.json().error.code).toBe('booked');
    expect((await req('DELETE', `/api/programs/${prog.id}`, h.scheduler!)).statusCode).toBe(409);

    // Also mark staffAnn with an unmirrored clockify_entry_id -> booking makes ZERO Clockify calls.
    await t.db.query(`UPDATE program_day_staff SET clockify_entry_id = 'unmirrored-staff-1' WHERE day_id = $1 AND staff_id = $2`, [dayId, staffAnn]);
    const detail2 = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    expect(detail2.days[0]!.staff[0]).toMatchObject({ booked: true, entryId: null });
    const listRes = (await req('GET', '/api/programs', h.scheduler!)).json() as ProgramListResponse;
    expect(listRes.programs.find((p) => p.id === prog.id)!.bookedState).toBe('all');

    const createsBefore = fake.creates.length;
    const bookRes = await book(prog.id, detail2.version);
    expect(bookRes.statusCode).toBe(200);
    expect(bookRes.json()).toMatchObject({ created: 0, matched: 0, failed: 0, errors: [] });
    expect(fake.creates.length).toBe(createsBefore);

    // Mirror failing AFTER createEntry: first run fails, saves clockify_entry_id, releases booking_at; second run makes NO new call!
    const prog2 = await createProg({
      name: 'Mirror Fail Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
    });
    const planned2 = await savePlan(prog2.id, {
      version: prog2.version,
      clients: [],
      days: [{ date: '2027-09-07', start: '10:00', minutes: 60, label: null, staffIds: [staffAnn], clients: [] }],
    });
    fake.badMirrorNext = true;
    const beforeFail = fake.creates.length;
    const failRun = await book(prog2.id, planned2.version);
    expect(failRun.statusCode).toBe(500);
    expect(fake.creates.length).toBe(beforeFail + 1);

    // booking_at was released in finally; row is now booked=true, entryId=null.
    const afterFail = (await req('GET', `/api/programs/${prog2.id}`, h.scheduler!)).json() as ProgramDetail;
    expect(afterFail.days[0]!.staff[0]).toMatchObject({ booked: true, entryId: null });

    const secondRun = await book(prog2.id, afterFail.version);
    expect(secondRun.statusCode).toBe(200);
    expect(secondRun.json()).toMatchObject({ created: 0, matched: 0, failed: 0, errors: [] });
    expect(fake.creates.length).toBe(beforeFail + 1);
  });

  it('validates preconditions before writing anything, checks permissions (schedule.publish + billing.status), and checks Clockify configured', async () => {
    const prog = await createProg({ name: 'Validation Camp' });

    // 403 for roles lacking billing.status (admin_no_billing) or lacking schedule.publish (accountant, therapist).
    expect((await book(prog.id, prog.version, h.noBill!)).statusCode).toBe(403);
    expect((await book(prog.id, prog.version, h.accountant!)).statusCode).toBe(403);
    expect((await book(prog.id, prog.version, h.therapist!)).statusCode).toBe(403);

    // 409 'not_configured' when Clockify isn't configured.
    const appNoClockify = await buildApp({ config: t.config, db: t.db, jobs: null, clockify: null });
    try {
      const noCfgRes = await appNoClockify.inject({
        method: 'POST',
        url: `/api/programs/${prog.id}/book`,
        headers: h.scheduler!,
        payload: { version: prog.version },
      });
      expect(noCfgRes.statusCode).toBe(409);
      expect(noCfgRes.json().error.code).toBe('not_configured');
    } finally {
      await appNoClockify.close();
    }

    const beforeCalls = fake.creates.length;

    // 409 'changed' on version mismatch.
    const stale = await book(prog.id, '2020-01-01T00:00:00.000000Z');
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('changed');

    // 400 'no_days'
    const noDays = await book(prog.id, prog.version);
    expect(noDays.statusCode).toBe(400);
    expect(noDays.json().error.code).toBe('no_days');

    // Add a day with an unmarked client (billing null) -> 400 'billing_not_set' (no names in message, zero Clockify calls).
    const p1 = await savePlan(prog.id, {
      version: prog.version,
      clients: [{ clientId: clientA }],
      days: [{ date: '2027-07-12', start: '09:00', minutes: 120, label: null, staffIds: [staffAnn], clients: [{ clientId: clientA }] }],
    });
    const unsetRes = await book(prog.id, p1.version);
    expect(unsetRes.statusCode).toBe(400);
    expect(unsetRes.json().error.code).toBe('billing_not_set');
    expect(unsetRes.body).not.toContain('Riley Fox');

    // Set client to prepaid, still missing project/service/tag while therapist row exists -> 400 'details_missing'.
    const p2 = await savePlan(prog.id, {
      version: p1.version,
      clients: [{ clientId: clientA, billing: 'prepaid' }],
      days: [{ id: p1.days[0]!.id, date: '2027-07-12', start: '09:00', minutes: 120, label: null, staffIds: [staffAnn], clients: [{ clientId: clientA }] }],
    });
    const detailsMissing = await book(prog.id, p2.version);
    expect(detailsMissing.statusCode).toBe(400);
    expect(detailsMissing.json().error.code).toBe('details_missing');

    // Fill details, switch client to session without staff/service -> 400 'session_incomplete'.
    const patched = (
      await req('PATCH', `/api/programs/${prog.id}`, h.scheduler!, {
        clientId: campProject,
        serviceId: svcCamp,
        tagId: 'tag-1',
        tagName: 'Camp',
      })
    ).json() as ProgramDetail;
    const p3 = await savePlan(prog.id, {
      version: patched.version,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [{ id: p1.days[0]!.id, date: '2027-07-12', start: '09:00', minutes: 120, label: null, staffIds: [staffAnn], clients: [{ clientId: clientA }] }],
    });
    const incomplete = await book(prog.id, p3.version);
    expect(incomplete.statusCode).toBe(400);
    expect(incomplete.json().error.code).toBe('session_incomplete');
    expect(incomplete.body).not.toContain('Riley Fox');

    expect(fake.creates.length).toBe(beforeCalls);
  });

  it('books therapist and session entries with right projects/tags/UTC times, never touches prepaid, and is idempotent on repeat', async () => {
    const prog = await createProg({
      name: 'DST & Billing Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
      location: 'Brampton',
      room: 'Room 1',
    });
    // Day 1 in summer (EDT, UTC-4): 09:00 for 180 min -> 13:00Z..16:00Z
    // Day 2 in winter (EST, UTC-5): 09:00 for 120 min -> 14:00Z..16:00Z
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [
        { clientId: clientA, billing: 'session' },
        { clientId: clientB, billing: 'prepaid' },
      ],
      days: [
        {
          date: '2027-07-19',
          start: '09:00',
          minutes: 180,
          label: 'Summer Day',
          staffIds: [staffAnn],
          clients: [
            { clientId: clientA, staffId: staffBob, serviceId: svcOt },
            { clientId: clientB },
          ],
        },
        {
          date: '2027-02-08',
          start: '09:00',
          minutes: 120,
          label: 'Winter Day',
          staffIds: [staffAnn],
          clients: [{ clientId: clientB }],
        },
      ],
    });

    const createsStart = fake.creates.length;
    syncRequests.length = 0;

    const res = await book(prog.id, planned.version);
    expect(res.statusCode).toBe(200);
    const body = res.json() as ProgramBookResult;
    expect({ created: body.created, matched: body.matched, failed: body.failed, errors: body.errors }).toEqual({
      created: 3, // 2 therapist rows + 1 session client row; ZERO for prepaid clientB
      matched: 0,
      failed: 0,
      errors: [],
    });

    const newCalls = fake.creates.slice(createsStart);
    expect(newCalls).toHaveLength(3);
    // Assert EVERY createEntry call's projectId and userId: prepaid clientB ('p-b') must NEVER appear.
    for (const c of newCalls) {
      expect(c.body.projectId).not.toBe('p-b');
    }

    const summerStaff = newCalls.find((c) => c.body.projectId === 'p-camp' && c.body.start === '2027-07-19T13:00:00.000Z')!;
    expect(summerStaff).toMatchObject({
      userId: 'u-ann',
      body: {
        projectId: 'p-camp',
        taskId: 't-camp',
        tagIds: ['tag-camp'],
        billable: true,
        start: '2027-07-19T13:00:00.000Z',
        end: '2027-07-19T16:00:00.000Z',
        customFields: [
          { customFieldId: 'f-loc', value: 'Brampton' },
          { customFieldId: 'f-room', value: 'Room 1' },
        ],
      },
    });

    const winterStaff = newCalls.find((c) => c.body.projectId === 'p-camp' && c.body.start === '2027-02-08T14:00:00.000Z')!;
    expect(winterStaff).toMatchObject({
      userId: 'u-ann',
      body: {
        projectId: 'p-camp',
        taskId: 't-camp',
        tagIds: ['tag-camp'],
        billable: true,
        start: '2027-02-08T14:00:00.000Z',
        end: '2027-02-08T16:00:00.000Z',
      },
    });

    const sessionCall = newCalls.find((c) => c.body.projectId === 'p-a')!;
    expect(sessionCall).toMatchObject({
      userId: 'u-bob',
      body: {
        projectId: 'p-a',
        taskId: 't-a-ot',
        tagIds: [], // NO tag on regular session!
        billable: true,
        start: '2027-07-19T13:00:00.000Z',
        end: '2027-07-19T16:00:00.000Z',
        customFields: [
          { customFieldId: 'f-loc', value: 'Brampton' },
          { customFieldId: 'f-room', value: 'Room 1' },
        ],
      },
    });

    // Prepaid row has no clockify_entry_id linked in DB.
    const prepaidRows = await t.db.query<{ clockify_entry_id: string | null }>(
      `SELECT pdc.clockify_entry_id FROM program_day_clients pdc
         JOIN program_clients pc ON pc.id = pdc.program_client_id
        WHERE pc.program_id = $1 AND pc.client_id = $2 AND pdc.deleted_at IS NULL`,
      [prog.id, clientB],
    );
    expect(prepaidRows.rows.every((r) => r.clockify_entry_id === null)).toBe(true);

    // Created therapist entries have the tag, so tagMissing is NOT set.
    for (const d of body.detail.days) {
      for (const s of d.staff) {
        expect(s.booked).toBe(true);
        expect(s.entryId).toEqual(expect.any(String));
        expect(s.tagMissing).toBeUndefined();
      }
    }

    // Sync queued 20s later.
    expect(syncRequests).toEqual([{ userId: expect.any(String), delaySeconds: 20 }]);

    // Booking twice makes ZERO new Clockify calls.
    const beforeSecond = fake.creates.length;
    const res2 = await book(prog.id, body.detail.version);
    expect(res2.statusCode).toBe(200);
    expect(res2.json()).toMatchObject({ created: 0, matched: 0, failed: 0, errors: [] });
    expect(fake.creates.length).toBe(beforeSecond);

    // Audit 'program.booked' has counts only, never names.
    const auditRows = await t.db.query<{ action: string; metadata: Record<string, unknown> }>(
      `SELECT action, metadata FROM audit_log WHERE action = 'program.booked' AND entity_id = $1 ORDER BY id`,
      [prog.id],
    );
    expect(auditRows.rows[0]!.metadata).toEqual({ created: 3, matched: 0, failed: 0 });
    const serializedAudit = JSON.stringify(auditRows.rows);
    for (const name of ['DST & Billing Camp', 'Riley Fox', 'Sam Birch', 'Jordan Cedar', 'Morgan Oak', 'Brampton']) {
      expect(serializedAudit).not.toContain(name);
    }
  });

  it('links existing entry with tagMissing=true, handles partial failure/retry, never retries unknown_outcome, rebooks deleted entries, and refuses avoid list', async () => {
    const prog = await createProg({
      name: 'Retry & Match Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [
        { clientId: clientA, billing: 'session' },
        { clientId: clientC, billing: 'session' },
      ],
      days: [
        {
          date: '2027-07-26',
          start: '09:00',
          minutes: 120,
          label: null,
          staffIds: [staffAnn, staffBob],
          clients: [
            { clientId: clientA, staffId: staffAnn, serviceId: svcOt },
            { clientId: clientC, staffId: staffBob, serviceId: svcOt },
          ],
        },
      ],
    });

    // Existing live entry for staffAnn on p-camp at 2027-07-26 09:00-11:00 EDT (13:00Z-15:00Z) WITHOUT tag-camp!
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'existing-no-tag', 'p-camp', 'u-ann', 'Camp Group', '2027-07-26T13:00:00Z', '2027-07-26T15:00:00Z', '{"tags":[]}', 'h')`,
      [WS],
    );

    // Put (staffBob, clientC) on avoid list AFTER saving plan -> booking must fail it with 'client_excluded' and 0 calls for p-c.
    await t.db.query(`INSERT INTO staff_client_exclusions (staff_id, client_id, reason) VALUES ($1, $2, 'family_request')`, [staffBob, clientC]);

    // Make staffBob's camp entry return unknown_outcome (must NOT be retried in the same run).
    fake.failNext = (userId, body) =>
      userId === 'u-bob' && body.projectId === 'p-camp' ? new ClockifyError('No answer.', null, 'unknown_outcome') : null;

    const before1 = fake.creates.length;
    const r1 = (await book(prog.id, planned.version)).json() as ProgramBookResult;
    fake.failNext = null;

    expect({ created: r1.created, matched: r1.matched, failed: r1.failed }).toEqual({ created: 1, matched: 1, failed: 2 });
    expect(r1.errors).toEqual(
      expect.arrayContaining([
        { code: 'unconfirmed', count: 1 },
        { code: 'client_excluded', count: 1 },
      ]),
    );
    const run1Calls = fake.creates.slice(before1);
    // Exactly 2 createEntry calls: clientA (succeeded) + staffBob camp (failed unknown_outcome once, NOT retried!).
    // Zero calls for staffAnn (matched) and zero calls for clientC (client_excluded).
    expect(run1Calls).toHaveLength(2);
    expect(run1Calls.filter((c) => c.userId === 'u-bob' && c.body.projectId === 'p-camp')).toHaveLength(1);
    expect(run1Calls.some((c) => c.body.projectId === 'p-c')).toBe(false);

    // Matched staffAnn has tagMissing: true!
    const annRow = r1.detail.days[0]!.staff.find((s) => s.staffId === staffAnn)!;
    expect(annRow).toMatchObject({ booked: true, tagMissing: true, bookError: null });
    const bobRow = r1.detail.days[0]!.staff.find((s) => s.staffId === staffBob)!;
    expect(bobRow).toMatchObject({ booked: false, bookError: 'unconfirmed' });
    const clientCRow = r1.detail.days[0]!.clients.find((c) => c.clientId === clientC)!;
    expect(clientCRow).toMatchObject({ booked: false, bookError: 'client_excluded' });

    // Remove avoid list entry and retry without a sync -> creates clientC only; unconfirmed staffBob makes NO call.
    await t.db.query(`DELETE FROM staff_client_exclusions WHERE staff_id = $1 AND client_id = $2`, [staffBob, clientC]);
    // First with the gender rule in the way: booking refuses the pair the same way.
    await t.db.query(`UPDATE staff SET gender = 'male' WHERE id = $1`, [staffBob]);
    await t.db.query(`UPDATE clients SET gender = 'female' WHERE id = $1`, [clientC]);
    const r1b = (await book(prog.id, r1.detail.version)).json() as ProgramBookResult;
    expect(r1b.errors).toContainEqual({ code: 'gender_rule', count: 1 });
    const blocked = r1b.detail.days[0]!.clients.find((c) => c.clientId === clientC)!;
    expect(blocked).toMatchObject({ booked: false, bookError: 'gender_rule' });
    expect(blocked.warnings).toContainEqual({ kind: 'gender_rule' });
    await t.db.query(`UPDATE staff SET gender = NULL`);
    await t.db.query(`UPDATE clients SET gender = NULL`);
    const before2 = fake.creates.length;
    const r2a = (await book(prog.id, r1b.detail.version)).json() as ProgramBookResult;
    expect({ created: r2a.created, matched: r2a.matched, failed: r2a.failed, errors: r2a.errors }).toEqual({
      created: 1,
      matched: 0,
      failed: 1,
      errors: [{ code: 'unconfirmed', count: 1 }],
    });
    expect(fake.creates.length).toBe(before2 + 1);
    expect(r2a.detail.days[0]!.staff.find((s) => s.staffId === staffBob)).toMatchObject({ booked: false, bookError: 'unconfirmed' });
    expect(r2a.detail.days[0]!.clients.find((c) => c.clientId === clientC)).toMatchObject({ booked: true, bookError: null });

    // Once a sync for that workspace starts after book_error_at and succeeds, retrying creates staffBob and clears bookError.
    await new Promise((r) => setTimeout(r, 15));
    await t.db.query(
      `INSERT INTO clockify_sync_runs (workspace_id, trigger, status, window_start, window_end, started_at, finished_at)
       VALUES ($1, 'manual', 'succeeded', now() - interval '1 day', now() + interval '1 day', clock_timestamp(), clock_timestamp())`,
      [WS],
    );
    const before2b = fake.creates.length;
    const r2 = (await book(prog.id, r2a.detail.version)).json() as ProgramBookResult;
    expect({ created: r2.created, matched: r2.matched, failed: r2.failed, errors: r2.errors }).toEqual({
      created: 1,
      matched: 0,
      failed: 0,
      errors: [],
    });
    expect(fake.creates.length).toBe(before2b + 1);
    expect(r2.detail.days[0]!.staff.find((s) => s.staffId === staffBob)).toMatchObject({ booked: true, bookError: null });
    expect(r2.detail.days[0]!.clients.find((c) => c.clientId === clientC)).toMatchObject({ booked: true, bookError: null });

    // Delete staffBob's Clockify entry in mirror -> can be booked again (old id cleared, new entry created).
    const bobEntryId = r2.detail.days[0]!.staff.find((s) => s.staffId === staffBob)!.entryId!;
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE id = $1`, [bobEntryId]);
    const before3 = fake.creates.length;
    const r3 = (await book(prog.id, r2.detail.version)).json() as ProgramBookResult;
    expect({ created: r3.created, matched: r3.matched, failed: r3.failed }).toEqual({ created: 1, matched: 0, failed: 0 });
    expect(fake.creates.length).toBe(before3 + 1);
    const bobAfterRebook = r3.detail.days[0]!.staff.find((s) => s.staffId === staffBob)!;
    expect(bobAfterRebook.booked).toBe(true);
    expect(bobAfterRebook.entryId).not.toBe(bobEntryId);
  });

  it('refuses concurrent booking, PUT, PATCH and DELETE while a live booking_at claim is held (409 booking_running), and allows stale claims', async () => {
    const prog = await createProg({
      name: 'Claim Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [],
      days: [{ date: '2027-08-02', start: '09:00', minutes: 60, label: null, staffIds: [staffAnn], clients: [] }],
    });

    // Hold a live booking claim.
    await t.db.query(`UPDATE programs SET booking_at = now() WHERE id = $1`, [prog.id]);
    const liveDetail = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;

    const rBook = await book(prog.id, liveDetail.version);
    expect(rBook.statusCode).toBe(409);
    expect(rBook.json().error.code).toBe('booking_running');

    const rPatch = await req('PATCH', `/api/programs/${prog.id}`, h.scheduler!, { name: 'Blocked Rename' });
    expect(rPatch.statusCode).toBe(409);
    expect(rPatch.json().error.code).toBe('booking_running');

    const rPut = await req('PUT', `/api/programs/${prog.id}/plan`, h.scheduler!, {
      version: liveDetail.version,
      clients: [],
      days: [],
    });
    expect(rPut.statusCode).toBe(409);
    expect(rPut.json().error.code).toBe('booking_running');

    const rDel = await req('DELETE', `/api/programs/${prog.id}`, h.scheduler!);
    expect(rDel.statusCode).toBe(409);
    expect(rDel.json().error.code).toBe('booking_running');

    // Stale claim (>10 min old) allows booking again and releases claim cleanly.
    await t.db.query(`UPDATE programs SET booking_at = now() - interval '11 minutes' WHERE id = $1`, [prog.id]);
    const staleDetail = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    const rOk = await book(prog.id, staleDetail.version);
    expect(rOk.statusCode).toBe(200);
    expect((rOk.json() as ProgramBookResult).created).toBe(1);
  });

  it('computes program checks for planners (therapist checks, dyad/clash, prepaid client_has_session, camp_overlap, room skipped) and omits warnings for non-planners', async () => {
    // Use Brampton (or create it) + a room with capacity 1 to prove room_full is skipped.
    const existingLoc = await t.db.query<{ id: string }>(`SELECT id FROM locations WHERE lower(name) = 'brampton' AND deleted_at IS NULL LIMIT 1`);
    const locId =
      existingLoc.rows[0]?.id ??
      (await t.db.query<{ id: string }>(`INSERT INTO locations (name, clockify_value) VALUES ('Brampton', 'Brampton') RETURNING id`)).rows[0]!.id;
    await t.db.query(`INSERT INTO rooms (location_id, name, clockify_value, capacity) VALUES ($1, 'Tiny Room', 'Tiny Room', 1)`, [locId]);

    // Give staffAnn weekly hours on Monday 13:00-17:00 (outside_hours at 09:00) and Tuesday 08:00-17:00 at Mississauga (wrong_location in Brampton),
    // plus approved time off on Wednesday 2027-08-11.
    // Set staffBob as not_bookable with last_day before the camp date.
    const schedId = (
      await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [staffAnn])
    ).rows[0]!.id;
    await t.db.query(
      `INSERT INTO staff_availability (schedule_id, staff_id, location, weekday, start_time, end_time)
       VALUES ($1, $2, 'Mississauga', 1, '13:00', '17:00'), ($1, $2, 'Mississauga', 2, '08:00', '17:00')`,
      [schedId, staffAnn],
    );
    await t.db.query(
      `INSERT INTO staff_time_off (staff_id, kind, starts_on, ends_on, status) VALUES ($1, 'vacation', '2027-08-11', '2027-08-11', 'approved')`,
      [staffAnn],
    );
    await t.db.query(`UPDATE staff SET booking_status = 'not_bookable', last_day = '2027-07-01' WHERE id = $1`, [staffBob]);

    // Client time off for clientB (prepaid) on 2027-08-09.
    await t.db.query(`INSERT INTO client_time_off (client_id, starts_on, ends_on, reason) VALUES ($1, '2027-08-09', '2027-08-09', 'vacation')`, [clientB]);

    // External live non-cancelled Clockify session for prepaid clientB overlapping 2027-08-09 09:00-12:00 EDT (13:00Z-16:00Z),
    // PLUS a cancelled session (must NOT count) and a deleted session (must NOT count).
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, tags, start_at, end_at, deleted_in_source_at, raw, source_hash)
       VALUES
         ($1, 'ext-b-live', 'p-b', 'u-other-th', 'OT Session', '{}', '2027-08-09T14:00:00Z', '2027-08-09T15:00:00Z', NULL, '{}', 'h'),
         ($1, 'ext-b-cancel-svc', 'p-b', 'u-other-th', 'Cancellation fee', '{}', '2027-08-09T13:30:00Z', '2027-08-09T14:30:00Z', NULL, '{}', 'h'),
         ($1, 'ext-b-cancel-tag', 'p-b', 'u-other-th', 'OT Session', '{Cancelled}', '2027-08-09T13:30:00Z', '2027-08-09T14:30:00Z', NULL, '{}', 'h'),
         ($1, 'ext-b-del', 'p-b', 'u-other-th', 'OT Session', '{}', '2027-08-09T13:30:00Z', '2027-08-09T14:30:00Z', now(), '{}', 'h'),
         ($1, 'ext-ann-busy', 'p-camp', 'u-ann', 'Admin', '{}', '2027-08-09T14:00:00Z', '2027-08-09T15:00:00Z', NULL, '{}', 'h')`,
      [WS],
    );

    // Build program on Monday 2027-08-09 09:00-12:00 EDT in Brampton / Tiny Room (cap 1):
    // - staff: staffAnn (on camp list AND session therapist for clientA + clientC!), staffBob (not_bookable + after last_day)
    // - clients: clientA (session, staffAnn, svcOt), clientC (session, staffAnn, svcOt), clientB (prepaid)
    const prog = await createProg({
      name: 'Checks Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
      location: 'Brampton',
      room: 'Tiny Room',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [
        { clientId: clientA, billing: 'session' },
        { clientId: clientB, billing: 'prepaid' },
        { clientId: clientC, billing: 'session' },
      ],
      days: [
        {
          date: '2027-08-09',
          start: '09:00',
          minutes: 180,
          label: null,
          staffIds: [staffAnn, staffBob],
          clients: [
            { clientId: clientA, staffId: staffAnn, serviceId: svcOt },
            { clientId: clientB },
            { clientId: clientC, staffId: staffAnn, serviceId: svcOt },
          ],
        },
      ],
    });

    // 1. Dyad NOT set (both null) -> clientA and clientC clash on staffAnn (`staff_booked`), PLUS `camp_overlap`.
    const dNotSet = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    const annStaff1 = dNotSet.days[0]!.staff.find((s) => s.staffId === staffAnn)!;
    const bobStaff1 = dNotSet.days[0]!.staff.find((s) => s.staffId === staffBob)!;
    const cA1 = dNotSet.days[0]!.clients.find((c) => c.clientId === clientA)!;
    const cB1 = dNotSet.days[0]!.clients.find((c) => c.clientId === clientB)!;
    const cC1 = dNotSet.days[0]!.clients.find((c) => c.clientId === clientC)!;

    // Therapist Ann: outside_hours + staff_booked (from ext-ann-busy, count=1; NOT flagged by clientA/clientC!); NO dyad, NO room_full.
    expect(annStaff1.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'outside_hours' }),
        { kind: 'staff_booked', drafts: 0, clockify: 1 },
      ]),
    );
    expect(annStaff1.warnings!.some((w) => w.kind === 'dyad' || w.kind === 'room_full' || w.kind === 'client_away')).toBe(false);

    // Therapist Bob: not_employed (after_last_day) + not_bookable; NO room_full.
    expect(bobStaff1.warnings).toEqual(
      expect.arrayContaining([
        { kind: 'not_employed', when: 'after_last_day', date: '2027-07-01' },
        { kind: 'not_bookable' },
      ]),
    );

    // Prepaid clientB: client_away + client_has_session (count: 1, ignoring cancelled & deleted!).
    expect(cB1.warnings).toEqual(
      expect.arrayContaining([
        { kind: 'client_away', reason: 'vacation' },
        { kind: 'client_has_session', count: 1 },
      ]),
    );

    // Session clientA & clientC with dyad unset: staff_booked clash (NOT dyad), camp_overlap, NO room_full.
    expect(cA1.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'staff_booked' }), { kind: 'camp_overlap' }]));
    expect(cA1.warnings!.some((w) => w.kind === 'dyad' || w.kind === 'room_full')).toBe(false);
    expect(cC1.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'staff_booked' }), { kind: 'camp_overlap' }]));

    // Ann as a group program account: her other session and several clients at once are fine; everything else is still checked.
    await t.db.query(`UPDATE clinic_settings SET group_staff_ids = ARRAY[$1::uuid]`, [staffAnn]);
    const dGroup = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    const annGroup = dGroup.days[0]!.staff.find((s) => s.staffId === staffAnn)!.warnings!.map((w) => w.kind);
    const cAGroup = dGroup.days[0]!.clients.find((c) => c.clientId === clientA)!.warnings!.map((w) => w.kind);
    expect(annGroup).toContain('outside_hours');
    expect([...annGroup, ...cAGroup]).not.toContain('staff_booked');
    await t.db.query(`UPDATE clinic_settings SET group_staff_ids = '{}'`);

    // 2. Remove Ann's external busy entry, set dyad = 'yes' on BOTH clientA and clientC -> BOTH come out as 'dyad'!
    await t.db.query(`UPDATE clockify_time_entries SET deleted_in_source_at = now() WHERE clockify_id = 'ext-ann-busy'`);
    await t.db.query(`UPDATE clients SET dyad = 'yes' WHERE id = ANY($1::uuid[])`, [[clientA, clientC]]);

    // Their sessions are OT, which doesn't allow dyads: still a clash, never a dyad.
    const dOt = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    const cAOt = dOt.days[0]!.clients.find((c) => c.clientId === clientA)!;
    expect(cAOt.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'staff_booked' })]));
    expect(cAOt.warnings!.some((w) => w.kind === 'dyad')).toBe(false);

    // Once the service allows dyads, the two Yes clients are a dyad.
    await t.db.query(`UPDATE services SET dyad_allowed = true WHERE id = $1`, [svcOt]);
    const dDyadYes = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    const cADyad = dDyadYes.days[0]!.clients.find((c) => c.clientId === clientA)!;
    const cCDyad = dDyadYes.days[0]!.clients.find((c) => c.clientId === clientC)!;
    expect(cADyad.warnings).toEqual(expect.arrayContaining([{ kind: 'dyad' }, { kind: 'camp_overlap' }]));
    expect(cCDyad.warnings).toEqual(expect.arrayContaining([{ kind: 'dyad' }, { kind: 'camp_overlap' }]));
    expect(cADyad.warnings!.some((w) => w.kind === 'staff_booked')).toBe(false);
    // Ann's camp row has NO staff_booked now (even though Ann has 2 session clients on this same day!).
    expect(dDyadYes.days[0]!.staff.find((s) => s.staffId === staffAnn)!.warnings!.some((w) => w.kind === 'staff_booked')).toBe(false);

    // 3. Book the program -> its own linked entries MUST NOT flag each other as double-booking or client_has_session!
    const booked = (await book(prog.id, planned.version)).json() as ProgramBookResult;
    expect(booked.created).toBe(4); // staffAnn, staffBob, clientA, clientC
    const afterBook = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    expect(afterBook.days[0]!.staff.find((s) => s.staffId === staffAnn)!.warnings!.some((w) => w.kind === 'staff_booked')).toBe(false);
    expect(afterBook.days[0]!.clients.find((c) => c.clientId === clientA)!.warnings!.some((w) => w.kind === 'client_has_session' || w.kind === 'staff_booked')).toBe(false);
    expect(afterBook.days[0]!.clients.find((c) => c.clientId === clientA)!.warnings).toEqual(expect.arrayContaining([{ kind: 'dyad' }, { kind: 'camp_overlap' }]));

    // 4. Role with schedule.plan WITHOUT billing.status (admin_no_billing):
    //    gets therapist warnings + prepaid/client_away + client_has_session, but OMITS session checks (dyad, camp_overlap, etc.)!
    const noBillDetail = (await req('GET', `/api/programs/${prog.id}`, h.noBill!)).json() as ProgramDetail;
    expect(noBillDetail.days[0]!.clients.find((c) => c.clientId === clientB)!.warnings).toEqual(
      expect.arrayContaining([
        { kind: 'client_away', reason: 'vacation' },
        { kind: 'client_has_session', count: 1 },
      ]),
    );
    expect(noBillDetail.days[0]!.clients.find((c) => c.clientId === clientA)!.warnings).toEqual([]);

    // 5. Therapist (appointments.read_own) and Accountant (no schedule.plan) NEVER receive warnings!
    const therRaw = JSON.parse((await req('GET', `/api/programs/${prog.id}`, h.therapist!)).body) as {
      days: { staff: Record<string, unknown>[]; clients: Record<string, unknown>[] }[];
    };
    for (const s of therRaw.days[0]!.staff) expect('warnings' in s).toBe(false);
    for (const c of therRaw.days[0]!.clients) expect('warnings' in c).toBe(false);

    const acctRaw = JSON.parse((await req('GET', `/api/programs/${prog.id}`, h.accountant!)).body) as {
      days: { staff: Record<string, unknown>[]; clients: Record<string, unknown>[] }[];
    };
    for (const s of acctRaw.days[0]!.staff) expect('warnings' in s).toBe(false);
    for (const c of acctRaw.days[0]!.clients) expect('warnings' in c).toBe(false);

    // Clean up staff/client check fixtures.
    await t.db.query(`UPDATE staff SET booking_status = 'open', last_day = NULL WHERE id = $1`, [staffBob]);
    await t.db.query(`UPDATE clients SET dyad = NULL WHERE id = ANY($1::uuid[])`, [[clientA, clientC]]);

    // 6. Verify wrong_location, time_off on therapist rows, and 3-client clash even when all 3 have dyad = 'yes'.
    await t.db.query(`UPDATE clients SET dyad = 'yes' WHERE id = ANY($1::uuid[])`, [[clientA, clientB, clientC]]);
    const extraProg = await createProg({
      name: 'Extra Checks Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
      location: 'Brampton',
    });
    await savePlan(extraProg.id, {
      version: extraProg.version,
      clients: [
        { clientId: clientA, billing: 'session' },
        { clientId: clientB, billing: 'session' },
        { clientId: clientC, billing: 'session' },
      ],
      days: [
        {
          date: '2027-08-10', // Tuesday: staffAnn works 08:00-17:00 at Mississauga -> wrong_location in Brampton; 3 session clients on staffBob -> clash!
          start: '09:00',
          minutes: 120,
          label: null,
          staffIds: [staffAnn],
          clients: [
            { clientId: clientA, staffId: staffBob, serviceId: svcOt },
            { clientId: clientB, staffId: staffBob, serviceId: svcSpeech },
            { clientId: clientC, staffId: staffBob, serviceId: svcOt },
          ],
        },
        {
          date: '2027-08-11', // Wednesday: staffAnn has approved time off -> time_off
          start: '09:00',
          minutes: 120,
          label: null,
          staffIds: [staffAnn],
          clients: [],
        },
      ],
    });
    const extraDetail = (await req('GET', `/api/programs/${extraProg.id}`, h.scheduler!)).json() as ProgramDetail;
    expect(extraDetail.days[0]!.staff[0]!.warnings).toEqual(expect.arrayContaining([{ kind: 'wrong_location', locations: ['Mississauga'] }]));
    expect(extraDetail.days[1]!.staff[0]!.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'time_off' })]));
    // 3 session clients on staffBob at once: clash (`staff_booked`), NOT `dyad`, even though all 3 are dyad='yes'!
    for (const c of extraDetail.days[0]!.clients) {
      expect(c.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'staff_booked' })]));
      expect(c.warnings!.some((w) => w.kind === 'dyad')).toBe(false);
    }
    await t.db.query(`UPDATE clients SET dyad = NULL WHERE id = ANY($1::uuid[])`, [[clientA, clientB, clientC]]);
  });

  it('keeps booking_at held until in-flight workers settle after an unexpected error, then releases it and rethrows', async () => {
    const prog = await createProg({
      name: 'Slow Worker Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [],
      days: [
        { date: '2027-10-04', start: '09:00', minutes: 60, label: null, staffIds: [staffAnn, staffBob], clients: [] },
        { date: '2027-10-05', start: '09:00', minutes: 60, label: null, staffIds: [staffAnn, staffBob], clients: [] },
        { date: '2027-10-06', start: '09:00', minutes: 60, label: null, staffIds: [staffAnn], clients: [] },
      ],
    });

    let resolveBobEntered!: () => void;
    const bobEntered = new Promise<void>((r) => {
      resolveBobEntered = r;
    });
    let resolveReleaseBob!: () => void;
    const releaseBob = new Promise<void>((r) => {
      resolveReleaseBob = r;
    });
    let resolveAnnThrew!: () => void;
    const annThrew = new Promise<void>((r) => {
      resolveAnnThrew = r;
    });

    const createsBefore = fake.creates.length;
    fake.onCreate = async (userId, body) => {
      if (userId === 'u-bob' && body.start === '2027-10-04T13:00:00.000Z') {
        resolveBobEntered();
        await releaseBob;
      } else if (userId === 'u-ann' && body.start === '2027-10-04T13:00:00.000Z') {
        await bobEntered;
        resolveAnnThrew();
        throw new Error('unexpected worker crash');
      }
    };

    try {
      const bookPromise = book(prog.id, planned.version);
      await annThrew;
      // Give the failing worker time to unwind; without settling, finally would already have cleared booking_at.
      await new Promise((r) => setTimeout(r, 40));

      const held = await t.db.query<{ booking_at: Date | null }>(`SELECT booking_at FROM programs WHERE id = $1`, [prog.id]);
      expect(held.rows[0]!.booking_at).not.toBeNull();

      // Concurrent booking attempt is still rejected while u-bob's create is in-flight.
      const concurrent = await book(prog.id, planned.version);
      expect(concurrent.statusCode).toBe(409);
      expect(concurrent.json().error.code).toBe('booking_running');

      resolveReleaseBob();
      const res = await bookPromise;
      expect(res.statusCode).toBe(500);
    } finally {
      fake.onCreate = null;
    }

    // Claim is released once all in-flight workers have settled.
    const released = await t.db.query<{ booking_at: Date | null }>(`SELECT booking_at FROM programs WHERE id = $1`, [prog.id]);
    expect(released.rows[0]!.booking_at).toBeNull();

    // The in-flight u-bob entry finished cleanly and was booked; the 5th queued row (2027-10-06) was not started after abort.
    const detail = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    expect(detail.days[0]!.staff.find((s) => s.staffId === staffBob)!.booked).toBe(true);
    expect(detail.days[0]!.staff.find((s) => s.staffId === staffAnn)!.booked).toBe(false);
    expect(detail.days[2]!.staff[0]!.booked).toBe(false);
    expect(fake.creates.slice(createsBefore).some((c) => c.body.start === '2027-10-06T13:00:00.000Z')).toBe(false);
  });

  it('guards unconfirmed rows until a workspace sync starts after book_error_at and succeeds (then links if found or creates once)', async () => {
    await t.db.query(`DELETE FROM clockify_sync_runs`);
    const prog = await createProg({
      name: 'Unconfirmed Sync Guard Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [
        {
          date: '2027-10-18',
          start: '09:00',
          minutes: 120,
          label: null,
          staffIds: [staffAnn],
          clients: [{ clientId: clientA, staffId: staffBob, serviceId: svcOt }],
        },
      ],
    });
    const dayId = planned.days[0]!.id;

    // Run 1: both staffAnn (camp) and clientA (session) fail with unknown_outcome -> 'unconfirmed'.
    fake.failNext = () => new ClockifyError('No answer.', null, 'unknown_outcome');
    const r1 = (await book(prog.id, planned.version)).json() as ProgramBookResult;
    fake.failNext = null;
    expect({ created: r1.created, matched: r1.matched, failed: r1.failed, errors: r1.errors }).toEqual({
      created: 0,
      matched: 0,
      failed: 2,
      errors: [{ code: 'unconfirmed', count: 2 }],
    });

    const staffErrBefore = (
      await t.db.query<{ book_error_at: Date | null }>(`SELECT book_error_at FROM program_day_staff WHERE day_id = $1 AND staff_id = $2`, [dayId, staffAnn])
    ).rows[0]!.book_error_at;
    const clientErrBefore = (
      await t.db.query<{ book_error_at: Date | null }>(
        `SELECT pdc.book_error_at FROM program_day_clients pdc JOIN program_clients pc ON pc.id = pdc.program_client_id WHERE pdc.day_id = $1 AND pc.client_id = $2`,
        [dayId, clientA],
      )
    ).rows[0]!.book_error_at;
    expect(staffErrBefore).not.toBeNull();
    expect(clientErrBefore).not.toBeNull();

    // Non-qualifying sync runs: started BEFORE book_error_at (even if finished after), failed, running, and other workspace.
    await t.db.query(
      `INSERT INTO clockify_sync_runs (workspace_id, trigger, status, window_start, window_end, started_at, finished_at)
       VALUES
         ($1, 'manual', 'succeeded', now() - interval '1 day', now() + interval '1 day', $3::timestamptz - interval '5 seconds', $3::timestamptz + interval '5 seconds'),
         ($1, 'manual', 'failed',    now() - interval '1 day', now() + interval '1 day', $3::timestamptz + interval '5 seconds', $3::timestamptz + interval '6 seconds'),
         ($1, 'manual', 'running',   now() - interval '1 day', now() + interval '1 day', $3::timestamptz + interval '5 seconds', NULL),
         ($2, 'manual', 'succeeded', now() - interval '1 day', now() + interval '1 day', $3::timestamptz + interval '5 seconds', $3::timestamptz + interval '6 seconds')`,
      [WS, OTHER_WS, staffErrBefore!.toISOString()],
    );

    // Retry without a qualifying sync -> ZERO createEntry calls, rows stay unconfirmed, book_error_at unchanged.
    const beforeNoSync = fake.creates.length;
    const rNoSync = (await book(prog.id, r1.detail.version)).json() as ProgramBookResult;
    expect({ created: rNoSync.created, matched: rNoSync.matched, failed: rNoSync.failed, errors: rNoSync.errors }).toEqual({
      created: 0,
      matched: 0,
      failed: 2,
      errors: [{ code: 'unconfirmed', count: 2 }],
    });
    expect(fake.creates.length).toBe(beforeNoSync);
    const staffErrStill = (
      await t.db.query<{ book_error_at: Date | null }>(`SELECT book_error_at FROM program_day_staff WHERE day_id = $1 AND staff_id = $2`, [dayId, staffAnn])
    ).rows[0]!.book_error_at;
    expect(staffErrStill!.getTime()).toBe(staffErrBefore!.getTime());

    // Simulate a successful sync for WS that started AFTER book_error_at:
    // - Clockify HAD saved staffAnn's camp entry (now in mirror)
    // - Clockify had NOT saved clientA's session entry (absent from mirror)
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, billable, raw, source_hash)
       VALUES ($1, 'synced-unconfirmed-ann', 'p-camp', 'u-ann', 'Camp Group', '2027-10-18T13:00:00Z', '2027-10-18T15:00:00Z', true, '{"tags":[{"_id":"tag-camp"}]}', 'h')`,
      [WS],
    );
    await new Promise((r) => setTimeout(r, 15));
    await t.db.query(
      `INSERT INTO clockify_sync_runs (workspace_id, trigger, status, window_start, window_end, started_at, finished_at)
       VALUES ($1, 'manual', 'succeeded', now() - interval '1 day', now() + interval '1 day', clock_timestamp(), clock_timestamp())`,
      [WS],
    );

    // Retry after qualifying sync -> staffAnn linked (0 calls), clientA created ONCE!
    const beforeAfterSync = fake.creates.length;
    const rAfterSync = (await book(prog.id, rNoSync.detail.version)).json() as ProgramBookResult;
    expect({ created: rAfterSync.created, matched: rAfterSync.matched, failed: rAfterSync.failed, errors: rAfterSync.errors }).toEqual({
      created: 1,
      matched: 1,
      failed: 0,
      errors: [],
    });
    const newCalls = fake.creates.slice(beforeAfterSync);
    expect(newCalls).toHaveLength(1);
    expect(newCalls[0]!.body.projectId).toBe('p-a');
    expect(rAfterSync.detail.days[0]!.staff[0]).toMatchObject({ staffId: staffAnn, booked: true, bookError: null });
    expect(rAfterSync.detail.days[0]!.clients[0]).toMatchObject({ clientId: clientA, booked: true, bookError: null });
    expect(rAfterSync.detail.days[0]!.clients[0]!.notBillable).toBeUndefined();
  });

  it('marks a session client linked to a non-billable entry with notBillable=true for billing.status callers only', async () => {
    const prog = await createProg({
      name: 'Non-Billable Match Camp',
      clientId: campProject,
      serviceId: svcCamp,
      tagId: 'tag-camp',
      tagName: 'Camp',
    });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [
        { clientId: clientA, billing: 'session' },
        { clientId: clientC, billing: 'session' },
        { clientId: clientB, billing: 'prepaid' },
      ],
      days: [
        {
          date: '2027-10-25',
          start: '09:00',
          minutes: 120,
          label: null,
          staffIds: [staffAnn],
          clients: [
            { clientId: clientA, staffId: staffAnn, serviceId: svcOt },
            { clientId: clientC, staffId: staffBob, serviceId: svcOt },
            { clientId: clientB },
          ],
        },
      ],
    });

    // Existing live entries in mirror: clientA is NOT billable; clientC IS billable.
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, billable, raw, source_hash)
       VALUES
         ($1, 'matched-non-billable-a', 'p-a', 'u-ann', 'OT Session', '2027-10-25T13:00:00Z', '2027-10-25T15:00:00Z', false, '{}', 'h'),
         ($1, 'matched-billable-c',     'p-c', 'u-bob', 'OT Session', '2027-10-25T13:00:00Z', '2027-10-25T15:00:00Z', true,  '{}', 'h')`,
      [WS],
    );

    const booked = (await book(prog.id, planned.version)).json() as ProgramBookResult;
    expect({ created: booked.created, matched: booked.matched, failed: booked.failed }).toEqual({ created: 1, matched: 2, failed: 0 });

    // Caller with billing.status sees notBillable: true on clientA, and undefined on billable clientC and prepaid clientB.
    const cABooked = booked.detail.days[0]!.clients.find((c) => c.clientId === clientA)!;
    const cCBooked = booked.detail.days[0]!.clients.find((c) => c.clientId === clientC)!;
    const cBBooked = booked.detail.days[0]!.clients.find((c) => c.clientId === clientB)!;
    expect(cABooked).toMatchObject({ clientId: clientA, booked: true, notBillable: true });
    expect(cCBooked).toMatchObject({ clientId: clientC, booked: true });
    expect('notBillable' in cCBooked).toBe(false);
    expect('notBillable' in cBBooked).toBe(false);

    // Caller without billing.status (admin_no_billing) and therapist (read_own) must NOT see notBillable.
    const noBillRaw = JSON.parse((await req('GET', `/api/programs/${prog.id}`, h.noBill!)).body) as {
      days: { clients: Record<string, unknown>[] }[];
    };
    for (const c of noBillRaw.days[0]!.clients) expect('notBillable' in c).toBe(false);

    const therRaw = JSON.parse((await req('GET', `/api/programs/${prog.id}`, h.therapist!)).body) as {
      days: { clients: Record<string, unknown>[] }[];
    };
    for (const c of therRaw.days[0]!.clients) expect('notBillable' in c).toBe(false);

    // Once the linked entry becomes billable in Clockify, notBillable disappears.
    await t.db.query(`UPDATE clockify_time_entries SET billable = true WHERE clockify_id = 'matched-non-billable-a'`);
    const fixedDetail = (await req('GET', `/api/programs/${prog.id}`, h.scheduler!)).json() as ProgramDetail;
    expect('notBillable' in fixedDetail.days[0]!.clients.find((c) => c.clientId === clientA)!).toBe(false);
  });

  it('warns about and refuses a day the clinic is closed, and gives new entries the default session status', async () => {
    fake.statusDefault = 'Scheduled';
    await t.db.query(`INSERT INTO clinic_holidays (name, on_date, repeats_yearly) VALUES ('Test Closure', '2027-11-02', false)`);
    const prog = await createProg({ name: 'Closure Camp', clientId: campProject, serviceId: svcCamp, tagId: 'tag-camp', tagName: 'Camp' });
    const day = (date: string) => ({ date, start: '13:00', minutes: 180, label: null, staffIds: [staffAnn], clients: [{ clientId: clientA, staffId: staffBob, serviceId: svcOt }] });
    const planned = await savePlan(prog.id, {
      version: prog.version,
      clients: [{ clientId: clientA, billing: 'session' }],
      days: [day('2027-11-01'), day('2027-11-02')],
    });
    const closed = { kind: 'clinic_closed', name: 'Test Closure' };
    expect(planned.days[0]!.staff[0]!.warnings).not.toContainEqual(closed);
    expect(planned.days[1]!.staff[0]!.warnings).toContainEqual(closed);
    expect(planned.days[1]!.clients[0]!.warnings).toContainEqual(closed);

    const before = fake.creates.length;
    const booked = (await book(prog.id, planned.version)).json() as ProgramBookResult;
    expect({ created: booked.created, failed: booked.failed, errors: booked.errors }).toEqual({
      created: 2,
      failed: 2,
      errors: [{ code: 'clinic_closed', count: 2 }],
    });
    const sent = fake.creates.slice(before);
    expect(sent).toHaveLength(2);
    for (const c of sent) expect(c.body.customFields).toContainEqual({ customFieldId: 'f-status', value: 'Scheduled' });
    const { rows } = await t.db.query<{ session_status: string | null }>(
      `SELECT session_status FROM clockify_time_entries WHERE start_at::date = '2027-11-01' AND workspace_id = $1`,
      [WS],
    );
    expect(rows.map((r) => r.session_status)).toEqual(['Scheduled', 'Scheduled']);
    fake.statusDefault = null;
  });
});
