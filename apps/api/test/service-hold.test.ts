import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { processResumeReminders, serviceOffSql } from '../src/lib/service-hold.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-service-hold';
const TZ = 'America/Toronto';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: 'staff-password-123' };

let t: TestCtx;
let owner: Record<string, string>;
let therapist: Record<string, string>;
let n = 0;
const day = (d: number) => new Date(Date.parse(`${clinicToday(TZ)}T00:00:00Z`) + d * DAY).toISOString().slice(0, 10);
const addService = async (name: string) => (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name) VALUES ($1, $2) RETURNING id`, [WS, `${name} ${++n}`])).rows[0]!.id;
const addClient = async (...services: string[]) => {
  const id = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${++n}`, `Client ${n}`])).rows[0]!.id;
  for (const s of services) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id, s]);
  return id;
};
const url = (c: string, s: string, what: 'pauses' | 'end') => `/api/clients/${c}/services/${s}/${what}`;
type Pause = { id: string; from: string; until: string | null; resumedOn: string | null; serviceEnded: boolean };
const pausesOf = async (c: string, s: string): Promise<Pause[]> =>
  (await t.app.inject({ method: 'GET', url: `/api/clients/${c}`, headers: owner })).json().services.find((x: { id: string }) => x.id === s)?.pauses ?? [];
/** Pause from a day, today if left out; `id` changes that pause. */
const pause = (c: string, s: string, dates: { from?: string; until?: string | null; cleanup?: boolean }, id?: string, headers = owner) =>
  t.app.inject({ method: id ? 'PUT' : 'POST', url: `${url(c, s, 'pauses')}${id ? `/${id}` : ''}`, headers, payload: { ...dates, from: dates.from ?? day(0), until: dates.until ?? null } });
const resumeOn = (c: string, s: string, id: string, on: string, headers = owner) => t.app.inject({ method: 'POST', url: `${url(c, s, 'pauses')}/${id}/resume`, headers, payload: { on } });
/** Pause from today, or change the open pause; and resume it today. */
const hold = async (c: string, s: string, until: string | null) => {
  const open = (await pausesOf(c, s)).find((p) => !p.resumedOn);
  return pause(c, s, { from: open?.from, until }, open?.id);
};
const resume = async (c: string, s: string) => resumeOn(c, s, (await pausesOf(c, s)).find((p) => !p.resumedOn)!.id, day(0));
const end = (c: string, s: string, endedOn: string | null) => t.app.inject({ method: 'PUT', url: url(c, s, 'end'), headers: owner, payload: { endedOn } });
const svc = (res: { json: () => { services: { id: string; pauses: Pause[]; endedOn: string | null }[] } }, s: string) => res.json().services.find((x) => x.id === s)!;
const reminders = async (c: string) =>
  (await t.db.query<{ details: { resumeOn: string }; resolution: string | null }>(`SELECT details, resolution FROM notifications WHERE subject_id = $1 AND kind = 'service_resume' ORDER BY created_at`, [c])).rows;
const run = async () => {
  const c = await t.db.connect();
  try {
    await c.query('BEGIN');
    const out = await processResumeReminders(c, { timeZone: TZ, workspaceIds: [WS] });
    await c.query('COMMIT');
    return out;
  } finally {
    c.release();
  }
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS, CLINIC_TIME_ZONE: TZ });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [OWNER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);
});
afterAll(async () => t?.close());

