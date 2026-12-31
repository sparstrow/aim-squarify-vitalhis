import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_STATUS_BILLING, type AmountsCheck, type AmountWeekDetail } from '@vitalhis/shared';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { recordPrices } from '../src/lib/pricing.ts';
import { clinicMidnight, clinicToday } from '../src/lib/clinic-time.ts';
import { addDaysIso } from '../src/lib/agreed-schedule.ts';
import { isoWeekday } from '../src/lib/slot-finder.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-money';
const pw = 'correct horse battery staple';
const FEE = 'Cancellation Fee - ABA Clinic';
const LATE = 'Cancellation - Less than 24hr Notice (Billable)';

let t: TestCtx;
let entries: Record<string, unknown>[] = [];
let projects: ProjectForSync[] = [];
const task = (name: string, rateCents: number | null) => ({ name, active: true, rateCents, currency: 'CAD' });
const CARD = [task('ABA Direct - Clinic', 6500), task(FEE, 3250), task('OT - Clinic', 16000)];
const project = (id: string, name: string, tasks = CARD): ProjectForSync => ({ id, name, archived: false, tasks });

const fake = {
  listWorkspaces: async () => [{ id: WS, name: 'Money' }],
  detailedReport: async (_ws: string, from: Date, to: Date) => entries.filter((e) => {
    const at = new Date((e.timeInterval as { start: string }).start);
    return at >= from && at < to;
  }),
  listProjectsForSync: async () => projects,
} as unknown as ClockifyClient;
const sync = () => runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });

let monday: string; // last week's
const at = (day: number, hour: number) => new Date(clinicMidnight(t.config.timeZone, addDaysIso(monday, day)).getTime() + hour * 3_600_000).toISOString();
let seq = 0;
/** A session of `hours` last week, as Clockify's report gives it. */
const entry = (o: { projectId?: string; service?: string | null; rate?: number; amount?: number; billable?: boolean; status?: string; day?: number; hours?: number } = {}) => {
  const hours = o.hours ?? 2;
  const rate = o.rate ?? 6500;
  const start = at(o.day ?? 0, 9);
  const p = projects.find((x) => x.id === (o.projectId ?? 'p-a'))!;
  return {
    _id: `e${++seq}`, userId: 'u1', userName: 'Therapist One', projectId: p.id, projectName: p.name,
    ...(o.service === null ? {} : { taskId: 't1', taskName: o.service ?? 'ABA Direct - Clinic' }),
    billable: o.billable ?? true, rate, amount: o.amount ?? (o.billable === false ? 0 : Math.round(rate * hours)), currency: 'CAD',
    customFields: o.status ? [{ customFieldId: 'f-status', value: o.status }] : [],
    timeInterval: { start, end: new Date(Date.parse(start) + hours * 3_600_000).toISOString(), duration: hours * 3600 },
  };
};

let owner: Record<string, string>;
const get = (url: string, headers = owner) => t.app.inject({ method: 'GET', url, headers });
const week = async () => (await get(`/api/amounts-check/weeks/${monday}`)).json<AmountWeekDetail>();
const problems = async () => (await week()).differences.map((d) => d.problem);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: 'f-status' });
  for (const [email, role] of [['owner@example.test', 'owner'], ['scheduler@example.test', 'scheduler'], ['therapist@example.test', 'staff'], ['accountant@example.test', 'accountant']] as const) {
    await createUser(t.db, { email, name: email, role, password: pw }, { userId: null, via: 'cli' });
  }
  owner = await signIn(t, 'owner@example.test', pw);
  const today = clinicToday(t.config.timeZone);
  monday = addDaysIso(today, 1 - isoWeekday(today) - 7);
  projects = [
    project('p-tpl', 'Project Template - Brampton'),
    project('p-a', 'Client Alpha (CA)'),
    project('p-c', 'Client Custom (CC)', [task('ABA Direct - Clinic', 7000)]),
    project('p-none', 'Client Unassigned (CU)'),
  ];
  await sync();
  await t.db.query(`UPDATE clients SET price_group_id = (SELECT id FROM price_groups WHERE name = 'Brampton') WHERE clockify_project_id = 'p-a'`);
  await t.db.query(`UPDATE clients SET price_group_id = (SELECT id FROM price_groups WHERE kind = 'custom') WHERE clockify_project_id = 'p-c'`);
});
afterAll(async () => {
  await t?.close();
});
beforeEach(() => {
  entries = [];
});

