import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUPERVISION_HOURS, DEFAULT_INVOICING, DEFAULT_NAME_RULES, DEFAULT_STATUS_BILLING, type AgreedSchedule, type AvailabilityCheckMany } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** The checks and windows that used to be fixed in code, at their defaults. */
const CHECKS = {
  checkHours: true, checkWorkLocation: true, checkPendingTimeOff: true, checkClientAvailability: true,
  supervisionHours: DEFAULT_SUPERVISION_HOURS, warningWeeks: 4, goalToleranceMinutes: 5, proposalCheckWeeks: 4, resumeReminderDays: 7, leavingSoonDays: 30, hoursEndSoonDays: 21, regularWeeks: 0, markTimeOffSessions: true, markClientAwaySessions: true, groupStaffIds: [], idleSignOutMinutes: 15, invoicing: DEFAULT_INVOICING,
};
const WS = 'ws-clinic-settings';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
let client: string;
let inHome: string;
let ann: string;

const req = (method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const audits = async () => (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'settings.updated' ORDER BY id`)).rows.map((r) => r.metadata);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [ADMIN, SCHEDULER]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  inHome = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct - In home', 'client') RETURNING id`, [WS])).rows[0]!.id;
  client = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p1', 'Client One') RETURNING id`, [WS])).rows[0]!.id;
  await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [client, inHome]);
  ann = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, work_settings) VALUES ($1, 'u-ann', 'Ann', now(), '{clinic}') RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
});
afterAll(async () => t?.close());

