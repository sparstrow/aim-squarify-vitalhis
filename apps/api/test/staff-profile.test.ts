import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-profile';
const OTHER_WS = 'ws-other';
const LOC = 'cf-location';
const DAY = 86_400_000;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: 'sched-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };

const projects: ProjectForSync[] = [
  { id: 'p-alpha', name: 'Alpha Client (AC)', archived: false, tasks: [{ name: 'Speech Therapy', active: true, rateCents: null, currency: null }] },
  { id: 'p-beta', name: 'Beta Client (BC)', archived: false, tasks: [{ name: 'ABA Direct', active: true, rateCents: null, currency: null }] },
];

let entries: Record<string, unknown>[] = [];
class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [{ id: LOC, name: 'Location', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null }];
  }
  async detailedReport() {
    return entries;
  }
  async listProjectsForSync() {
    return projects;
  }
  getEntry = (): never => {
    throw new Error('not used');
  };
  updateEntry = async () => {};
  deleteEntry = async () => {};
  createEntry = async (): Promise<never> => {
    throw new Error("not used");
  };
  listProjects = async () => [];
  listTasks = async () => [];
  listTags = async () => [];
}

function entry(id: string, user: [string, string], projectId: string, taskName: string, startMs: number, location?: string) {
  return {
    _id: id,
    description: '',
    userId: user[0],
    userName: user[1],
    projectId,
    projectName: projectId,
    taskId: taskName,
    taskName,
    billable: true,
    timeInterval: { start: new Date(startMs).toISOString(), end: new Date(startMs + 3600_000).toISOString(), duration: 3600 },
    rate: 0,
    amount: 0,
    tags: [],
    ...(location !== undefined ? { customFields: [{ customFieldId: LOC, value: location }] } : {}),
  };
}

const ANA: [string, string] = ['u-ana', 'Ana (SLP)'];
const BEN: [string, string] = ['u-ben', 'Ben (BT)'];

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let scheduler: Record<string, string>;
let staff: Record<string, string>;
let anaId: string;
let benId: string;

const now = Date.now();
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers = owner, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

beforeAll(async () => {
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30', CLOCKIFY_LOCATION_FIELD_ID: LOC },
    null,
    fake,
  );
  for (const u of [OWNER, SCHEDULER, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);

  entries = [
    entry('e1', ANA, 'p-alpha', 'Speech Therapy', now - 2 * DAY, 'Vaughan'),
    entry('e2', ANA, 'p-alpha', 'Speech Therapy', now - DAY, 'brampton'),
    entry('e3', BEN, 'p-beta', 'ABA Direct', now - DAY, 'Oakville'),
  ];
  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });

  // Seed entries that must NOT appear in knownLocations: >365 days old, deleted in source, blank, and another workspace.
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Other Clinic')`, [OTHER_WS]);
  await t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, start_at, raw, source_hash, location, deleted_in_source_at)
     VALUES
       ($1, 'e-old',     now() - interval '400 days', '{}'::jsonb, 'h1', 'Ancient Site', NULL),
       ($1, 'e-deleted', now() - interval '5 days',   '{}'::jsonb, 'h2', 'Deleted Site', now()),
       ($1, 'e-blank',   now() - interval '5 days',   '{}'::jsonb, 'h3', '   ',          NULL),
       ($2, 'e-other',   now() - interval '5 days',   '{}'::jsonb, 'h4', 'Other WS Site', NULL)`,
    [WS, OTHER_WS],
  );

  anaId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u-ana'`)).rows[0]!.id;
  benId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u-ben'`)).rows[0]!.id;
});
afterAll(async () => t?.close());

const EMPTY_SCHEDULE = { label: null, startsOn: null, endsOn: null, blocks: [], primaryLocation: null };

describe('GET /api/staff/:id', () => {
  it('returns one staff member matching the list shape', async () => {
    const listRes = await req('GET', '/api/staff');
    const fromList = listRes.json().staff.find((s: { id: string }) => s.id === anaId);

    const res = await req('GET', `/api/staff/${anaId}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(fromList);
  });

  it('returns 404 for unknown, deleted, or out-of-workspace staff', async () => {
    expect((await req('GET', `/api/staff/${MISSING_ID}`)).statusCode).toBe(404);
    const otherStaff = (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-other', 'Other', now()) RETURNING id`,
        [OTHER_WS],
      )
    ).rows[0]!.id;
    expect((await req('GET', `/api/staff/${otherStaff}`)).statusCode).toBe(404);
  });
});

