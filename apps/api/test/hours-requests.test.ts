import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUPERVISION_HOURS, DEFAULT_INVOICING, DEFAULT_NAME_RULES, DEFAULT_STATUS_BILLING, type Availability, type HoursRequest, type HoursRequests, type MyHours, type TimeOffRequests } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Scheduling plan step 9: the notice rule, and new hours that therapists send for approval. */

/** The checks and windows that used to be fixed in code, at their defaults. */
const CHECKS = {
  checkHours: true, checkWorkLocation: true, checkPendingTimeOff: true, checkClientAvailability: true,
  supervisionHours: DEFAULT_SUPERVISION_HOURS, warningWeeks: 4, goalToleranceMinutes: 5, proposalCheckWeeks: 4, resumeReminderDays: 7, leavingSoonDays: 30, hoursEndSoonDays: 21, regularWeeks: 0, markTimeOffSessions: true, markClientAwaySessions: true, groupStaffIds: [], idleSignOutMinutes: 15, invoicing: DEFAULT_INVOICING,
};
const WS = 'ws-hours';
const TZ = 'America/Toronto';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const THERAPIST = { email: 'ann@example.test', name: 'Ann', role: 'staff' as const, password: pw };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let ann: string;
let current: string;

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
/** The next date on or after d that falls on weekday (1 = Monday). */
const nextWeekday = (d: string, weekday: number) => {
  const dow = ((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  return addDays(d, (weekday - dow + 7) % 7);
};
const today = () => clinicToday(TZ);

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const audits = async (action: string) => (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id`, [action])).rows;
const availability = async () => (await req('GET', `/api/staff/${ann}/availability`, h.scheduler!)).json() as Availability;
const week = (start: string, end: string, location: string | null = 'Main') => [1, 2, 3, 4, 5].map((weekday) => ({ location, weekday, start, end }));

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS, CLINIC_TIME_ZONE: TZ });
  for (const u of [ADMIN, SCHEDULER, THERAPIST]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  ann = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, user_id) VALUES ($1, 'u-ann', 'Ann', now(), (SELECT id FROM users WHERE email = $2)) RETURNING id`,
      [WS, THERAPIST.email],
    )
  ).rows[0]!.id;
  // Ann's approved hours: Mon–Fri 9–5, from the start, ongoing.
  const res = await req('POST', `/api/staff/${ann}/availability/schedules`, h.admin!, { label: null, startsOn: null, endsOn: null, blocks: week('09:00', '17:00'), primaryLocation: 'Main' });
  expect(res.statusCode).toBe(200);
  current = (res.json() as Availability).schedules[0]!.id;
});
afterAll(async () => t?.close());

describe('notice rule', () => {
  it('defaults to 14 days, can be changed, and dates every time-off request', async () => {
    expect((await req('GET', '/api/settings', h.staff!)).json()).toEqual({ whereTheyWork: false, aiChat: false, noticeDays: 14, proposalHoldDays: 14, autoSessionWeeks: 5, travelGapMinutes: 45, inHomeTravelMinutes: 30, ...CHECKS, assistantCoverage: 'whole', siblingsTogether: true, genderRule: true, nameRules: DEFAULT_NAME_RULES, statusBilling: DEFAULT_STATUS_BILLING });
    expect((await req('PUT', '/api/settings', h.admin!, { noticeDays: 91 })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.admin!, { noticeDays: 10 })).json()).toEqual({ whereTheyWork: false, aiChat: false, noticeDays: 10, proposalHoldDays: 14, autoSessionWeeks: 5, travelGapMinutes: 45, inHomeTravelMinutes: 30, ...CHECKS, assistantCoverage: 'whole', siblingsTogether: true, genderRule: true, nameRules: DEFAULT_NAME_RULES, statusBilling: DEFAULT_STATUS_BILLING });
    expect((await audits('settings.updated')).at(-1)!.metadata).toEqual({ changed: ['noticeDays'], noticeDays: 10 });
    await req('PUT', '/api/settings', h.admin!, { noticeDays: 14 });
    // Proposal hold days (Schedule Proposals): 1–60.
    expect((await req('PUT', '/api/settings', h.admin!, { proposalHoldDays: 0 })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.admin!, { proposalHoldDays: 21 })).json()).toMatchObject({ proposalHoldDays: 21 });
    await req('PUT', '/api/settings', h.admin!, { proposalHoldDays: 14 });

    const soon = addDays(today(), 5);
    expect((await req('POST', '/api/time-off/mine', h.staff!, { kind: 'personal', startsOn: soon, endsOn: soon })).statusCode).toBe(201);
    const pending = ((await req('GET', '/api/time-off/requests', h.scheduler!)).json() as TimeOffRequests).pending;
    expect(pending.map((r) => r.noticeDays)).toEqual([5]);
    expect((await req('GET', '/api/time-off/requests/summary', h.scheduler!)).json()).toEqual({ pending: 1 });
  });
});

