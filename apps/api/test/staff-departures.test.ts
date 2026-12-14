import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { processDepartures } from '../src/lib/staff-departures.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { CSRF, sessionCookie, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-departures';
const TZ = 'America/Toronto';
const DAY = 86_400_000;
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: pw };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: pw };

let t: TestCtx;
let owner: Record<string, string>;
let scheduler: Record<string, string>;
/** The clinic's today, n days on. */
const day = (n: number) => new Date(Date.parse(`${clinicToday(TZ)}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const req = (method: 'GET' | 'PUT' | 'POST' | 'PATCH', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const addStaff = async (name: string) =>
  (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${name}`, name]))
    .rows[0]!.id;
const staffRow = async (id: string) =>
  (await t.db.query(`SELECT active, booking_status, to_char(last_day, 'YYYY-MM-DD') AS last_day FROM staff WHERE id = $1`, [id])).rows[0];
const details = (id: string, body: Record<string, unknown>) =>
  req('PUT', `/api/staff/${id}/details`, owner, { jobTitle: null, clinicStartOn: null, careerStart: null, ...body });
const run = () => t.db.connect().then(async (c) => {
  try {
    await c.query('BEGIN');
    const out = await processDepartures(c, { timeZone: TZ, workspaceIds: [WS], via: 'job' });
    await c.query('COMMIT');
    return out;
  } finally {
    c.release();
  }
});

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS, CLINIC_TIME_ZONE: TZ });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [OWNER, SCHEDULER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
});
afterAll(async () => t?.close());

describe('a last day closes booking to new clients', () => {
  it('setting a last day turns Open into No new clients and says so; other statuses and later saves are left alone', async () => {
    const id = await addStaff('Ana');
    const res = await details(id, { lastDay: day(30) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ bookingStatus: 'no_new_clients', lastDay: day(30), lastDayEffects: { bookingFrom: 'open', setInactive: false, accountTurnedOff: false } });
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.details_updated' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(audit.metadata).toEqual({ changed: ['lastDay', 'bookingStatus'], autoBookingStatus: 'no_new_clients' });

    // Put back to Open by hand: it stays Open while the last day is unchanged.
    const reopened = await details(id, { lastDay: day(30), bookingStatus: 'open' });
    expect(reopened.json()).toMatchObject({ bookingStatus: 'open', lastDayEffects: null });

    // Not bookable stays not bookable.
    const other = await addStaff('Ben');
    await details(other, { bookingStatus: 'not_bookable' });
    expect((await details(other, { lastDay: day(10) })).json()).toMatchObject({ bookingStatus: 'not_bookable', lastDayEffects: null });
  });
});

describe('after the last day', () => {
  it('the job sets them inactive, turns their account off, ends its sessions and notifies, once', async () => {
    const id = await addStaff('Cara');
    await createUser(t.db, THERAPIST, { userId: null, via: 'cli' }).catch(() => {});
    const user = (await t.db.query(`SELECT id FROM users WHERE email = $1`, [THERAPIST.email])).rows[0].id;
    await t.db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [id, user]);
    const login = await t.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { email: THERAPIST.email, password: pw } });
    const therapist = { ...CSRF, cookie: `${t.config.cookie.name}=${sessionCookie(login, t.config.cookie.name)}` };

    // On the last day itself they still work: nothing happens.
    await t.db.query(`UPDATE staff SET last_day = $2::date WHERE id = $1`, [id, day(0)]);
    expect(await run()).toEqual([]);

    // The day after.
    await t.db.query(`UPDATE staff SET last_day = $2::date WHERE id = $1`, [id, day(-1)]);
    expect(await run()).toEqual([{ staffId: id, lastDay: day(-1), accountTurnedOff: true }]);
    expect((await staffRow(id)).active).toBe(false);
    expect((await t.db.query(`SELECT is_active FROM users WHERE id = $1`, [user])).rows[0].is_active).toBe(false);
    expect((await req('GET', '/api/auth/session', therapist)).statusCode).toBe(401);
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.left' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(audit.metadata).toEqual({ lastDay: day(-1), accountTurnedOff: true, bookingFrom: 'open', notified: true, via: 'job' });
    expect((await staffRow(id)).booking_status).toBe('not_bookable');

    // Owners and admins see it in their notifications.
    const list = (await req('POST', '/api/notifications/query', owner, { status: 'open' })).json();
    expect(list.notifications).toContainEqual(
      expect.objectContaining({ kind: 'staff_left', subject: { type: 'staff', id, name: 'Cara' }, service: null, left: { lastDay: day(-1), account: 'turned_off' } }),
    );
    expect((await req('GET', '/api/notifications/summary', owner)).json().open).toBeGreaterThan(0);

    // Once per last day: turned back on by hand, it stays on.
    await t.db.query(`UPDATE staff SET active = true WHERE id = $1`, [id]);
    expect(await run()).toEqual([]);
    expect((await staffRow(id)).active).toBe(true);
  });

  it('a past last day saved now acts right away; owner accounts stay on', async () => {
    const id = await addStaff('Dee');
    const ownerId = (await t.db.query(`SELECT id FROM users WHERE email = $1`, [OWNER.email])).rows[0].id;
    await t.db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [id, ownerId]);
    const res = await details(id, { lastDay: day(-44) });
    expect(res.json()).toMatchObject({ active: false, bookingStatus: 'not_bookable', lastDayEffects: { bookingFrom: 'open', setInactive: true, accountTurnedOff: false } });
    const updated = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.details_updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(updated.metadata).toEqual({ changed: ['lastDay', 'bookingStatus'], autoBookingStatus: 'not_bookable' });
    expect((await t.db.query(`SELECT is_active FROM users WHERE id = $1`, [ownerId])).rows[0].is_active).toBe(true);
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.left' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(audit.metadata).toMatchObject({ accountTurnedOff: false, via: 'save' });
  });
});

