import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, Availability, AvailabilityCheckMany, AvailabilitySaved, HoursPreview, UpcomingWarnings } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Saving weekly hours warns about the sessions left outside them, never refuses; and the preferred location. */

const WS = 'ws-outside';
const pw = 'password-1234';

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let ann: string;
let client: string;
let service: string;
let W = ''; // The Wednesday one to two weeks ahead.

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) => t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
const one = async (sql: string, params: unknown[]) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const lastAudit = async (action: string) => (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const week = (start: string, end: string, location: string | null = null) => [1, 2, 3, 4, 5].map((weekday) => ({ location, weekday, start, end }));
const input = (blocks: ReturnType<typeof week>, more: object = {}) => ({ label: null, startsOn: null, endsOn: null, blocks, primaryLocation: null, ...more });
const url = (id?: string) => `/api/staff/${ann}/availability/schedules${id ? `/${id}` : ''}`;
const availability = async () => (await req('GET', `/api/staff/${ann}/availability`, h.admin!)).json() as Availability;
const upcoming = async () => (await req('POST', '/api/appointments/warnings/upcoming', h.scheduler!, { staffId: ann })).json() as UpcomingWarnings;
const standing = async () => ((await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule).standing;
const session = (date: string, start: string, location: string | null, project = 'p1', task = 'OT - Clinic') =>
  one(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, location, raw, source_hash)
     VALUES ($1, gen_random_uuid()::text, $2, 'u-ann', $3, ($4::date + $5::time) AT TIME ZONE $6, ($4::date + $5::time) AT TIME ZONE $6 + interval '1 hour', $7, '{}', 'h') RETURNING id`,
    [WS, project, task, date, start, t.config.timeZone, location],
  );

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const role of ['admin', 'scheduler'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  W = addDays(clinicToday(t.config.timeZone), 7);
  while (new Date(`${W}T00:00:00Z`).getUTCDay() !== 3) W = addDays(W, 1);
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  service = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  client = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One') RETURNING id`, [WS]);
  ann = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS]);
  await session(W, '10:00', 'Brampton');
  await session(W, '17:00', 'Mississauga');
  // Not a client session: never listed, as in the appointment warnings.
  await session(addDays(W, 1), '18:00', 'Brampton', 'p1', 'Admin');
  await t.db.query(
    `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on) VALUES ($1, $2, $3, 3, '17:00', 60, 'Mississauga', $4)`,
    [client, service, ann, addDays(W, -14)],
  );
  const draftWeek = await one(`INSERT INTO schedule_weeks (week_start, source) VALUES ($1, 'empty') RETURNING id`, [addDays(W, -2)]);
  await t.db.query(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '17:00', 60)`, [draftWeek, client, service, ann, addDays(W, 1)]);
});
afterAll(async () => t?.close());

describe('sessions outside new hours', () => {
  it('the preview lists them and saves nothing', async () => {
    const res = await req('POST', `${url()}?preview=true`, h.admin!, input(week('09:00', '16:00')));
    expect(res.statusCode).toBe(200);
    const body = res.json() as HoursPreview;
    expect(body).toMatchObject({ booked: 1, drafts: 1, standing: 1 });
    expect(body.sessions).toEqual([
      expect.objectContaining({ kind: 'standing', start: '17:00', end: '18:00', client: 'Client One', service: 'OT - Clinic', problem: 'outside_hours' }),
      { kind: 'booked', date: W, start: '17:00', end: '18:00', client: 'Client One', service: 'OT - Clinic', location: 'Mississauga', problem: 'outside_hours' },
      expect.objectContaining({ kind: 'draft', date: addDays(W, 1), start: '17:00', client: 'Client One' }),
    ]);
    // A client who stopped: their recurring session is only a record.
    await t.db.query(`UPDATE clients SET care_status = 'discharged' WHERE id = $1`, [client]);
    expect((await req('POST', `${url()}?preview=true`, h.admin!, input(week('09:00', '16:00')))).json()).toMatchObject({ booked: 1, standing: 0 });
    await t.db.query(`UPDATE clients SET care_status = 'new' WHERE id = $1`, [client]);
    await req('POST', `${url()}?preview=true`, h.admin!, input(week('09:00', '16:00')));
    expect((await availability()).schedules).toEqual([]);
    // Counts only, never names.
    expect(await lastAudit('staff.availability_previewed')).toEqual({ entity_id: ann, metadata: { booked: 1, drafts: 1, standing: 1, listed: 3 } });
    expect(await lastAudit('staff.availability_schedule_added')).toBeUndefined();
  });

  it('refuses the same things as saving, and is only for people who can edit staff', async () => {
    expect((await req('POST', `${url()}?preview=true`, h.scheduler!, input(week('09:00', '16:00')))).statusCode).toBe(403);
    expect((await req('POST', `${url()}?preview=true`, h.admin!, input(week('16:00', '09:00')))).statusCode).toBe(400);
  });

  it('saving goes through, keeps the sessions, and both warnings lists show them', async () => {
    expect((await upcoming()).sessions).toEqual([]);
    const res = await req('POST', url(), h.admin!, input(week('09:00', '16:00')));
    expect(res.statusCode).toBe(200);
    expect((res.json() as AvailabilitySaved).outside).toEqual({ booked: 1, drafts: 1, standing: 1 });
    expect((await lastAudit('staff.availability_schedule_added')).metadata).toMatchObject({ outside: 3 });
    expect((await t.db.query(`SELECT 1 FROM clockify_time_entries WHERE deleted_in_source_at IS NULL`)).rowCount).toBe(3);
    // Upcoming appointment warnings, and the client's standing session.
    expect((await upcoming()).sessions.map((s) => s.warnings.map((w) => w.kind))).toEqual([['outside_hours']]);
    expect((await standing())[0]!.warnings).toContainEqual({ kind: 'outside_hours', hours: [{ start: '09:00', end: '16:00' }] });
  });

  it('only counts what the change breaks, including the wrong location', async () => {
    const id = (await availability()).schedules[0]!.id;
    const preview = async (blocks: ReturnType<typeof week>, more?: object) => (await req('PUT', `${url(id)}?preview=true`, h.admin!, input(blocks, more))).json() as HoursPreview;
    // The 5 PM ones are already outside.
    expect(await preview(week('09:00', '15:00'))).toEqual({ booked: 0, drafts: 0, standing: 0, sessions: [] });
    expect(await preview(week('09:00', '16:00', 'Mississauga'))).toMatchObject({ booked: 1, standing: 0, sessions: [{ start: '10:00', problem: 'wrong_location' }] });
    // Longer hours clear the warnings.
    await req('PUT', url(id), h.admin!, input(week('09:00', '19:00')));
    expect((await upcoming()).sessions).toEqual([]);
    expect((await standing())[0]!.warnings.filter((w) => w.kind === 'outside_hours')).toEqual([]);
  });

  it('a later schedule flags the standing session from the day it stops fitting', async () => {
    const id = (await availability()).schedules[0]!.id;
    const until = addDays(W, 20);
    await req('PUT', url(id), h.admin!, input(week('09:00', '19:00'), { endsOn: until }));
    const later = input(week('09:00', '16:00'), { startsOn: addDays(until, 1) });
    const { sessions } = (await req('POST', `${url()}?preview=true`, h.admin!, later)).json() as HoursPreview;
    expect(sessions).toMatchObject([{ kind: 'standing', date: addDays(W, 21) }]);
    const saved = await req('POST', url(), h.admin!, later);
    expect((saved.json() as AvailabilitySaved).outside).toEqual({ booked: 0, drafts: 0, standing: 1 });
    expect((await standing())[0]!.warnings).toContainEqual({ kind: 'hours_change', from: addDays(W, 21), problem: 'outside_hours' });
    for (const s of (await availability()).schedules) await req('DELETE', url(s.id), h.admin!);
  });
});

describe('preferred location with hours at any location', () => {
  const place = async () =>
    ((await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId: ann, sessions: [{ start: `${addDays(W, 7)}T17:00:00Z`, end: `${addDays(W, 7)}T18:00:00Z` }] })).json() as AvailabilityCheckMany).results[0]!.workLocation;

  it('is kept, and booking fills it in; sessions elsewhere stay fine', async () => {
    const res = await req('POST', url(), h.admin!, input(week('09:00', '19:00'), { primaryLocation: 'Mississauga' }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ primaryLocation: 'Mississauga', outside: { booked: 0, standing: 0 } });
    expect(await place()).toBe('Mississauga');
    expect((await upcoming()).sessions).toEqual([]);
  });

  it('must be a location we know, and goes when the hours do', async () => {
    const id = (await availability()).schedules[0]!.id;
    expect((await req('PUT', url(id), h.admin!, input(week('09:00', '19:00'), { primaryLocation: 'Nowhere' }))).statusCode).toBe(400);
    expect((await req('PUT', url(id), h.admin!, input(week('09:00', '19:00', 'Brampton'), { primaryLocation: 'Mississauga' }))).statusCode).toBe(400);
    expect((await availability()).primaryLocation).toBe('Mississauga');
    expect((await req('DELETE', url(id), h.admin!)).json()).toMatchObject({ primaryLocation: null });
  });

  it('is kept when the weekly hours are replaced from a day', async () => {
    await req('POST', url(), h.admin!, input(week('09:00', '19:00'), { primaryLocation: 'Mississauga' }));
    await req('PUT', `/api/staff/${ann}/availability/from-date`, h.admin!, { startsOn: clinicToday(t.config.timeZone), endsOn: null, blocks: week('08:00', '19:00') });
    expect((await availability()).primaryLocation).toBe('Mississauga');
    await req('PUT', `/api/staff/${ann}/availability/from-date`, h.admin!, { startsOn: clinicToday(t.config.timeZone), endsOn: null, blocks: week('08:00', '19:00', 'Brampton') });
    // The earlier hours, until yesterday, are at any location: they still hold it.
    expect(await availability()).toMatchObject({ primaryLocation: 'Mississauga', schedules: [{}, {}] });
  });
});