describe('staff availability', () => {
  const base = () => `/api/staff/${anaId}/availability`;
  const schedules = (body: { schedules: { id: string; startsOn: string | null }[] }) => body.schedules;

  it('returns no schedules with case-insensitively sorted knownLocations from the last 365 days', async () => {
    const res = await req('GET', base());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      schedules: [],
      primaryLocation: null,
      oneLocationPerDay: false,
      knownLocations: ['brampton', 'Oakville', 'Vaughan'],
      requests: [],
    });
  });

  it('adds a schedule with blocks including 24:00, null location and primaryLocation; edits and deletes it', async () => {
    const payload = {
      label: ' Fall 2026 ',
      startsOn: null,
      endsOn: '2026-12-31',
      blocks: [
        { location: 'Vaughan', weekday: 3, start: '09:00', end: '17:00' },
        { location: 'Vaughan', weekday: 1, start: '18:00', end: '24:00' },
        { location: null, weekday: 5, start: '08:30', end: '12:00' },
        { location: 'Mississauga', weekday: 1, start: '09:00', end: '12:15' },
      ],
      primaryLocation: 'Vaughan',
    };
    const post = await req('POST', `${base()}/schedules`, owner, payload);
    expect(post.statusCode).toBe(200);
    const [fall] = schedules(post.json());
    expect(post.json()).toEqual({
      schedules: [
        {
          id: fall!.id,
          label: 'Fall 2026',
          startsOn: null,
          endsOn: '2026-12-31',
          blocks: [
            { location: null, weekday: 5, start: '08:30', end: '12:00' },
            { location: 'Mississauga', weekday: 1, start: '09:00', end: '12:15' },
            { location: 'Vaughan', weekday: 1, start: '18:00', end: '24:00' },
            { location: 'Vaughan', weekday: 3, start: '09:00', end: '17:00' },
          ],
          lockedUntil: null,
        },
      ],
      primaryLocation: 'Vaughan',
      oneLocationPerDay: false,
      knownLocations: ['brampton', 'Mississauga', 'Oakville', 'Vaughan'],
      requests: [],
      outside: { booked: 0, drafts: 0, standing: 0 },
    });
    const { outside: _o, ...saved } = post.json();
    expect((await req('GET', base())).json()).toEqual(saved);

    // Audit metadata records the schedule id and counts only: 480 + 360 + 210 + 195 = 1245 min, 2 named locations.
    const audit = async (action: string) =>
      (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
    expect(await audit('staff.availability_schedule_added')).toEqual({
      entity_type: 'staff',
      entity_id: anaId,
      metadata: { scheduleId: fall!.id, blocks: 4, locations: 2, minutesPerWeek: 1245, outside: 0 },
    });

    // A second schedule from Jan 1; dates may not overlap the first.
    const winter = { label: null, startsOn: '2027-01-01', endsOn: null, blocks: [{ location: null, weekday: 2, start: '10:00', end: '18:00' }], primaryLocation: 'Vaughan' };
    expect((await req('POST', `${base()}/schedules`, owner, { ...winter, startsOn: '2026-12-31' })).statusCode).toBe(409);
    const two = await req('POST', `${base()}/schedules`, owner, winter);
    expect(two.statusCode).toBe(200);
    expect(schedules(two.json()).map((x: { startsOn: string | null }) => x.startsOn)).toEqual([null, '2027-01-01']);
    const winterId = schedules(two.json())[1]!.id;

    // Editing replaces that schedule's hours only; moving its end into the next one is refused.
    const put = await req('PUT', `${base()}/schedules/${fall!.id}`, owner, { ...payload, blocks: [{ location: 'Vaughan', weekday: 1, start: '09:00', end: '10:00' }] });
    expect(put.statusCode).toBe(200);
    expect(schedules(put.json())[0]).toMatchObject({ blocks: [{ location: 'Vaughan', weekday: 1, start: '09:00', end: '10:00' }] });
    expect(schedules(put.json())[1]).toMatchObject({ blocks: winter.blocks });
    expect((await req('PUT', `${base()}/schedules/${fall!.id}`, owner, { ...payload, endsOn: '2027-01-05' })).statusCode).toBe(409);
    expect((await audit('staff.availability_updated'))?.metadata).toEqual({ scheduleId: fall!.id, blocks: 1, locations: 1, minutesPerWeek: 60, outside: 0 });

    // The primary location stays while they have hours anywhere, and goes with the last of them.
    const del = await req('DELETE', `${base()}/schedules/${fall!.id}`, owner);
    expect(del.statusCode).toBe(200);
    expect(del.json()).toMatchObject({ schedules: [{ id: winterId }], primaryLocation: 'Vaughan' });
    expect((await audit('staff.availability_schedule_deleted'))?.metadata).toEqual({ scheduleId: fall!.id, blocks: 1 });
    expect((await req('DELETE', `${base()}/schedules/${fall!.id}`, owner)).statusCode).toBe(404);
    expect((await req('PUT', `${base()}/schedules/${fall!.id}`, owner, winter)).statusCode).toBe(404);
    expect((await req('DELETE', `${base()}/schedules/${winterId}`, owner)).json()).toMatchObject({ schedules: [], primaryLocation: null });
  });

  it('rejects overlapping blocks, primaryLocation without hours, bad times and reversed dates with 400', async () => {
    const add = async (body: Record<string, unknown>) =>
      (await req('POST', `${base()}/schedules`, owner, { label: null, startsOn: null, endsOn: null, primaryLocation: null, ...body })).statusCode;
    // Overlap on Monday across different locations.
    expect(
      await add({
        blocks: [
          { location: 'Vaughan', weekday: 1, start: '09:00', end: '12:00' },
          { location: 'Oakville', weekday: 1, start: '11:30', end: '14:00' },
        ],
      }),
    ).toBe(400);
    // Primary location with no hours.
    expect(await add({ blocks: [{ location: 'Vaughan', weekday: 1, start: '09:00', end: '12:00' }], primaryLocation: 'Oakville' })).toBe(400);
    // Start after or equal to end, and non-15-minute step.
    expect(await add({ blocks: [{ location: null, weekday: 2, start: '12:00', end: '12:00' }] })).toBe(400);
    expect(await add({ blocks: [{ location: null, weekday: 2, start: '09:10', end: '10:00' }] })).toBe(400);
    // Ends before it starts.
    expect(await add({ blocks: [], startsOn: '2027-02-01', endsOn: '2027-01-01' })).toBe(400);
    expect((await req('GET', base())).json().schedules).toEqual([]);
  });

  it('returns 404 for unknown staff', async () => {
    expect((await req('GET', `/api/staff/${MISSING_ID}/availability`)).statusCode).toBe(404);
    expect((await req('POST', `/api/staff/${MISSING_ID}/availability/schedules`, owner, EMPTY_SCHEDULE)).statusCode).toBe(404);
  });
});

