import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closedAt,
  holidayFallsOn,
  HOLIDAYS_MAX,
  type AppointmentBulkResult,
  type AppointmentCreateResult,
  type AvailabilityCheck,
  type AvailabilityCheckMany,
  type CalendarResponse,
  type ClosedDay,
  type CoverResult,
  type DraftPublishResult,
  type DraftWeek,
  type HolidayList,
  type HolidaySessions,
  type SlotFinderResult,
} from '@vitalhis/shared';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { loadClosedDays, nextHolidayDate } from '../src/lib/holidays.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-holidays';
const TZ = 'America/Toronto';
const STATUS_FIELD = 'cf-status';
const LOCATION_FIELD = 'cf-loc';
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: 'sched-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };

// ─── Pure tests ───

describe('holidayFallsOn & nextHolidayDate', () => {
  it('matches one-off and yearly holidays, including Feb 29 and before the first year', () => {
    const oneOff = { date: '2026-07-01', repeatsYearly: false };
    expect(holidayFallsOn(oneOff, '2026-07-01')).toBe(true);
    expect(holidayFallsOn(oneOff, '2027-07-01')).toBe(false);

    const yearly = { date: '2026-12-25', repeatsYearly: true };
    expect(holidayFallsOn(yearly, '2025-12-25')).toBe(false); // before the first year
    expect(holidayFallsOn(yearly, '2026-12-25')).toBe(true);
    expect(holidayFallsOn(yearly, '2027-12-25')).toBe(true);
    expect(holidayFallsOn(yearly, '2027-12-24')).toBe(false);

    const leap = { date: '2024-02-29', repeatsYearly: true };
    expect(holidayFallsOn(leap, '2020-02-29')).toBe(false);
    expect(holidayFallsOn(leap, '2024-02-29')).toBe(true);
    expect(holidayFallsOn(leap, '2028-02-29')).toBe(true);
  });

  it('computes nextHolidayDate for one-off, yearly, and Feb 29 leap years', () => {
    expect(nextHolidayDate({ date: '2026-07-01', repeatsYearly: false }, '2026-07-01')).toBe('2026-07-01');
    expect(nextHolidayDate({ date: '2026-07-01', repeatsYearly: false }, '2026-07-02')).toBeNull();
    expect(nextHolidayDate({ date: '2024-12-25', repeatsYearly: true }, '2026-12-25')).toBe('2026-12-25');
    expect(nextHolidayDate({ date: '2024-12-25', repeatsYearly: true }, '2026-12-26')).toBe('2027-12-25');
    expect(nextHolidayDate({ date: '2028-07-01', repeatsYearly: true }, '2026-07-01')).toBe('2028-07-01');
    expect(nextHolidayDate({ date: '2024-02-29', repeatsYearly: true }, '2025-01-01')).toBe('2028-02-29');
    expect(nextHolidayDate({ date: '2024-02-29', repeatsYearly: true }, '2028-02-29')).toBe('2028-02-29');
    expect(nextHolidayDate({ date: '2024-02-29', repeatsYearly: true }, '2028-03-01')).toBe('2032-02-29');
    expect(nextHolidayDate({ date: '2096-02-29', repeatsYearly: true }, '2096-03-01')).toBe('2104-02-29');
  });
});

describe('closedAt', () => {
  const clinicHalfDay: ClosedDay = { date: '2026-12-24', name: 'Christmas Eve', location: null, locationName: null, start: '13:00', end: '17:00' };
  const bramptonAllDay: ClosedDay = { date: '2026-12-28', name: 'Brampton Maintenance', location: 'Brampton', locationName: 'Brampton', start: null, end: null };
  const clinicAllDay: ClosedDay = { date: '2026-12-25', name: 'Christmas Day', location: null, locationName: null, start: null, end: null };

  it('treats touching part-day edges as open and overlapping times as closed', () => {
    expect(closedAt([clinicHalfDay], { date: '2026-12-24', startMin: 9 * 60, endMin: 13 * 60 }, 'Brampton')).toBeUndefined();
    expect(closedAt([clinicHalfDay], { date: '2026-12-24', startMin: 17 * 60, endMin: 18 * 60 }, 'Brampton')).toBeUndefined();
    expect(closedAt([clinicHalfDay], { date: '2026-12-24', startMin: 12 * 60 + 30, endMin: 13 * 60 + 15 }, 'Brampton')?.name).toBe('Christmas Eve');
    expect(closedAt([clinicHalfDay], { date: '2026-12-24', startMin: 16 * 60 + 45, endMin: 18 * 60 }, null)?.name).toBe('Christmas Eve');
  });

  it('matches location-only holidays only at that location, and clinic holidays for any or null location', () => {
    expect(closedAt([bramptonAllDay], { date: '2026-12-28', startMin: 9 * 60, endMin: 10 * 60 }, '  brampton ')?.name).toBe('Brampton Maintenance');
    expect(closedAt([bramptonAllDay], { date: '2026-12-28', startMin: 9 * 60, endMin: 10 * 60 }, 'Mississauga')).toBeUndefined();
    expect(closedAt([bramptonAllDay], { date: '2026-12-28', startMin: 9 * 60, endMin: 10 * 60 }, null)).toBeUndefined();

    expect(closedAt([clinicAllDay], { date: '2026-12-25', startMin: 9 * 60, endMin: 10 * 60 }, 'Mississauga')?.name).toBe('Christmas Day');
    expect(closedAt([clinicAllDay], { date: '2026-12-25', startMin: 9 * 60, endMin: 10 * 60 }, null)?.name).toBe('Christmas Day');
  });
});

// ─── Integration tests ───

