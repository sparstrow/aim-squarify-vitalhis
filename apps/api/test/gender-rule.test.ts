import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgreedSchedule, AvailabilityCheckMany, CalendarResponse, ClinicSettings, DraftWeek, GenderPreview, SlotFinderResult } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { sessionWarnings } from '../src/lib/session-warnings.ts';
import type { ApiEntry, ClockifyClient, EntryUpdate } from '../src/clockify/client.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-gender';
const TZ = 'America/Toronto';
const pw = 'password-1234';
const USERS = [
  { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw },
  { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw },
  { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw },
];
// 2027-04-05 is a Monday; clinic time is America/Toronto (UTC-4 in April).
const W = '2027-04-05';

class FakeClockify {
  creates: { userId: string; body: EntryUpdate }[] = [];
  async listProjects() {
    return [
      { id: 'pgirl', name: 'Girl' },
      { id: 'pboy', name: 'Boy' },
    ];
  }
  async listTasks() {
    return [{ id: 't1', name: 'ABA Direct - Clinic' }];
  }
  async listTags() {
    return [];
  }
  async createEntry(_ws: string, userId: string, body: EntryUpdate): Promise<ApiEntry> {
    this.creates.push({ userId, body });
    return { id: `c${this.creates.length}`, description: '', projectId: body.projectId, taskId: body.taskId, billable: body.billable, tagIds: [], isLocked: false, timeInterval: { start: body.start, end: body.end }, customFieldValues: [] };
  }
}

let t: TestCtx;
const fake = new FakeClockify();
const h: Record<string, Record<string, string>> = {};
let girl: string;
let boy: string;
let aba: string;
let man: string;
let woman: string;
let entryId: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const audits = async (action: string) => (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id`, [action])).rows;
const standing = (staffId: string, clientId = girl) =>
  req('POST', `/api/clients/${clientId}/standing-sessions`, h.scheduler!, { serviceId: aba, staffId, weekday: 3, start: '10:00', minutes: 60, location: null, room: null, startsOn: W, endsOn: null });
const draft = (staffId: string, start: string, clientId = girl) =>
  req('POST', `/api/schedule/weeks/${W}/sessions`, h.scheduler!, { clientId, serviceId: aba, staffId, date: W, start, minutes: 60, location: null, room: null });
const book = (staffId: string, projectId: string) =>
  req('POST', '/api/appointments', h.scheduler!, {
    staffId,
    projectId,
    taskId: 't1',
    tagIds: [],
    billable: true,
    location: null,
    room: null,
    sessions: [{ start: '2027-04-07T18:00:00Z', end: '2027-04-07T19:00:00Z' }],
  });
const preview = async (body: object, who = 'admin') => req('POST', '/api/gender-rule/preview', h[who]!, body);
const rule = (on: boolean) => req('PUT', '/api/settings', h.admin!, { genderRule: on });
const many = async (staffId: string, projectId: string) =>
  (
    await req('POST', '/api/staff-availability/check-many', h.scheduler!, { staffId, location: null, projectId, sessions: [{ start: '2027-04-07T14:00:00Z', end: '2027-04-07T15:00:00Z' }] })
  ).json() as AvailabilityCheckMany;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS }, null, fake as unknown as ClockifyClient);
  for (const u of USERS) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  const one = async (sql: string, params: unknown[]) => (await t.db.query<{ id: string }>(sql, params)).rows[0]!.id;
  aba = await one(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct - Clinic', 'client') RETURNING id`, [WS]);
  const client = (p: string, name: string) => one(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name]);
  girl = await client('pgirl', 'Girl');
  boy = await client('pboy', 'Boy');
  for (const c of [girl, boy]) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [c, aba]);
  const staff = async (u: string, name: string) => {
    const id = await one(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, u, name]);
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id, source) VALUES ($1, $2, 'user')`, [id, aba]);
    return id;
  };
  man = await staff('u-man', 'Man');
  woman = await staff('u-woman', 'Woman');
  const entry = (cid: string, project: string, start: string, end: string, status: string | null = null) =>
    one(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, session_status, raw, source_hash)
       VALUES ($1, $2, $3, 'u-man', 'ABA Direct - Clinic', $4, $5, $6, '{}', 'h') RETURNING id`,
      [WS, cid, project, start, end, status],
    );
  entryId = await entry('e1', 'pgirl', '2027-04-06T14:00:00Z', '2027-04-06T15:00:00Z');
  await entry('e-past', 'pgirl', '2020-04-06T14:00:00Z', '2020-04-06T15:00:00Z');
  await entry('e-cancelled', 'pgirl', '2027-04-08T14:00:00Z', '2027-04-08T15:00:00Z', 'Cancellation - Client');
  await entry('e-boy', 'pboy', '2027-04-09T14:00:00Z', '2027-04-09T15:00:00Z');
  const soon = new Date(Date.now() + 3_600_000);
  await entry('e-soon', 'pgirl', soon.toISOString(), new Date(soon.getTime() + 3_600_000).toISOString());
});
afterAll(async () => t?.close());