describe('staff time off', () => {
  let firstId: string;
  let secondId: string;

  it('creates, lists newest-start-first, updates, soft-deletes, and audits without note text', async () => {
    const secretNote = 'SENSITIVE-NOTE-NEVER-IN-AUDIT';
    const c1 = await req('POST', `/api/staff/${anaId}/time-off`, owner, {
      kind: 'vacation',
      startsOn: '2026-07-01',
      endsOn: '2026-07-05',
      note: secretNote,
    });
    expect(c1.statusCode).toBe(201);
    const body1 = c1.json();
    expect(body1).toMatchObject({
      kind: 'vacation',
      startsOn: '2026-07-01',
      endsOn: '2026-07-05',
      days: 5,
      note: secretNote,
      createdBy: OWNER.name,
    });
    firstId = body1.id;

    const createAudit = (
      await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'staff.time_off_created' ORDER BY id DESC LIMIT 1`)
    ).rows[0];
    expect(createAudit).toEqual({
      entity_type: 'staff',
      entity_id: anaId,
      metadata: { timeOffId: firstId, kind: 'vacation', days: 5, timeBlocks: 0, status: 'approved', noticeDays: expect.any(Number), approvedOnEntered: false },
    });
    expect(JSON.stringify(createAudit.metadata)).not.toContain(secretNote);

    const c2 = await req('POST', `/api/staff/${anaId}/time-off`, owner, {
      kind: 'training',
      startsOn: '2026-09-10',
      endsOn: '2026-09-10',
    });
    expect(c2.statusCode).toBe(201);
    expect(c2.json()).toMatchObject({ kind: 'training', days: 1, note: null });
    secondId = c2.json().id;

    // GET lists newest start first.
    const listRes = await req('GET', `/api/staff/${anaId}/time-off`);
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().timeOff.map((x: { id: string }) => x.id)).toEqual([secondId, firstId]);

    // PUT updates fields, recalculates days, and audits changed field names only (never note text).
    const updatedNote = 'UPDATED-SECRET-NOTE';
    const u1 = await req('PUT', `/api/staff/${anaId}/time-off/${firstId}`, owner, {
      kind: 'personal',
      startsOn: '2026-07-01',
      endsOn: '2026-07-03',
      note: updatedNote,
    });
    expect(u1.statusCode).toBe(200);
    expect(u1.json()).toMatchObject({ id: firstId, kind: 'personal', startsOn: '2026-07-01', endsOn: '2026-07-03', days: 3, note: updatedNote });

    const updateAudit = (
      await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'staff.time_off_updated' ORDER BY id DESC LIMIT 1`)
    ).rows[0];
    expect(updateAudit).toEqual({
      entity_type: 'staff',
      entity_id: anaId,
      metadata: { timeOffId: firstId, changed: ['kind', 'endsOn', 'note'] },
    });
    expect(JSON.stringify(updateAudit.metadata)).not.toContain(updatedNote);

    // Wrong staff member cannot update or delete Ana's time off.
    expect(
      (
        await req('PUT', `/api/staff/${benId}/time-off/${firstId}`, owner, {
          kind: 'other',
          startsOn: '2026-07-01',
          endsOn: '2026-07-01',
        })
      ).statusCode,
    ).toBe(404);
    expect((await req('DELETE', `/api/staff/${benId}/time-off/${firstId}`)).statusCode).toBe(404);

    // DELETE soft-deletes, returns 204, audits, and hides from list.
    const del = await req('DELETE', `/api/staff/${anaId}/time-off/${firstId}`);
    expect(del.statusCode).toBe(204);
    const dbRow = (await t.db.query(`SELECT deleted_at FROM staff_time_off WHERE id = $1`, [firstId])).rows[0];
    expect(dbRow.deleted_at).not.toBeNull();

    const delAudit = (
      await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'staff.time_off_deleted' ORDER BY id DESC LIMIT 1`)
    ).rows[0];
    expect(delAudit).toEqual({
      entity_type: 'staff',
      entity_id: anaId,
      metadata: { timeOffId: firstId },
    });

    // Already-deleted entry returns 404 on PUT and DELETE, and is omitted from GET.
    expect((await req('DELETE', `/api/staff/${anaId}/time-off/${firstId}`)).statusCode).toBe(404);
    expect(
      (
        await req('PUT', `/api/staff/${anaId}/time-off/${firstId}`, owner, {
          kind: 'vacation',
          startsOn: '2026-07-01',
          endsOn: '2026-07-02',
        })
      ).statusCode,
    ).toBe(404);
    expect((await req('GET', `/api/staff/${anaId}/time-off`)).json().timeOff.map((x: { id: string }) => x.id)).toEqual([secondId]);
  });

  it('rejects end-before-start with 400 and unknown staff or time-off ids with 404', async () => {
    expect(
      (
        await req('POST', `/api/staff/${anaId}/time-off`, owner, {
          kind: 'sick',
          startsOn: '2026-08-10',
          endsOn: '2026-08-05',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await req('PUT', `/api/staff/${anaId}/time-off/${secondId}`, owner, {
          kind: 'sick',
          startsOn: '2026-08-10',
          endsOn: '2026-08-05',
        })
      ).statusCode,
    ).toBe(400);

    expect((await req('GET', `/api/staff/${MISSING_ID}/time-off`)).statusCode).toBe(404);
    expect(
      (
        await req('POST', `/api/staff/${MISSING_ID}/time-off`, owner, {
          kind: 'sick',
          startsOn: '2026-08-01',
          endsOn: '2026-08-01',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await req('PUT', `/api/staff/${anaId}/time-off/${MISSING_ID}`, owner, {
          kind: 'sick',
          startsOn: '2026-08-01',
          endsOn: '2026-08-01',
        })
      ).statusCode,
    ).toBe(404);
    expect((await req('DELETE', `/api/staff/${anaId}/time-off/${MISSING_ID}`)).statusCode).toBe(404);
  });
});

describe('permissions and auth', () => {
  it('blocks roles without staff.read and lets scheduler read but not write', async () => {
    const created = (
      await req('POST', `/api/staff/${anaId}/time-off`, owner, {
        kind: 'other',
        startsOn: '2026-10-01',
        endsOn: '2026-10-01',
      })
    ).json();

    // Anonymous -> 401
    expect((await req('GET', `/api/staff/${anaId}`, CSRF)).statusCode).toBe(401);

    // Staff role (no staff.read) -> 403 on all reads and writes
    expect((await req('GET', `/api/staff/${anaId}`, staff)).statusCode).toBe(403);
    expect((await req('GET', `/api/staff/${anaId}/availability`, staff)).statusCode).toBe(403);
    expect((await req('POST', `/api/staff/${anaId}/availability/schedules`, staff, EMPTY_SCHEDULE)).statusCode).toBe(403);
    expect((await req('GET', `/api/staff/${anaId}/time-off`, staff)).statusCode).toBe(403);
    expect((await req('POST', `/api/staff/${anaId}/time-off`, staff, { kind: 'other', startsOn: '2026-10-02', endsOn: '2026-10-02' })).statusCode).toBe(403);
    expect((await req('PUT', `/api/staff/${anaId}/time-off/${created.id}`, staff, { kind: 'other', startsOn: '2026-10-02', endsOn: '2026-10-02' })).statusCode).toBe(403);
    expect((await req('DELETE', `/api/staff/${anaId}/time-off/${created.id}`, staff)).statusCode).toBe(403);

    // Scheduler (staff.read and time_off.approve, no staff.edit) -> 200 on reads, 403 on other
    // writes; time off they may manage (a bad body is 400 and a missing entry 404, not 403).
    expect((await req('GET', `/api/staff/${anaId}`, scheduler)).statusCode).toBe(200);
    expect((await req('GET', `/api/staff/${anaId}/availability`, scheduler)).statusCode).toBe(200);
    expect((await req('GET', `/api/staff/${anaId}/time-off`, scheduler)).statusCode).toBe(200);
    expect((await req('POST', `/api/staff/${anaId}/availability/schedules`, scheduler, EMPTY_SCHEDULE)).statusCode).toBe(403);
    expect((await req('POST', `/api/staff/${anaId}/time-off`, scheduler, { kind: 'nope', startsOn: '2026-10-02', endsOn: '2026-10-02' })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/${anaId}/time-off/${created.id}`, scheduler, { kind: 'nope', startsOn: '2026-10-02', endsOn: '2026-10-02' })).statusCode).toBe(400);
    expect((await req('DELETE', `/api/staff/${anaId}/time-off/00000000-0000-4000-8000-000000000000`, scheduler)).statusCode).toBe(404);

    // Missing CSRF header -> 403
    const { 'x-vitalhis-csrf': _, ...noCsrf } = owner;
    expect((await req('POST', `/api/staff/${anaId}/availability/schedules`, noCsrf, EMPTY_SCHEDULE)).statusCode).toBe(403);
  });
});

