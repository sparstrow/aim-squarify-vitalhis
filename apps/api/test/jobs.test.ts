import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { scheduleSchema, scheduleToCron } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { buildApp } from '../src/app.ts';
import { nextRunAt } from '../src/lib/job-schedule.ts';
import { errorCodeOf, recordRun } from '../src/jobs/runs.ts';
import { syncSettingFromEnv } from '../src/jobs/settings.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const pw = 'password-1234';
const people = {
  owner: { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw },
  admin: { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw },
  office: { email: 'office@example.test', name: 'Office', role: 'admin_no_billing' as const, password: pw },
  sched: { email: 'sched@example.test', name: 'Scheduler', role: 'scheduler' as const, password: pw },
};

const jobs = {
  requestClockifySync: vi.fn(async () => {}),
  applySchedules: vi.fn(async () => {}),
  requestRun: vi.fn(async () => {}),
};

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'test-key', CLOCKIFY_WORKSPACE_IDS: 'ws1', CLINIC_TIME_ZONE: 'America/Toronto' }, jobs);
  for (const [k, p] of Object.entries(people)) {
    await createUser(t.db, p, { userId: null, via: 'cli' });
    h[k] = await signIn(t, p.email, p.password);
  }
});
afterAll(async () => t.close());
beforeEach(async () => {
  vi.clearAllMocks();
  await t.db.query(`DELETE FROM job_runs`);
  await t.db.query(`DELETE FROM job_settings WHERE job = 'clockify_sync'`);
  await t.db.query(`UPDATE job_settings SET enabled = false, schedule = '{"kind":"weekly","weekday":7,"time":"01:00"}' WHERE job = 'auto_sessions'`);
});

const put = (who: string, job: string, payload: unknown) => t.app.inject({ method: 'PUT', url: `/api/jobs/${job}`, headers: h[who], payload: payload as object });