describe('gender rule', () => {
  it('is on by default and checks nothing until genders are set', async () => {
    expect(((await req('GET', '/api/settings', h.staff!)).json() as ClinicSettings).genderRule).toBe(true);
    // The pair's standing session and draft, agreed before anyone's gender was filled in.
    expect((await standing(man)).statusCode).toBe(201);
    expect((await req('POST', '/api/schedule/weeks', h.scheduler!, { weekStart: W, source: 'empty' })).statusCode).toBe(201);
    expect((await draft(man, '09:00')).statusCode).toBe(201);
    expect((await many(man, 'pgirl')).genderRule).toBe(false);
  });

  it('previews before saving: who may ask, and what would be flagged', async () => {
    expect((await preview({ change: 'setting' }, 'staff')).statusCode).toBe(403);
    expect((await preview({ change: 'setting' }, 'scheduler')).statusCode).toBe(403);
    expect((await preview({ change: 'staff', id: man }, 'staff')).statusCode).toBe(403);
    expect((await preview({ change: 'nothing' })).statusCode).toBe(400);

    // The client isn't female yet, so the therapist being male flags nothing.
    expect((await preview({ change: 'staff', id: man })).json()).toMatchObject({ ruleOn: true, booked: 0, pairs: [], notSet: { staff: 2, clients: 2 } });
    expect((await req('PUT', `/api/clients/${girl}/gender`, h.staff!, { gender: 'female' })).statusCode).toBe(403);
    expect((await req('PUT', `/api/clients/${girl}/gender`, h.admin!, { gender: 'girl' })).statusCode).toBe(400);
    const saved = await req('PUT', `/api/clients/${girl}/gender`, h.admin!, { gender: 'female' });
    expect(saved.json()).toEqual({ gender: 'female', flagged: { booked: 0, bookedLate: 0, drafts: 0, standing: 0, programs: 0 } });
    expect((await audits('client.updated')).at(-1)).toMatchObject({ entity_id: girl, metadata: { changed: ['gender'] } });

    // Past, cancelled and the boy's sessions don't count; the one in an hour is inside the notice hours.
    const p = (await preview({ change: 'staff', id: man })).json() as GenderPreview;
    expect(p).toMatchObject({ booked: 2, bookedLate: 1, drafts: 1, standing: 1, programs: 0, notSet: { staff: 2, clients: 1 } });
    expect(p.pairs).toEqual([{ staffId: man, staffName: 'Man', clientId: girl, clientName: 'Girl', booked: 2, planned: 2 }]);
    // Which sessions: only for someone who may delete them, soonest first.
    expect(p.bookedIds).toHaveLength(2);
    expect(p.bookedIds[1]).toBe(entryId);
    const audit = (await audits('gender_rule.previewed')).at(-1)!;
    expect(audit).toMatchObject({ entity_id: man, metadata: { change: 'staff', booked: 2, pairs: 1 } });
    expect(JSON.stringify(audit)).not.toMatch(/Girl|Man|female/);
  });

  it('saves the therapist, counting the flagged sessions again', async () => {
    expect((await req('PUT', `/api/staff/${man}/gender`, h.staff!, { gender: 'male' })).statusCode).toBe(403);
    expect((await req('PUT', `/api/staff/00000000-0000-4000-8000-000000000000/gender`, h.admin!, { gender: 'male' })).statusCode).toBe(404);
    const r = await req('PUT', `/api/staff/${man}/gender`, h.admin!, { gender: 'male' });
    expect(r.json()).toEqual({ gender: 'male', flagged: { booked: 2, bookedLate: 1, drafts: 1, standing: 1, programs: 0 } });
    expect((await audits('staff.details_updated')).at(-1)).toMatchObject({ entity_id: man, metadata: { changed: ['gender'], flagged: { booked: 2 } } });
    expect((await req('PUT', `/api/staff/${woman}/gender`, h.admin!, { gender: 'female' })).statusCode).toBe(200);
    expect((await req('PUT', `/api/clients/${boy}/gender`, h.admin!, { gender: 'male' })).statusCode).toBe(200);
    const list = (await req('GET', '/api/staff', h.admin!)).json() as { staff: { id: string; gender: string | null }[] };
    expect(list.staff.find((s) => s.id === man)!.gender).toBe('male');
  });

  it('refuses a new male therapist and female client pair everywhere, and only that pair', async () => {
    const refused = [
      await book(man, 'pgirl'),
      await standing(man),
      await draft(man, '11:00'),
      await req('POST', `/api/clients/${girl}/preferred-assistants`, h.scheduler!, { staffId: man }),
    ];
    expect(refused.map((res) => [res.statusCode, res.json().error.code])).toEqual(refused.map(() => [409, 'gender_rule']));
    expect(fake.creates).toHaveLength(0);
    expect((await audits('appointment.created')).at(-1)!.metadata).toEqual({ reason: 'gender_rule' });
    for (const [s, p] of [[woman, 'pgirl'], [woman, 'pboy'], [man, 'pboy']] as const) expect((await book(s, p)).statusCode, `${s} ${p}`).toBe(200);
    fake.creates = [];
  });

  it('tells the booking form, the session form and the slot finder', async () => {
    expect((await many(man, 'pgirl')).genderRule).toBe(true);
    expect((await many(woman, 'pgirl')).genderRule).toBe(false);
    expect((await many(man, 'pboy')).genderRule).toBe(false);
    const check = async (extra: object) =>
      (await req('POST', '/api/staff-availability/check', h.scheduler!, { appointmentId: entryId, start: '2027-04-06T14:00:00Z', end: '2027-04-06T15:00:00Z', ...extra })).json().genderRule;
    expect(await check({})).toBe(true);
    expect(await check({ staffId: woman })).toBe(false);
    expect(await check({ projectId: 'pboy' })).toBe(false);

    expect((await req('POST', '/api/gender-rule/for-client', h.staff!, { projectId: 'pgirl' })).statusCode).toBe(403);
    expect((await req('POST', '/api/gender-rule/for-client', h.scheduler!, { projectId: 'pgirl' })).json()).toEqual({ blockedStaffIds: [man] });
    expect((await req('POST', '/api/gender-rule/for-client', h.scheduler!, { projectId: 'pboy' })).json()).toEqual({ blockedStaffIds: [] });
    expect((await audits('gender_rule.checked')).map((a) => a.metadata)).toEqual([{ blocked: 1 }, { blocked: 0 }]);

    const slot = (await req('POST', '/api/slot-finder', h.scheduler!, { date: '2027-04-14', start: '17:00', end: '18:00', serviceId: aba, clientId: girl })).json() as SlotFinderResult;
    expect(slot.candidates.find((c) => c.staffId === man)).toMatchObject({ group: 'cant' });
    expect(slot.candidates.find((c) => c.staffId === man)!.problems.map((p) => p.kind)).toContain('gender_rule');
    expect(slot.candidates.find((c) => c.staffId === woman)!.problems.map((p) => p.kind)).not.toContain('gender_rule');
  });

  it('keeps and flags what was already there: appointments, calendar, standing and draft sessions', async () => {
    const warned = await sessionWarnings(t.db, [WS], TZ, { from: W, to: '2027-04-11' });
    expect(warned.get(entryId)).toContainEqual({ kind: 'gender_rule' });
    expect([...warned.values()].flat().filter((w) => w.kind === 'gender_rule')).toHaveLength(1);

    const cal = async (who: string) =>
      ((await req('POST', '/api/calendar/query', h[who]!, { from: '2027-04-05T00:00:00Z', to: '2027-04-12T00:00:00Z', view: 'clients' })).json() as CalendarResponse).sessions;
    expect((await cal('scheduler')).find((s) => s.id === entryId)!.genderRule).toBe(true);
    expect((await cal('scheduler')).find((s) => s.clientId === boy)!.genderRule).toBe(false);

    const s = (await req('GET', `/api/clients/${girl}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
    expect(s.standing[0]!.warnings).toContainEqual({ kind: 'gender_rule' });
    expect(s.genderBlockedStaffIds).toEqual([man]);
    const week = (await req('GET', `/api/schedule/weeks/${W}`, h.scheduler!)).json() as DraftWeek;
    expect(week.sessions.find((x) => x.staffId === man)!.warnings).toContainEqual({ kind: 'gender_rule' });

    expect((await req('POST', `/api/schedule/weeks/${W}/ready`, h.scheduler!)).statusCode).toBe(200);
    expect((await req('POST', `/api/schedule/weeks/${W}/publish`, h.scheduler!)).statusCode).toBe(200);
    const after = (await req('GET', `/api/schedule/weeks/${W}`, h.scheduler!)).json() as DraftWeek;
    expect(after.sessions.find((x) => x.staffId === man)!.publishError).toBe('gender_rule');
    expect(fake.creates).toHaveLength(0);
  });

  it('filters and bulk edits clients by gender, with the flagged count', async () => {
    const facets = (await req('POST', '/api/clients/facets', h.admin!, {})).json();
    expect(facets.gender).toEqual([{ value: 'female', label: 'Female', count: 1 }, { value: 'male', label: 'Male', count: 1 }, { value: 'not_set', label: 'Not set', count: 0 }]);
    const find = async (value: string) =>
      (
        await req('POST', '/api/clients/query', h.admin!, { tab: 'all', filter: { match: 'all', items: [{ field: 'gender', op: 'is', values: [value] }] } })
      ).json();
    expect((await find('female')).clients.map((c: { id: string }) => c.id)).toEqual([girl]);

    const bulk = (gender: string | null) => req('POST', '/api/clients/bulk-update', h.admin!, { ids: [girl, boy], changes: { gender } });
    expect((await bulk(null)).json()).toEqual({ updated: 2, unchanged: 0, flagged: 0 });
    expect((await find('not_set')).clients).toHaveLength(2);
    expect((await preview({ change: 'clients', ids: [girl] })).json()).toMatchObject({ booked: 2, standing: 1 });
    // Both as female: the boy's session and the booking made above count too.
    const r = (await bulk('female')).json();
    expect(r).toMatchObject({ updated: 2, unchanged: 0 });
    expect(r.flagged).toBeGreaterThanOrEqual(5);
    expect((await audits('clients.bulk_updated')).at(-1)!.metadata).toMatchObject({ fields: ['gender'], flagged: r.flagged });
    await req('PUT', `/api/clients/${boy}/gender`, h.admin!, { gender: 'male' });
  });

  it('off: nothing is refused or flagged; turning it on counts what it flags', async () => {
    expect((await req('PUT', '/api/settings', h.scheduler!, { genderRule: false })).statusCode).toBe(403);
    expect((await rule(false)).json()).toMatchObject({ genderRule: false });
    expect((await many(man, 'pgirl')).genderRule).toBe(false);
    expect((await sessionWarnings(t.db, [WS], TZ, { ids: [entryId] })).get(entryId)).not.toContainEqual({ kind: 'gender_rule' });
    expect((await preview({ change: 'staff', id: man })).json()).toMatchObject({ ruleOn: false, booked: 0, pairs: [] });
    expect((await preview({ change: 'setting' })).json()).toMatchObject({ ruleOn: false, booked: 2, standing: 1 });
    expect((await book(man, 'pgirl')).statusCode).toBe(200);

    expect((await rule(true)).json()).toMatchObject({ genderRule: true });
    expect((await audits('settings.updated')).at(-1)!.metadata).toMatchObject({ changed: ['genderRule'], genderRule: true, flagged: { booked: 2, standing: 1 } });
    expect((await book(man, 'pgirl')).statusCode).toBe(409);
  });
});
