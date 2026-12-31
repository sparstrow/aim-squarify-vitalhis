import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  goalProgress,
  goalText,
  isOnWeek,
  mondayOfWeek,
  nextRepeat,
  otherGoalWeek,
  recurringCountText,
  repeatDates,
  shareWeeks,
  standingProgress,
  type AddStandingPreview,
  type AgreedSchedule,
  type DraftWeek,
  type OffWeeks,
  type SlotFinderResult,
  type StandingSession,
  type TherapistPickResult,
  type WeekGoalsResponse,
} from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { nextMonday, runAutoSessions } from '../src/lib/auto-sessions.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { byRepeat } from '../src/lib/schedule-proposals.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** Recurring sessions and goals that are every 2 weeks, and that weekly ones are as they were. */

const WS = 'ws-two';
const pw = 'password-1234';
const KEYS = ['WEEKLY', 'TWO', 'OPP', 'SAME', 'SWITCH', 'BACK', 'SPLIT', 'GOAL', 'ADD', 'COPY'];

/** Clockify as far as publishing, editing and deleting a session needs it. */
class FakeClockify {
  entries = new Map<string, { id: string; body: EntryUpdate }>();
  deleted: string[] = [];
  seq = 0;
  async listProjects() {
    return KEYS.map((k, i) => ({ id: `p${i + 1}`, name: `Client ${k}` }));
  }
  async listTasks() {
    return [{ id: 'tot', name: 'OT - Clinic' }];
  }
  async listTags() {
    return [];
  }
  async listCustomFields() {
    return [{ id: 'f-status', name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Completed'], defaultValue: 'Completed' }];
  }
  async createEntry(ws: string, _user: string, body: EntryUpdate): Promise<ApiEntry> {
    const id = `c${++this.seq}`;
    this.entries.set(id, { id, body });
    return this.getEntry(ws, id);
  }
  async updateEntry(ws: string, id: string, body: EntryUpdate) {
    this.entries.set(id, { id, body });
    return this.getEntry(ws, id);
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    return { id, description: '', projectId: e.body.projectId, taskId: e.body.taskId, billable: e.body.billable, tagIds: [], isLocked: false, timeInterval: { start: e.body.start, end: e.body.end }, customFieldValues: [] };
  }
  async deleteEntry(_ws: string, id: string) {
    if (!this.entries.delete(id)) throw new ClockifyError('This session no longer exists in Clockify.', 404);
    this.deleted.push(id);
  }
}

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let sched: Record<string, string>;
let staffUser: Record<string, string>;
let tz: string;
let ot: string;
let ann: string;
let W: string[]; // The Mondays of the next 8 weeks.
const ids: Record<string, string> = {};

const runJob = () => runAutoSessions({ db: t.db, config: t.config, clockify: fake as unknown as ClockifyClient }, { triggeredBy: null });
const send = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, headers = owner) => t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const body = (over: Record<string, unknown> = {}) => ({ serviceId: ot, staffId: ann, weekday: 2, start: '10:00', minutes: 60, location: null, room: null, startsOn: W[0], endsOn: null, ...over });
const add = async (key: string, over: Record<string, unknown> = {}) => {
  const res = await send('POST', `/api/clients/${ids[key]}/standing-sessions`, body(over));
  expect(res.statusCode).toBe(201);
  return (res.json() as AgreedSchedule).standing;
};
const standingOf = async (key: string) => ((await send('GET', `/api/clients/${ids[key]}/agreed-schedule`)).json() as AgreedSchedule).standing;
/** The Mondays of the weeks a client has a session in, made or drafted and not deleted. */
const weeksOf = async (key: string) =>
  (await t.db.query<{ m: string }>(`SELECT to_char(date_trunc('week', on_date::timestamp), 'YYYY-MM-DD') AS m FROM draft_sessions d LEFT JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id
      WHERE d.client_id = $1 AND d.deleted_at IS NULL AND e.deleted_in_source_at IS NULL ORDER BY on_date`, [ids[key]])).rows.map((r) => r.m);
const at = (...n: number[]) => n.map((i) => W[i]);
const lastAudit = async (action: string) => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]?.metadata;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: 'f-status' }, null, fake as unknown as ClockifyClient);
  tz = t.config.timeZone;
  for (const role of ['owner', 'scheduler', 'staff'] as const) await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
  owner = await signIn(t, 'owner@example.test', pw);
  sched = await signIn(t, 'scheduler@example.test', pw);
  staffUser = await signIn(t, 'staff@example.test', pw);
  const first = nextMonday(clinicToday(tz));
  W = Array.from({ length: 8 }, (_, i) => addDaysIso(first, i * 7));
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  ot = (await t.db.query(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS])).rows[0].id;
  ann = (await t.db.query(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS])).rows[0].id;
  await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [ann, ot]);
  for (const [i, key] of KEYS.entries()) {
    ids[key] = (await t.db.query(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, 'active') RETURNING id`, [WS, `p${i + 1}`, `Client ${key}`])).rows[0].id;
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [ids[key], ot]);
  }
  await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 4 WHERE id`);
});
afterAll(async () => t?.close());

