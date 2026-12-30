import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppointmentCreateResult, DraftPublishResult, DraftWeek, ResumePreview, ResumeSessionsResult } from '@vitalhis/shared';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/**
 * A paused service: nothing is booked, moved or published on its days, and resuming offers the sessions
 * the pause took off the schedule. Clinic time is UTC-5 in these weeks (all far ahead).
 */
const WS = 'ws-resume';
const pw = 'password-1234';
const W1 = '2027-02-01'; // Mondays
const W2 = '2027-02-08';
const W3 = '2027-02-15';
const USUAL = 'Scheduled';
const CANCELLED = 'Cancellation - More than 24hr Notice (Non-Billable)';

class FakeClockify {
  seq = 0;
  creates: { userId: string; body: EntryUpdate }[] = [];
  entries = new Map<string, ApiEntry>();
  async listProjects() {
    return [{ id: 'p1', name: 'One' }];
  }
  async listTasks() {
    return [{ id: 'tOt', name: 'OT - Clinic' }, { id: 'tAba', name: 'ABA - Clinic' }];
  }
  async listTags() {
    return [];
  }
  async listCustomFields() {
    return [{ id: 'f-status', name: 'Session Status', type: 'DROPDOWN_SINGLE', allowedValues: [USUAL, CANCELLED], defaultValue: USUAL }];
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    const entry = { id: `c${++this.seq}`, userId, projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: [], description: '', isLocked: false, timeInterval: { start: body.start, end: body.end }, customFieldValues: body.customFields } as unknown as ApiEntry;
    this.entries.set(entry.id, entry);
    return entry;
  }
  async getEntry(_ws: string, id: string) {
    return this.entries.get(id) ?? null;
  }
  async updateEntry(_ws: string, id: string, u: EntryUpdate) {
    const e = this.entries.get(id)! as unknown as Record<string, unknown>;
    Object.assign(e, { projectId: u.projectId, taskId: u.taskId, billable: u.billable, timeInterval: { start: u.start, end: u.end }, customFieldValues: u.customFields });
  }
  async deleteEntry(_ws: string, id: string) {
    this.entries.delete(id);
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const one = async (sql: string, params: unknown[] = []) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, as = 'owner') => t.app.inject({ method, url, headers: h[as]!, ...(payload ? { payload } : {}) });
const ok = async <T>(p: ReturnType<typeof req>): Promise<T> => {
  const res = await p;
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json<T>();
};
const pauses = () => `/api/clients/${id.client}/services/${id.ot}/pauses`;
/** Pauses OT and gives the pause's id. */
const pause = async (from: string, more: object = {}) => {
  await ok(req('POST', pauses(), { from, until: null, ...more }));
  return one(`SELECT id FROM client_service_pauses WHERE client_id = $1 AND resumed_on IS NULL AND deleted_at IS NULL`, [id.client]);
};
const resume = (p: string, on: string) => ok(req('POST', `${pauses()}/${p}/resume`, { on }));
const preview = async (p: string, on: string) => {
  const r = await ok<ResumePreview>(req('POST', `${pauses()}/${p}/resume-preview`, { on }));
  return { ...r, brief: r.sessions.map((s) => [s.date, s.how, s.because]) };
};
const make = (p: string, dates: string[]) => ok<ResumeSessionsResult>(req('POST', `${pauses()}/${p}/sessions`, { sessions: dates.map((date) => ({ standingSessionId: id.standing, date })) }));
const week = (w: string) => ok<DraftWeek>(req('GET', `/api/schedule/weeks/${w}`));
const startWeek = (weekStart: string) => ok<DraftWeek>(req('POST', '/api/schedule/weeks', { weekStart, source: 'standing' }));
const publish = async (w: string) => {
  await ok(req('POST', `/api/schedule/weeks/${w}/ready`));
  return ok<DraftPublishResult>(req('POST', `/api/schedule/weeks/${w}/publish`));
};
const booked = async () =>
  (await t.db.query<{ id: string; d: string; session_status: string | null }>(`SELECT id, to_char(start_at AT TIME ZONE 'America/Toronto', 'YYYY-MM-DD') AS d, session_status FROM clockify_time_entries WHERE deleted_in_source_at IS NULL ORDER BY start_at`)).rows;
const book = (date: string, taskId = 'tOt') =>
  ok<AppointmentCreateResult>(req('POST', '/api/appointments', { staffId: id.ann, projectId: 'p1', taskId, tagIds: [], location: null, room: null, sessions: [{ start: `${date}T19:00:00.000Z`, end: `${date}T20:00:00.000Z` }] }));

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: 'f-status', CLINIC_TIME_ZONE: 'America/Toronto' }, null, fake as unknown as ClockifyClient);
  for (const role of ['owner', 'staff'] as const) {
    await createUser(t.db, { email: `${role}@example.test`, name: role, role, password: pw }, { userId: null, via: 'cli' });
    h[role] = await signIn(t, `${role}@example.test`, pw);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  id.ot = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'OT - Clinic', 'client') RETURNING id`, [WS]);
  id.aba = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA - Clinic', 'client') RETURNING id`, [WS]);
  id.client = await one(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, 'p1', 'One', 'active') RETURNING id`, [WS]);
  for (const s of [id.ot, id.aba]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id.client, s]);
  id.ann = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ann', 'Ann', now()) RETURNING id`, [WS]);
  // OT every Wednesday at 10.
  id.standing = await one(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 3, '10:00', 60, '2027-01-04') RETURNING id`, [id.client, id.ot, id.ann]);
});
afterAll(async () => t?.close());
beforeEach(async () => {
  for (const table of ['draft_sessions', 'schedule_weeks', 'clockify_time_entries', 'client_service_pauses', 'client_time_off']) await t.db.query(`DELETE FROM ${table}`);
  await t.db.query(`UPDATE clients SET care_status = 'active', last_day = NULL`);
  fake.creates = [];
  fake.entries.clear();
});

describe('a paused service can’t be booked', () => {
  it('refuses its days, and books before the pause, after the first day back, and other services', async () => {
    const p = await pause('2027-02-10');
    expect((await book('2027-02-09')).created).toBe(1);
    expect((await book('2027-02-10')).results).toMatchObject([{ status: 'failed', code: 'service_paused' }]);
    // The expected return day changes nothing until somebody resumes it.
    await ok(req('PUT', `${pauses()}/${p}`, { from: '2027-02-10', until: '2027-02-15' }));
    expect((await book('2027-02-16')).results).toMatchObject([{ code: 'service_paused' }]);
    expect((await book('2027-02-10', 'tAba')).created).toBe(1);
    await resume(p, '2027-02-16');
    expect((await book('2027-02-15')).results).toMatchObject([{ code: 'service_paused' }]);
    expect((await book('2027-02-16')).created).toBe(1);
    expect(fake.creates).toHaveLength(3);
  });

  it('refuses moving a session onto a paused day; one already there can still change', async () => {
    await book('2027-02-09');
    await book('2027-02-11');
    const [before, inside] = await booked();
    await pause('2027-02-10');
    const edit = (entry: string, start: string, more: object = {}) => req('PATCH', `/api/appointments/${entry}`, { projectId: 'p1', taskId: 'tOt', tagIds: [], location: null, room: null, start: `${start}:00.000Z`, end: `${start.slice(0, 11)}23:00:00.000Z`, ...more });
    const moved = await edit(before!.id, '2027-02-12T19:00');
    expect([moved.statusCode, moved.json().error.code]).toEqual([409, 'service_paused']);
    expect((await edit(before!.id, '2027-02-08T19:00')).statusCode).toBe(200);
    // Its time that same day, then cancelled.
    expect((await edit(inside!.id, '2027-02-11T20:00')).statusCode).toBe(200);
    expect((await edit(inside!.id, '2027-02-11T20:00', { status: CANCELLED })).statusCode).toBe(200);
  });

  it('never publishes a draft on a paused day, until it’s resumed', async () => {
    await startWeek(W1);
    const p = await pause('2027-02-02');
    expect(await publish(W1)).toMatchObject({ created: 0, failed: 1, errors: [{ code: 'service_paused', count: 1 }] });
    expect(fake.creates).toHaveLength(0);
    await resume(p, '2027-02-03');
    expect(await ok(req('POST', `/api/schedule/weeks/${W1}/publish`))).toMatchObject({ created: 1, failed: 0 });
  });
});

describe('resuming brings the missing sessions back', () => {
  it('books the ones a published week was made without, and adds to a draft week, up to the last week made', async () => {
    const p = await pause(W1);
    for (const w of [W1, W2, W3]) await startWeek(w);
    // Two published while paused.
    await t.db.query(`UPDATE schedule_weeks SET status = 'published' WHERE week_start < $1`, [W3]);
    const r = await preview(p, '2027-02-09');
    expect(r).toMatchObject({ through: '2027-02-21', canMake: true });
    expect(r.brief).toEqual([['2027-02-10', 'make', 'pause'], ['2027-02-17', 'make', 'pause']]);
    expect(r.sessions.map((s) => [s.staffName, s.toDraft, s.blocked, s.warnings.some((w) => w.kind === 'service_held')])).toEqual([['Ann', false, false, false], ['Ann', true, false, false]]);

    // Not before it's resumed.
    const early = await req('POST', `${pauses()}/${p}/sessions`, { sessions: [{ standingSessionId: id.standing, date: '2027-02-10' }] });
    expect(early.json().error.code).toBe('still_paused');
    await resume(p, '2027-02-09');
    // A date before the first day back is never made.
    expect(await make(p, ['2027-02-03', '2027-02-10', '2027-02-17'])).toEqual({ created: 1, drafted: 1, failed: 0 });
    expect(fake.creates.map((c) => c.body.start)).toEqual(['2027-02-10T15:00:00.000Z']);
    expect((await week(W3)).sessions).toMatchObject([{ date: '2027-02-17', published: false, standingSessionId: id.standing }]);
    // Pressed again: nothing twice.
    expect(await make(p, ['2027-02-10', '2027-02-17'])).toEqual({ created: 0, drafted: 0, failed: 0 });
    expect((await preview(p, '2027-02-09')).sessions).toEqual([]);
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.resume_sessions_made' ORDER BY id LIMIT 1`);
    expect(audit.rows[0]).toEqual({ metadata: { serviceId: id.ot, pauseId: p, asked: 3, created: 1, drafted: 1, failed: 0 } });
  });

  it('offers a session cancelled with the pause again; another cancellation is unsure', async () => {
    for (const w of [W1, W2, W3]) {
      await startWeek(w);
      await publish(w);
    }
    const all = await booked();
    const cancel = (ids: string[]) => ok(req('POST', '/api/appointments/bulk-update', { ids, changes: { status: CANCELLED } }));
    const p = await pause(W1, { stoppedIds: [all[0]!.id, all[1]!.id] });
    await cancel([all[0]!.id, all[1]!.id]);
    // By itself, later.
    await cancel([all[2]!.id]);
    const r = await preview(p, W1);
    expect(r.brief).toEqual([['2027-02-03', 'restore', 'pause'], ['2027-02-10', 'restore', 'pause'], ['2027-02-17', 'restore', 'unsure']]);
    expect(r).toMatchObject({ canRestore: true, restoreStatus: USUAL });
    await resume(p, '2027-02-09');
    expect((await preview(p, '2027-02-09')).brief).toEqual([['2027-02-10', 'restore', 'pause'], ['2027-02-17', 'restore', 'unsure']]);
    // Put back by its status: the same session, not a second one.
    await ok(req('POST', '/api/appointments/bulk-update', { ids: [r.sessions[1]!.entryId!], changes: { status: r.restoreStatus } }));
    expect((await booked()).map((e) => e.session_status)).toEqual([CANCELLED, USUAL, CANCELLED]);
    expect((await preview(p, '2027-02-09')).brief).toEqual([['2027-02-17', 'restore', 'unsure']]);
  });

  it('makes deleted and removed ones again, but not one somebody removed before the pause', async () => {
    for (const w of [W1, W2, W3]) await startWeek(w);
    const [mine] = (await week(W1)).sessions;
    await ok(req('DELETE', `/api/schedule/weeks/${W1}/sessions/${mine!.id}`));
    await publish(W2);
    const [entry] = await booked();
    // W2's is deleted in Clockify, W3's draft goes with the pause.
    const p = await pause(W1, { cleanup: true, stoppedIds: [entry!.id] });
    await ok(req('POST', '/api/appointments/bulk-delete', { ids: [entry!.id] }));
    expect((await preview(p, W1)).brief).toEqual([['2027-02-10', 'make', 'pause'], ['2027-02-17', 'make', 'pause']]);
    await resume(p, W1); // The day it started: the pause is taken off.
    expect(await make(p, ['2027-02-10', '2027-02-17'])).toEqual({ created: 1, drafted: 1, failed: 0 });
    expect((await booked()).map((e) => e.d)).toEqual(['2027-02-10']);
    expect((await preview(p, W1)).sessions).toEqual([]);
  });

  it('says what to check now, and offers nothing for a client who stopped or is on hold', async () => {
    const p = await pause(W1);
    await startWeek(W1);
    await t.db.query(`UPDATE schedule_weeks SET status = 'published'`);
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, 'other', 'p-other', 'u-ann', 'OT - Clinic', '2027-02-03T15:00:00Z', '2027-02-03T16:00:00Z', '{}', 'h')`,
      [WS],
    );
    const [s] = (await preview(p, W1)).sessions;
    expect(s!.warnings).toContainEqual({ kind: 'staff_booked', drafts: 0, clockify: 1 });
    for (const status of ['on_hold', 'discharged']) {
      await t.db.query(`UPDATE clients SET care_status = $1`, [status]);
      expect((await preview(p, W1)).sessions).toEqual([]);
    }
  });

  it('needs the rights: a therapist can neither look nor make', async () => {
    const p = await pause(W1);
    expect((await req('POST', `${pauses()}/${p}/resume-preview`, { on: W1 }, 'staff')).statusCode).toBe(403);
    expect((await req('POST', `${pauses()}/${p}/sessions`, { sessions: [{ standingSessionId: id.standing, date: '2027-02-03' }] }, 'staff')).statusCode).toBe(403);
    expect((await req('POST', `/api/clients/${id.client}/services/${id.aba}/pauses/${p}/resume-preview`, { on: W1 })).statusCode).toBe(404);
  });
});
