import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cancellationKind, DEFAULT_NAME_RULES, DEFAULT_STATUS_BILLING, type CancellationHistory, type Cancellations } from '@vitalhis/shared';
import type { ClockifyClient } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { clinicInstant, clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-cancel';
const pw = 'correct horse battery staple';
const FREE = 'Free Emergency Cancellation';
const LATE = 'Cancellation - Less than 24hr Notice (Billable)';
const NOTICE = 'Cancellation - More than 24hr Notice (Non-Billable)';

describe('which kind a cancelled session is', () => {
  const kind = (status: string | null, serviceName = 'ABA Direct - Clinic', policy = DEFAULT_STATUS_BILLING, rules = DEFAULT_NAME_RULES) => cancellationKind({ status, serviceName }, rules, policy);

  it('comes from the status', () => {
    expect(kind(FREE)).toBe('free');
    expect(kind(LATE)).toBe('late');
    expect(kind('No Show')).toBe('no_show');
    expect(kind(NOTICE)).toBe('notice');
    expect(kind('Therapist Cancellation')).toBe('therapist');
    expect(kind('Therapist time off')).toBe('therapist');
    expect(kind('Cancellation - Weather')).toBe('other');
  });

  it('is nothing for a session that went ahead, isn’t confirmed, or was on a holiday', () => {
    for (const s of [null, 'Completed', 'To Be Confirmed', 'Holiday']) expect(kind(s), String(s)).toBeNull();
  });

  it('is late for an old session on a cancellation fee without a status', () => {
    expect(kind(null, 'Cancellation Fee - OT')).toBe('late');
    expect(kind('Completed', 'Cancellation Fee - OT')).toBe('late');
  });

  it('follows the names in Settings', () => {
    expect(kind('Courtesy', undefined, { ...DEFAULT_STATUS_BILLING, freeStatus: 'Courtesy' })).toBe('free');
    expect(kind('Did not come', undefined, { ...DEFAULT_STATUS_BILLING, lateFee: ['Did not come'] })).toBe('no_show');
    expect(kind('Staff sick', undefined, DEFAULT_STATUS_BILLING, { ...DEFAULT_NAME_RULES, therapistCancelStatuses: ['Staff sick'] })).toBe('therapist');
  });
});

describe('the Cancellations page', () => {
  let t: TestCtx;
  let owner: Record<string, string>;
  let entries: Record<string, unknown>[] = [];
  let seq = 0;
  /** This month, and the one before. */
  let now: string;
  let before: string;

  const sync = () => runClockifySync({ db: t.db, config: t.config, client: { listWorkspaces: async () => [{ id: WS, name: 'W' }], detailedReport: async (_ws: string, from: Date, to: Date) => entries.filter((e) => { const at = new Date((e.timeInterval as { start: string }).start); return at >= from && at < to; }), listProjectsForSync: async () => ['a', 'b', 'c'].map((p) => ({ id: `p-${p}`, name: `Client ${p.toUpperCase()}`, archived: false, tasks: [] })) } as unknown as ClockifyClient }, { trigger: 'manual' });
  const entry = (client: 'a' | 'b' | 'c', day: string, o: { status?: string; service?: string; billable?: boolean; hour?: number; user?: string } = {}) => {
    const start = clinicInstant(t.config.timeZone, day, (o.hour ?? 9) * 60);
    return {
      _id: `c${++seq}`, userId: `u-${o.user ?? 'ann'}`, userName: o.user === 'bo' ? 'Bo Therapist' : 'Ann Therapist', projectId: `p-${client}`, projectName: `Client ${client.toUpperCase()}`, taskId: 't1', taskName: o.service ?? 'ABA Direct - Clinic',
      billable: o.billable ?? false, rate: 1000, amount: 1000, currency: 'CAD', customFields: o.status ? [{ customFieldId: 'f-status', value: o.status }] : [],
      timeInterval: { start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString(), duration: 3600 },
    };
  };
  const get = (url: string, headers = owner) => t.app.inject({ method: 'GET', url, headers });
  const load = async (query = '', headers = owner) => (await get(`/api/cancellations${query}`, headers)).json<Cancellations>();
  const client = (r: Cancellations, name: string) => r.clients.find((c) => c.name === name);

  beforeAll(async () => {
    t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: 'f-status' });
    for (const [email, role] of [['owner@example.test', 'owner'], ['nobilling@example.test', 'admin_no_billing'], ['therapist@example.test', 'staff']] as const) await createUser(t.db, { email, name: email, role, password: pw }, { userId: null, via: 'cli' });
    owner = await signIn(t, 'owner@example.test', pw);
    now = clinicToday(t.config.timeZone).slice(0, 7);
    const [y, m] = now.split('-').map(Number) as [number, number];
    before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  });
  afterAll(async () => {
    await t?.close();
  });
  beforeEach(async () => {
    entries = [];
    await t.db.query(`DELETE FROM session_time_off_decisions`);
    await t.db.query(`DELETE FROM clockify_time_entries`);
    await t.db.query(`UPDATE clinic_settings SET status_billing = $1`, [JSON.stringify(DEFAULT_STATUS_BILLING)]);
  });

  it('lists the month’s cancelled sessions by kind, and counts twelve months', async () => {
    entries = [
      entry('a', `${now}-03`, { status: FREE }),
      entry('a', `${now}-10`, { status: LATE, billable: true }),
      entry('b', `${now}-04`, { status: NOTICE }),
      entry('b', `${now}-05`, { status: 'Holiday' }),
      entry('b', `${now}-06`, { status: 'Completed', billable: true }),
      entry('b', `${before}-06`, { status: 'No Show', billable: true, user: 'bo' }),
    ];
    await sync();
    const r = await load();
    expect(r).toMatchObject({ month: now, thisMonth: now, rules: { freePerMonth: 1, noticeHours: 24 } });
    expect(r.sessions.map((s) => [s.clientName, s.kind, s.billed])).toEqual([['Client A', 'late', true], ['Client B', 'notice', false], ['Client A', 'free', false]]);
    expect(r.months).toHaveLength(12);
    expect(r.months.at(-1)).toEqual({ month: now, counts: { free: 1, late: 1, notice: 1 }, billed: 1 });
    expect(r.months.at(-2)).toEqual({ month: before, counts: { no_show: 1 }, billed: 1 });
    expect(r.byClient.map((c) => [c.name, c.counts])).toEqual([['Client A', { free: 1, late: 1 }], ['Client B', { notice: 1, no_show: 1 }]]);
    expect(r.byTherapist.map((c) => [c.name, c.counts])).toEqual([['Ann Therapist', { free: 1, late: 1, notice: 1 }], ['Bo Therapist', { no_show: 1 }]]);

    const past = await load(`?month=${before}`);
    expect(past.sessions.map((s) => s.kind)).toEqual(['no_show']);
    expect(past.months.at(-1)!.month).toBe(now);
  });

  it('says who still has a free one: only clients with sessions that month, and a day counts once', async () => {
    entries = [
      entry('a', `${now}-03`, { status: FREE }),
      entry('a', `${now}-03`, { status: FREE, hour: 14 }),
      entry('b', `${now}-04`),
      entry('c', `${before}-04`, { status: FREE }),
    ];
    await sync();
    const r = await load();
    expect(r.clients.map((c) => [c.name, c.used, c.left])).toEqual([['Client A', 1, 0], ['Client B', 0, 1]]);
    expect(client(r, 'Client A')!.usedAt).toHaveLength(2);
    expect(client(r, 'Client A')!.history.slice(-2)).toEqual([null, { used: 1, billed: 0 }]);
    // Used last month, free again this month only if they have sessions.
    expect(client(await load(`?month=${before}`), 'Client C')).toMatchObject({ used: 1, left: 0 });

    await t.db.query(`UPDATE clinic_settings SET status_billing = $1`, [JSON.stringify({ ...DEFAULT_STATUS_BILLING, freePerMonth: 3, freeCovers: 'session' })]);
    expect(client(await load(), 'Client A')).toMatchObject({ used: 2, left: 1 });
  });

  it('narrows to one therapy, and still counts a free one used in another', async () => {
    entries = [entry('a', `${now}-03`, { status: FREE, service: 'Speech Therapy - Clinic' }), entry('a', `${now}-04`), entry('b', `${now}-04`, { service: 'Speech Therapy - Clinic' })];
    await sync();
    const aba = await load('?therapy=aba');
    expect(aba.sessions).toEqual([]);
    expect(aba.clients.map((c) => [c.name, c.left])).toEqual([['Client A', 0]]);
    expect((await load('?therapy=speech')).clients.map((c) => c.name)).toEqual(['Client A', 'Client B']);
  });

  it('shows what was decided when the therapist cancelled', async () => {
    const today = clinicToday(t.config.timeZone);
    entries = [entry('a', today, { status: 'Therapist Cancellation' }), entry('b', today, { status: 'Therapist time off' })];
    await sync();
    const first = await load();
    expect(first.sessions.map((s) => s.timeOff?.state)).toEqual(['undecided', 'undecided']);
    await t.db.query(`INSERT INTO session_time_off_decisions (entry_id, action) VALUES ($1, 'declined')`, [first.sessions.find((s) => s.clientName === 'Client A')!.id]);
    expect((await load()).sessions.find((s) => s.clientName === 'Client A')!.timeOff!.state).toBe('declined');
  });

  it('gives one client’s twelve months', async () => {
    entries = [entry('a', `${now}-03`, { status: FREE }), entry('a', `${before}-03`, { status: NOTICE }), entry('b', `${now}-03`, { status: NOTICE })];
    await sync();
    const id = (await load()).sessions.find((s) => s.clientName === 'Client A')!.clientId;
    const h = (await get(`/api/cancellations/clients/${id}`)).json<CancellationHistory>();
    expect(h.sessions.map((s) => s.kind)).toEqual(['free', 'notice']);
    expect(h).toMatchObject({ clientName: 'Client A', to: now });
    expect((await get('/api/cancellations/clients/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('is for people who see every session, without what is billed unless they may', async () => {
    entries = [entry('a', `${now}-03`, { status: LATE, billable: true })];
    await sync();
    const noBilling = await signIn(t, 'nobilling@example.test', pw);
    const r = await load('', noBilling);
    expect(r.sessions).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain('billed');
    expect((await get('/api/cancellations', await signIn(t, 'therapist@example.test', pw))).statusCode).toBe(403);
    expect((await get('/api/cancellations', {})).statusCode).toBe(401);
    expect((await get('/api/cancellations?month=2026-13')).statusCode).toBe(400);
  });

  it('is audited with counts only', async () => {
    entries = [entry('a', `${now}-03`, { status: FREE })];
    await sync();
    await load();
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'cancellations.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ month: now, sessions: 1, clients: 1 });
  });
});