describe('new hours', () => {
  const start = () => nextWeekday(addDays(today(), 21), 1);

  it('waits for approval and needs notice; only approved hours count', async () => {
    expect((await req('GET', '/api/hours/requests', h.staff!)).statusCode).toBe(403);
    const mine = (await req('GET', '/api/hours/mine', h.staff!)).json() as MyHours;
    expect(mine).toMatchObject({ noticeDays: 14, earliestStart: addDays(today(), 14), requests: [] });
    expect(mine.staff).toEqual([expect.objectContaining({ id: ann, name: 'Ann', lockedUntil: null, schedules: [expect.objectContaining({ id: current })] })]);

    const tooSoon = await req('POST', '/api/hours/mine', h.staff!, { label: null, startsOn: addDays(today(), 3), endsOn: null, blocks: week('10:00', '14:00') });
    expect(tooSoon.statusCode).toBe(400);
    expect(tooSoon.json().error.code).toBe('short_notice');
    expect((await req('POST', '/api/hours/mine', h.staff!, { label: null, startsOn: start(), endsOn: null, blocks: [] })).statusCode).toBe(400);

    // A session booked on the first day at 3 pm falls outside the new 10–2 hours.
    const at = (await t.db.query<{ s: Date; e: Date }>(`SELECT ($1::date + time '15:00') AT TIME ZONE $2 AS s, ($1::date + time '16:00') AT TIME ZONE $2 AS e`, [start(), TZ])).rows[0]!;
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, start_at, end_at, raw, source_hash) VALUES ($1, 'e-out', 'u-ann', $2, $3, '{}', 'x')`,
      [WS, at.s, at.e],
    );

    const sent = await req('POST', '/api/hours/mine', h.staff!, { label: 'Winter', startsOn: start(), endsOn: null, blocks: week('10:00', '14:00'), note: 'Classes in the afternoon' });
    expect(sent.statusCode).toBe(201);
    const r = sent.json() as HoursRequest;
    expect(r).toMatchObject({ status: 'pending', label: 'Winter', startsOn: start(), endsOn: null, note: 'Classes in the afternoon', outsideSessions: 1, createdBy: 'Ann' });
    expect(r.noticeDays).toBeGreaterThanOrEqual(21);
    expect((await audits('staff.hours_requested')).at(-1)).toEqual({ entity_id: ann, metadata: { scheduleId: r.id, blocks: 5, minutesPerWeek: 1200 } });
    expect((await req('POST', '/api/hours/mine', h.staff!, { label: null, startsOn: start(), endsOn: null, blocks: week('10:00', '12:00') })).json().error.code).toBe('already_waiting');

    // Waiting hours don't count: the profile keeps the old schedule and lists the request apart.
    const av = await availability();
    expect(av.schedules.map((s) => s.id)).toEqual([current]);
    expect(av.requests.map((x) => x.id)).toEqual([r.id]);
    const check = await req('POST', '/api/staff-availability/check-many', h.scheduler!, {
      staffId: ann,
      location: null,
      projectId: null,
      sessions: [{ start: at.s.toISOString(), end: at.e.toISOString() }],
    });
    expect(check.json().results[0].conflict).toBeNull();
    expect((await req('GET', '/api/time-off/requests/summary', h.scheduler!)).json()).toEqual({ pending: 2 });

    // Withdraw it.
    expect((await req('DELETE', `/api/hours/mine/${r.id}`, h.staff!)).statusCode).toBe(204);
    expect((await availability()).requests).toEqual([]);
    expect((await audits('staff.hours_withdrawn')).at(-1)!.metadata).toEqual({ scheduleId: r.id });
  });

  it('refuses new hours inside a lock', async () => {
    const lock = addDays(today(), 60);
    const av = await availability();
    const s = av.schedules[0]!;
    expect(
      (await req('PUT', `/api/staff/${ann}/availability/schedules/${s.id}`, h.admin!, { label: s.label, startsOn: s.startsOn, endsOn: s.endsOn, blocks: s.blocks, primaryLocation: 'Main', lockedUntil: lock })).statusCode,
    ).toBe(200);
    expect((await availability()).schedules[0]!.lockedUntil).toBe(lock);
    // Saving without lockedUntil keeps it.
    await req('PUT', `/api/staff/${ann}/availability/schedules/${s.id}`, h.admin!, { label: s.label, startsOn: s.startsOn, endsOn: s.endsOn, blocks: s.blocks, primaryLocation: 'Main' });
    expect(((await req('GET', '/api/hours/mine', h.staff!)).json() as MyHours).staff[0]!.lockedUntil).toBe(lock);

    const locked = await req('POST', '/api/hours/mine', h.staff!, { label: null, startsOn: start(), endsOn: null, blocks: week('10:00', '14:00') });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().error.code).toBe('hours_locked');
    expect((await req('POST', '/api/hours/mine', h.staff!, { label: null, startsOn: addDays(lock, 1), endsOn: null, blocks: week('10:00', '14:00') })).statusCode).toBe(201);
    // Clear the lock and the request for the next test.
    const pending = (await availability()).requests[0]!;
    await req('DELETE', `/api/hours/mine/${pending.id}`, h.staff!);
    await req('PUT', `/api/staff/${ann}/availability/schedules/${s.id}`, h.admin!, { label: s.label, startsOn: s.startsOn, endsOn: s.endsOn, blocks: s.blocks, primaryLocation: 'Main', lockedUntil: null });
  });

  it('replaces the hours for its dates once approved; declined hours never count', async () => {
    const S = start();
    const E = addDays(S, 27);
    const r = (await req('POST', '/api/hours/mine', h.staff!, { label: 'Exams', startsOn: S, endsOn: E, blocks: week('10:00', '14:00') })).json() as HoursRequest;
    expect((await req('POST', `/api/hours/${r.id}/decision`, h.staff!, { decision: 'approved' })).statusCode).toBe(403);
    const ok = await req('POST', `/api/hours/${r.id}/decision`, h.scheduler!, { decision: 'approved' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ status: 'approved', decidedBy: 'Sched' });
    expect((await req('POST', `/api/hours/${r.id}/decision`, h.scheduler!, { decision: 'declined' })).json().error.code).toBe('already_decided');

    // The ongoing schedule is split around it.
    const av = await availability();
    expect(av.schedules.map((s) => [s.startsOn, s.endsOn, s.label])).toEqual([
      [null, addDays(S, -1), null],
      [S, E, 'Exams'],
      [addDays(E, 1), null, null],
    ]);
    expect(av.schedules[2]!.blocks).toEqual(week('09:00', '17:00'));
    expect((await audits('staff.hours_approved')).at(-1)!.metadata).toEqual({ scheduleId: r.id, shortened: 0, removed: 0, split: 1 });

    // Declined: kept for the therapist to see, never counted.
    const later = addDays(E, 30);
    const d = (await req('POST', '/api/hours/mine', h.staff!, { label: null, startsOn: later, endsOn: null, blocks: week('12:00', '13:00') })).json() as HoursRequest;
    expect((await req('POST', `/api/hours/${d.id}/decision`, h.scheduler!, { decision: 'declined' })).json()).toMatchObject({ status: 'declined' });
    expect((await availability()).schedules).toHaveLength(3);
    const mine = (await req('GET', '/api/hours/mine', h.staff!)).json() as MyHours;
    expect(mine.requests.map((x) => x.status)).toEqual(['declined', 'approved']);
    const list = (await req('GET', '/api/hours/requests', h.scheduler!)).json() as HoursRequests;
    expect(list.pending).toEqual([]);
    expect(list.decided.map((x) => x.status)).toEqual(['declined', 'approved']);
    expect((await audits('staff.hours_declined')).at(-1)!.metadata).toEqual({ scheduleId: d.id });
  });
});