describe('the rule', () => {
  const weekly = { everyWeeks: 1, anchorWeek: null } as const;
  const two = (anchorWeek: string) => ({ everyWeeks: 2, anchorWeek }) as const;

  it('gives a weekly session the same weekday every week, as before', () => {
    for (let weekday = 1; weekday <= 7; weekday++) {
      const dates = repeatDates(weekly, weekday, '2026-12-30', 60);
      expect(new Date(`${dates[0]}T00:00:00Z`).getUTCDay() || 7).toBe(weekday);
      expect(dates).toEqual(Array.from({ length: 60 }, (_, i) => addDaysIso(dates[0]!, 7 * i)));
      expect(dates.every((d) => isOnWeek(weekly, d))).toBe(true);
    }
  });

  it('comes every second week, before and after its first one, over a new year and a change of clocks', () => {
    expect(repeatDates(two('2026-12-28'), 3, '2026-12-28', 7)).toEqual(['2026-12-30', '2027-01-13', '2027-01-27', '2027-02-10', '2027-02-24', '2027-03-10', '2027-03-24']);
    expect(isOnWeek(two('2027-03-15'), '2027-03-07')).toBe(true); // the Sunday of the week of March 1
    expect(isOnWeek(two('2027-03-15'), '2027-03-08')).toBe(false);
    expect(nextRepeat(two('2027-01-04'), 1, '2027-01-05')).toBe('2027-01-18');
    expect(repeatDates(two('2027-01-04'), 1, '2027-01-04', 5, '2027-01-31')).toEqual(['2027-01-04', '2027-01-18']);
  });

  it('knows which sessions ever meet', () => {
    expect(shareWeeks(two('2027-01-04'), two('2027-01-11'))).toBe(false);
    expect(shareWeeks(two('2027-01-04'), two('2027-02-01'))).toBe(true);
    expect(shareWeeks(weekly, two('2027-01-11'))).toBe(true);
  });

  it('words and counts goals', () => {
    const goal = { services: [{ id: 's', name: 'OT' }], unit: 'sessions' as const, amount: 1, sessionMinutes: 60, everyWeeks: 2 as const };
    const s = (everyWeeks: 1 | 2) => ({ serviceId: 's', minutes: 60, startsOn: '2027-01-04', endsOn: null, everyWeeks });
    const of = (g: Omit<typeof goal, 'everyWeeks'> & { everyWeeks: 1 | 2 }, ...all: (1 | 2)[]) => standingProgress(all.map(s), g, '2027-01-04', '2027-01-10');
    expect(goalText(goal)).toBe('1 session every 2 weeks · 1 h each');
    expect(of(goal, 2)).toMatchObject({ status: 'met', booked: 1, target: 1 });
    expect(of(goal, 1)).toMatchObject({ status: 'over', booked: 2 });
    expect(of({ ...goal, everyWeeks: 1 }, 2)).toMatchObject({ status: 'short', booked: 0.5, target: 1 });
    expect(of({ ...goal, everyWeeks: 1 }, 2, 2)).toMatchObject({ status: 'met', booked: 1 });
    expect(of({ ...goal, everyWeeks: 1 }, 1)).toEqual(goalProgress(goal, [60]));
    expect(otherGoalWeek({ everyWeeks: 2, startsOn: '2027-01-06' }, '2027-01-04')).toBe('2027-01-11');
    expect(otherGoalWeek({ everyWeeks: 2, startsOn: '2027-01-06' }, '2027-01-15')).toBe('2027-01-04');
    expect([recurringCountText(3, 0), recurringCountText(1, 1), recurringCountText(3, 1)]).toEqual(['3 a week', '1 every 2 weeks', '3, 1 every 2 weeks']);
  });

  it('splits a proposed goal into weekly sessions and one every 2 weeks', () => {
    const g = (unit: 'hours' | 'sessions', amount: number, everyWeeks: 1 | 2) => byRepeat({ unit, amount, sessionMinutes: 60, everyWeeks });
    expect(g('sessions', 2, 1)).toEqual([{ every: 1, lengths: [60, 60] }]);
    expect(g('sessions', 1, 2)).toEqual([{ every: 2, lengths: [60] }]);
    expect(g('sessions', 3, 2)).toEqual([{ every: 1, lengths: [60] }, { every: 2, lengths: [60] }]);
  });
});

