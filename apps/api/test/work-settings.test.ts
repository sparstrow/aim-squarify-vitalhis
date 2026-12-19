import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES as R, sessionSetting, settingMismatch, type AgreedSchedule, type AvailabilityCheck, type AvailabilityCheckMany, type CalendarResponse, type DraftWeek, type StaffMember } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-settings';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };

// 2027-03-01 is a Monday; clinic time is America/Toronto (UTC-5).
const W = '2027-03-01';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let clinic: string;
let inHome: string;
let ann: string;
let bob: string;
let onlineEntry: string;
let communityEntry: string;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const audits = async () => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.details_updated' ORDER BY id`)).rows.map((r) => r.metadata);
const entry = async (id: string, task: string, tags: string[], start: string, end: string) =>
  (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, tags, start_at, end_at, raw, source_hash)
       VALUES ($1, $2, 'p1', 'u-ann', $3, $4, $5, $6, '{}', 'h') RETURNING id`,
      [WS, id, task, tags, start, end],
    )
  ).rows[0]!.id;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [ADMIN, SCHEDULER]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const svc = async (name: string) => (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, $2, 'client') RETURNING id`, [WS, name])).rows[0]!.id;
  clinic = await svc('ABA Direct - Clinic');
  inHome = await svc('ABA Direct - In home');
  client = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One') RETURNING id`, [WS])).rows[0]!.id;
  for (const s of [clinic, inHome]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, s]);
  const staff = async (u: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name])).rows[0]!.id;
  ann = await staff('u-ann', 'Ann');
  bob = await staff('u-bob', 'Bob');
  onlineEntry = await entry('e1', 'ABA Direct - Online', [], '2027-03-02T15:00:00Z', '2027-03-02T16:00:00Z');
  communityEntry = await entry('e2', 'ABA Direct - In home', ['Community'], '2027-03-03T15:00:00Z', '2027-03-03T16:00:00Z');
  // Off by default (Settings page); these tests are about the checks, so turn it on.
  expect((await req('PUT', '/api/settings', h.admin!, { whereTheyWork: true })).statusCode).toBe(200);
});
afterAll(async () => t?.close());

describe('session setting', () => {
  it('reads the setting from tags first, then the service name', () => {
    expect(sessionSetting('ABA Direct - Clinic', [], R)).toBe('clinic');
    expect(sessionSetting('Speech Therapy - In home', [], R)).toBe('in_home');
    expect(sessionSetting('OT - In-Home', [], R)).toBe('in_home');
    expect(sessionSetting('ABA Direct - Online', [], R)).toBe('online');
    expect(sessionSetting('ABA Direct - In home', ['Unit 411', 'community'], R)).toBe('community');
    expect(sessionSetting('ABA Direct - Clinic', ['School'], R)).toBe('school');
    // Cancellation fees and services that name no setting aren't checked.
    expect(sessionSetting('Cancellation Fee - ABA Clinic', [], R)).toBeNull();
    expect(sessionSetting('ABA Supervision', [], R)).toBeNull();
    expect(sessionSetting(null, [], R)).toBeNull();
    expect(settingMismatch('in_home', ['clinic'])).toBe('in_home');
    expect(settingMismatch('clinic', ['clinic'])).toBeNull();
    expect(settingMismatch('in_home', [])).toBeNull();
    expect(settingMismatch(null, ['clinic'])).toBeNull();
  });
});

