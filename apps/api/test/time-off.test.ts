import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-timeoff';
const OTHER_WS = 'ws-other';
const LOC = 'cf-location';
const DAY = 86_400_000;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: 'sched-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };
const LONER = { email: 'loner@example.test', name: 'Loner One', role: 'staff' as const, password: 'loner-password-123' };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct One', role: 'accountant' as const, password: 'acct-password-123' };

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
let loner: Record<string, string>;
let accountant: Record<string, string>;
let anaId: string;
let benId: string;
let sessionId: string;

const now = Date.now();
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers = owner, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

beforeAll(async () => {
  t = await setup(
    { CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30', CLOCKIFY_LOCATION_FIELD_ID: LOC, CLINIC_TIME_ZONE: 'America/Toronto' },
    null,
    fake,
  );
  for (const u of [OWNER, SCHEDULER, STAFF, LONER, ACCOUNTANT]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  loner = await signIn(t, LONER.email, LONER.password);
  accountant = await signIn(t, ACCOUNTANT.email, ACCOUNTANT.password);

  entries = [entry('e1', ANA, 'p-alpha', 'Speech Therapy', now - DAY), entry('e2', BEN, 'p-beta', 'ABA Direct', now - DAY)];
  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
  anaId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u-ana'`)).rows[0]!.id;
  benId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE clockify_user_id = 'u-ben'`)).rows[0]!.id;
  sessionId = (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = 'e1'`)).rows[0]!.id;
  // The Staff One account is Ana.
  await t.db.query(`UPDATE staff SET user_id = (SELECT id FROM users WHERE email = $1) WHERE id = $2`, [STAFF.email, anaId]);
});
afterAll(async () => t?.close());

describe('PUT /api/staff/:id/week-hours', () => {
  const put = (body: unknown, as = owner) => req('PUT', `/api/staff/${anaId}/week-hours`, as, body);

  it('saves the weekly hours goal on its own and audits only that it changed', async () => {
    const res = await put({ minWeekHours: 20, maxWeekHours: 27.5 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: anaId, minWeekHours: 20, maxWeekHours: 27.5 });
    expect(await lastAudit('staff.details_updated')).toEqual({ entity_id: anaId, metadata: { changed: ['weekHours'] } });
    // Only a max is fine; the list carries it.
    expect((await put({ minWeekHours: null, maxWeekHours: 27.5 })).json()).toMatchObject({ minWeekHours: null, maxWeekHours: 27.5 });
    const list = (await req('GET', '/api/staff')).json().staff.find((s: { id: string }) => s.id === anaId);
    expect(list).toMatchObject({ minWeekHours: null, maxWeekHours: 27.5 });
    // Editing the other details leaves it alone.
    await req('PUT', `/api/staff/${anaId}/details`, owner, { jobTitle: 'SLP', clinicStartOn: null, careerStart: null });
    expect((await req('GET', `/api/staff/${anaId}`)).json()).toMatchObject({ minWeekHours: null, maxWeekHours: 27.5 });
    const reset = await put({ minWeekHours: null, maxWeekHours: null });
    expect(reset.json()).toMatchObject({ minWeekHours: null, maxWeekHours: null });
  });

  it('needs staff.edit and sensible hours', async () => {
    expect((await put({ minWeekHours: 20, maxWeekHours: 30 }, scheduler)).statusCode).toBe(403);
    for (const bad of [
      { minWeekHours: 30, maxWeekHours: 20 },
      { minWeekHours: 20.25, maxWeekHours: null },
      { minWeekHours: null, maxWeekHours: 81 },
      { minWeekHours: null, maxWeekHours: 0 },
      { minWeekHours: 20 },
    ]) {
      expect((await put(bad)).statusCode).toBe(400);
    }
    expect((await req('PUT', `/api/staff/00000000-0000-4000-8000-000000000000/week-hours`, owner, { minWeekHours: null, maxWeekHours: null })).statusCode).toBe(404);
  });
});