describe('recurring sessions', () => {
  it('are weekly unless told otherwise, and keep a Monday for the weeks they are on', async () => {
    expect((await add('WEEKLY', { start: '08:00' }))[0]).toMatchObject({ everyWeeks: 1, anchorWeek: null });
    expect((await add('TWO', { everyWeeks: 2 }))[0]).toMatchObject({ everyWeeks: 2, anchorWeek: W[0], checkedOn: addDaysIso(W[0]!, 1) });
    // Any day of the week does; the next date follows it.
    const [opp] = await add('OPP', { everyWeeks: 2, anchorWeek: addDaysIso(W[1]!, 4) });
    expect(opp).toMatchObject({ anchorWeek: W[1], checkedOn: addDaysIso(W[1]!, 1) });
    expect((await send('POST', `/api/clients/${ids.OPP}/standing-sessions`, body({ everyWeeks: 3 }))).statusCode).toBe(400);
  });

  it('share a therapist’s time on opposite weeks, and clash on the same ones or with a weekly one', async () => {
    const kinds = (s: StandingSession[]) => s.flatMap((x) => x.warnings.map((w) => w.kind)).filter((k) => k !== 'no_hours');
    expect(kinds(await standingOf('TWO'))).toEqual([]);
    expect(kinds(await standingOf('OPP'))).toEqual([]);
    expect(kinds(await add('SAME', { everyWeeks: 2, anchorWeek: W[2] }))).toEqual(['therapist_clash']);
    expect(kinds(await standingOf('TWO'))).toEqual(['therapist_clash']);
    expect(kinds(await standingOf('OPP'))).toEqual([]);
    await t.db.query(`UPDATE standing_sessions SET every_weeks = 1, anchor_week = NULL WHERE client_id = $1`, [ids.SAME]);
    expect(kinds(await standingOf('OPP'))).toEqual(['therapist_clash']);
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE client_id = $1`, [ids.SAME]);
  });

  it('are made on their weeks only, and a weekly one every week', async () => {
    expect(await runJob()).toMatchObject({ failed: 0 });
    expect(await weeksOf('WEEKLY')).toEqual(at(0, 1, 2, 3));
    expect(await weeksOf('TWO')).toEqual(at(0, 2));
    expect(await weeksOf('OPP')).toEqual(at(1, 3));
    const before = fake.entries.size;
    await runJob();
    expect(fake.entries.size).toBe(before);
  });

  it('leave the therapist free in the weeks between, for the Slot Finder', async () => {
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE client_id = $1`, [ids.OPP]);
    const problems = async (monday: string) => {
      const res = await send('POST', '/api/slot-finder', { date: addDaysIso(monday, 1), start: '10:00', end: '11:00', serviceId: ot, clientId: ids.SAME });
      return (res.json() as SlotFinderResult).candidates.find((c) => c.staffId === ann)!.problems.map((p) => p.kind);
    };
    // Weeks 5 to 8 aren't made yet: only the recurring session says so.
    expect(await problems(W[4]!)).toContain('booked');
    expect(await problems(W[5]!)).not.toContain('booked');
    expect(await problems(W[6]!)).toContain('booked');
    await t.db.query(`UPDATE standing_sessions SET deleted_at = NULL WHERE client_id = $1`, [ids.OPP]);
  });

  it('are free for another client in the weeks between, in the therapist picker', async () => {
    await t.db.query(`UPDATE standing_sessions SET deleted_at = now() WHERE client_id = $1`, [ids.OPP]);
    const pick = async (from: number, everyWeeks: 1 | 2) => {
      const dates = [0, 1].map((i) => addDaysIso(W[from]!, 1 + 7 * everyWeeks * i));
      const res = await send('POST', '/api/therapist-picker', { dates, start: '10:00', end: '11:00', clientId: ids.SAME, serviceId: ot, weekly: true, everyWeeks });
      return (res.json() as TherapistPickResult).candidates.find((c) => c.staffId === ann)!.sessions.map((s) => s.kind);
    };
    expect(await pick(4, 2)).toContain('recurring');
    expect(await pick(5, 2)).toEqual([]);
    expect(await pick(5, 1)).toContain('recurring');
    await t.db.query(`UPDATE standing_sessions SET deleted_at = NULL WHERE client_id = $1`, [ids.OPP]);
  });

  it('keep their weeks when the day changes for good', async () => {
    const [s] = await add('SPLIT', { everyWeeks: 2, start: '13:00', anchorWeek: W[1] });
    const res = await send('PUT', `/api/clients/${ids.SPLIT}/standing-sessions/${s!.id}`, body({ everyWeeks: 2, start: '13:00', weekday: 5, anchorWeek: s!.anchorWeek }));
    expect((res.json() as AgreedSchedule).standing[0]).toMatchObject({ weekday: 5, anchorWeek: W[1], checkedOn: addDaysIso(W[1]!, 4) });
  });
});