describe('service hold', () => {
  it('pauses one service only, and the client detail says so', async () => {
    const aba = await addService('ABA');
    const slp = await addService('SLP');
    const c = await addClient(aba, slp);
    const res = await hold(c, aba, day(60));
    expect(res.statusCode).toBe(200);
    expect(svc(res, aba).pauses).toMatchObject([{ from: day(0), until: day(60), resumedOn: null }]);
    expect(svc(res, slp).pauses).toEqual([]);
    // A return date far off raises nothing yet.
    expect(await reminders(c)).toEqual([]);
  });

  it('raises one reminder a week before the return date, once', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(30));
    expect(await run()).toBe(0);
    await t.db.query(`UPDATE client_service_pauses SET expected_back = $3::date WHERE client_id = $1 AND service_id = $2`, [c, aba, day(7)]);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(await reminders(c)).toEqual([{ details: { resumeOn: day(7) }, resolution: null }]);
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.resume_reminder' AND entity_id = $1`, [c]);
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0].metadata)).not.toContain('Client');
  });

  it('reminds as many days before as the clinic set', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(20));
    expect(await reminders(c)).toEqual([]);
    const set = (resumeReminderDays: number) => t.app.inject({ method: 'PUT', url: '/api/settings', headers: owner, payload: { resumeReminderDays } });
    expect((await set(0)).statusCode).toBe(400);
    expect((await set(21)).statusCode).toBe(200);
    expect(await run()).toBe(1);
    expect(await reminders(c)).toHaveLength(1);
    expect((await set(7)).statusCode).toBe(200);
  });

  it('a hold saved inside the window reminds straight away; a new date replaces the reminder; resume closes it', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(3));
    expect(await reminders(c)).toHaveLength(1);
    await hold(c, aba, day(5));
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['rescheduled', null]);
    const res = await resume(c, aba);
    expect(res.statusCode).toBe(200);
    expect(svc(res, aba).pauses).toEqual([]); // back the day it started: it never happened
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['rescheduled', 'resumed']);
    // Nothing to remind about any more.
    expect(await run()).toBe(0);
  });

  it('a hold with no return date is allowed and never reminds; a past date is refused', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    expect(svc(await hold(c, aba, null), aba).pauses).toMatchObject([{ until: null }]);
    expect(await run()).toBe(0);
    expect((await hold(c, aba, day(-1))).statusCode).toBe(400);
  });

  it('ending keeps the service with its end date, clears a hold and closes the reminder; bring back undoes it', async () => {
    const slp = await addService('SLP');
    const c = await addClient(slp);
    await hold(c, slp, day(2));
    const res = await end(c, slp, day(10));
    expect(res.statusCode).toBe(200);
    expect(svc(res, slp)).toMatchObject({ endedOn: day(10), pauses: [] });
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['gone']);
    const back = await end(c, slp, null);
    expect(svc(back, slp).endedOn).toBeNull();
  });

  it('is off only on the days it covers: not before it starts, and not from the first day back', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    const off = async (...days: number[]) =>
      (await t.db.query<{ off: boolean }>(`SELECT ${serviceOffSql('$1::uuid', '$2::uuid', 'x.d')} AS off FROM unnest($3::date[]) WITH ORDINALITY x(d, n) ORDER BY x.n`, [c, aba, days.map(day)])).rows.map((r) => r.off);
    const [p] = svc(await pause(c, aba, { from: day(5), until: day(10) }), aba).pauses;
    // Past the expected day it stays off until somebody confirms.
    expect(await off(0, 4, 5, 9, 10, 30)).toEqual([false, false, true, true, true, true]);
    expect((await resumeOn(c, aba, p!.id, day(10))).statusCode).toBe(200);
    expect(await off(4, 5, 9, 10, 30)).toEqual([false, true, true, false, false]);
    await end(c, aba, day(20));
    expect(await off(20, 21)).toEqual([false, true]);
  });

  it('needs clients.edit and a service the client has', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    expect((await pause(c, aba, { until: day(10) }, undefined, therapist)).statusCode).toBe(403);
    const [p] = svc(await pause(c, aba, { until: day(10) }), aba).pauses;
    expect((await pause(c, aba, { until: day(12) }, p!.id, therapist)).statusCode).toBe(403);
    expect((await resumeOn(c, aba, p!.id, day(1), therapist)).statusCode).toBe(403);
    expect((await pause(c, await addService('Other'), { until: day(10) })).statusCode).toBe(404);
    // Another client's pause can't be changed through this one.
    const other = await addClient(aba);
    expect((await pause(other, aba, { until: day(12) }, p!.id)).statusCode).toBe(404);
    expect((await resumeOn(other, aba, p!.id, day(1))).statusCode).toBe(404);
  });
});

