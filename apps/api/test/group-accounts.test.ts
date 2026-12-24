import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clashingSessions, type AgreedSchedule, type AvailabilityCheck, type AvailabilityCheckMany, type ClinicSettings, type DraftWeek, type SlotFinderResult } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { groupAccountImpact } from '../src/lib/group-accounts.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-group-accounts';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };

// 2027-04-06 is a Tuesday; clinic time is America/Toronto (UTC-4 in April).
const TUE = '2027-04-06';
const iso = (hhmm: string) => `${TUE}T${hhmm}:00-04:00`;

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const id: Record<string, string> = {};
const client: Record<string, string> = {};
let aba: string;

const put = (body: unknown, headers = h.admin!) => t.app.inject({ method: 'PUT', url: '/api/settings', headers, payload: body as object });
/** Which accounts are on the list. */
const list = async (...names: string[]) => expect((await put({ groupStaffIds: names.map((n) => id[n]!) })).statusCode).toBe(200);
const preview = (staffId: string | undefined, headers = h.admin!) => t.app.inject({ method: 'POST', url: '/api/settings/group-accounts/preview', headers, payload: { staffId } });
const lastAudit = async (action: string) => (await t.db.query<{ metadata: Record<string, unknown> }>(`SELECT metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0]!.metadata;

const standing = (who: string, name: string, weekday: number, start = '16:00', minutes = 180) =>
  t.db.query(`INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, $4, $5, $6, '2027-01-01')`, [client[name], aba, id[who], weekday, start, minutes]);
const standingKinds = async (name: string) =>
  ((await t.app.inject({ method: 'GET', url: `/api/clients/${client[name]}/agreed-schedule`, headers: h.scheduler! })).json() as AgreedSchedule).standing.map((s) => s.warnings.map((w) => w.kind));
const entry = async (who: string, name: string, start = '16:00', end = '19:00') =>
  (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, gen_random_uuid()::text, $2, $3, 'ABA Direct - Clinic', $4, $5, '{}', 'h') RETURNING id`,
      [WS, `p-${name}`, `u-${who}`, iso(start), iso(end)],
    )
  ).rows[0]!.id;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [ADMIN, SCHEDULER]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  aba = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind, dyad_allowed) VALUES ($1, 'ABA Direct - Clinic', 'client', true) RETURNING id`, [WS])).rows[0]!.id;
  // Two who may share a therapist, one who may not: none of that matters on a group account.
  for (const [c, dyad] of [['a', 'yes'], ['b', 'yes'], ['c', 'no_parents'], ['d', null]] as const)
    client[c] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name, dyad) VALUES ($1, $2, $3, $4) RETURNING id`, [WS, `p-${c}`, `Client ${c}`, dyad])).rows[0]!.id;
  for (const s of ['Group', 'Sam']) {
    id[s] = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, $2, $3, now()) RETURNING id`, [WS, `u-${s}`, s])).rows[0]!.id;
    await t.db.query(`INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)`, [id[s], aba]);
  }
});
afterAll(async () => t?.close());

describe('the rule', () => {
  const others = [{ c: 'a' }, { c: 'b' }, { c: null }];
  it('keeps every overlap for a therapist, and only the same client’s for a group account', () => {
    expect(clashingSessions(false, 'a', others, (o) => o.c)).toEqual(others);
    expect(clashingSessions(true, 'a', others, (o) => o.c)).toEqual([{ c: 'a' }]);
    expect(clashingSessions(true, 'x', others, (o) => o.c)).toEqual([]);
    expect(clashingSessions(true, null, others, (o) => o.c)).toEqual([]);
  });
});

describe('the setting', () => {
  it('starts empty, and only those who manage settings change it', async () => {
    expect(((await t.app.inject({ method: 'GET', url: '/api/settings', headers: h.scheduler! })).json() as ClinicSettings).groupStaffIds).toEqual([]);
    expect((await put({ groupStaffIds: [id.Group] }, h.scheduler!)).statusCode).toBe(403);
    expect((await preview(id.Group, h.scheduler!)).statusCode).toBe(403);
    expect((await preview(id.Group, CSRF)).statusCode).toBe(401);
  });

  it('takes accounts from the staff list, each once', async () => {
    expect((await put({ groupStaffIds: ['nope'] })).statusCode).toBe(400);
    expect((await put({ groupStaffIds: [id.Group, id.Group] })).statusCode).toBe(400);
    const unknown = await put({ groupStaffIds: [client.a] });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ error: { code: 'unknown_staff' } });
    expect((await preview(client.a)).statusCode).toBe(404);
  });

  it('saves and audits ids only', async () => {
    expect((await put({ groupStaffIds: [id.Group] })).json()).toMatchObject({ groupStaffIds: [id.Group] });
    expect(await lastAudit('settings.updated')).toEqual({ changed: ['groupStaffIds'], groupStaffIds: [id.Group] });
    await list();
  });
});

describe('several clients at once on a group account', () => {
  it('isn’t a double-booking for recurring sessions, however many there are', async () => {
    for (const c of ['a', 'b', 'c']) await standing('Group', c, 1);
    for (const c of ['a', 'c', 'd']) await standing('Sam', c, 3);
    // Off the list: checked like anyone else.
    expect((await standingKinds('c'))[0]).toEqual(expect.arrayContaining(['therapist_clash', 'dyad_refused']));
    await list('Group');
    for (const c of ['a', 'b', 'c']) {
      const [mon] = await standingKinds(c);
      for (const k of ['therapist_clash', 'dyad_refused', 'dyad']) expect(mon).not.toContain(k);
    }
    // A real therapist still is.
    expect((await standingKinds('a'))[1]).toContain('therapist_clash');
  });

  it('still catches the same client twice', async () => {
    await standing('Group', 'd', 2);
    await standing('Group', 'd', 2, '17:00', 60);
    const tue = (await standingKinds('d')).filter((k) => k.includes('therapist_clash'));
    expect(tue).toHaveLength(3); // both on Tuesday, and the one with Sam on Wednesday
    await t.db.query(`DELETE FROM standing_sessions WHERE client_id = $1 AND weekday = 2`, [client.d]);
  });

  it('lets a third client be added where any warning would refuse it', async () => {
    await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client.d, aba]);
    const add = () =>
      t.app.inject({
        method: 'POST',
        url: `/api/clients/${client.d}/standing-sessions?onlyIfClear=true`,
        headers: h.scheduler!,
        payload: { serviceId: aba, staffId: id.Group, weekday: 1, start: '16:00', minutes: 180, location: null, room: null, startsOn: '2027-01-04', endsOn: null },
      });
    await list();
    const refused = await add();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toContain('Therapist double-booked');
    await list('Group');
    expect((await add()).statusCode).toBe(201);
  });

  it('isn’t one in a week’s draft, against drafts or booked sessions', async () => {
    const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, source) VALUES ('2027-04-05', 'empty') RETURNING id`)).rows[0]!.id;
    await entry('Group', 'c');
    for (const [who, c, date] of [['Group', 'a', TUE], ['Group', 'b', TUE], ['Sam', 'a', '2027-04-08'], ['Sam', 'd', '2027-04-08']] as const)
      await t.db.query(`INSERT INTO draft_sessions (week_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, '16:00', 180)`, [week, client[c], aba, id[who], date]);
    const kinds = async (c: string, date: string) =>
      ((await t.app.inject({ method: 'GET', url: '/api/schedule/weeks/2027-04-05', headers: h.scheduler! })).json() as DraftWeek).sessions.find((s) => s.clientId === client[c] && s.date === date)!.warnings.map((w) => w.kind);
    expect(await kinds('a', TUE)).not.toContain('staff_booked');
    expect(await kinds('a', TUE)).not.toContain('dyad');
    expect(await kinds('a', '2027-04-08')).toContain('staff_booked');
    await list();
    expect(await kinds('a', TUE)).toContain('staff_booked');
    await list('Group');
  });

  it('isn’t one in the booking and editing forms', async () => {
    const many = async (who: string, projectId: string | null) =>
      (
        (
          await t.app.inject({
            method: 'POST',
            url: '/api/staff-availability/check-many',
            headers: h.scheduler!,
            payload: { staffId: id[who], projectId, service: 'ABA Direct - Clinic', sessions: [{ start: iso('16:00'), end: iso('19:00') }] },
          })
        ).json() as AvailabilityCheckMany
      ).results[0];
    await entry('Sam', 'c');
    expect(await many('Group', 'p-a')).toMatchObject({ booked: 0, dyad: null });
    expect(await many('Group', null)).toMatchObject({ booked: 0 });
    expect(await many('Group', 'p-c')).toMatchObject({ booked: 1 }); // that client is there already
    expect(await many('Sam', 'p-a')).toMatchObject({ booked: 1, dyad: ['parents'] });

    const appointmentId = await entry('Group', 'b');
    const edit = async (staffId?: string) =>
      (
        await t.app.inject({ method: 'POST', url: '/api/staff-availability/check', headers: h.scheduler!, payload: { appointmentId, start: iso('16:00'), end: iso('19:00'), ...(staffId ? { staffId } : {}) } })
      ).json() as AvailabilityCheck;
    expect(await edit()).toMatchObject({ booked: 0, dyad: null });
    expect((await edit(id.Sam)).booked).toBe(1);
  });

  it('isn’t “Already booked” in the Slot Finder', async () => {
    const problems = async (who: string) =>
      (
        (
          await t.app.inject({
            method: 'POST',
            url: '/api/slot-finder',
            headers: h.scheduler!,
            payload: { date: TUE, start: '16:00', end: '19:00', serviceId: aba, clientId: client.a, location: null },
          })
        ).json() as SlotFinderResult
      ).candidates
        .find((c) => c.staffId === id[who])!
        .problems.map((p) => p.kind);
    expect(await problems('Group')).not.toContain('booked');
    expect(await problems('Sam')).toContain('booked');
  });
});

describe('taking an account off the list', () => {
  it('counts the sessions ahead that share a time with another client, first and again on save', async () => {
    // Booked: b and c. Drafts: a and b. Recurring: a, b, c and d on Monday. A session alone doesn't count.
    await entry('Group', 'a', '09:00', '10:00');
    const impact = { booked: 2, drafts: 2, standing: 4 };
    expect((await preview(id.Group)).json()).toEqual(impact);
    expect(await lastAudit('settings.group_account_previewed')).toEqual(impact);
    expect(await groupAccountImpact(t.db, 'America/Toronto', id.Sam!)).toMatchObject({ booked: 0, drafts: 2, standing: 3 });
    await list();
    expect(await lastAudit('settings.updated')).toEqual({ changed: ['groupStaffIds'], groupStaffIds: [], sameTime: impact });
    expect((await standingKinds('b'))[0]).toContain('therapist_clash');
  });
});