describe('going from every week to every 2 weeks', () => {
  let id: string;
  const off = async (anchorWeek: string, headers = owner) => send('POST', '/api/standing-sessions/off-weeks', { standingSessionId: id, anchorWeek }, headers);

  it('lists what is booked and drafted in the weeks it would be off, before anything is saved', async () => {
    id = (await add('SWITCH', { start: '14:00' }))[0]!.id;
    await runJob();
    expect(await weeksOf('SWITCH')).toEqual(at(0, 1, 2, 3));
    // One more week, still a draft.
    expect((await send('POST', '/api/schedule/weeks', { weekStart: W[5], source: 'standing' })).statusCode).toBeLessThan(300);
    const res = await off(W[0]!);
    expect(res.statusCode).toBe(200);
    const r = res.json() as OffWeeks;
    expect(r.sessions.map((s) => mondayOfWeek(s.date))).toEqual(at(1, 3));
    expect(r).toMatchObject({ drafts: 1, canDelete: true });
    expect(((await off(W[1]!)).json() as OffWeeks).sessions.map((s) => mondayOfWeek(s.date))).toEqual(at(0, 2));
    expect((await standingOf('SWITCH'))[0]).toMatchObject({ everyWeeks: 1 });
    expect((await off(W[0]!, staffUser)).statusCode).toBe(403);
    expect(await lastAudit('standing_sessions.made_viewed')).toEqual({ standingSessions: 1, count: 2, drafts: 0, mode: 'off_weeks' });
    expect(((await off(W[0]!, sched)).json() as OffWeeks).sessions).toHaveLength(2);
  });

  it('keeps the ones left alone, with a warning, and drops the drafts when asked', async () => {
    const draftKinds = async () =>
      ((await send('GET', `/api/schedule/weeks/${W[5]}`)).json() as DraftWeek).sessions.filter((s) => s.clientId === ids.SWITCH).map((s) => s.warnings.map((w) => w.kind).filter((k) => k === 'off_week'));
    expect(await draftKinds()).toEqual([[]]);
    await send('PUT', `/api/clients/${ids.SWITCH}/standing-sessions/${id}`, body({ start: '14:00', everyWeeks: 2, anchorWeek: W[0] }));
    expect(await draftKinds()).toEqual([['off_week']]);
    const res = await send('PUT', `/api/clients/${ids.SWITCH}/standing-sessions/${id}?dropOffWeeks=true`, body({ start: '14:00', everyWeeks: 2, anchorWeek: W[0] }));
    expect(res.statusCode).toBe(200);
    expect(await draftKinds()).toEqual([]);
    expect(await weeksOf('SWITCH')).toEqual(at(0, 1, 2, 3));
    const { rows } = await t.db.query<{ id: string; m: string }>(
      `SELECT e.id, to_char(date_trunc('week', d.on_date::timestamp), 'YYYY-MM-DD') AS m FROM draft_sessions d JOIN clockify_time_entries e ON e.clockify_id = d.clockify_entry_id WHERE d.client_id = $1 AND d.deleted_at IS NULL ORDER BY d.on_date`,
      [ids.SWITCH],
    );
    const kinds = async (entry: string) => ((await send('GET', `/api/appointments/${entry}/warnings`)).json() as { warnings: { kind: string }[] }).warnings.map((w) => w.kind);
    expect(await kinds(rows[0]!.id)).not.toContain('off_week');
    expect(await kinds(rows[1]!.id)).toContain('off_week');
    // They aren't offered as sessions to change to the new values.
    const made = await send('POST', '/api/standing-sessions/made', { standingSessionIds: [id], from: W[0], mode: 'update' });
    expect(made.json().sessions).toEqual([]);
  });

  it('deletes the ticked ones, doesn’t make them again, and makes them when it goes back to every week', async () => {
    const entryIds = ((await off(W[0]!)).json() as OffWeeks).sessions.map((s) => s.id);
    const res = await send('POST', '/api/standing-sessions/apply-made', { mode: 'delete', entryIds });
    expect(res.json()).toMatchObject({ changed: 2, failed: 0 });
    expect(fake.deleted).toHaveLength(2);
    expect(await weeksOf('SWITCH')).toEqual(at(0, 2));
    await runJob();
    expect(await weeksOf('SWITCH')).toEqual(at(0, 2));
    await send('PUT', `/api/clients/${ids.SWITCH}/standing-sessions/${id}`, body({ start: '14:00' }));
    await runJob();
    expect(await weeksOf('SWITCH')).toEqual(at(0, 1, 2, 3));
  });
});

