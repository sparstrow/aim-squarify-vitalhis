import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  notOffered,
  type AgreedSchedule,
  type AvailabilityCheck,
  type AvailabilityCheckMany,
  type NotificationsResponse,
  type ServicesPreview,
  type SlotFinderResult,
  type StaffMember,
  type UpcomingWarnings,
} from '@vitalhis/shared';
import type { ClockifyClient } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Therapists' services are kept by hand, each with an optional first and last day. */

const WS = 'ws-offers';
const pw = 'password-1234';
const TASKS = ['ABA - Clinic', 'ABA - In home', 'Cancellation Fee - ABA'].map((name) => ({ name, active: true, rateCents: null, currency: null }));

let entries: Record<string, unknown>[] = [];
const fake = {
  listWorkspaces: async () => [{ id: WS, name: 'Clinic' }],
  listCustomFields: async () => [],
  detailedReport: async () => entries,
  listProjectsForSync: async () => [{ id: 'p1', name: 'Client One', archived: false, tasks: TASKS }],
  listProjects: async () => [],
  listTasks: async () => TASKS.map((x) => ({ id: x.name, name: x.name })),
} as unknown as ClockifyClient;

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let ann: string;
let client: string;
let clinic: string;
let home: string;
let W = ''; // The Wednesday one to two weeks ahead.

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) => t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const lastAudit = async (action: string) => (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const at = async (date: string, time: string) => (await t.db.query<{ d: Date }>(`SELECT ($1::date + $2::time) AT TIME ZONE $3 AS d`, [date, time, t.config.timeZone])).rows[0]!.d;
/** A session in the fake Clockify, one hour long. */
const book = async (id: string, date: string, time: string, taskName: string, userId = 'u-ann') => {
  const start = await at(date, time);
  return {
    _id: id, description: '', userId, userName: userId === 'u-ann' ? 'Ann' : 'Ben', projectId: 'p1', projectName: 'Client One', taskId: taskName, taskName, billable: true,
    timeInterval: { start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString(), duration: 3600 }, rate: 0, amount: 0,
  };
};
const sync = async () => {
  const [r] = await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
  expect(r!.status).toBe('succeeded');
};

type Row = { id: string; startsOn?: string | null; endsOn?: string | null };
const put = (services: Row[], preview = false, headers = h.admin!) => req('PUT', `/api/staff/${ann}/services${preview ? '?preview=true' : ''}`, headers, { services });
const member = async () => (await req('GET', `/api/staff/${ann}`, h.admin!)).json() as StaffMember;
const listed = async () => (await member()).services.map((s) => [s.name, s.startsOn, s.endedOn]);
const open = async (status: 'open' | 'closed' = 'open') =>
  ((await req('POST', '/api/notifications/query', h.admin!, { status })).json() as NotificationsResponse).notifications.filter((n) => n.kind === 'service_not_offered');
const upcoming = async () => (await req('POST', '/api/appointments/warnings/upcoming', h.scheduler!, { staffId: ann })).json() as UpcomingWarnings;
const agreed = async () => (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_TYPE_FIELD_ID: 'f-type', CLOCKIFY_SYNC_LOOKBACK_DAYS: '30' }, null, fake);
  for (const role of ['admin', 'scheduler', 'staff'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  W = addDays(clinicToday(t.config.timeZone), 7);
  while (new Date(`${W}T00:00:00Z`).getUTCDay() !== 3) W = addDays(W, 1);
  entries = [await book('e1', W, '10:00', 'ABA - In home')];
  await sync();
  // As if it was synced before the lists were kept by hand.
  await t.db.query(`UPDATE clockify_time_entries SET assigned_at = NULL`);
  await t.db.query(`UPDATE notifications SET resolved_at = now(), resolution = 'ignored' WHERE kind = 'service_not_offered'`);
  await t.db.query(`DELETE FROM notifications WHERE kind = 'service_not_offered'`);
  ann = await one(`SELECT id FROM staff WHERE clockify_user_id = 'u-ann'`);
  client = await one(`SELECT id FROM clients WHERE clockify_project_id = 'p1'`);
  clinic = await one(`SELECT id FROM services WHERE name = 'ABA - Clinic'`);
  home = await one(`SELECT id FROM services WHERE name = 'ABA - In home'`);
  await t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 3, '15:00', 60, $4)`, [client, home, ann, addDays(W, -14)]);
  const week = await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'empty') RETURNING id`, [addDays(W, -2)]);
  await t.db.query(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '16:00', 60)`, [week, client, home, ann, addDays(W, 1)]);
});
afterAll(async () => t?.close());

describe('the rule', () => {
  const offers = [{ serviceId: 'a', startsOn: '2027-01-15', endsOn: '2027-06-30' }];
  it('counts the first and the last day', () => {
    expect(notOffered(offers, 'a', '2027-01-14')).toEqual({ reason: 'before', date: '2027-01-15' });
    expect(notOffered(offers, 'a', '2027-01-15')).toBeNull();
    expect(notOffered(offers, 'a', '2027-06-30')).toBeNull();
    expect(notOffered(offers, 'a', '2027-07-01')).toEqual({ reason: 'ended', date: '2027-06-30' });
    expect(notOffered(offers, 'b', '2027-02-01')).toEqual({ reason: 'not_listed', date: null });
  });
  it('checks nothing for someone whose services were never entered, but everything once all are removed', () => {
    expect(notOffered(undefined, 'a', '2027-01-01')).toBeNull();
    expect(notOffered([], 'a', '2027-01-01')).toEqual({ reason: 'not_listed', date: null });
  });
});

describe('the list on the profile', () => {
  it('isn’t filled from sessions, and nothing is flagged until it’s been entered', async () => {
    await sync();
    expect(await listed()).toEqual([]);
    expect(await open()).toEqual([]);
    expect((await upcoming()).sessions.flatMap((s) => s.warnings).filter((w) => w.kind === 'service_not_offered')).toEqual([]);
  });

  it('saves services with dates and audits counts only', async () => {
    expect((await put([{ id: clinic }, { id: home }])).statusCode).toBe(200);
    const res = await put([{ id: clinic, startsOn: '2026-01-15' }, { id: home, endsOn: addDays(W, 30) }]);
    expect(res.statusCode).toBe(200);
    expect(await listed()).toEqual([['ABA - Clinic', '2026-01-15', null], ['ABA - In home', null, addDays(W, 30)]]);
    expect((await lastAudit('staff.updated')).metadata).toEqual({ changed: ['services'], added: 0, removed: 0, dates: 2 });
  });

  it('refuses a last day before the first, a service twice, the scheduler and unknown services', async () => {
    expect((await put([{ id: home, startsOn: '2027-02-01', endsOn: '2027-01-01' }])).statusCode).toBe(400);
    expect((await put([{ id: home }, { id: home }])).statusCode).toBe(400);
    expect((await put([{ id: '00000000-0000-4000-8000-000000000000' }])).statusCode).toBe(400);
    expect((await put([{ id: home }], false, h.staff!)).statusCode).toBe(403);
    expect((await put([{ id: home }], true, h.staff!)).statusCode).toBe(403);
  });
});

describe('ending a service', () => {
  it('lists the sessions it would leave out, and saves nothing', async () => {
    const p = (await put([{ id: clinic }, { id: home, endsOn: addDays(W, -1) }], true)).json() as ServicesPreview;
    expect(p).toMatchObject({ booked: 1, drafts: 1, standing: 1 });
    expect(p.sessions.map((s) => [s.kind, s.date, s.start, s.client, s.service])).toEqual([
      ['standing', W, '15:00', 'Client One', 'ABA - In home'],
      ['booked', W, '10:00', 'Client One', 'ABA - In home'],
      ['draft', addDays(W, 1), '16:00', 'Client One', 'ABA - In home'],
    ]);
    expect((await lastAudit('staff.services_previewed'))).toEqual({ entity_id: ann, metadata: { booked: 1, drafts: 1, standing: 1, listed: 3 } });
    expect((await listed())[1]).toEqual(['ABA - In home', null, addDays(W, 30)]);
  });

  it('lists them too when the last service on the list is removed', async () => {
    expect((await put([], true)).json()).toMatchObject({ booked: 1, drafts: 1, standing: 1 });
  });

  it('leaves out sessions on or before the last day, and ones not offered already', async () => {
    const p = (await put([{ id: clinic }, { id: home, endsOn: W }], true)).json() as ServicesPreview;
    expect([p.booked, p.drafts, p.standing]).toEqual([0, 1, 1]);
    expect(p.sessions[0]!.date).toBe(addDays(W, 7));
    // Same list again: nothing new.
    expect((await put([{ id: clinic }, { id: home, endsOn: addDays(W, 30) }], true)).json()).toEqual({ booked: 0, drafts: 0, standing: 0, sessions: [] });
  });

  it('never stops the save, and every list then flags the sessions', async () => {
    expect((await put([{ id: clinic }, { id: home, endsOn: addDays(W, -1) }])).statusCode).toBe(200);
    const want = { kind: 'service_not_offered', reason: 'ended', date: addDays(W, -1) };
    // Booked: the appointment warnings.
    expect((await upcoming()).sessions.flatMap((s) => s.warnings)).toContainEqual(want);
    // Standing.
    const a = await agreed();
    expect(a.standing[0]!.warnings).toContainEqual(want);
    expect(a.staff.find((s) => s.id === ann)).toMatchObject({ serviceDates: [{ serviceId: home, startsOn: null, endsOn: addDays(W, -1) }] });
    // Draft.
    const week = (await req('GET', `/api/schedule/weeks/${addDays(W, -2)}`, h.scheduler!)).json() as { sessions: { warnings: object[] }[] };
    expect(week.sessions[0]!.warnings).toContainEqual(want);
    // They were known when it was saved: no notification.
    await sync();
    expect(await open()).toEqual([]);
  });

  it('flags a standing session that runs past a later last day', async () => {
    await put([{ id: clinic }, { id: home, endsOn: addDays(W, 60) }]);
    expect((await agreed()).standing[0]!.warnings).toContainEqual({ kind: 'service_not_offered', reason: 'ended', date: addDays(W, 60) });
    expect((await upcoming()).sessions.flatMap((s) => s.warnings).filter((w) => w.kind === 'service_not_offered')).toEqual([]);
  });
});

describe('booking', () => {
  beforeAll(async () => {
    await put([{ id: clinic }, { id: home, endsOn: W }]);
  });
  const services = async (date?: string) => {
    const r = (await req('GET', `/api/appointments/edit-options/services?workspaceId=${WS}&clientId=p1&staffId=${ann}${date ? `&date=${date}` : ''}`, h.scheduler!)).json();
    return r.staffOffers as string[];
  };

  it('lists the services they offer on the session’s date', async () => {
    expect(await services(W)).toEqual(['ABA - Clinic', 'ABA - In home']);
    expect(await services(addDays(W, 1))).toEqual(['ABA - Clinic']);
  });

  it('warns per date, only after the last day, and never for a fee', async () => {
    const check = async (service: string) => {
      const sessions = [];
      for (const d of [W, addDays(W, 7)]) sessions.push({ start: (await at(d, '12:00')).toISOString(), end: (await at(d, '13:00')).toISOString() });
      return ((await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId: ann, projectId: 'p1', service, sessions })).json() as AvailabilityCheckMany).results.map((r) => r.notOffered);
    };
    expect(await check('ABA - In home')).toEqual([null, { reason: 'ended', date: W }]);
    expect(await check('ABA - Clinic')).toEqual([null, null]);
    expect(await check('Cancellation Fee - ABA')).toEqual([null, null]);
  });

  it('warns when a session is moved past the last day', async () => {
    const appointmentId = await one(`SELECT id FROM clockify_time_entries WHERE clockify_id = 'e1'`);
    const move = async (d: string) =>
      ((await req('POST', '/api/staff-availability/check', h.scheduler!, { appointmentId, start: (await at(d, '10:00')).toISOString(), end: (await at(d, '11:00')).toISOString() })).json() as AvailabilityCheck).notOffered;
    expect(await move(W)).toBeNull();
    expect(await move(addDays(W, 1))).toEqual({ reason: 'ended', date: W });
  });

  it('the Slot Finder goes by the date: not at all, or only some of the days', async () => {
    const find = async (date: string, weeks = 1) =>
      ((await req('POST', '/api/slot-finder', h.scheduler!, { serviceId: home, date, weeks, start: '12:00', end: '13:00' })).json() as SlotFinderResult).candidates.find((c) => c.staffId === ann)!;
    expect((await find(addDays(W, 1))).problems).toContainEqual({ kind: 'no_service', dates: [] });
    expect((await find(addDays(W, 1))).group).toBe('cant');
    expect((await find(W, 2)).problems).toContainEqual({ kind: 'no_service', dates: [addDays(W, 7)] });
    expect((await find(W)).problems.some((p) => p.kind === 'no_service')).toBe(false);
  });
});

describe('a session for a service that isn’t on their list', () => {
  const act = (action: string, headers = h.admin!) => req('POST', `/api/staff/${ann}/services/${home}/not-offered`, headers, { action });

  it('opens one notification with the count and days, and doesn’t add the service', async () => {
    await put([{ id: clinic }]);
    await sync();
    expect(await open()).toEqual([]); // e1 was there when it was removed.
    entries.push(await book('e2', addDays(W, 1), '09:00', 'ABA - In home'), await book('e3', addDays(W, 2), '09:00', 'ABA - In home'), await book('fee', addDays(W, 2), '11:00', 'Cancellation Fee - ABA'));
    await sync();
    await sync();
    const list = await open();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ subject: { type: 'staff', name: 'Ann' }, service: { name: 'ABA - In home' }, notOffered: { sessions: 2, firstOn: addDays(W, 1), lastOn: addDays(W, 2) } });
    expect(await listed()).toEqual([['ABA - Clinic', null, null]]);
  });

  it('Ignore keeps the list as it is; only a later session opens another', async () => {
    expect((await act('ignore', h.staff!)).statusCode).toBe(403);
    expect((await act('nope')).statusCode).toBe(400);
    expect((await act('ignore')).statusCode).toBe(200);
    expect((await act('ignore')).statusCode).toBe(404);
    expect((await lastAudit('staff.updated')).metadata).toMatchObject({ via: 'not_offered', review: 'ignore', added: 0 });
    await sync();
    expect(await open()).toEqual([]);
    expect((await open('closed'))[0]!.resolved).toMatchObject({ resolution: 'ignored', by: 'admin' });
    // A session changed to that service counts as new.
    entries.push(await book('e4', addDays(W, 3), '09:00', 'ABA - Clinic'));
    await sync();
    expect(await open()).toEqual([]);
    entries[entries.length - 1] = await book('e4', addDays(W, 3), '09:00', 'ABA - In home');
    await sync();
    expect((await open())[0]!.notOffered!.sessions).toBe(1);
  });

  it('coverage doesn’t open one', async () => {
    const e = await book('cov', addDays(W, 3), '13:00', 'ABA - In home');
    entries.push({ ...e, customFields: [{ customFieldId: 'f-type', value: 'Coverage' }] });
    await sync();
    expect((await open())[0]!.notOffered!.sessions).toBe(1); // e4 only.
    entries.pop();
  });

  it('closes by itself when the session is corrected', async () => {
    entries.pop();
    await sync();
    expect(await open()).toEqual([]);
    expect((await open('closed'))[0]!.resolved).toMatchObject({ resolution: 'not_used', by: null });
  });

  it('Add puts it on their list with no dates, even when it had ended', async () => {
    await put([{ id: clinic }, { id: home, endsOn: addDays(W, -7) }]);
    entries.push(await book('e5', addDays(W, 4), '09:00', 'ABA - In home'));
    await sync();
    expect(await open()).toHaveLength(1);
    const res = await act('add');
    expect(res.statusCode).toBe(200);
    expect(await listed()).toEqual([['ABA - Clinic', null, null], ['ABA - In home', null, null]]);
    expect(await open()).toEqual([]);
    expect((await open('closed'))[0]!.resolved).toMatchObject({ resolution: 'added', by: 'admin' });
  });

  it('closes when someone changes the list by hand', async () => {
    await put([{ id: clinic }]);
    entries.push(await book('e6', addDays(W, 5), '09:00', 'ABA - In home'));
    await sync();
    expect(await open()).toHaveLength(1);
    await put([{ id: clinic }, { id: home }]);
    expect(await open()).toEqual([]);
    expect((await open('closed'))[0]!.resolved!.resolution).toBe('added');
  });
});
