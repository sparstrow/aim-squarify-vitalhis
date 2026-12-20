import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hoursNowOrNext, needsStaffInfo, STAFF_MISSING, staffMissing, type StaffListResponse, type StaffMember } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-staff-missing';
const pw = 'password-1234';
const today = '2027-03-10';

describe('missing information on staff', () => {
  const base = {
    active: true,
    bookingStatus: 'open',
    lastDay: null,
    services: [],
    hoursSchedules: [],
    minWeekHours: null,
    maxWeekHours: null,
    workSettings: [],
    gender: null,
  } as unknown as StaffMember;
  const of = (over: Partial<StaffMember>, whereTheyWork = true) => staffMissing({ ...base, ...over }, { today, whereTheyWork });

  it('lists everything scheduling needs, and the settings only while the clinic uses them', () => {
    expect(of({})).toEqual([...STAFF_MISSING]);
    expect(of({}, false)).not.toContain('workSettings');
    const filled = { services: [{}], hoursSchedules: [{ startsOn: null, endsOn: null, days: [1] }], minWeekHours: 20, workSettings: ['clinic'], gender: 'female' } as unknown as Partial<StaffMember>;
    expect(of(filled)).toEqual([]);
    expect(of({ ...filled, minWeekHours: null, maxWeekHours: 30 })).toEqual([]);
  });

  it('counts hours that start later, not hours that ended', () => {
    const ended = { startsOn: '2026-01-01', endsOn: '2027-03-09', days: [1] };
    const later = { startsOn: '2027-04-01', endsOn: null, days: [2, 4] };
    const now = { startsOn: '2027-03-10', endsOn: '2027-03-31', days: [5] };
    expect(hoursNowOrNext([ended], today)).toBeNull();
    expect(of({ hoursSchedules: [ended] })).toContain('hours');
    expect(hoursNowOrNext([ended, later], today)).toEqual(later);
    expect(hoursNowOrNext([ended, later, now], today)).toEqual(now);
    expect(of({ hoursSchedules: [later] })).not.toContain('hours');
  });

  it('asks nothing about people nobody is booking', () => {
    expect(of({ active: false })).toEqual([]);
    expect(of({ bookingStatus: 'not_bookable' })).toEqual([]);
    expect(of({ lastDay: '2027-03-09' })).toEqual([]);
    expect(of({ lastDay: today }).length).toBeGreaterThan(0);
    expect(needsStaffInfo({ ...base, bookingStatus: 'no_new_clients' }, today)).toBe(true);
  });
});

describe('staff list: days with hours', () => {
  let t: TestCtx;
  let owner: Record<string, string>;
  beforeAll(async () => {
    t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
    await createUser(t.db, { email: 'owner@example.test', name: 'Owner', role: 'owner', password: pw }, { userId: null, via: 'cli' });
    owner = await signIn(t, 'owner@example.test', pw);
    await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  });
  afterAll(async () => t?.close());

  it('sends the weekdays of approved hours, updates after a save, and exports the new columns', async () => {
    const id = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u1', 'Therapist One', now()) RETURNING id`, [WS])).rows[0]!.id;
    const block = (weekday: number, start: string, end: string) => ({ location: null, weekday, start, end });
    const save = await t.app.inject({
      method: 'POST',
      url: `/api/staff/${id}/availability/schedules`,
      headers: owner,
      payload: { label: null, startsOn: null, endsOn: null, primaryLocation: null, blocks: [block(3, '09:00', '12:00'), block(1, '09:00', '12:00'), block(1, '13:00', '15:00')] },
    });
    expect(save.statusCode).toBeLessThan(300);
    const list = (await t.app.inject({ method: 'GET', url: '/api/staff', headers: owner })).json() as StaffListResponse;
    expect(list.staff[0]!.hoursSchedules).toEqual([{ startsOn: null, endsOn: null, days: [1, 3] }]);

    const columns = ['name', 'missing', 'availability', 'weekHours', 'booking', 'gender', 'workSettings', 'jobTitle', 'joined', 'lastDay'];
    const res = await t.app.inject({ method: 'POST', url: '/api/staff/export', headers: owner, payload: { scope: 'all', columns, ids: [id] } });
    expect(res.statusCode).toBe(200);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.exported' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ count: 1, scope: 'all', columns });
  });
});