describe('schedule presets', () => {
  it('turn into cron in one place', () => {
    const cron = (s: unknown) => scheduleToCron(scheduleSchema.parse(s));
    expect(cron({ kind: 'every', minutes: 5 })).toBe('*/5 * * * *');
    expect(cron({ kind: 'every', minutes: 15 })).toBe('*/15 * * * *');
    expect(cron({ kind: 'every', minutes: 30 })).toBe('*/30 * * * *');
    expect(cron({ kind: 'every', minutes: 60 })).toBe('0 * * * *');
    expect(cron({ kind: 'daily', time: '00:05' })).toBe('5 0 * * *');
    expect(cron({ kind: 'daily', time: '23:55' })).toBe('55 23 * * *');
    expect(cron({ kind: 'weekly', weekday: 7, time: '01:00' })).toBe('0 1 * * 0');
    expect(cron({ kind: 'weekly', weekday: 1, time: '13:30' })).toBe('30 13 * * 1');
  });

  it('refuses bad times, weekdays and intervals', () => {
    for (const bad of [
      { kind: 'daily', time: '24:00' },
      { kind: 'daily', time: '00:03' },
      { kind: 'daily', time: '7:00' },
      { kind: 'weekly', weekday: 0, time: '01:00' },
      { kind: 'weekly', weekday: 8, time: '01:00' },
      { kind: 'every', minutes: 10 },
      { kind: 'cron', expr: '* * * * *' },
    ]) {
      expect(scheduleSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('turns the old env cron into a first default', () => {
    expect(syncSettingFromEnv('*/30 * * * *')).toEqual({ enabled: true, schedule: { kind: 'every', minutes: 30 } });
    expect(syncSettingFromEnv('')).toEqual({ enabled: false, schedule: { kind: 'every', minutes: 15 } });
    expect(syncSettingFromEnv('*/7 * * * *')).toEqual({ enabled: true, schedule: { kind: 'every', minutes: 15 } });
  });

  it('finds the next run in clinic time', () => {
    const tz = 'America/Toronto';
    // Saturday 2026-01-10 12:00 UTC = 07:00 Toronto (EST).
    const from = new Date('2026-01-10T12:00:00Z');
    expect(nextRunAt({ kind: 'every', minutes: 15 }, from, tz).toISOString()).toBe('2026-01-10T12:15:00.000Z');
    expect(nextRunAt({ kind: 'daily', time: '00:05' }, from, tz).toISOString()).toBe('2026-01-11T05:05:00.000Z');
    expect(nextRunAt({ kind: 'daily', time: '09:00' }, from, tz).toISOString()).toBe('2026-01-10T14:00:00.000Z');
    // Sunday 01:00 Toronto = 06:00 UTC the next day.
    expect(nextRunAt({ kind: 'weekly', weekday: 7, time: '01:00' }, from, tz).toISOString()).toBe('2026-01-11T06:00:00.000Z');
    // Same weekday but already past: a week on.
    expect(nextRunAt({ kind: 'weekly', weekday: 6, time: '06:00' }, from, tz).toISOString()).toBe('2026-01-17T11:00:00.000Z');
    // Daylight saving: Sunday 2026-03-08 03:00 Toronto is EDT (UTC-4).
    expect(nextRunAt({ kind: 'weekly', weekday: 7, time: '03:00' }, new Date('2026-03-07T12:00:00Z'), tz).toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });
});

describe('GET /api/jobs', () => {
  it('lists the three jobs with defaults, next run and no runs yet', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/jobs', headers: h.owner });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.clockifyConnected).toBe(true);
    const by = Object.fromEntries(body.jobs.map((j: { id: string }) => [j.id, j]));
    expect(Object.keys(by).sort()).toEqual(['auto_sessions', 'clockify_sync', 'last_days']);
    expect(by.auto_sessions).toMatchObject({ enabled: false, schedule: { kind: 'weekly', weekday: 7, time: '01:00' }, kinds: ['weekly'], nextRunAt: null, lastRun: null, runs: [], available: true });
    expect(by.clockify_sync).toMatchObject({ enabled: true, schedule: { kind: 'every', minutes: 15 }, kinds: ['every'], available: true });
    expect(by.clockify_sync.nextRunAt).toEqual(expect.any(String));
    expect(by.last_days).toMatchObject({ enabled: true, schedule: { kind: 'daily', time: '00:05' }, kinds: ['daily'] });
  });

  it('shows the last 10 runs, newest first', async () => {
    for (let i = 0; i < 12; i++) {
      await t.db.query(`INSERT INTO job_runs (job, started_at, finished_at, outcome, counts) VALUES ('last_days', now() - ($1 || ' minutes')::interval, now(), 'success', $2)`, [String(i + 1), JSON.stringify({ staff: i, clients: 0 })]);
    }
    const j = (await t.app.inject({ method: 'GET', url: '/api/jobs', headers: h.owner })).json().jobs.find((x: { id: string }) => x.id === 'last_days');
    expect(j.runs).toHaveLength(10);
    expect(j.lastRun.counts).toEqual({ staff: 0, clients: 0 });
    expect(j.lastRun).toMatchObject({ outcome: 'success', manual: false, errorCode: null });
  });

  it('marks the sync unavailable when Clockify is not connected', async () => {
    const app = await buildApp({ config: { ...t.config, clockify: { ...t.config.clockify, apiKey: null } }, db: t.db, jobs, clockify: null });
    const cookie = h.owner!.cookie!;
    const res = await app.inject({ method: 'GET', url: '/api/jobs', headers: { cookie } });
    const body = res.json();
    expect(body.clockifyConnected).toBe(false);
    const sync = body.jobs.find((x: { id: string }) => x.id === 'clockify_sync');
    expect(sync).toMatchObject({ available: false, nextRunAt: null });
    await app.close();
  });
});

describe('PUT /api/jobs/:job', () => {
  it('saves, applies the schedules and audits the job and the keys changed only', async () => {
    const res = await put('owner', 'auto_sessions', { enabled: true, schedule: { kind: 'weekly', weekday: 6, time: '02:30' } });
    expect(res.statusCode).toBe(200);
    expect(jobs.applySchedules).toHaveBeenCalledTimes(1);
    const job = res.json().jobs.find((x: { id: string }) => x.id === 'auto_sessions');
    expect(job).toMatchObject({ enabled: true, schedule: { kind: 'weekly', weekday: 6, time: '02:30' } });
    expect(job.nextRunAt).toEqual(expect.any(String));
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'job.updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ job: 'auto_sessions', changed: ['enabled', 'schedule'] });
  });

  it('records only what changed', async () => {
    await put('owner', 'last_days', { enabled: false });
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'job.updated' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ job: 'last_days', changed: ['enabled'] });
    await put('owner', 'last_days', { enabled: true });
  });

  it('creates the sync row on first save', async () => {
    const res = await put('admin', 'clockify_sync', { schedule: { kind: 'every', minutes: 30 } });
    expect(res.statusCode).toBe(200);
    const { rows } = await t.db.query(`SELECT enabled, schedule FROM job_settings WHERE job = 'clockify_sync'`);
    expect(rows[0]).toEqual({ enabled: true, schedule: { kind: 'every', minutes: 30 } });
  });

  it('refuses a kind of schedule the job does not allow, and bad input', async () => {
    expect((await put('owner', 'last_days', { schedule: { kind: 'every', minutes: 5 } })).statusCode).toBe(400);
    expect((await put('owner', 'auto_sessions', { schedule: { kind: 'daily', time: '01:00' } })).json().error.code).toBe('schedule_not_allowed');
    expect((await put('owner', 'clockify_sync', { schedule: { kind: 'weekly', weekday: 1, time: '01:00' } })).statusCode).toBe(400);
    expect((await put('owner', 'last_days', { schedule: { kind: 'daily', time: '00:07' } })).statusCode).toBe(400);
    expect((await put('owner', 'last_days', {})).statusCode).toBe(400);
    expect((await put('owner', 'nope', { enabled: true })).statusCode).toBe(400);
    expect(jobs.applySchedules).not.toHaveBeenCalled();
  });

  it('refuses to schedule the sync when Clockify is not connected', async () => {
    const app = await buildApp({ config: { ...t.config, clockify: { ...t.config.clockify, apiKey: null } }, db: t.db, jobs, clockify: null });
    const res = await app.inject({ method: 'PUT', url: '/api/jobs/clockify_sync', headers: h.owner, payload: { enabled: false } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('not_configured');
    await app.close();
  });
});

describe('POST /api/jobs/:job/run', () => {
  it('queues a run for the person and audits it', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/jobs/last_days/run', headers: h.owner });
    expect(res.statusCode).toBe(202);
    expect(jobs.requestRun).toHaveBeenCalledWith('last_days', expect.any(String));
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'job.run_requested' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ job: 'last_days' });
  });

  it('works for the sync when Clockify is connected, and is refused when it is not', async () => {
    expect((await t.app.inject({ method: 'POST', url: '/api/jobs/clockify_sync/run', headers: h.owner })).statusCode).toBe(202);
    const app = await buildApp({ config: { ...t.config, clockify: { ...t.config.clockify, apiKey: null } }, db: t.db, jobs, clockify: null });
    const res = await app.inject({ method: 'POST', url: '/api/jobs/clockify_sync/run', headers: h.owner });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('not_configured');
    // Make sessions ahead still runs without Clockify (drafts only).
    expect((await app.inject({ method: 'POST', url: '/api/jobs/auto_sessions/run', headers: h.owner })).statusCode).toBe(202);
    await app.close();
  });
});

describe('access', () => {
  const routes = [
    { method: 'GET' as const, url: '/api/jobs' },
    { method: 'PUT' as const, url: '/api/jobs/last_days', payload: { enabled: true } },
    { method: 'POST' as const, url: '/api/jobs/last_days/run' },
  ];
  for (const r of routes) {
    it(`${r.method} ${r.url}: Admin (no billing) and the scheduler are refused; Owner and Admin are not`, async () => {
      const call = (who: string) => t.app.inject({ method: r.method, url: r.url, headers: h[who], payload: r.payload });
      expect((await call('office')).statusCode).toBe(403);
      expect((await call('sched')).statusCode).toBe(403);
      expect((await call('admin')).statusCode).not.toBe(403);
      expect((await call('owner')).statusCode).not.toBe(403);
    });
  }
  it('needs a sign-in', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/jobs' })).statusCode).toBe(401);
  });
});