describe('where they work', () => {
  it('needs staff.edit, validates, saves in order and audits the change only', async () => {
    expect((await req('PUT', `/api/staff/${ann}/work-settings`, h.scheduler!, { workSettings: ['clinic'] })).statusCode).toBe(403);
    expect((await req('PUT', `/api/staff/${ann}/work-settings`, h.admin!, { workSettings: ['hospital'] })).statusCode).toBe(400);
    expect((await req('PUT', `/api/staff/00000000-0000-0000-0000-000000000000/work-settings`, h.admin!, { workSettings: [] })).statusCode).toBe(404);

    const res = await req('PUT', `/api/staff/${ann}/work-settings`, h.admin!, { workSettings: ['school', 'clinic', 'clinic'] });
    expect(res.statusCode).toBe(200);
    expect((res.json() as StaffMember).workSettings).toEqual(['clinic', 'school']);
    expect(await audits()).toEqual([{ changed: ['workSettings'], settings: 2 }]);
    // Saving the same again writes nothing.
    await req('PUT', `/api/staff/${ann}/work-settings`, h.admin!, { workSettings: ['clinic', 'school'] });
    expect(await audits()).toHaveLength(1);

    await req('PUT', `/api/staff/${ann}/work-settings`, h.admin!, { workSettings: ['clinic'] });
    expect(((await req('GET', `/api/staff/${ann}`, h.scheduler!)).json() as StaffMember).workSettings).toEqual(['clinic']);
    expect(((await req('GET', `/api/staff/${bob}`, h.scheduler!)).json() as StaffMember).workSettings).toEqual([]);
  });

  it('warns the booking form when the service is in a setting they don’t work in', async () => {
    const check = async (staffId: string, setting?: string | null) =>
      (await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId, setting, sessions: [{ start: '2027-03-04T15:00:00Z', end: '2027-03-04T16:00:00Z' }] })).json() as AvailabilityCheckMany;
    expect((await check(ann, 'in_home')).wrongSetting).toBe('in_home');
    expect((await check(ann, 'clinic')).wrongSetting).toBeNull();
    expect((await check(ann, null)).wrongSetting).toBeNull();
    // Bob has no settings set: nothing to check.
    expect((await check(bob, 'in_home')).wrongSetting).toBeNull();
  });

  it('warns the session form, from the form’s setting or the session’s own', async () => {
    const check = async (appointmentId: string, setting?: string | null) => {
      const res = await req('POST', '/api/staff-availability/check', h.scheduler!, {
        appointmentId,
        start: '2027-03-02T15:00:00Z',
        end: '2027-03-02T16:00:00Z',
        ...(setting !== undefined ? { setting } : {}),
      });
      expect(res.statusCode).toBe(200);
      return res.json() as AvailabilityCheck;
    };
    expect((await check(onlineEntry)).wrongSetting).toBe('online');
    expect((await check(communityEntry)).wrongSetting).toBe('community');
    // The form switched the service to a clinic one.
    expect((await check(onlineEntry, 'clinic')).wrongSetting).toBeNull();
  });

  it('gives the calendar each session’s setting and the settings of those who have them', async () => {
    const res = await req('POST', '/api/calendar/query', h.scheduler!, { from: '2027-03-01T05:00:00Z', to: '2027-03-08T05:00:00Z', view: 'staff' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as CalendarResponse;
    expect(body.sessions.map((s) => s.setting).sort()).toEqual(['community', 'online']);
    expect(body.workSettings).toEqual([{ staffId: ann, settings: ['clinic'] }]);
  });

  it('warns on standing and draft sessions with an in-home service', async () => {
    const standing = await req('POST', `/api/clients/${client}/standing-sessions`, h.scheduler!, {
      serviceId: inHome,
      staffId: ann,
      weekday: 5,
      start: '10:00',
      minutes: 60,
      location: null,
      room: null,
      startsOn: W,
      endsOn: null,
    });
    expect(standing.statusCode).toBe(201);
    const s = (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
    expect(s.standing[0]!.warnings).toContainEqual({ kind: 'wrong_setting', setting: 'in_home' });
    // The draft form's therapist list carries their settings, to warn before a session is added.
    expect(s.staff.find((x) => x.id === ann)!.workSettings).toEqual(['clinic']);

    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'empty' })).statusCode).toBe(201);
    const add = async (serviceId: string, start: string) =>
      (await req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, { clientId: client, serviceId, staffId: ann, date: W, start, minutes: 60, location: null, room: null })).json() as DraftWeek;
    await add(inHome, '10:00');
    const d = await add(clinic, '12:00');
    expect(d.sessions.find((x) => x.start === '10:00')!.warnings).toContainEqual({ kind: 'wrong_setting', setting: 'in_home' });
    expect(d.sessions.find((x) => x.start === '12:00')!.warnings.some((w) => w.kind === 'wrong_setting')).toBe(false);
  });

  it('gives the booking form’s therapist picker their settings', async () => {
    const res = await req('GET', '/api/appointments/create-options', h.scheduler!);
    expect(res.statusCode).toBe(200);
    const staff = res.json().staff as { name: string; workSettings: string[] }[];
    expect(staff.map((s) => [s.name, s.workSettings])).toEqual([
      ['Ann', ['clinic']],
      ['Bob', []],
    ]);
  });
});