describe('a series of pauses', () => {
  it('keeps every pause with its dates, and plans the next one ahead', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    // Entered late: they stopped 40 days ago and came back 20 days ago.
    const [first] = svc(await pause(c, aba, { from: day(-40) }), aba).pauses;
    await resumeOn(c, aba, first!.id, day(-20));
    const second = svc(await pause(c, aba, { from: day(5), until: day(10) }), aba).pauses[1]!;
    // The one ahead is open until its first day back is known, so nothing can come after it yet.
    const early = await pause(c, aba, { from: day(30) });
    expect([early.statusCode, early.json().error?.code ?? early.json().code]).toEqual([409, 'pause_overlaps']);
    await resumeOn(c, aba, second.id, day(12));
    expect(svc(await pause(c, aba, { from: day(30) }), aba).pauses).toMatchObject([
      { from: day(-40), until: null, resumedOn: day(-20) },
      { from: day(5), until: day(10), resumedOn: day(12) },
      { from: day(30), until: null, resumedOn: null },
    ]);
    const audit = await t.db.query(`SELECT action, metadata FROM audit_log WHERE entity_id = $1 AND action IN ('client.service_held', 'client.service_resumed') ORDER BY id`, [c]);
    expect(audit.rows.map((r) => r.action)).toEqual(['client.service_held', 'client.service_resumed', 'client.service_held', 'client.service_resumed', 'client.service_held']);
    expect(audit.rows[2].metadata).toMatchObject({ pauseId: second.id, startsLater: true, changedDate: false });
    expect(JSON.stringify(audit.rows)).not.toContain(day(30));
  });

  it('refuses pauses that overlap, and a first day back inside a later one', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    const [a] = svc(await pause(c, aba, { from: day(2) }), aba).pauses;
    await resumeOn(c, aba, a!.id, day(6));
    expect((await pause(c, aba, { from: day(5) })).statusCode).toBe(409);
    expect((await pause(c, aba, { from: day(6) })).statusCode).toBe(200); // the day they were due back
    expect((await resumeOn(c, aba, a!.id, day(7))).statusCode).toBe(409);
    expect((await pause(c, aba, { from: day(2) }, a!.id)).statusCode).toBe(409); // open again, with one after it
    expect((await resumeOn(c, aba, a!.id, day(1))).statusCode).toBe(400);
    expect((await pause(c, aba, { from: day(20), until: day(20) })).statusCode).toBe(400);
    expect((await pause(c, aba, { from: '2027-02-31' })).statusCode).toBe(400);
  });

  it('changes a pause’s dates, opening it again, and takes off one that never happened', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    const [p] = svc(await pause(c, aba, { from: day(5), until: day(10) }), aba).pauses;
    await resumeOn(c, aba, p!.id, day(10));
    expect(svc(await pause(c, aba, { from: day(8), until: day(15) }, p!.id), aba).pauses).toEqual([{ id: p!.id, from: day(8), until: day(15), resumedOn: null, serviceEnded: false }]);
    expect(svc(await resumeOn(c, aba, p!.id, day(8)), aba).pauses).toEqual([]);
    expect((await t.db.query(`SELECT deleted_at FROM client_service_pauses WHERE id = $1`, [p!.id])).rows[0].deleted_at).not.toBeNull();
  });

  it('isn’t reminded about before it starts', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    const [p] = svc(await pause(c, aba, { from: day(2), until: day(5) }), aba).pauses;
    expect(await reminders(c)).toEqual([]);
    await t.db.query(`UPDATE client_service_pauses SET starts_on = $2::date WHERE id = $1`, [p!.id, day(0)]);
    expect(await run()).toBe(1);
    const open = (await t.app.inject({ method: 'POST', url: '/api/notifications/query', headers: owner, payload: { status: 'open' } })).json().notifications as { subject: { id: string }; pause: Pause | null }[];
    expect(open.find((x) => x.subject.id === c)!.pause).toMatchObject({ id: p!.id, from: day(0), until: day(5) });
  });

  it('ending or removing the service closes the pause going on, takes off those ahead, and keeps the history', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    const [now] = svc(await pause(c, aba, { from: day(-10) }), aba).pauses;
    await resumeOn(c, aba, now!.id, day(5));
    await pause(c, aba, { from: day(20) });
    expect(svc(await end(c, aba, day(0)), aba).pauses).toMatchObject([{ from: day(-10), resumedOn: day(0), serviceEnded: true }]);
    expect(svc(await end(c, aba, null), aba).pauses).toHaveLength(1);

    await pause(c, aba, { from: day(1) });
    const set = (serviceIds: string[]) => t.app.inject({ method: 'PUT', url: `/api/clients/${c}/services`, headers: owner, payload: { serviceIds } });
    await set([]);
    // Taken up again: not still paused.
    expect(svc(await set([aba]), aba).pauses).toMatchObject([{ from: day(-10), serviceEnded: true }]);
  });
});