describe('PUT /api/staff/:id/details', () => {
  it('saves job title, clinic start and career start, and audits only what changed', async () => {
    const res = await req('PUT', `/api/staff/${anaId}/details`, owner, {
      jobTitle: '  Speech-Language   Pathologist ',
      clinicStartOn: '2022-03-14',
      careerStart: { year: 2016, month: 9 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: anaId, jobTitle: 'Speech-Language Pathologist', clinicStartOn: '2022-03-14', careerStart: { year: 2016, month: 9 } });
    expect(await lastAudit('staff.details_updated')).toEqual({ entity_id: anaId, metadata: { changed: ['jobTitle', 'clinicStartOn', 'careerStart'] } });

    // The list carries them too; a year without a month is fine.
    const year = await req('PUT', `/api/staff/${anaId}/details`, owner, { jobTitle: 'Speech-Language Pathologist', clinicStartOn: '2022-03-14', careerStart: { year: 2016, month: null } });
    expect(year.json().careerStart).toEqual({ year: 2016, month: null });
    expect((await lastAudit('staff.details_updated')).metadata).toEqual({ changed: ['careerStart'] });
    const list = (await req('GET', '/api/staff')).json().staff.find((s: { id: string }) => s.id === anaId);
    expect(list).toMatchObject({ jobTitle: 'Speech-Language Pathologist', careerStart: { year: 2016, month: null } });
  });

  it('saves last day, booking status and status note; leaves them as they are when left out', async () => {
    const base = { jobTitle: 'Speech-Language Pathologist', clinicStartOn: '2022-03-14', careerStart: { year: 2016, month: null } };
    const res = await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, lastDay: '2030-12-17', bookingStatus: 'no_new_clients', statusNote: '  Leaving,  hand over by Dec 17 ' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ lastDay: '2030-12-17', bookingStatus: 'no_new_clients', statusNote: 'Leaving, hand over by Dec 17' });
    // The note never goes into the audit log: only which fields changed.
    expect((await lastAudit('staff.details_updated')).metadata).toEqual({ changed: ['lastDay', 'bookingStatus', 'statusNote'] });
    // An older client (only the first three fields) doesn't clear them.
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, jobTitle: 'SLP' })).json()).toMatchObject({ jobTitle: 'SLP', lastDay: '2030-12-17', bookingStatus: 'no_new_clients' });
    const list = (await req('GET', '/api/staff')).json().staff.find((s: { id: string }) => s.id === anaId);
    expect(list).toMatchObject({ lastDay: '2030-12-17', bookingStatus: 'no_new_clients', statusNote: 'Leaving, hand over by Dec 17' });
    // A last day before they joined, an unknown status or a long note are refused.
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, lastDay: '2020-01-01' })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, clinicStartOn: null, jobTitle: 'SLP', careerStart: null })).statusCode).toBe(200);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, bookingStatus: 'maybe' })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, statusNote: 'x'.repeat(201) })).statusCode).toBe(400);
    // Reset.
    const reset = await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, lastDay: null, bookingStatus: 'open', statusNote: null });
    expect(reset.json()).toMatchObject({ lastDay: null, bookingStatus: 'open', statusNote: null });
  });

  it('saves a full name beside the Clockify name; leaves it as it is when left out', async () => {
    const base = { jobTitle: null, clinicStartOn: null, careerStart: null };
    const res = await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, fullName: '  Ana   Maria Lopez ' });
    expect(res.statusCode).toBe(200);
    const { name } = res.json();
    expect(res.json()).toMatchObject({ fullName: 'Ana Maria Lopez' });
    expect((await lastAudit('staff.details_updated')).metadata.changed).toContain('fullName');
    // The Clockify name is untouched, and the list carries the full name.
    const list = (await req('GET', '/api/staff')).json().staff.find((s: { id: string }) => s.id === anaId);
    expect(list).toMatchObject({ name, fullName: 'Ana Maria Lopez' });
    // Left out: kept. Too long: refused. Empty: cleared.
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, jobTitle: 'SLP' })).json().fullName).toBe('Ana Maria Lopez');
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, fullName: 'x'.repeat(121) })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...base, fullName: '  ' })).json().fullName).toBeNull();
  });

  it('needs staff.edit and valid values', async () => {
    const body = { jobTitle: null, clinicStartOn: null, careerStart: null };
    expect((await req('PUT', `/api/staff/${anaId}/details`, scheduler, body)).statusCode).toBe(403);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...body, careerStart: { year: 1800, month: null } })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...body, careerStart: { year: 2020, month: 13 } })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/${anaId}/details`, owner, { ...body, clinicStartOn: '2022-02-30' })).statusCode).toBe(400);
  });
});

describe('time off requests', () => {
  let requestId: string;

  it('a therapist requests their own time off; it waits for approval', async () => {
    const res = await req('POST', '/api/time-off/mine', staff, { kind: 'vacation', startsOn: '2030-01-07', endsOn: '2030-01-09', note: 'PRIVATE-NOTE' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'pending', days: 3, staff: { id: anaId, name: 'Ana (SLP)' }, createdBy: STAFF.name, decidedBy: null });
    requestId = res.json().id;
    const audit = await lastAudit('staff.time_off_requested');
    expect(audit).toEqual({ entity_id: anaId, metadata: { timeOffId: requestId, kind: 'vacation', days: 3, timeBlocks: 0 } });

    const mine = (await req('GET', '/api/time-off/mine', staff)).json();
    expect(mine.staff).toEqual([{ id: anaId, name: 'Ana (SLP)' }]);
    expect(mine.timeOff.map((x: { id: string }) => x.id)).toEqual([requestId]);
  });

  it('time off can be part of a single day, with both times', async () => {
    const ask = (body: Record<string, unknown>) => req('POST', '/api/time-off/mine', staff, { kind: 'personal', startsOn: '2030-02-06', endsOn: '2030-02-06', ...body });
    // Two blocks on one day, sent out of order: stored earliest first.
    const res = await ask({ hours: [{ start: '14:00', end: '24:00' }, { start: '09:00', end: '11:00' }] });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ hours: [{ start: '09:00', end: '11:00' }, { start: '14:00', end: '24:00' }], days: 1, status: 'pending' });
    expect((await lastAudit('staff.time_off_requested'))?.metadata).toEqual({ timeOffId: res.json().id, kind: 'personal', days: 1, timeBlocks: 2 });
    // Times only on a single day, start before end, on 15-minute steps, not overlapping.
    expect((await ask({ endsOn: '2030-02-07', hours: [{ start: '14:00', end: '24:00' }] })).statusCode).toBe(400);
    expect((await ask({ hours: [{ start: '14:00' }] })).statusCode).toBe(400);
    expect((await ask({ hours: [{ start: '15:00', end: '14:00' }] })).statusCode).toBe(400);
    expect((await ask({ hours: [{ start: '14:10', end: '15:00' }] })).statusCode).toBe(400);
    expect((await ask({ hours: [{ start: '09:00', end: '12:00' }, { start: '11:00', end: '13:00' }] })).statusCode).toBe(400);
    expect((await req('DELETE', `/api/time-off/mine/${res.json().id}`, staff)).statusCode).toBe(204);
  });

  it('an account not linked to staff can’t request', async () => {
    const res = await req('POST', '/api/time-off/mine', loner, { kind: 'sick', startsOn: '2030-01-07', endsOn: '2030-01-07' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('not_linked');
    expect((await req('GET', '/api/time-off/mine', loner)).json()).toEqual({ staff: [], timeOff: [] });
  });

  it('the scheduling team sees and decides requests; others can’t', async () => {
    expect((await req('GET', '/api/time-off/requests/summary', scheduler)).json()).toEqual({ pending: 1 });
    const list = (await req('GET', '/api/time-off/requests', scheduler)).json();
    expect(list.pending.map((x: { id: string }) => x.id)).toEqual([requestId]);

    expect((await req('GET', '/api/time-off/requests', staff)).statusCode).toBe(403);
    expect((await req('GET', '/api/time-off/requests', accountant)).statusCode).toBe(403);
    expect((await req('POST', `/api/time-off/${requestId}/decision`, staff, { decision: 'approved' })).statusCode).toBe(403);

    const ok = await req('POST', `/api/time-off/${requestId}/decision`, scheduler, { decision: 'approved' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ status: 'approved', decidedBy: SCHEDULER.name });
    expect(await lastAudit('staff.time_off_approved')).toEqual({ entity_id: anaId, metadata: { timeOffId: requestId, days: 3 } });

    const again = await req('POST', `/api/time-off/${requestId}/decision`, scheduler, { decision: 'declined' });
    expect(again.statusCode).toBe(409);
    const after = (await req('GET', '/api/time-off/requests', scheduler)).json();
    expect(after.pending).toEqual([]);
    expect(after.decided.map((x: { id: string }) => x.id)).toEqual([requestId]);
    // A decided request can't be withdrawn by the therapist.
    expect((await req('DELETE', `/api/time-off/mine/${requestId}`, staff)).statusCode).toBe(409);
  });

  it('a pending request can be withdrawn by its owner only', async () => {
    const res = await req('POST', '/api/time-off/mine', staff, { kind: 'personal', startsOn: '2030-02-01', endsOn: '2030-02-01' });
    const id = res.json().id;
    expect((await req('DELETE', `/api/time-off/mine/${id}`, loner)).statusCode).toBe(404);
    expect((await req('DELETE', `/api/time-off/mine/${id}`, staff)).statusCode).toBe(204);
    expect(await lastAudit('staff.time_off_withdrawn')).toEqual({ entity_id: anaId, metadata: { timeOffId: id } });
    expect((await req('GET', '/api/time-off/requests/summary', scheduler)).json()).toEqual({ pending: 0 });
  });

  it('entries added on a profile are approved as entered and not listed as requests', async () => {
    const res = await req('POST', `/api/staff/${benId}/time-off`, owner, { kind: 'training', startsOn: '2030-03-02', endsOn: '2030-03-02' });
    expect(res.json()).toMatchObject({ status: 'approved', decidedBy: OWNER.name });
    const list = (await req('GET', '/api/time-off/requests', scheduler)).json();
    expect(list.decided.some((x: { id: string }) => x.id === res.json().id)).toBe(false);
  });
});

describe('time off entered on a profile as a request (asked on, notice, owner approval)', () => {
  const add = (body: Record<string, unknown>, as = scheduler) =>
    req('POST', `/api/staff/${benId}/time-off`, as, { kind: 'vacation', startsOn: '2030-04-15', endsOn: '2030-04-19', ...body });
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  /** The clinic's today, n days on. */
  const day = (n: number) => iso(Date.parse(`${clinicToday('America/Toronto')}T00:00:00Z`) + n * DAY);

  it('the scheduling team adds a request waiting for the owner; it shows on calendars as pending', async () => {
    const res = await add({ status: 'pending' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'pending', decidedBy: null, decidedAt: null, createdBy: SCHEDULER.name, requestedOn: day(0) });
    const id = res.json().id;
    expect((await lastAudit('staff.time_off_created'))?.metadata).toMatchObject({ timeOffId: id, status: 'pending', days: 5 });
    // It waits with the therapists' own requests (nav count and Requests list).
    const list = (await req('GET', '/api/time-off/requests', scheduler)).json();
    expect(list.pending.map((x: { id: string }) => x.id)).toContain(id);
    // The calendar carries it as pending, so it shows while booking.
    const cal = await req('POST', '/api/calendar/query', scheduler, { from: '2030-04-14T00:00:00Z', to: '2030-04-21T00:00:00Z', view: 'staff' });
    expect(cal.json().timeOff).toContainEqual(expect.objectContaining({ staffId: benId, startsOn: '2030-04-15', status: 'pending' }));
    // The owner said yes: approved, with who and when.
    const ok = await req('POST', `/api/time-off/${id}/decision`, scheduler, { decision: 'approved' });
    expect(ok.json()).toMatchObject({ status: 'approved', decidedBy: SCHEDULER.name });
    await req('DELETE', `/api/staff/${benId}/time-off/${id}`, scheduler);
  });

  it('the owner said no: the request is declined and leaves the calendar', async () => {
    const id = (await add({ status: 'pending' })).json().id;
    const no = await req('POST', `/api/time-off/${id}/decision`, scheduler, { decision: 'declined' });
    expect(no.json()).toMatchObject({ status: 'declined', decidedBy: SCHEDULER.name });
    expect(await lastAudit('staff.time_off_declined')).toEqual({ entity_id: benId, metadata: { timeOffId: id, days: 5 } });
    const cal = await req('POST', '/api/calendar/query', scheduler, { from: '2030-04-14T00:00:00Z', to: '2030-04-21T00:00:00Z', view: 'staff' });
    expect(cal.json().timeOff.some((x: { startsOn: string }) => x.startsOn === '2030-04-15')).toBe(false);
    await req('DELETE', `/api/staff/${benId}/time-off/${id}`, scheduler);
  });

  it('notice comes from the day it was asked for, which can be changed later', async () => {
    const today = day(0);
    // Asked weeks ago by email, entered today: plenty of notice.
    const past = day(-30);
    const start = day(10);
    const res = await add({ startsOn: start, endsOn: start, requestedOn: past });
    expect(res.json()).toMatchObject({ requestedOn: past, noticeDays: 40, status: 'approved' });
    // Left out: asked today, so 10 days' notice (short against 14).
    const short = await add({ startsOn: start, endsOn: start });
    expect(short.json()).toMatchObject({ requestedOn: today, noticeDays: 10 });
    // Correcting the asked-on date updates the notice and audits only that it changed.
    const fixed = await req('PUT', `/api/staff/${benId}/time-off/${short.json().id}`, scheduler, { kind: 'vacation', startsOn: start, endsOn: start, requestedOn: past });
    expect(fixed.json()).toMatchObject({ requestedOn: past, noticeDays: 40 });
    expect((await lastAudit('staff.time_off_updated'))?.metadata).toEqual({ timeOffId: short.json().id, changed: ['requestedOn'] });
    // Left out on edit: unchanged.
    const kept = await req('PUT', `/api/staff/${benId}/time-off/${short.json().id}`, scheduler, { kind: 'personal', startsOn: start, endsOn: start });
    expect(kept.json()).toMatchObject({ requestedOn: past, kind: 'personal' });
    // Never after today; never a bad date or status.
    const future = await add({ requestedOn: day(2) });
    expect(future.statusCode).toBe(400);
    expect(future.json().error.code).toBe('requested_in_future');
    expect((await add({ requestedOn: '2030-02-30' })).statusCode).toBe(400);
    expect((await add({ status: 'declined' })).statusCode).toBe(400);
    // Therapists' own requests are asked on the day they send them.
    const mine = await req('POST', '/api/time-off/mine', staff, { kind: 'personal', startsOn: start, endsOn: start, requestedOn: past });
    expect(mine.json()).toMatchObject({ requestedOn: today, noticeDays: 10 });
    for (const id of [res.json().id, short.json().id]) await req('DELETE', `/api/staff/${benId}/time-off/${id}`, scheduler);
    await req('DELETE', `/api/time-off/mine/${mine.json().id}`, staff);
  });

  it('an approval date can be entered, changed and cleared; without one it is the day approved in the app', async () => {
    const asked = day(-20);
    const res = await add({ requestedOn: asked, status: 'approved', approvedOn: day(-5) });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: 'approved', approvedOn: day(-5), approvedOnEntered: true });
    const id = res.json().id;
    expect((await lastAudit('staff.time_off_created'))?.metadata).toMatchObject({ timeOffId: id, approvedOnEntered: true });
    // Changed later: only that is audited.
    const body = { kind: 'vacation', startsOn: '2030-04-15', endsOn: '2030-04-19' };
    const moved = await req('PUT', `/api/staff/${benId}/time-off/${id}`, scheduler, { ...body, approvedOn: day(-3) });
    expect(moved.json()).toMatchObject({ approvedOn: day(-3), approvedOnEntered: true });
    expect((await lastAudit('staff.time_off_updated'))?.metadata).toEqual({ timeOffId: id, changed: ['approvedOn'] });
    // Left out: unchanged. Cleared: the day it was approved in the app (today).
    expect((await req('PUT', `/api/staff/${benId}/time-off/${id}`, scheduler, body)).json().approvedOn).toBe(day(-3));
    expect((await req('PUT', `/api/staff/${benId}/time-off/${id}`, scheduler, { ...body, approvedOn: null })).json()).toMatchObject({ approvedOn: day(0), approvedOnEntered: false });
    // Not after today, not before it was asked for, and only for approved time off.
    expect((await req('PUT', `/api/staff/${benId}/time-off/${id}`, scheduler, { ...body, approvedOn: day(1) })).json().error.code).toBe('approved_in_future');
    expect((await req('PUT', `/api/staff/${benId}/time-off/${id}`, scheduler, { ...body, approvedOn: day(-30) })).json().error.code).toBe('approved_before_asked');
    expect((await add({ status: 'pending', approvedOn: day(0) })).json().error.code).toBe('not_approved');
    // Optional: approved without a date shows the day it was approved.
    const plain = await add({ status: 'approved' });
    expect(plain.json()).toMatchObject({ approvedOn: day(0), approvedOnEntered: false });
    // Waiting time off has no approval date.
    const waiting = await add({ status: 'pending' });
    expect(waiting.json().approvedOn).toBeNull();
    for (const x of [id, plain.json().id, waiting.json().id]) await req('DELETE', `/api/staff/${benId}/time-off/${x}`, scheduler);
  });

  it('approved or declined time off can go back to waiting, to undo a mistake', async () => {
    const approved = (await add({ status: 'approved', approvedOn: day(0) })).json();
    const back = await req('POST', `/api/time-off/${approved.id}/decision`, scheduler, { decision: 'pending' });
    expect(back.statusCode).toBe(200);
    expect(back.json()).toMatchObject({ status: 'pending', decidedBy: null, decidedAt: null, approvedOn: null, approvedOnEntered: false });
    expect(await lastAudit('staff.time_off_reopened')).toEqual({ entity_id: benId, metadata: { timeOffId: approved.id, days: 5, from: 'approved' } });
    // It waits with the requests again, and can be decided as usual.
    expect((await req('GET', '/api/time-off/requests', scheduler)).json().pending.map((x: { id: string }) => x.id)).toContain(approved.id);
    expect((await req('POST', `/api/time-off/${approved.id}/decision`, scheduler, { decision: 'pending' })).json().error.code).toBe('already_pending');
    await req('POST', `/api/time-off/${approved.id}/decision`, scheduler, { decision: 'declined' });
    // A decline made by mistake goes back too.
    expect((await req('POST', `/api/time-off/${approved.id}/decision`, owner, { decision: 'pending' })).json().status).toBe('pending');
    expect((await lastAudit('staff.time_off_reopened'))?.metadata).toMatchObject({ from: 'declined' });
    // Only the approvers can.
    expect((await req('POST', `/api/time-off/${approved.id}/decision`, accountant, { decision: 'pending' })).statusCode).toBe(403);
    expect((await req('POST', `/api/time-off/${approved.id}/decision`, staff, { decision: 'pending' })).statusCode).toBe(403);
    await req('DELETE', `/api/staff/${benId}/time-off/${approved.id}`, scheduler);
  });

  it('only staff editors and the scheduling team manage profile time off', async () => {
    expect((await add({}, accountant)).statusCode).toBe(403);
    expect((await add({}, staff)).statusCode).toBe(403);
  });
});

describe('availability on the calendar and in the session form', () => {
  beforeAll(async () => {
    // Mondays 9–5 until Jan 20, 2030; from Jan 21, Tuesdays 10–2.
    const res = await req('POST', `/api/staff/${anaId}/availability/schedules`, owner, {
      label: null,
      startsOn: null,
      endsOn: '2030-01-20',
      blocks: [
        { location: null, weekday: 1, start: '09:00', end: '12:00' },
        { location: null, weekday: 1, start: '12:00', end: '17:00' },
      ],
      primaryLocation: null,
    });
    expect(res.statusCode).toBe(200);
    const next = await req('POST', `/api/staff/${anaId}/availability/schedules`, owner, {
      label: 'Winter',
      startsOn: '2030-01-21',
      endsOn: null,
      blocks: [{ location: null, weekday: 2, start: '10:00', end: '14:00' }],
      primaryLocation: null,
    });
    expect(next.statusCode).toBe(200);
  });

  it('the calendar returns weekly hours and time off (no kind or note) for the staff shown', async () => {
    const res = await req('POST', '/api/calendar/query', scheduler, { from: '2030-01-06T05:00:00.000Z', to: '2030-01-13T05:00:00.000Z', view: 'staff' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.availability.filter((a: { staffId: string }) => a.staffId === anaId)).toEqual([
      {
        staffId: anaId,
        startsOn: null,
        endsOn: '2030-01-20',
        blocks: [
          { weekday: 1, start: '09:00', end: '12:00', location: null },
          { weekday: 1, start: '12:00', end: '17:00', location: null },
        ],
      },
      { staffId: anaId, startsOn: '2030-01-21', endsOn: null, blocks: [{ weekday: 2, start: '10:00', end: '14:00', location: null }] },
    ]);
    expect(body.timeOff).toEqual([{ staffId: anaId, startsOn: '2030-01-07', endsOn: '2030-01-09', hours: [], status: 'approved' }]);

    // The therapist's own calendar gets only their own.
    const own = (await req('POST', '/api/calendar/query', staff, { from: '2030-01-06T05:00:00.000Z', to: '2030-01-13T05:00:00.000Z', view: 'staff' })).json();
    expect(new Set(own.availability.map((a: { staffId: string }) => a.staffId))).toEqual(new Set([anaId]));
  });


  it('shows how many sessions are booked during time off (inside its hours), to move them before approving', async () => {
    // Two of Ana's sessions on Tue Mar 5 2030 (Toronto): 10–11 AM and 3–4 PM.
    const ins = await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, start_at, end_at, duration_seconds, billable, tags, raw, source_hash)
       VALUES ($1, 'booked-1', 'u-ana', '2030-03-05T15:00:00Z', '2030-03-05T16:00:00Z', 3600, true, '{}', '{}', 'x'),
              ($1, 'booked-2', 'u-ana', '2030-03-05T20:00:00Z', '2030-03-05T21:00:00Z', 3600, true, '{}', '{}', 'x')
       RETURNING id`,
      [WS],
    );
    const whole = await req('POST', `/api/staff/${anaId}/time-off`, owner, { kind: 'personal', startsOn: '2030-03-04', endsOn: '2030-03-06' });
    expect(whole.json()).toMatchObject({ bookedSessions: 2 });
    // Off after 2 PM: only the 3 PM session.
    const part = await req('POST', '/api/time-off/mine', staff, { kind: 'personal', startsOn: '2030-03-05', endsOn: '2030-03-05', hours: [{ start: '14:00', end: '24:00' }] });
    expect(part.statusCode).toBe(201);
    const pending = (await req('GET', '/api/time-off/requests', scheduler)).json().pending;
    expect(pending.find((r: { id: string }) => r.id === part.json().id)).toMatchObject({ bookedSessions: 1 });
    const list = (await req('GET', `/api/staff/${anaId}/time-off`, owner)).json().timeOff;
    expect(list.find((r: { id: string }) => r.id === whole.json().id)).toMatchObject({ bookedSessions: 2 });
    // Past time off counts nothing.
    const past = await req('POST', `/api/staff/${anaId}/time-off`, owner, { kind: 'personal', startsOn: '2020-01-01', endsOn: '2020-01-02' });
    expect(past.json()).toMatchObject({ bookedSessions: 0 });

    for (const id of [whole.json().id, past.json().id]) await req('DELETE', `/api/staff/${anaId}/time-off/${id}`, owner);
    await req('DELETE', `/api/time-off/mine/${part.json().id}`, staff);
    await t.db.query(`DELETE FROM clockify_time_entries WHERE id = ANY($1::uuid[])`, [ins.rows.map((r) => r.id)]);
  });
  it('the session form check finds time off and hours outside the weekly ones', async () => {
    const check = async (start: string, end: string) => {
      const res = await req('POST', '/api/staff-availability/check', scheduler, { appointmentId: sessionId, start, end });
      expect(res.statusCode).toBe(200);
      return res.json();
    };
    // Mon Jan 7 2030 is approved time off.
    expect((await check('2030-01-07T15:00:00Z', '2030-01-07T16:00:00Z')).conflict).toEqual({
      kind: 'time_off',
      status: 'approved',
      startsOn: '2030-01-07',
      endsOn: '2030-01-09',
      hours: [],
    });
    // Mon Jan 14, 10:00–11:00 Toronto: inside 09:00–17:00 (two touching blocks).
    expect(await check('2030-01-14T15:00:00Z', '2030-01-14T16:00:00Z')).toEqual({ staffId: anaId, hoursSet: true, conflict: null, booked: 0, travel: null, dyad: null, clientAway: false, serviceHold: null, notOffered: null, standingStaffId: null, closed: null, outsideAvailability: false, wrongSetting: null, excluded: false, genderRule: false, keep: null, notice: false });
    // 11:30–12:30 spans the two blocks: still fine.
    expect((await check('2030-01-14T16:30:00Z', '2030-01-14T17:30:00Z')).conflict).toBeNull();
    // 16:30–17:30 runs past 17:00.
    expect((await check('2030-01-14T21:30:00Z', '2030-01-14T22:30:00Z')).conflict).toEqual({ kind: 'outside_hours', hours: [{ start: '09:00', end: '17:00' }] });
    // Tuesday: no hours at all.
    expect((await check('2030-01-15T15:00:00Z', '2030-01-15T16:00:00Z')).conflict).toEqual({ kind: 'outside_hours', hours: [] });
    // From Jan 21 the winter schedule applies: Monday is off, Tuesday 10–2 is open.
    expect((await check('2030-01-28T15:00:00Z', '2030-01-28T16:00:00Z')).conflict).toEqual({ kind: 'outside_hours', hours: [] });
    expect((await check('2030-01-29T15:00:00Z', '2030-01-29T16:00:00Z')).conflict).toBeNull();

    // Off Tue Jan 29 at 10:30–11:00 and from noon (entered on the profile, so approved):
    // 10–10:30 stays fine, 10:30–11 and 1–2 PM are time off.
    const hours = [
      { start: '10:30', end: '11:00' },
      { start: '12:00', end: '24:00' },
    ];
    const off = await req('POST', `/api/staff/${anaId}/time-off`, owner, { kind: 'personal', startsOn: '2030-01-29', endsOn: '2030-01-29', hours });
    expect(off.statusCode).toBe(201);
    expect((await check('2030-01-29T15:00:00Z', '2030-01-29T15:30:00Z')).conflict).toBeNull();
    expect((await check('2030-01-29T15:30:00Z', '2030-01-29T16:00:00Z')).conflict).toMatchObject({ kind: 'time_off', hours });
    expect((await check('2030-01-29T18:00:00Z', '2030-01-29T19:00:00Z')).conflict).toEqual({
      kind: 'time_off',
      status: 'approved',
      startsOn: '2030-01-29',
      endsOn: '2030-01-29',
      hours,
    });
    const cal = (await req('POST', '/api/calendar/query', scheduler, { from: '2030-01-27T05:00:00.000Z', to: '2030-02-03T05:00:00.000Z', view: 'staff' })).json();
    expect(cal.timeOff).toEqual([{ staffId: anaId, startsOn: '2030-01-29', endsOn: '2030-01-29', hours, status: 'approved' }]);

    // Editing replaces the blocks; going back to a whole day clears them.
    const put = await req('PUT', `/api/staff/${anaId}/time-off/${off.json().id}`, owner, { kind: 'personal', startsOn: '2030-01-29', endsOn: '2030-01-29', hours: [{ start: '16:00', end: '17:00' }] });
    expect(put.json()).toMatchObject({ hours: [{ start: '16:00', end: '17:00' }] });
    expect((await lastAudit('staff.time_off_updated'))?.metadata).toEqual({ timeOffId: off.json().id, changed: ['times'] });
    expect((await check('2030-01-29T18:00:00Z', '2030-01-29T19:00:00Z')).conflict).toBeNull();
    const whole = await req('PUT', `/api/staff/${anaId}/time-off/${off.json().id}`, owner, { kind: 'personal', startsOn: '2030-01-29', endsOn: '2030-01-29', hours: [] });
    expect(whole.json()).toMatchObject({ hours: [] });
    expect((await req('DELETE', `/api/staff/${anaId}/time-off/${off.json().id}`, owner)).statusCode).toBe(204);

    expect((await req('POST', '/api/staff-availability/check', staff, { appointmentId: sessionId, start: '2030-01-14T15:00:00Z', end: '2030-01-14T16:00:00Z' })).statusCode).toBe(403);
  });
});