describe('inactive means not bookable', () => {
  it('setting someone inactive makes them Not bookable, and booking can’t be changed while they are inactive', async () => {
    const id = await addStaff('Fay');
    await details(id, { bookingStatus: 'no_new_clients' });
    expect((await req('PATCH', `/api/staff/${id}`, owner, { active: false })).statusCode).toBe(200);
    expect(await staffRow(id)).toMatchObject({ active: false, booking_status: 'not_bookable' });
    expect((await details(id, { bookingStatus: 'open' })).json()).toMatchObject({ bookingStatus: 'not_bookable' });
    await t.db.query(`UPDATE staff SET booking_status = 'open' WHERE id = $1`, [id]);
    expect((await staffRow(id)).booking_status).toBe('not_bookable');

    // Back on: still Not bookable until someone changes it.
    await req('PATCH', `/api/staff/${id}`, owner, { active: true });
    expect(await staffRow(id)).toMatchObject({ active: true, booking_status: 'not_bookable' });
    expect((await details(id, { bookingStatus: 'open' })).json()).toMatchObject({ bookingStatus: 'open' });
  });
});

describe('notification settings', () => {
  it('lists the Therapists setting (on by default); owners and admins turn it off, and then no notification is made', async () => {
    expect((await req('GET', '/api/notification-settings', owner)).json()).toEqual({ settings: { staff_left: true, client_left: true } });
    expect((await req('GET', '/api/notification-settings', scheduler)).statusCode).toBe(403);
    expect((await req('PUT', '/api/notification-settings', scheduler, { settings: { staff_left: false, client_left: true } })).statusCode).toBe(403);

    const off = await req('PUT', '/api/notification-settings', owner, { settings: { staff_left: false, client_left: true } });
    expect(off.json()).toEqual({ settings: { staff_left: false, client_left: true } });
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'notification_settings.updated' ORDER BY id DESC LIMIT 1`)).rows[0];
    expect(audit.metadata).toEqual({ changed: ['staff_left'], enabled: [] });
    expect((await req('PUT', '/api/notification-settings', owner, { settings: { nope: true } })).statusCode).toBe(400);

    const id = await addStaff('Eve');
    await t.db.query(`UPDATE staff SET last_day = $2::date WHERE id = $1`, [id, day(-2)]);
    const before = (await t.db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'staff_left'`)).rows[0].n;
    expect(await run()).toHaveLength(1);
    expect((await staffRow(id)).active).toBe(false);
    expect((await t.db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'staff_left'`)).rows[0].n).toBe(before);

    await req('PUT', '/api/notification-settings', owner, { settings: { staff_left: true, client_left: true } });
  });
});