describe('clinic settings', () => {
  it('starts with Where they work off; anyone signed in reads it, only users.manage changes it', async () => {
    expect((await req('GET', '/api/settings', h.scheduler!)).json()).toEqual({ whereTheyWork: false, noticeDays: 14, proposalHoldDays: 14, autoSessionWeeks: 5, travelGapMinutes: 45, inHomeTravelMinutes: 30, ...CHECKS, assistantCoverage: 'whole', siblingsTogether: true, genderRule: true, aiChat: false, nameRules: DEFAULT_NAME_RULES, statusBilling: DEFAULT_STATUS_BILLING });
    expect((await t.app.inject({ method: 'GET', url: '/api/settings' })).statusCode).toBe(401);
    expect((await req('PUT', '/api/settings', h.scheduler!, { whereTheyWork: true })).statusCode).toBe(403);
    expect((await req('PUT', '/api/settings', h.admin!, { whereTheyWork: 'yes' })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.admin!, { somethingElse: true })).statusCode).toBe(400);
  });

  it('skips the setting checks while off, and keeps the saved settings', async () => {
    const checkMany = async () =>
      (
        await req('POST', '/api/staff-availability/check-many', h.scheduler!, {
          staffId: ann,
          location: null,
          projectId: null,
          setting: 'in_home',
          sessions: [{ start: '2027-03-01T15:00:00Z', end: '2027-03-01T16:00:00Z' }],
        })
      ).json() as AvailabilityCheckMany;
    const agreed = async () => (await req('GET', `/api/clients/${client}/agreed-schedule`, h.scheduler!)).json() as AgreedSchedule;
    const picker = async () => ((await req('GET', '/api/appointments/create-options', h.scheduler!)).json().staff as { workSettings: string[] }[])[0]!.workSettings;

    expect((await checkMany()).wrongSetting).toBeNull();
    expect((await agreed()).staff[0]!.workSettings).toEqual([]);
    expect(await picker()).toEqual([]);
    expect((await req('GET', `/api/staff/${ann}`, h.scheduler!)).json().workSettings).toEqual(['clinic']);

    const on = await req('PUT', '/api/settings', h.admin!, { whereTheyWork: true });
    expect(on.json()).toEqual({ whereTheyWork: true, noticeDays: 14, proposalHoldDays: 14, autoSessionWeeks: 5, travelGapMinutes: 45, inHomeTravelMinutes: 30, ...CHECKS, assistantCoverage: 'whole', siblingsTogether: true, genderRule: true, aiChat: false, nameRules: DEFAULT_NAME_RULES, statusBilling: DEFAULT_STATUS_BILLING });
    expect((await checkMany()).wrongSetting).toBe('in_home');
    expect((await agreed()).staff[0]!.workSettings).toEqual(['clinic']);
    expect(await picker()).toEqual(['clinic']);
  });

  it('audits each change by name only, and nothing when unchanged', async () => {
    expect((await req('PUT', '/api/settings', h.admin!, { whereTheyWork: true })).statusCode).toBe(200);
    expect((await req('PUT', '/api/settings', h.admin!, { whereTheyWork: false })).json()).toEqual({ whereTheyWork: false, noticeDays: 14, proposalHoldDays: 14, autoSessionWeeks: 5, travelGapMinutes: 45, inHomeTravelMinutes: 30, ...CHECKS, assistantCoverage: 'whole', siblingsTogether: true, genderRule: true, aiChat: false, nameRules: DEFAULT_NAME_RULES, statusBilling: DEFAULT_STATUS_BILLING });
    expect(await audits()).toEqual([
      { changed: ['whereTheyWork'], whereTheyWork: true },
      { changed: ['whereTheyWork'], whereTheyWork: false },
    ]);
  });

  it('keeps the weeks of sessions made ahead between 1 and 12, audited by name', async () => {
    expect((await req('PUT', '/api/settings', h.admin!, { autoSessionWeeks: 0 })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.admin!, { autoSessionWeeks: 13 })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.scheduler!, { autoSessionWeeks: 8 })).statusCode).toBe(403);
    expect((await req('PUT', '/api/settings', h.admin!, { autoSessionWeeks: 8 })).json()).toMatchObject({ autoSessionWeeks: 8 });
    expect((await req('GET', '/api/settings', h.scheduler!)).json()).toMatchObject({ autoSessionWeeks: 8 });
    expect((await audits()).at(-1)).toEqual({ changed: ['autoSessionWeeks'], autoSessionWeeks: 8 });
    await req('PUT', '/api/settings', h.admin!, { autoSessionWeeks: 5 });
  });

  it('keeps the clinic to in-home travel time between 0 and 240, apart from the one between locations', async () => {
    for (const bad of [-1, 241, 15.5, null]) expect((await req('PUT', '/api/settings', h.admin!, { inHomeTravelMinutes: bad })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.scheduler!, { inHomeTravelMinutes: 20 })).statusCode).toBe(403);
    expect((await req('PUT', '/api/settings', h.admin!, { inHomeTravelMinutes: 20 })).json()).toMatchObject({ inHomeTravelMinutes: 20, travelGapMinutes: 45 });
    expect((await req('GET', '/api/settings', h.scheduler!)).json()).toMatchObject({ inHomeTravelMinutes: 20 });
    expect((await audits()).at(-1)).toEqual({ changed: ['inHomeTravelMinutes'], inHomeTravelMinutes: 20 });
    await req('PUT', '/api/settings', h.admin!, { inHomeTravelMinutes: 30 });
  });

  it('takes 15 to 720 minutes for the inactivity sign-out, or 0 for off, audited', async () => {
    for (const bad of [1, 14, 721, 15.5, null]) expect((await req('PUT', '/api/settings', h.admin!, { idleSignOutMinutes: bad })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.scheduler!, { idleSignOutMinutes: 0 })).statusCode).toBe(403);
    for (const n of [30, 720, 0]) {
      expect((await req('PUT', '/api/settings', h.admin!, { idleSignOutMinutes: n })).json()).toMatchObject({ idleSignOutMinutes: n });
      expect((await audits()).at(-1)).toEqual({ changed: ['idleSignOutMinutes'], idleSignOutMinutes: n });
    }
    await req('PUT', '/api/settings', h.admin!, { idleSignOutMinutes: 15 });
  });
});
