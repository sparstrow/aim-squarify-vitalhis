import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { processResumeReminders } from '../src/lib/service-hold.ts';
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
const url = (c: string, s: string, what: 'hold' | 'end') => `/api/clients/${c}/services/${s}/${what}`;
const hold = (c: string, s: string, until: string | null, headers = owner) => t.app.inject({ method: 'PUT', url: url(c, s, 'hold'), headers, payload: { until } });
const resume = (c: string, s: string, headers = owner) => t.app.inject({ method: 'DELETE', url: url(c, s, 'hold'), headers });
const end = (c: string, s: string, endedOn: string | null) => t.app.inject({ method: 'PUT', url: url(c, s, 'end'), headers: owner, payload: { endedOn } });
const svc = (res: { json: () => { services: { id: string; hold: { until: string | null } | null; endedOn: string | null }[] } }, s: string) => res.json().services.find((x) => x.id === s)!;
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
    expect(svc(res, aba).hold).toEqual({ until: day(60) });
    expect(svc(res, slp).hold).toBeNull();
    // A return date far off raises nothing yet.
    expect(await reminders(c)).toEqual([]);
  });

  it('raises one reminder a week before the return date, once', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(30));
    expect(await run()).toBe(0);
    await t.db.query(`UPDATE client_services SET hold_until = $3::date WHERE client_id = $1 AND service_id = $2`, [c, aba, day(7)]);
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
    expect(svc(res, aba).hold).toBeNull();
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['rescheduled', 'resumed']);
    // Nothing to remind about any more.
    expect(await run()).toBe(0);
  });

  it('a hold with no return date is allowed and never reminds; a past date is refused', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    expect(svc(await hold(c, aba, null), aba).hold).toEqual({ until: null });
    expect(await run()).toBe(0);
    expect((await hold(c, aba, day(-1))).statusCode).toBe(400);
  });

  it('ending keeps the service with its end date, clears a hold and closes the reminder; bring back undoes it', async () => {
    const slp = await addService('SLP');
    const c = await addClient(slp);
    await hold(c, slp, day(2));
    const res = await end(c, slp, day(10));
    expect(res.statusCode).toBe(200);
    expect(svc(res, slp)).toMatchObject({ endedOn: day(10), hold: null });
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['gone']);
    const back = await end(c, slp, null);
    expect(svc(back, slp).endedOn).toBeNull();
  });

  it('sessions of a held or ended service are left out of new drafts (same check as client away)', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(30));
    const { rows } = await t.db.query<{ held: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM client_services h WHERE h.client_id = $1 AND h.service_id = $2 AND h.deleted_at IS NULL AND (h.on_hold OR $3::date > h.ended_on)) AS held`,
      [c, aba, day(1)],
    );
    expect(rows[0]!.held).toBe(true);
  });

  it('needs clients.edit and a service the client has', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    expect((await hold(c, aba, day(10), therapist)).statusCode).toBe(403);
    expect((await resume(c, aba, therapist)).statusCode).toBe(403);
    expect((await hold(c, await addService('Other'), day(10))).statusCode).toBe(404);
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
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.service_plans_previewed' AND entity_id = $1`, [x.c]);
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
    const holdPreview = (until: string | null) => t.app.inject({ method: 'POST', url: `/api/clients/${x.c}/services/${x.svcId}/hold-preview`, headers: owner, payload: { until } });
    // Back in 10 days: the draft (day 14) and the booked session (day 20) are after it; only the one 5 hours away is in the pause.
    const short = (await holdPreview(day(10))).json();
    expect(short).toMatchObject({ standing: 0, drafts: 0, booked: 1, bookedLate: 1, bookedIds: [soon], lateIds: [soon], noticeHours: 24 });
    expect(short.statuses).toEqual({ onTime: 'Cancellation - More than 24hr Notice (Non-Billable)', late: 'Cancellation - Less than 24hr Notice (Billable)' });
    // No return day: everything ahead.
    expect(await holdPreview(null).then((r) => r.json())).toMatchObject({ drafts: 1, booked: 2, bookedLate: 1 });

    // Pause until day 30 with cleanup: the draft on day 14 goes, the standing session stays.
    const res = await t.app.inject({ method: 'PUT', url: url(x.c, x.svcId, 'hold'), headers: owner, payload: { until: day(30), cleanup: true } });
    expect(res.statusCode).toBe(200);
    expect((await t.db.query(`SELECT deleted_at FROM draft_sessions WHERE id = $1`, [x.draft])).rows[0].deleted_at).not.toBeNull();
    expect((await t.db.query(`SELECT deleted_at, ends_on FROM standing_sessions WHERE id = $1`, [x.standing])).rows[0]).toMatchObject({ deleted_at: null, ends_on: null });
    expect((await t.app.inject({ method: 'PUT', url: url(x.c, x.svcId, 'hold'), headers: therapist, payload: { until: day(30), cleanup: true } })).statusCode).toBe(403);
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
      await resume(x.c, x.svcId);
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