describe('ending a service checks what is still planned', () => {
  const preview = (c: string, svcId: string, endedOn: string, headers = owner) =>
    t.app.inject({ method: 'POST', url: `/api/clients/${c}/services/${svcId}/end-preview`, headers, payload: { endedOn } });

  /** A client whose service has a standing session, a draft session (week of `weekStart`) and a booked session. */
  async function planned() {
    const name = `Speech ${++n}`;
    const svcId = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name) VALUES ($1, $2) RETURNING id`, [WS, name])).rows[0]!.id;
    const c = await addClient(svcId);
    const project = (await t.db.query<{ clockify_project_id: string }>(`SELECT clockify_project_id FROM clients WHERE id = $1`, [c])).rows[0]!.clockify_project_id;
    const staff = (await t.db.query<{ id: string }>(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, active) VALUES ($1, $2, 'Ther', now(), true) RETURNING id`, [WS, `u-${n}`])).rows[0]!.id;
    const standing = (await t.db.query<{ id: string }>(
      `INSERT INTO standing_sessions (client_id, service_id, staff_id, weekday, start_time, minutes, starts_on) VALUES ($1, $2, $3, 2, '10:00', 60, $4::date) RETURNING id`,
      [c, svcId, staff, day(-30)],
    )).rows[0]!.id;
    const weekStart = (() => {
      const d = new Date(Date.parse(`${day(14)}T00:00:00Z`));
      d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
      return d.toISOString().slice(0, 10);
    })();
    const week = (await t.db.query<{ id: string }>(`INSERT INTO schedule_weeks (week_start, status, source) VALUES ($1::date, 'draft', 'empty') ON CONFLICT DO NOTHING RETURNING id`, [weekStart])).rows[0]?.id
      ?? (await t.db.query<{ id: string }>(`SELECT id FROM schedule_weeks WHERE week_start = $1::date AND deleted_at IS NULL`, [weekStart])).rows[0]!.id;
    const draft = (await t.db.query<{ id: string }>(
      `INSERT INTO draft_sessions (week_id, standing_session_id, client_id, service_id, staff_id, on_date, start_time, minutes) VALUES ($1, $2, $3, $4, $5, $6::date, '10:00', 60) RETURNING id`,
      [week, standing, c, svcId, staff, day(14)],
    )).rows[0]!.id;
    const booked = (await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       VALUES ($1, $2, $3, $4, $5, now() + interval '20 days', now() + interval '20 days 1 hour', '{}', 'h') RETURNING id`,
      [WS, `e-${n}`, project, `u-${n}`, name],
    )).rows[0]!.id;
    return { c, svcId, standing, draft, booked, name, project, staff };
  }

  it('lists what is planned after the last day, and nothing before it', async () => {
    const x = await planned();
    const res = await preview(x.c, x.svcId, day(5));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ standing: 1, drafts: 1, booked: 1, bookedIds: [x.booked], canPlan: true, canDeleteBooked: true });
    // Ending after all of it: nothing left to clear.
    expect(await preview(x.c, x.svcId, day(60)).then((r) => r.json())).toMatchObject({ standing: 1, drafts: 0, booked: 0, bookedIds: [] });
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.service_plans_previewed' AND entity_id = $1 ORDER BY occurred_at`, [x.c]);
    expect(audit.rows[0].metadata).toMatchObject({ standing: 1, drafts: 1, booked: 1 });
  });

  it('sessions already cancelled are not listed again', async () => {
    const x = await planned();
    expect((await preview(x.c, x.svcId, day(5)).then((r) => r.json())).booked).toBe(1);
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Cancellation - More than 24hr Notice (Non-Billable)' WHERE id = $1`, [x.booked]);
    expect(await preview(x.c, x.svcId, day(5)).then((r) => r.json())).toMatchObject({ booked: 0, bookedIds: [] });
  });

  it('ending without cleanup leaves the plans alone; with cleanup it ends the standing session and removes the draft', async () => {
    const x = await planned();
    expect((await t.app.inject({ method: 'PUT', url: url(x.c, x.svcId, 'end'), headers: owner, payload: { endedOn: day(5) } })).statusCode).toBe(200);
    expect((await t.db.query(`SELECT ends_on FROM standing_sessions WHERE id = $1`, [x.standing])).rows[0].ends_on).toBeNull();

    const res = await t.app.inject({ method: 'PUT', url: url(x.c, x.svcId, 'end'), headers: owner, payload: { endedOn: day(5), cleanup: true } });
    expect(res.statusCode).toBe(200);
    expect((await t.db.query(`SELECT to_char(ends_on, 'YYYY-MM-DD') AS e FROM standing_sessions WHERE id = $1`, [x.standing])).rows[0].e).toBe(day(5));
    expect((await t.db.query(`SELECT deleted_at FROM draft_sessions WHERE id = $1`, [x.draft])).rows[0].deleted_at).not.toBeNull();
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.service_ended' AND entity_id = $1 ORDER BY occurred_at DESC LIMIT 1`, [x.c]);
    expect(audit.rows[0].metadata).toMatchObject({ standingEnded: 1, draftsRemoved: 1 });
  });

  it('cleanup needs schedule access; a therapist can’t preview', async () => {
    const x = await planned();
    expect((await preview(x.c, x.svcId, day(5), therapist)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PUT', url: url(x.c, x.svcId, 'end'), headers: therapist, payload: { endedOn: day(5), cleanup: true } })).statusCode).toBe(403);
  });

  it('pausing: only sessions before the return day count, split by the notice hours; cleanup removes just those drafts', async () => {
    const x = await planned();
    // A second booked session 5 hours from now (inside the 24-hour notice).
    const soon = (await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, clockify_user_id, task_name, start_at, end_at, raw, source_hash)
       SELECT workspace_id, 'soon-${n}', clockify_project_id, clockify_user_id, task_name, now() + interval '5 hours', now() + interval '6 hours', '{}', 'h' FROM clockify_time_entries WHERE id = $1 RETURNING id`,
      [x.booked],
    )).rows[0]!.id;
    const holdPreview = (until: string | null, from = day(0)) => t.app.inject({ method: 'POST', url: `/api/clients/${x.c}/services/${x.svcId}/hold-preview`, headers: owner, payload: { from, until } });
    // Back in 10 days: the draft (day 14) and the booked session (day 20) are after it; only the one 5 hours away is in the pause.
    const short = (await holdPreview(day(10))).json();
    expect(short).toMatchObject({ standing: 0, drafts: 0, booked: 1, bookedLate: 1, bookedIds: [soon], lateIds: [soon], noticeHours: 24 });
    expect(short.statuses).toEqual({ onTime: 'Cancellation - More than 24hr Notice (Non-Billable)', late: 'Cancellation - Less than 24hr Notice (Billable)' });
    // No return day: everything ahead.
    expect(await holdPreview(null).then((r) => r.json())).toMatchObject({ drafts: 1, booked: 2, bookedLate: 1 });
    // From a day ahead: what is before it isn't touched.
    expect(await holdPreview(null, day(14)).then((r) => r.json())).toMatchObject({ drafts: 1, booked: 1, bookedLate: 0, bookedIds: [x.booked] });
    expect(await holdPreview(null, day(15)).then((r) => r.json())).toMatchObject({ drafts: 0, booked: 1 });
    expect((await pause(x.c, x.svcId, { from: day(15), cleanup: true })).statusCode).toBe(200);
    expect((await t.db.query(`SELECT deleted_at FROM draft_sessions WHERE id = $1`, [x.draft])).rows[0].deleted_at).toBeNull();
    const later = (await pausesOf(x.c, x.svcId))[0]!.id;

    // Pause until day 30 with cleanup: the draft on day 14 goes, the standing session stays.
    const res = await pause(x.c, x.svcId, { until: day(30), cleanup: true }, later);
    expect(res.statusCode).toBe(200);
    expect((await t.db.query(`SELECT deleted_at FROM draft_sessions WHERE id = $1`, [x.draft])).rows[0].deleted_at).not.toBeNull();
    expect((await t.db.query(`SELECT deleted_at, ends_on FROM standing_sessions WHERE id = $1`, [x.standing])).rows[0]).toMatchObject({ deleted_at: null, ends_on: null });
    expect((await pause(x.c, x.svcId, { until: day(30), cleanup: true }, later, therapist)).statusCode).toBe(403);
  });

  it('the notice hours and the two cancellation statuses are in the cancellation policy, with defaults for older saved policies', async () => {
    const got = (await t.app.inject({ method: 'GET', url: '/api/settings', headers: owner })).json();
    expect(got.statusBilling).toMatchObject({ noticeHours: 24, clientCancelStatus: 'Cancellation - More than 24hr Notice (Non-Billable)', clientLateStatus: 'Cancellation - Less than 24hr Notice (Billable)' });
    const bad = await t.app.inject({ method: 'PUT', url: '/api/settings', headers: owner, payload: { statusBilling: { ...got.statusBilling, noticeHours: 0 } } });
    expect(bad.statusCode).toBe(400);
  });

  it('the booking checks warn when the client’s service is on hold or the time is after it ended', async () => {
    const x = await planned();
    const at = (d: number) => ({ start: `${day(d)}T15:00:00Z`, end: `${day(d)}T16:00:00Z` });
    const many = async (service: string | null, ...days: number[]) => {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/staff-availability/check-many',
        headers: owner,
        payload: { staffId: x.staff, projectId: x.project, ...(service ? { service } : {}), sessions: days.map(at) },
      });
      expect(res.statusCode).toBe(200);
      return (res.json().results as { serviceHold: unknown }[]).map((r) => r.serviceHold);
    };
    expect(await many(x.name, 3)).toEqual([null]);
    await hold(x.c, x.svcId, day(40));
    expect(await many(x.name, 3, 50)).toEqual([{ kind: 'service_held', until: day(40) }, { kind: 'service_held', until: day(40) }]);
    await pause(x.c, x.svcId, { from: day(20), until: day(40) }, (await pausesOf(x.c, x.svcId))[0]!.id);
    expect(await many(x.name, 3, 20)).toEqual([null, { kind: 'service_held', until: day(40) }]);
    expect(await many(null, 3)).toEqual([null]); // no service picked yet: nothing to say
    await end(x.c, x.svcId, day(10));
    expect(await many(x.name, 5, 20)).toEqual([null, { kind: 'service_ended', endedOn: day(10) }]);
  });

  describe('warnings when a session is for a held or ended service', () => {
    const kinds = async (url: string) => ((await t.app.inject({ method: 'GET', url, headers: owner })).json().warnings as { kind: string }[]).map((w) => w.kind);
    const standingKinds = async (c: string) => {
      const res = await t.app.inject({ method: 'GET', url: `/api/clients/${c}/agreed-schedule`, headers: owner });
      return (res.json().standing as { warnings: { kind: string; until?: string | null; endedOn?: string }[] }[]).flatMap((r) => r.warnings);
    };

    it('an appointment, a draft session and a standing session are warned about while the service is on hold', async () => {
      const x = await planned();
      expect(await kinds(`/api/appointments/${x.booked}/warnings`)).not.toContain('service_held');
      await hold(x.c, x.svcId, day(40));
      expect(await kinds(`/api/appointments/${x.booked}/warnings`)).toContain('service_held');
      expect((await standingKinds(x.c)).find((w) => w.kind === 'service_held')).toMatchObject({ until: day(40) });
      const week = (await t.db.query<{ week_start: string }>(`SELECT to_char(w.week_start, 'YYYY-MM-DD') AS week_start FROM draft_sessions d JOIN schedule_weeks w ON w.id = d.week_id WHERE d.id = $1`, [x.draft])).rows[0]!.week_start;
      const drafts = (await t.app.inject({ method: 'GET', url: `/api/schedule/weeks/${week}`, headers: owner })).json().sessions as { id: string; warnings: { kind: string }[] }[];
      expect(drafts.find((d) => d.id === x.draft)!.warnings.map((w) => w.kind)).toContain('service_held');
      // From a day ahead: the draft on day 14 is before it, the appointment on day 20 isn't, and the recurring session says from when.
      await pause(x.c, x.svcId, { from: day(16), until: day(40) }, (await pausesOf(x.c, x.svcId))[0]!.id);
      expect(await kinds(`/api/appointments/${x.booked}/warnings`)).toContain('service_held');
      expect((await standingKinds(x.c)).find((w) => w.kind === 'service_held')).toEqual({ kind: 'service_held', from: day(16), until: day(40) });
      const later = (await t.app.inject({ method: 'GET', url: `/api/schedule/weeks/${week}`, headers: owner })).json().sessions as typeof drafts;
      expect(later.find((d) => d.id === x.draft)!.warnings.map((w) => w.kind)).not.toContain('service_held');
      await resumeOn(x.c, x.svcId, (await pausesOf(x.c, x.svcId))[0]!.id, day(18));
      expect(await kinds(`/api/appointments/${x.booked}/warnings`)).not.toContain('service_held');
    });

    it('a session after the service ended is warned about; one before the end day is not', async () => {
      const x = await planned();
      await end(x.c, x.svcId, day(30));
      expect(await kinds(`/api/appointments/${x.booked}/warnings`)).not.toContain('service_ended'); // booked on day 20
      await end(x.c, x.svcId, day(5));
      expect(await kinds(`/api/appointments/${x.booked}/warnings`)).toContain('service_ended');
      expect((await standingKinds(x.c)).find((w) => w.kind === 'service_ended')).toMatchObject({ endedOn: day(5) });
    });
  });
});