describe('goals for 2 weeks', () => {
  it('count the sessions of both weeks, so the week off isn’t short', async () => {
    const res = await send('POST', `/api/clients/${ids.GOAL}/goals`, { serviceId: ot, unit: 'sessions', amount: 1, everyWeeks: 2, sessionMinutes: 60, startsOn: W[4], endsOn: null, note: null });
    expect(res.statusCode).toBe(201);
    expect((res.json() as AgreedSchedule).goals[0]).toMatchObject({ everyWeeks: 2, amount: 1 });
    const other = async (monday: string) =>
      ((await send('POST', '/api/schedule/goals/week', { weekStart: monday })).json() as WeekGoalsResponse).goals.find((g) => g.clientId === ids.GOAL)!.otherWeek;
    expect(await other(W[4]!)).toEqual([]);
    await add('GOAL', { start: '15:00', everyWeeks: 2, anchorWeek: W[4], startsOn: W[4] });
    expect(await other(W[5]!)).toEqual([60]); // still to be made
    expect(await other(W[4]!)).toEqual([]);
    await t.db.query(`UPDATE clinic_settings SET auto_session_weeks = 6 WHERE id`);
    await runJob();
    expect(await other(W[5]!)).toEqual([60]); // made: counted once
  });
});

describe('an appointment made into one', () => {
  it('counts from its own week and joins only the ones on those weeks', async () => {
    const book = async (date: string) =>
      (
        await t.db.query<{ id: string }>(
          `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_user_id, user_name, clockify_project_id, clockify_task_id, task_name, start_at, end_at, billable, raw, source_hash)
           VALUES ($1, $2, 'u-ann', 'Ann', 'p9', 'tot', 'OT - Clinic', ($3::date + time '16:00') AT TIME ZONE $4, ($3::date + time '17:00') AT TIME ZONE $4, true, '{}', 'h') RETURNING id`,
          [WS, `x${date}`, date, tz],
        )
      ).rows[0]!.id;
    const [first] = [await book(addDaysIso(W[0]!, 1)), await book(addDaysIso(W[1]!, 1)), await book(addDaysIso(W[2]!, 1))];
    const preview = async (everyWeeks: 1 | 2) => (await send('POST', `/api/appointments/${first}/standing-preview`, { endsOn: null, everyWeeks })).json() as AddStandingPreview;
    expect((await preview(1)).joined).toHaveLength(3);
    const two = await preview(2);
    expect(two.joined.map((j) => mondayOfWeek(j.date))).toEqual(at(0, 2));
    expect(two.everyWeeks).toBe(2);
    expect((await send('POST', `/api/appointments/${first}/standing`, { endsOn: null, everyWeeks: 2 })).statusCode).toBeLessThan(300);
    expect((await standingOf('ADD'))[0]).toMatchObject({ everyWeeks: 2, anchorWeek: W[0] });
  });
});

describe('draft weeks', () => {
  it('start from the recurring sessions that are on that week', async () => {
    await add('COPY', { start: '17:00', everyWeeks: 2, anchorWeek: W[7] });
    const week = (await send('POST', '/api/schedule/weeks', { weekStart: W[6], source: 'standing' })).json() as DraftWeek;
    const names = week.sessions.map((s) => s.clientName);
    expect(names).toContain('Client WEEKLY');
    expect(names).toContain('Client TWO');
    expect(names).not.toContain('Client OPP');
    expect(names).not.toContain('Client COPY');
  });
});