describe('amounts check', () => {
  it('agrees with Clockify for a price group, custom rates, a cancellation fee, non-billable and part hours', async () => {
    entries = [
      entry(),
      entry({ projectId: 'p-c', rate: 7000, day: 1 }),
      entry({ service: FEE, rate: 3250, day: 2 }),
      entry({ billable: false, day: 3 }),
      entry({ hours: 1.75, day: 4 }),
    ];
    await sync();
    const { week: w, differences } = await week();
    expect(differences).toEqual([]);
    expect(w).toMatchObject({ from: monday, to: addDaysIso(monday, 6), sessions: 5, differences: 0, waiting: 0 });
    expect(w.vitalhisCents).toBe(13000 + 14000 + 6500 + 11375);
    expect(w.clockifyCents).toBe(w.vitalhisCents);

    const all = (await get('/api/amounts-check')).json<AmountsCheck>();
    expect(all.weeks).toHaveLength(8);
    expect(all.weeks[1]).toEqual(w);
    expect(all).toMatchObject({ currency: 'CAD', latePercent: 50, matchingWeeks: 1 });
  });

  it('says why an amount differs', async () => {
    entries = [
      entry({ rate: 6000 }),
      entry({ projectId: 'p-none', day: 1 }),
      entry({ service: null, day: 2 }),
      entry({ service: 'Speech Therapy', day: 3 }),
      entry({ status: LATE, day: 4 }),
      entry({ amount: 0, day: 5 }),
    ];
    await sync();
    expect(await problems()).toEqual(['rate', 'no_group', 'no_service', 'no_rate', 'late_full', 'clockify_none']);
    const { differences } = await week();
    expect(differences[0]).toMatchObject({ clientName: 'Client Alpha (CA)', priceGroup: 'Brampton', clockifyCents: 12000, clockifyRateCents: 6000, vitalhisCents: 13000, vitalhisRateCents: 6500 });
    expect(differences[4]).toMatchObject({ clockifyCents: 13000, vitalhisCents: 6500, vitalhisRateCents: 3250 });
    expect((await get('/api/amounts-check')).json<AmountsCheck>().matchingWeeks).toBe(0);
  });

  it('a session free in Clockify with no price here isn’t a difference', async () => {
    entries = [entry({ projectId: 'p-none', rate: 0 })];
    await sync();
    expect(await problems()).toEqual([]);
  });

  it('uses the late cancellation percentage from Settings', async () => {
    entries = [entry({ service: FEE, rate: 3250 })];
    await sync();
    const save = (latePercent: number) => t.app.inject({ method: 'PUT', url: '/api/settings', headers: owner, payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, latePercent } } });
    expect((await save(101)).statusCode).toBe(400);
    expect((await save(100)).statusCode).toBe(200);
    expect((await week()).differences[0]).toMatchObject({ problem: 'rate', vitalhisCents: 13000 });
    await save(50);
    expect(await problems()).toEqual([]);
  });

  it('can’t tell a fee that stands for services with different prices, unless the client takes one of them', async () => {
    const fees = [{ service: 'ABA Direct', fee: FEE }];
    const withHome = [...CARD, task('ABA Direct - In home', 8000)];
    const before = projects;
    projects = projects.map((p) => (p.id === 'p-tpl' ? { ...p, tasks: withHome } : p));
    entries = [entry({ service: FEE, rate: 3250 })];
    await sync();
    await t.app.inject({ method: 'PUT', url: '/api/settings', headers: owner, payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, fees } } });
    // The sync may have added services from sessions: start from none.
    await t.db.query(`DELETE FROM client_services WHERE client_id = (SELECT id FROM clients WHERE clockify_project_id = 'p-a')`);
    expect(await problems()).toEqual(['fee_unclear']);
    await t.db.query(
      `INSERT INTO client_services (client_id, service_id) SELECT c.id, s.id FROM clients c, services s WHERE c.clockify_project_id = 'p-a' AND s.name = 'ABA Direct - Clinic'`,
    );
    expect(await problems()).toEqual([]);
    await t.app.inject({ method: 'PUT', url: '/api/settings', headers: owner, payload: { statusBilling: DEFAULT_STATUS_BILLING } });
    projects = before;
  });

  it('waits for the sync after a change made here', async () => {
    entries = [entry()];
    await sync();
    await t.db.query(`UPDATE clockify_time_entries SET source_hash = '', amount_cents = 1 WHERE clockify_id = $1`, [entries[0]!._id]);
    expect((await week()).week).toMatchObject({ sessions: 0, waiting: 1, differences: 0 });
    expect((await get('/api/amounts-check')).json<AmountsCheck>().matchingWeeks).toBe(0);
  });
});