describe('calendar staffId filter', () => {
  const from = new Date(now - 7 * DAY).toISOString();
  const to = new Date(now + DAY).toISOString();

  it('returns only that staff member and their sessions, and records staffId in audit metadata', async () => {
    const res = await req('POST', '/api/calendar/query', owner, { from, to, view: 'profile', staffId: anaId });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sessions).toHaveLength(2);
    expect(body.sessions.every((s: { staffId: string }) => s.staffId === anaId)).toBe(true);
    expect(body.staff.map((s: { id: string }) => s.id)).toEqual([anaId]);

    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'calendar.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ view: 'profile', staffId: anaId, sessions: 2, staff: 1, scope: 'all' });
  });

  it('intersects staffId with appointments.read_own for Staff-role accounts', async () => {
    const staffUserId = (await t.db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [STAFF.email])).rows[0]!.id;
    expect((await req('PUT', `/api/staff/${anaId}/user`, owner, { userId: staffUserId })).statusCode).toBe(200);

    // Asking for own linked staff returns their sessions.
    const ownRes = await req('POST', '/api/calendar/query', staff, { from, to, view: 'profile', staffId: anaId });
    expect(ownRes.statusCode).toBe(200);
    expect(ownRes.json().sessions).toHaveLength(2);
    expect(ownRes.json().staff.map((s: { id: string }) => s.id)).toEqual([anaId]);

    // Asking for someone else's staffId returns empty intersection.
    const otherRes = await req('POST', '/api/calendar/query', staff, { from, to, view: 'profile', staffId: benId });
    expect(otherRes.statusCode).toBe(200);
    expect(otherRes.json().sessions).toEqual([]);
    expect(otherRes.json().staff).toEqual([]);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'calendar.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ view: 'profile', staffId: benId, sessions: 0, staff: 0, scope: 'own' });
  });
});