describe('run history wrapper', () => {
  it('writes a row with the outcome and counts', async () => {
    await recordRun(t.db, 'last_days', null, async () => ({ counts: { staff: 2, clients: 1 } }));
    await recordRun(t.db, 'auto_sessions', null, async () => ({ outcome: 'skipped' }));
    const { rows } = await t.db.query(`SELECT job, outcome, counts, error_code, finished_at IS NOT NULL AS done FROM job_runs ORDER BY id`);
    expect(rows).toEqual([
      { job: 'last_days', outcome: 'success', counts: { staff: 2, clients: 1 }, error_code: null, done: true },
      { job: 'auto_sessions', outcome: 'skipped', counts: {}, error_code: null, done: true },
    ]);
  });

  it('records a failure with a code, never the message, and throws again', async () => {
    const err = Object.assign(new Error('Jamie Smith could not be saved'), { code: 'clockify_rate_limited' });
    await expect(recordRun(t.db, 'last_days', null, async () => { throw err; })).rejects.toBe(err);
    await expect(recordRun(t.db, 'last_days', null, async () => { throw new Error('Jamie Smith'); })).rejects.toThrow();
    const { rows } = await t.db.query(`SELECT outcome, error_code FROM job_runs ORDER BY id`);
    expect(rows).toEqual([
      { outcome: 'failed', error_code: 'clockify_rate_limited' },
      { outcome: 'failed', error_code: 'unexpected_error' },
    ]);
    expect(errorCodeOf('Jamie')).toBe('unexpected_error');
  });

  it('remembers who ran it by hand', async () => {
    const { rows: u } = await t.db.query(`SELECT id FROM users LIMIT 1`);
    await recordRun(t.db, 'last_days', u[0].id, async () => {});
    const run = (await t.app.inject({ method: 'GET', url: '/api/jobs', headers: h.owner })).json().jobs.find((x: { id: string }) => x.id === 'last_days').lastRun as { manual: boolean };
    expect(run.manual).toBe(true);
  });
});