describe('prices over time', () => {
  it('a new price counts from its day: earlier sessions keep the old one', async () => {
    entries = [entry({ day: 0 }), entry({ day: 4, rate: 7000 })];
    const before = projects;
    projects = projects.map((p) => (p.id === 'p-tpl' ? { ...p, tasks: [task('ABA Direct - Clinic', 7000), ...CARD.slice(1)] } : p));
    await sync();
    const prices = () => t.db.query(`SELECT to_char(starts_on, 'YYYY-MM-DD') AS from, rate_cents FROM service_prices p JOIN price_groups g ON g.id = p.price_group_id JOIN services s ON s.id = p.service_id WHERE g.name = 'Brampton' AND s.name = 'ABA Direct - Clinic' ORDER BY starts_on NULLS FIRST`);
    expect((await prices()).rows).toEqual([{ from: null, rate_cents: 6500 }, { from: clinicToday(t.config.timeZone), rate_cents: 7000 }]);
    // As if the change had been read on Wednesday.
    await t.db.query(`UPDATE service_prices SET starts_on = $1 WHERE rate_cents = 7000 AND price_group_id IS NOT NULL`, [addDaysIso(monday, 2)]);
    expect(await problems()).toEqual([]);

    const catalog = (await get('/api/services/catalog')).json();
    const aba = catalog.services.find((s: { name: string }) => s.name === 'ABA Direct - Clinic');
    expect(Object.values(aba.priceChanges)).toEqual([{ from: addDaysIso(monday, 2), previousCents: 6500 }]);

    // Nothing changed: nothing is written. Gone from Clockify: no price from today, the old ones stay.
    expect(await recordPrices(t.db, WS, clinicToday(t.config.timeZone))).toBe(0);
    projects = projects.map((p) => (p.id === 'p-tpl' ? { ...p, tasks: CARD.slice(1) } : p));
    await sync();
    expect((await prices()).rows.map((r) => r.rate_cents)).toEqual([6500, 7000, null]);
    expect(await problems()).toEqual([]);
    projects = before;
  });
});

describe('access', () => {
  it('needs dollar values and everyone’s sessions; reads are audited with counts only', async () => {
    for (const who of ['scheduler', 'therapist']) {
      const h = await signIn(t, `${who}@example.test`, pw);
      expect((await get('/api/amounts-check', h)).statusCode).toBe(403);
      expect((await get(`/api/amounts-check/weeks/${monday}`, h)).statusCode).toBe(403);
      expect(JSON.stringify((await get('/api/services/catalog', h)).json())).not.toContain('previousCents');
    }
    expect((await get('/api/amounts-check', {})).statusCode).toBe(401);
    expect((await get('/api/amounts-check', await signIn(t, 'accountant@example.test', pw))).statusCode).toBe(200);
    expect((await get(`/api/amounts-check/weeks/${addDaysIso(monday, 1)}`)).statusCode).toBe(400);
    expect((await get('/api/amounts-check/weeks/nope')).statusCode).toBe(400);
    entries = [entry({ rate: 1 })];
    await sync();
    await week();
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'amounts_check.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ weeks: 1, sessions: 1, differences: 1 });
  });
});