describe('clinic holidays API and scheduling rules', () => {
  let t: TestCtx;
  let owner: Record<string, string>;
  let scheduler: Record<string, string>;
  let staffHeaders: Record<string, string>;

  let bramptonId: string;
  let staffAId: string;
  let staffBId: string;
  let clientId: string;
  let serviceId: string;

  let statusChoices: string[] = ['Completed', 'Holiday', 'Cancellation', 'To Be Confirmed'];
  let failCustomFields = false;
  let clockifyCreates: { userId: string; start: string; end: string; billable: boolean; tagIds: string[]; status: unknown }[] = [];
  let clockifyUpdates: { entryId: string; update: EntryUpdate }[] = [];
  let nextClockifyId = 1;
  const fakeEntries = new Map<string, ApiEntry>();

  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers = owner, payload?: unknown) =>
    t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

  let seq = 0;
  async function insertEntry(opts: {
    day: string;
    start: string;
    end: string;
    userId?: string;
    projectId?: string;
    taskName?: string;
    location?: string | null;
    status?: string | null;
    tags?: string[];
  }) {
    seq += 1;
    const cid = `ce${seq}`;
    const userId = opts.userId ?? 'cua';
    const projectId = opts.projectId ?? 'cp1';
    const taskName = opts.taskName ?? 'ABA Direct - Clinic';
    const location = opts.location ?? null;
    const status = opts.status ?? null;
    const tags = opts.tags ?? [];
    const { rows: bounds } = await t.db.query<{ s: Date; e: Date }>(
      `SELECT ($1 || ' ' || $2)::timestamp AT TIME ZONE $4 AS s, ($1 || ' ' || $3)::timestamp AT TIME ZONE $4 AS e`,
      [opts.day, opts.start, opts.end, TZ],
    );
    const { s, e } = bounds[0]!;
    const customFields: { customFieldId: string; value: unknown }[] = [];
    if (location) customFields.push({ customFieldId: LOCATION_FIELD, value: location });
    if (status) customFields.push({ customFieldId: STATUS_FIELD, value: status });
    const raw = {
      _id: cid,
      projectId,
      taskId: 'ct1',
      billable: true,
      description: '',
      tags: tags.map((name, i) => ({ _id: `tg${i}`, name })),
      timeInterval: { start: s.toISOString(), end: e.toISOString(), duration: Math.round((e.getTime() - s.getTime()) / 1000) },
      customFields,
    };
    fakeEntries.set(cid, {
      id: cid,
      description: '',
      projectId,
      taskId: 'ct1',
      billable: true,
      isLocked: false,
      tagIds: tags.map((_, i) => `tg${i}`),
      timeInterval: { start: s.toISOString(), end: e.toISOString() },
      customFieldValues: customFields,
    });
    const { rows } = await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries
         (workspace_id, clockify_id, clockify_user_id, user_name, clockify_project_id, project_name, clockify_task_id, task_name,
          start_at, end_at, duration_seconds, billable, location, session_status, tags, raw, source_hash)
       VALUES ($1, $2, $3, 'Staff A', $4, 'Client One', 'ct1', $5, $6, $7, $8, true, $9, $10, $11, $12::jsonb, $2)
       RETURNING id`,
      [WS, cid, userId, projectId, taskName, s, e, Math.round((e.getTime() - s.getTime()) / 1000), location, status, tags, JSON.stringify(raw)],
    );
    return { id: rows[0]!.id, clockifyId: cid, startAt: s, endAt: e };
  }

  beforeAll(async () => {
    const fakeClockify: ClockifyClient = {
      listProjects: async () => [{ id: 'cp1', name: 'Client One' }],
      listTasks: async () => [{ id: 'ct1', name: 'ABA Direct - Clinic' }],
      listTags: async () => [{ id: 'tag-hol', name: 'Holiday' }],
      listCustomFields: async () => {
        if (failCustomFields) throw new Error('clockify down');
        return [{ id: STATUS_FIELD, name: 'Session Status', allowedValues: statusChoices, defaultValue: 'Completed' }];
      },
      getEntry: async (_ws: string, entryId: string) => {
        const hit = fakeEntries.get(entryId);
        if (!hit) throw new Error(`missing fake entry ${entryId}`);
        return hit;
      },
      updateEntry: async (_ws: string, entryId: string, update: EntryUpdate) => {
        clockifyUpdates.push({ entryId, update });
        const cur = fakeEntries.get(entryId)!;
        const next: ApiEntry = {
          ...cur,
          projectId: update.projectId,
          taskId: update.taskId,
          billable: update.billable,
          description: update.description,
          tagIds: update.tagIds,
          timeInterval: { start: update.start, end: update.end },
          customFieldValues: update.customFields,
        };
        fakeEntries.set(entryId, next);
        return next;
      },
      createEntry: async (_ws: string, userId: string, entry: EntryUpdate) => {
        clockifyCreates.push({ userId, start: entry.start, end: entry.end, billable: entry.billable, tagIds: entry.tagIds, status: entry.customFields.find((f) => f.customFieldId === STATUS_FIELD)?.value });
        const id = `created-${nextClockifyId++}`;
        const created: ApiEntry = {
          id,
          description: entry.description,
          projectId: entry.projectId,
          taskId: entry.taskId,
          billable: entry.billable,
          isLocked: false,
          tagIds: entry.tagIds,
          timeInterval: { start: entry.start, end: entry.end },
          customFieldValues: entry.customFields,
        };
        fakeEntries.set(id, created);
        return created;
      },
      deleteEntry: async () => {},
      detailedReport: async () => ({ entries: [], total: 0 }),
      listWorkspaceUsers: async () => [],
      listProjectsWithTasks: async () => [],
    } as unknown as ClockifyClient;

    t = await setup(
      {
        CLOCKIFY_API_KEY: 'k',
        CLOCKIFY_WORKSPACE_IDS: WS,
        CLOCKIFY_STATUS_FIELD_ID: STATUS_FIELD,
        CLOCKIFY_LOCATION_FIELD_ID: LOCATION_FIELD,
        CLINIC_TIME_ZONE: TZ,
      },
      null,
      fakeClockify,
    );
    for (const u of [OWNER, SCHEDULER, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
    owner = await signIn(t, OWNER.email, OWNER.password);
    scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
    staffHeaders = await signIn(t, STAFF.email, STAFF.password);

    await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
    const locs = (await t.db.query<{ id: string; name: string }>(`SELECT id, name FROM locations WHERE deleted_at IS NULL ORDER BY name`)).rows;
    bramptonId = locs.find((l) => l.name === 'Brampton')!.id;

    serviceId = (
      await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct - Clinic', 'client') RETURNING id`, [WS])
    ).rows[0]!.id;
    clientId = (
      await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'cp1', 'Client One') RETURNING id`, [WS])
    ).rows[0]!.id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [clientId, serviceId]);

    staffAId = (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, 'cua', 'Staff A', now(), true) RETURNING id`,
        [WS],
      )
    ).rows[0]!.id;
    staffBId = (
      await t.db.query<{ id: string }>(
        `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, 'cub', 'Staff B', now(), true) RETURNING id`,
        [WS],
      )
    ).rows[0]!.id;
    for (const sid of [staffAId, staffBId]) {
      await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source) VALUES ($1, $2, 'user')`, [sid, serviceId]);
      const sched = (await t.db.query<{ id: string }>(`INSERT INTO staff_availability_schedules (staff_id) VALUES ($1) RETURNING id`, [sid])).rows[0]!.id;
      for (let wd = 1; wd <= 5; wd++) {
        await t.db.query(
          `INSERT INTO staff_availability (staff_id, schedule_id, location, weekday, start_time, end_time) VALUES ($1, $2, NULL, $3, '08:00', '18:00')`,
          [sid, sched, wd],
        );
      }
    }
  });
  afterAll(async () => t?.close());

  describe('CRUD, permissions, validation, audit, holidayStatus', () => {
    it('enforces permissions: scheduler can read, therapist cannot read, neither can write', async () => {
      expect((await req('GET', '/api/holidays', scheduler)).statusCode).toBe(200);
      expect((await req('GET', '/api/holidays', staffHeaders)).statusCode).toBe(403);
      expect(
        (await req('POST', '/api/holidays', scheduler, { name: 'Day Off', date: '2029-05-01', repeatsYearly: false, locationId: null, start: null, end: null })).statusCode,
      ).toBe(403);
      expect(
        (await req('POST', '/api/holidays', staffHeaders, { name: 'Day Off', date: '2029-05-01', repeatsYearly: false, locationId: null, start: null, end: null })).statusCode,
      ).toBe(403);
    });

    it('resolves holidayStatus canonically and never fails GET when Clockify is missing or errors', async () => {
      statusChoices = ['Completed', 'HOLIDAY', 'Cancellation'];
      const r1 = (await req('GET', '/api/holidays', owner)).json<HolidayList>();
      expect(r1).toMatchObject({ holidayStatus: 'HOLIDAY', holidayStatusProblem: null });

      statusChoices = ['Completed', 'Cancellation'];
      const r2 = (await req('GET', '/api/holidays', owner)).json<HolidayList>();
      expect(r2).toMatchObject({ holidayStatus: null, holidayStatusProblem: 'no_match' });

      statusChoices = [];
      const r2b = (await req('GET', '/api/holidays', owner)).json<HolidayList>();
      expect(r2b).toMatchObject({ holidayStatus: null, holidayStatusProblem: 'not_set_up' });

      failCustomFields = true;
      const r3 = await req('GET', '/api/holidays', owner);
      expect(r3.statusCode).toBe(200);
      expect(r3.json<HolidayList>()).toMatchObject({ holidayStatus: null, holidayStatusProblem: 'unreadable' });

      failCustomFields = false;
      statusChoices = ['Completed', 'Holiday', 'Cancellation', 'To Be Confirmed'];
    });

    it('creates, updates, soft-deletes holidays, rejects duplicates & bad input, and audits without names', async () => {
      // Unknown location
      expect(
        (await req('POST', '/api/holidays', owner, { name: 'Bad Loc', date: '2029-06-01', repeatsYearly: false, locationId: MISSING_ID, start: null, end: null })).statusCode,
      ).toBe(400);
      // Only one of start/end
      expect(
        (await req('POST', '/api/holidays', owner, { name: 'Half', date: '2029-06-01', repeatsYearly: false, locationId: null, start: '13:00', end: null })).statusCode,
      ).toBe(400);
      // End before start
      expect(
        (await req('POST', '/api/holidays', owner, { name: 'Backwards', date: '2029-06-01', repeatsYearly: false, locationId: null, start: '15:00', end: '13:00' })).statusCode,
      ).toBe(400);

      const secretName = 'Secret Clinic Retreat';
      const created = await req('POST', '/api/holidays', owner, {
        name: secretName,
        date: '2029-07-01',
        repeatsYearly: true,
        locationId: null,
        start: null,
        end: null,
      });
      expect(created.statusCode).toBe(201);
      const list1 = created.json<HolidayList>();
      const h = list1.holidays.find((x) => x.name === secretName)!;
      expect(h).toMatchObject({ date: '2029-07-01', repeatsYearly: true, locationId: null, start: null, end: null, next: '2029-07-01', booked: 0 });
      expect(list1.locations.map((l) => l.name)).toEqual(['Brampton', 'Mississauga']);

      // Duplicate same date + whole clinic -> 409 holiday_exists
      const dup = await req('POST', '/api/holidays', owner, {
        name: 'Another Name',
        date: '2029-07-01',
        repeatsYearly: false,
        locationId: null,
        start: null,
        end: null,
      });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error).toEqual({ code: 'holiday_exists', message: 'There is already a holiday on this date. Change that one instead.' });

      // Same date for a specific location IS allowed alongside whole clinic
      const locRes = await req('POST', '/api/holidays', owner, {
        name: 'Brampton Local',
        date: '2029-07-01',
        repeatsYearly: false,
        locationId: bramptonId,
        start: '13:00',
        end: '24:00',
      });
      expect(locRes.statusCode).toBe(201);
      const locHol = locRes.json<HolidayList>().holidays.find((x) => x.name === 'Brampton Local')!;

      // Update
      const updated = await req('PUT', `/api/holidays/${h.id}`, owner, {
        name: 'Renamed Retreat',
        date: '2029-07-01',
        repeatsYearly: false,
        locationId: null,
        start: '12:00',
        end: '18:00',
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json<HolidayList>().holidays.find((x) => x.id === h.id)).toMatchObject({
        name: 'Renamed Retreat',
        repeatsYearly: false,
        start: '12:00',
        end: '18:00',
      });
      expect((await req('PUT', `/api/holidays/${MISSING_ID}`, owner, { name: 'X', date: '2029-08-01', repeatsYearly: false, locationId: null, start: null, end: null })).statusCode).toBe(404);

      // Soft delete frees the date
      expect((await req('DELETE', `/api/holidays/${h.id}`, owner)).statusCode).toBe(200);
      expect((await req('DELETE', `/api/holidays/${h.id}`, owner)).statusCode).toBe(404);
      const recreated = await req('POST', '/api/holidays', owner, {
        name: 'Reused Date',
        date: '2029-07-01',
        repeatsYearly: false,
        locationId: null,
        start: null,
        end: null,
      });
      expect(recreated.statusCode).toBe(201);
      const reusedId = recreated.json<HolidayList>().holidays.find((x) => x.name === 'Reused Date')!.id;

      // Clean up test holidays
      await req('DELETE', `/api/holidays/${reusedId}`, owner);
      await req('DELETE', `/api/holidays/${locHol.id}`, owner);

      // Audit log never contains holiday names
      const { rows: auditRows } = await t.db.query<{ action: string; metadata: Record<string, unknown> }>(
        `SELECT action, metadata FROM audit_log WHERE action IN ('holiday.created', 'holiday.updated', 'holiday.deleted') ORDER BY id`,
      );
      expect(auditRows.map((r) => r.action)).toContain('holiday.created');
      expect(auditRows.map((r) => r.action)).toContain('holiday.updated');
      expect(auditRows.map((r) => r.action)).toContain('holiday.deleted');
      expect(JSON.stringify(auditRows)).not.toContain(secretName);
      expect(JSON.stringify(auditRows)).not.toContain('Renamed Retreat');
    });

    it('rejects adding over HOLIDAYS_MAX', async () => {
      // Insert HOLIDAYS_MAX rows directly, verify POST returns 400, then remove them.
      const ids: string[] = [];
      for (let i = 0; i < HOLIDAYS_MAX; i++) {
        const d = addDaysIso('2040-01-01', i);
        const { rows } = await t.db.query<{ id: string }>(
          `INSERT INTO clinic_holidays (name, on_date, location_id, repeats_yearly) VALUES ($1, $2::date, NULL, false) RETURNING id`,
          [`Bulk ${i}`, d],
        );
        ids.push(rows[0]!.id);
      }
      const over = await req('POST', '/api/holidays', owner, {
        name: 'One Too Many',
        date: '2045-01-01',
        repeatsYearly: false,
        locationId: null,
        start: null,
        end: null,
      });
      expect(over.statusCode).toBe(400);
      await t.db.query(`DELETE FROM clinic_holidays WHERE id = ANY($1::uuid[])`, [ids]);
    });
  });

  describe('next, booked counts, clinic time zone near midnight, and sessions endpoint', () => {
    it('counts booked sessions on next (part day, location-only, cancelled left out, near midnight, today included) and lists ids', async () => {
      const today = clinicToday(TZ);
      const tomorrow = addDaysIso(today, 1);
      const yesterday = addDaysIso(today, -1);

      // Whole clinic holiday today (sessions already started today included!)
      const rToday = await req('POST', '/api/holidays', owner, {
        name: 'Today Closure',
        date: today,
        repeatsYearly: false,
        locationId: null,
        start: null,
        end: null,
      });
      const hToday = rToday.json<HolidayList>().holidays.find((x) => x.name === 'Today Closure')!;

      // Brampton part-day holiday tomorrow 13:00-24:00
      const rBram = await req('POST', '/api/holidays', owner, {
        name: 'Brampton Afternoon',
        date: tomorrow,
        repeatsYearly: false,
        locationId: bramptonId,
        start: '13:00',
        end: '24:00',
      });
      const hBram = rBram.json<HolidayList>().holidays.find((x) => x.name === 'Brampton Afternoon')!;

      // Past one-off holiday -> next = null, booked = 0
      const rPast = await req('POST', '/api/holidays', owner, {
        name: 'Yesterday Past',
        date: yesterday,
        repeatsYearly: false,
        locationId: null,
        start: null,
        end: null,
      });
      const hPast = rPast.json<HolidayList>().holidays.find((x) => x.name === 'Yesterday Past')!;

      // Sessions today:
      // 1) early morning 00:30-01:30 clinic time (already started today -> included!)
      const eTodayEarly = await insertEntry({ day: today, start: '00:30', end: '01:30', location: 'Mississauga' });
      // 2) late evening 23:00-23:45 clinic time (in UTC this is tomorrow -> MUST count on today, not tomorrow!)
      const eTodayLate = await insertEntry({ day: today, start: '23:00', end: '23:45', location: 'Brampton' });
      // 3) cancelled today -> excluded
      await insertEntry({ day: today, start: '10:00', end: '11:00', location: 'Brampton', status: 'Holiday' });
      // 4) cancelled via Cancellation status -> excluded
      await insertEntry({ day: today, start: '11:00', end: '12:00', location: 'Brampton', status: 'Cancellation' });

      // Sessions tomorrow:
      // 5) Brampton morning 10:00-13:00 (touching 13:00 -> open, excluded)
      await insertEntry({ day: tomorrow, start: '10:00', end: '13:00', location: 'Brampton' });
      // 6) Brampton afternoon 14:00-15:00 -> included!
      const eBramPm = await insertEntry({ day: tomorrow, start: '14:00', end: '15:00', location: 'brampton' });
      // 7) Mississauga afternoon 14:00-15:00 -> other location, excluded
      await insertEntry({ day: tomorrow, start: '14:00', end: '15:00', location: 'Mississauga' });
      // 8) null location afternoon -> excluded for location-only holiday
      await insertEntry({ day: tomorrow, start: '14:00', end: '15:00', location: null });

      const list = (await req('GET', '/api/holidays', owner)).json<HolidayList>();
      const todayItem = list.holidays.find((x) => x.id === hToday.id)!;
      const bramItem = list.holidays.find((x) => x.id === hBram.id)!;
      const pastItem = list.holidays.find((x) => x.id === hPast.id)!;

      expect(todayItem.next).toBe(today);
      expect(todayItem.booked).toBe(2);
      expect(bramItem.next).toBe(tomorrow);
      expect(bramItem.booked).toBe(1);
      expect(pastItem.next).toBeNull();
      expect(pastItem.booked).toBe(0);
      // Sorting: upcoming by next asc, then past latest first
      expect(list.holidays.map((x) => x.id)).toEqual([hToday.id, hBram.id, hPast.id]);

      // GET /api/holidays/:id/sessions
      expect((await req('GET', `/api/holidays/${hToday.id}/sessions`, staffHeaders)).statusCode).toBe(403);
      // Settings area: a scheduler can edit sessions but has no Settings access.
      expect((await req('GET', `/api/holidays/${hToday.id}/sessions`, scheduler)).statusCode).toBe(403);
      const sToday = (await req('GET', `/api/holidays/${hToday.id}/sessions`, owner)).json<HolidaySessions>();
      expect(sToday).toEqual({ date: today, ids: [eTodayEarly.id, eTodayLate.id] });

      const sBram = (await req('GET', `/api/holidays/${hBram.id}/sessions`, owner)).json<HolidaySessions>();
      expect(sBram).toEqual({ date: tomorrow, ids: [eBramPm.id] });

      const sPast = (await req('GET', `/api/holidays/${hPast.id}/sessions`, owner)).json<HolidaySessions>();
      expect(sPast).toEqual({ date: null, ids: [] });

      expect((await req('GET', `/api/holidays/${MISSING_ID}/sessions`, owner)).statusCode).toBe(404);

      const { rows: viewedAudits } = await t.db.query<{ entity_id: string; metadata: { date: string | null; count: number } }>(
        `SELECT entity_id, metadata FROM audit_log WHERE action = 'holiday.sessions_viewed' ORDER BY id`,
      );
      expect(viewedAudits.map((a) => ({ id: a.entity_id, count: a.metadata.count }))).toEqual([
        { id: hToday.id, count: 2 },
        { id: hBram.id, count: 1 },
        { id: hPast.id, count: 0 },
      ]);

      // Clean up
      for (const hid of [hToday.id, hBram.id, hPast.id]) await req('DELETE', `/api/holidays/${hid}`, owner);
    });
  });

  describe('booking, editing, drafts, publishing, availability checks, slot finder, cover, calendar', () => {
    // Use a fixed future week: Mon 2028-03-06 .. Sun 2028-03-12 (EST UTC-5 on Mar 6..11).
    const MON = '2028-03-06';
    const TUE = '2028-03-07';
    const WED = '2028-03-08';
    const THU = '2028-03-09';
    const FRI = '2028-03-10';
    const NEXT_MON = '2028-03-13';
    const est = (day: string, hm: string) => `${day}T${hm}:00-05:00`;

    let clinicHolId: string;
    let bramHolId: string;
    let yearlyHolId: string;

    beforeAll(async () => {
      // Whole clinic closed on Tue 2028-03-07
      const r1 = await req('POST', '/api/holidays', owner, {
        name: 'Clinic Day Off',
        date: TUE,
        repeatsYearly: false,
        locationId: null,
        start: null,
        end: null,
      });
      clinicHolId = r1.json<HolidayList>().holidays.find((x) => x.name === 'Clinic Day Off')!.id;

      // Brampton only closed on Wed 2028-03-08 afternoon 13:00-18:00
      const r2 = await req('POST', '/api/holidays', owner, {
        name: 'Brampton Repairs',
        date: WED,
        repeatsYearly: false,
        locationId: bramptonId,
        start: '13:00',
        end: '18:00',
      });
      bramHolId = r2.json<HolidayList>().holidays.find((x) => x.name === 'Brampton Repairs')!.id;

      // Yearly holiday starting 2026-01-01 to verify cross-new-year expansion
      const r3 = await req('POST', '/api/holidays', owner, {
        name: 'New Year',
        date: '2026-01-01',
        repeatsYearly: true,
        locationId: null,
        start: null,
        end: null,
      });
      yearlyHolId = r3.json<HolidayList>().holidays.find((x) => x.name === 'New Year')!.id;
    });

    afterAll(async () => {
      for (const hid of [clinicHolId, bramHolId, yearlyHolId]) await req('DELETE', `/api/holidays/${hid}`, owner);
    });

    it('refuses booking single (failed) and series (skipped) without calling Clockify; allows another location', async () => {
      clockifyCreates = [];

      // Single booking on clinic holiday -> failed, clinic_closed, nothing sent to Clockify
      const single = await req('POST', '/api/appointments', owner, {
        staffId: staffAId,
        projectId: 'cp1',
        taskId: 'ct1',
        tagIds: [],
        location: 'Brampton',
        room: null,
        sessions: [{ start: est(TUE, '10:00'), end: est(TUE, '11:00') }],
      });
      expect(single.statusCode).toBe(200);
      const singleBody = single.json<AppointmentCreateResult>();
      expect(singleBody).toMatchObject({ created: 0, skipped: 0, failed: 1 });
      expect(singleBody.results[0]).toMatchObject({
        status: 'failed',
        code: 'clinic_closed',
        message: 'The clinic is closed then (Clinic Day Off).',
      });
      expect(clockifyCreates).toHaveLength(0);

      // Series across open + closed day -> closed day skipped, open day created
      const series = await req('POST', '/api/appointments', owner, {
        staffId: staffAId,
        projectId: 'cp1',
        taskId: 'ct1',
        tagIds: [],
        location: 'Brampton',
        room: null,
        sessions: [
          { start: est(MON, '10:00'), end: est(MON, '11:00') },
          { start: est(TUE, '10:00'), end: est(TUE, '11:00') },
        ],
      });
      const seriesBody = series.json<AppointmentCreateResult>();
      expect(seriesBody).toMatchObject({ created: 1, skipped: 1, failed: 0 });
      expect(seriesBody.results[0]!.status).toBe('created');
      expect(seriesBody.results[1]).toMatchObject({
        status: 'skipped',
        code: 'clinic_closed',
        message: 'The clinic is closed then (Clinic Day Off).',
      });
      expect(clockifyCreates).toHaveLength(1);

      // Location-only holiday (Brampton Wed 13:00-18:00): Brampton refused, Mississauga allowed
      clockifyCreates = [];
      const bramFail = (
        await req('POST', '/api/appointments', owner, {
          staffId: staffAId,
          projectId: 'cp1',
          taskId: 'ct1',
          tagIds: [],
          location: 'Brampton',
          room: null,
          sessions: [{ start: est(WED, '14:00'), end: est(WED, '15:00') }],
        })
      ).json<AppointmentCreateResult>();
      expect(bramFail.results[0]).toMatchObject({ status: 'failed', code: 'clinic_closed', message: 'The clinic is closed then (Brampton Repairs).' });
      expect(clockifyCreates).toHaveLength(0);

      const missOk = (
        await req('POST', '/api/appointments', owner, {
          staffId: staffAId,
          projectId: 'cp1',
          taskId: 'ct1',
          tagIds: [],
          location: 'Mississauga',
          room: null,
          sessions: [{ start: est(WED, '14:00'), end: est(WED, '15:00') }],
        })
      ).json<AppointmentCreateResult>();
      expect(missOk.created).toBe(1);
      expect(clockifyCreates).toHaveLength(1);
    });

    it('books a session with the holiday status on a closed day, never billed, and the closed dates of a weekly one', async () => {
      clockifyCreates = [];
      const book = async (body: object) => (await req('POST', '/api/appointments', owner, { staffId: staffBId, projectId: 'cp1', taskId: 'ct1', tagIds: [], location: 'Brampton', room: null, ...body })).json<AppointmentCreateResult>();
      const hand = await book({ status: 'Holiday', billable: true, sessions: [{ start: est(TUE, '12:00'), end: est(TUE, '13:00') }] });
      expect(hand).toMatchObject({ created: 1, failed: 0 });
      expect(clockifyCreates).toMatchObject([{ billable: false, tagIds: ['tag-hol'], status: 'Holiday' }]);
      const { rows } = await t.db.query(`SELECT session_status, billable, tags, status_undo FROM clockify_time_entries WHERE id = $1`, [hand.results[0]!.id]);
      expect(rows[0]).toMatchObject({ session_status: 'Holiday', billable: false, tags: ['Holiday'], status_undo: { before: { taskId: 'ct1', billable: true } } });
      // Another cancelled status isn't a holiday.
      expect((await book({ status: 'Cancellation', sessions: [{ start: est(TUE, '14:00'), end: est(TUE, '15:00') }] })).results[0]).toMatchObject({ status: 'failed', code: 'clinic_closed' });

      clockifyCreates = [];
      const weekly = await book({
        sessions: [{ start: est(TUE, '16:00'), end: est(TUE, '17:00') }, { start: est(THU, '16:00'), end: est(THU, '17:00') }],
        standing: { weekdays: [2, 4], startsOn: TUE, endsOn: THU, skip: [] },
      });
      expect(weekly).toMatchObject({ created: 2, skipped: 0, failed: 0 });
      expect([...clockifyCreates].sort((a, b) => a.start.localeCompare(b.start))).toMatchObject([
        { billable: false, tagIds: ['tag-hol'], status: 'Holiday' },
        { billable: true, tagIds: [], status: 'Completed' },
      ]);
      // Without the status in Clockify nothing can be saved then.
      await t.db.query(`UPDATE clinic_settings SET name_rules = name_rules || '{"holidayStatus": "Stat day"}'`);
      expect((await book({ status: 'Holiday', sessions: [{ start: est(TUE, '08:00'), end: est(TUE, '09:00') }] })).results[0]).toMatchObject({ status: 'failed', code: 'clinic_closed' });
      await t.db.query(`UPDATE clinic_settings SET name_rules = name_rules || '{"holidayStatus": "Holiday"}'`);
      await t.db.query(`DELETE FROM draft_sessions`);
      await t.db.query(`DELETE FROM standing_sessions`);
    });

    it('PATCH & bulk-update refuse moving onto a holiday, allow marking status on a holiday, and allow moving a cancelled session', async () => {
      clockifyUpdates = [];
      const openEntry = await insertEntry({ day: THU, start: '10:00', end: '11:00', location: 'Mississauga', status: 'Completed' });
      const holidayEntry = await insertEntry({ day: TUE, start: '10:00', end: '11:00', location: 'Brampton', status: 'Completed' });
      const wedMissEntry = await insertEntry({ day: WED, start: '14:00', end: '15:00', location: 'Mississauga', status: 'Completed' });

      // Moving open session onto clinic holiday -> 409 clinic_closed, nothing sent to Clockify
      const moveRefused = await req('PATCH', `/api/appointments/${openEntry.id}`, owner, {
        projectId: 'cp1',
        taskId: 'ct1',
        start: est(TUE, '10:00'),
        end: est(TUE, '11:00'),
        tagIds: [],
        location: 'Mississauga',
        room: null,
      });
      expect(moveRefused.statusCode).toBe(409);
      expect(moveRefused.json().error).toEqual({ code: 'clinic_closed', message: 'The clinic is closed then (Clinic Day Off).' });
      expect(clockifyUpdates).toHaveLength(0);

      // Failure audited
      const { rows: failAudit } = await t.db.query<{ metadata: { reason: string } }>(
        `SELECT metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = $1 AND outcome = 'failure' ORDER BY id DESC LIMIT 1`,
        [openEntry.id],
      );
      expect(failAudit[0]!.metadata.reason).toBe('clinic_closed');

      // Marking status on a session already on a holiday -> allowed (via PATCH and bulk-update)
      const markBulk = (
        await req('POST', '/api/appointments/bulk-update', owner, {
          ids: [holidayEntry.id],
          changes: { status: 'Holiday' },
        })
      ).json<AppointmentBulkResult>();
      expect(markBulk).toMatchObject({ updated: 1, failed: 0 });
      expect(clockifyUpdates).toHaveLength(1);

      // Moving an already-cancelled (Holiday) session onto a holiday -> allowed!
      const moveCancelled = await req('PATCH', `/api/appointments/${holidayEntry.id}`, owner, {
        projectId: 'cp1',
        taskId: 'ct1',
        start: est(TUE, '14:00'),
        end: est(TUE, '15:00'),
        tagIds: [],
        location: 'Brampton',
        room: null,
      });
      expect(moveCancelled.statusCode).toBe(200);
      expect(clockifyUpdates).toHaveLength(2);

      // Bulk-update moving location onto Brampton holiday fails per row with clinic_closed
      clockifyUpdates = [];
      const bulkMoveLoc = (
        await req('POST', '/api/appointments/bulk-update', owner, {
          ids: [wedMissEntry.id],
          changes: { location: 'Brampton' },
        })
      ).json<AppointmentBulkResult>();
      expect(bulkMoveLoc).toMatchObject({ updated: 0, failed: 1 });
      expect(bulkMoveLoc.results[0]).toMatchObject({
        id: wedMissEntry.id,
        status: 'failed',
        code: 'clinic_closed',
        message: 'The clinic is closed then (Brampton Repairs).',
      });
      expect(clockifyUpdates).toHaveLength(0);
    });

    it('draft start keeps recurring sessions on a closed day as a holiday (also when the client is away); one added by hand gets a warning and isn’t published', async () => {
      // Standing sessions for the week of MON 2028-03-06:
      // 1) Mon 09:00 (open) -> drafted
      // 2) Tue 09:00 (clinic holiday) -> drafted, as a holiday
      // 3) Wed 15:00 Brampton (location holiday) + client away -> a holiday too: nothing to cancel
      // 4) Thu 09:00 (open) -> drafted
      for (const [wd, start, loc] of [
        [1, '09:00', 'Brampton'],
        [2, '09:00', 'Brampton'],
        [3, '15:00', 'Brampton'],
        [4, '09:00', 'Brampton'],
      ] as const) {
        await t.db.query(
          `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, location, starts_on)
           VALUES ($1, $2, $3, $4, $5::time, 60, $6, '2028-01-01')`,
          [clientId, serviceId, staffAId, wd, start, loc],
        );
      }
      await t.db.query(
        `INSERT INTO client_time_off (client_id, starts_on, ends_on, reason) VALUES ($1, $2::date, $2::date, 'vacation')`,
        [clientId, WED],
      );

      const started = await req('POST', '/api/schedule/weeks', owner, { weekStart: MON, source: 'standing' });
      expect(started.statusCode).toBe(201);
      const draft = started.json<DraftWeek>();
      expect(draft).toMatchObject({ holiday: 2, closed: 0, clientAway: 0 });
      expect(draft.away).toBe(0);
      expect(draft.linked).toBe(0);
      expect(draft.sessions.map((s) => s.date)).toEqual([MON, TUE, WED, THU]);

      const { rows: weekAudits } = await t.db.query<{ metadata: { holiday: number; closed: number; away: number } }>(
        `SELECT metadata FROM audit_log WHERE action = 'schedule.week_created' ORDER BY id DESC LIMIT 1`,
      );
      expect(weekAudits[0]!.metadata).toMatchObject({ holiday: 2, closed: 0, away: 0 });

      // Manually adding a draft session on the holiday is allowed and gets the clinic_closed warning
      const added = await req('POST', `/api/schedule/weeks/${MON}/sessions`, owner, {
        clientId,
        serviceId,
        staffId: staffAId,
        date: TUE,
        start: '15:00',
        minutes: 60,
        location: 'Brampton',
        room: null,
      });
      expect(added.statusCode).toBe(201);
      const tueDraft = added.json<DraftWeek>().sessions.find((s) => s.date === TUE && s.start === '15:00')!;
      expect(tueDraft.warnings).toContainEqual({ kind: 'clinic_closed', name: 'Clinic Day Off' });

      // Add a second draft on the holiday that is ALREADY in Clockify -> publishing must still link it!
      await insertEntry({ day: TUE, start: '16:00', end: '17:00', userId: 'cua', projectId: 'cp1', location: 'Brampton' });
      await req('POST', `/api/schedule/weeks/${MON}/sessions`, owner, {
        clientId,
        serviceId,
        staffId: staffAId,
        date: TUE,
        start: '16:00',
        minutes: 60,
        location: 'Brampton',
        room: null,
      });

      await req('POST', `/api/schedule/weeks/${MON}/ready`, owner);
      clockifyCreates = [];
      const pub = (await req('POST', `/api/schedule/weeks/${MON}/publish`, owner)).json<DraftPublishResult>();
      expect(pub.created).toBe(4); // Mon and Thu 09:00, and Tue 09:00 and Wed 15:00 as a holiday
      expect(pub.matched).toBe(1); // Tue 16:00 already in Clockify
      expect(pub.failed).toBe(1); // Tue 15:00 refused as clinic_closed
      expect(pub.errors).toContainEqual({ code: 'clinic_closed', count: 1 });
      expect(pub.sessions.find((s) => s.id === tueDraft.id)?.publishError).toBe('clinic_closed');
      expect(clockifyCreates.filter((c) => c.start.startsWith(TUE) || c.start.startsWith(WED))).toMatchObject([{ billable: false, status: 'Holiday' }, { billable: false, status: 'Holiday' }]);
    });

    it('staff-availability check and check-many return closed name or null', async () => {
      const openEntry = await insertEntry({ day: FRI, start: '09:00', end: '10:00', location: 'Brampton' });
      // Also test the !staffId early return path on /check
      const unknownStaffEntry = await insertEntry({ day: FRI, start: '11:00', end: '12:00', userId: 'cu-unknown', location: 'Brampton' });

      const cClosed = (
        await req('POST', '/api/staff-availability/check', owner, {
          appointmentId: openEntry.id,
          start: est(TUE, '10:00'),
          end: est(TUE, '11:00'),
          location: 'Brampton',
        })
      ).json<AvailabilityCheck>();
      expect(cClosed.closed).toBe('Clinic Day Off');

      const cOpen = (
        await req('POST', '/api/staff-availability/check', owner, {
          appointmentId: openEntry.id,
          start: est(FRI, '09:00'),
          end: est(FRI, '10:00'),
          location: 'Brampton',
        })
      ).json<AvailabilityCheck>();
      expect(cOpen.closed).toBeNull();

      const cNoStaff = (
        await req('POST', '/api/staff-availability/check', owner, {
          appointmentId: unknownStaffEntry.id,
          start: est(TUE, '10:00'),
          end: est(TUE, '11:00'),
          location: 'Brampton',
        })
      ).json<AvailabilityCheck>();
      expect(cNoStaff.staffId).toBeNull();
      expect(cNoStaff.closed).toBe('Clinic Day Off');

      const many = (
        await req('POST', '/api/staff-availability/check-many', owner, {
          staffId: staffAId,
          location: 'Brampton',
          projectId: 'cp1',
          sessions: [
            { start: est(MON, '09:00'), end: est(MON, '10:00') },
            { start: est(TUE, '09:00'), end: est(TUE, '10:00') },
            { start: est(WED, '14:00'), end: est(WED, '15:00') },
          ],
        })
      ).json<AvailabilityCheckMany>();
      expect(many.results.map((r) => r.closed)).toEqual([null, 'Clinic Day Off', 'Brampton Repairs']);
    });

    it('slot finder drops closed dates and returns empty candidates when all dates are closed', async () => {
      // Two weeks starting Tue 2028-03-07: Tue Mar 7 is closed, Tue Mar 14 is open
      const partial = (
        await req('POST', '/api/slot-finder', owner, {
          date: TUE,
          weeks: 2,
          start: '10:00',
          end: '11:00',
          serviceId,
          location: 'Brampton',
          clientId,
        })
      ).json<SlotFinderResult>();
      expect(partial.closed).toEqual([{ date: TUE, name: 'Clinic Day Off' }]);
      expect(partial.dates).toEqual([addDaysIso(TUE, 7)]);
      expect(partial.candidates.length).toBeGreaterThan(0);

      // Single closed date: all closed -> candidates [], service and client still populated with empty lists
      const allClosed = (
        await req('POST', '/api/slot-finder', owner, {
          date: TUE,
          weeks: 1,
          start: '10:00',
          end: '11:00',
          serviceId,
          location: 'Brampton',
          clientId,
        })
      ).json<SlotFinderResult>();
      expect(allClosed.dates).toEqual([]);
      expect(allClosed.closed).toEqual([{ date: TUE, name: 'Clinic Day Off' }]);
      expect(allClosed.candidates).toEqual([]);
      expect(allClosed.service).toMatchObject({ id: serviceId, name: 'ABA Direct - Clinic' });
      expect(allClosed.client).toEqual({
        id: clientId,
        name: 'Client One',
        takesService: true,
        away: [],
        outside: [],
        booked: [],
        grouping: [],
      });
    });

    it('cover marks closed sessions and skips evaluating candidates and dyads', async () => {
      await insertEntry({ day: TUE, start: '11:00', end: '12:00', userId: 'cub', projectId: 'cp1', location: 'Brampton' });
      const cov = (await req('POST', '/api/cover', owner, { staffId: staffBId, date: TUE })).json<CoverResult>();
      const s = cov.sessions.find((x) => x.start === '11:00')!;
      expect(s.closed).toBe('Clinic Day Off');
      expect(s.candidates).toEqual([]);
      expect(s.others).toEqual([]);
      expect(s.dyads).toEqual([]);
    });

    it('calendar returns closed days for [from, to) exclusive of to, audits closed count, expands yearly across new year, and omits deleted locations', async () => {
      // [Mon 2028-03-06 00:00 EST, Tue 2028-03-07 00:00 EST) -> only Mon, NOT Tue!
      const monOnly = (
        await req('POST', '/api/calendar/query', owner, {
          from: est(MON, '00:00'),
          to: est(TUE, '00:00'),
          view: 'schedule',
        })
      ).json<CalendarResponse>();
      expect(monOnly.closed).toEqual([]);

      // [Mon 2028-03-06 00:00 EST, Mon 2028-03-13 00:00 EST) -> includes Tue and Wed
      const weekRes = (
        await req('POST', '/api/calendar/query', owner, {
          from: est(MON, '00:00'),
          to: est(NEXT_MON, '00:00'),
          view: 'schedule',
        })
      ).json<CalendarResponse>();
      expect(weekRes.closed).toEqual([
        { date: TUE, name: 'Clinic Day Off', location: null, locationName: null, start: null, end: null },
        { date: WED, name: 'Brampton Repairs', location: 'Brampton', locationName: 'Brampton', start: '13:00', end: '18:00' },
      ]);

      const { rows: calAudits } = await t.db.query<{ metadata: { closed: number } }>(
        `SELECT metadata FROM audit_log WHERE action = 'calendar.viewed' ORDER BY id DESC LIMIT 1`,
      );
      expect(calAudits[0]!.metadata.closed).toBe(2);

      // Yearly holiday expansion across new year: Dec 20 2027 .. Jan 5 2028 -> includes 2028-01-01
      const nyDays = await loadClosedDays(t.db, '2027-12-20', '2028-01-05');
      expect(nyDays).toContainEqual({ date: '2028-01-01', name: 'New Year', location: null, locationName: null, start: null, end: null });

      // Holiday of a deleted location is omitted
      const tempLoc = (
        await req('POST', '/api/locations', owner, { name: 'Temp Loc', clockifyValue: 'Temp Loc', address: null })
      ).json<{ id: string }>();
      await req('POST', '/api/holidays', owner, {
        name: 'Temp Closure',
        date: '2028-04-10',
        repeatsYearly: false,
        locationId: tempLoc.id,
        start: null,
        end: null,
      });
      expect((await loadClosedDays(t.db, '2028-04-10', '2028-04-10')).map((c) => c.name)).toEqual(['Temp Closure']);
      await req('DELETE', `/api/locations/${tempLoc.id}`, owner);
      expect(await loadClosedDays(t.db, '2028-04-10', '2028-04-10')).toEqual([]);
    });
  });
});
