import { PgBoss } from 'pg-boss';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { createClockifyClient } from '../clockify/client.ts';
import { runClockifySync, type SyncTrigger } from '../clockify/sync.ts';
import { withTransaction } from '../db/pool.ts';
import { processDepartures } from '../lib/staff-departures.ts';
import { processClientDepartures } from '../lib/client-departures.ts';
import { processResumeReminders } from '../lib/service-hold.ts';
import { runAutoSessions } from '../lib/auto-sessions.ts';
import { scheduleToCron, type JobId } from '@vitalhis/shared';
import { ensureSyncSetting, loadJobSettings } from './settings.ts';
import { recordRun } from './runs.ts';

export const CLOCKIFY_SYNC_QUEUE = 'clockify-sync';
/**
 * Last days that have passed. Therapists: set inactive, account off, notify (lib/staff-departures).
 * Clients: set to stopped service, notify (lib/client-departures).
 */
export const STAFF_DEPARTURES_QUEUE = 'staff-departures';
/** Makes each client's sessions in Clockify for the coming weeks (lib/auto-sessions). */
export const AUTO_SESSIONS_QUEUE = 'auto-sessions';

const QUEUES: Record<JobId, string> = { clockify_sync: CLOCKIFY_SYNC_QUEUE, last_days: STAFF_DEPARTURES_QUEUE, auto_sessions: AUTO_SESSIONS_QUEUE };

interface SyncJobData {
  trigger: SyncTrigger;
  triggeredBy?: string | null;
}
interface RunJobData {
  triggeredBy?: string | null;
}

/** What routes need from the job system. */
export interface Jobs {
  /** Queue a sync. delaySeconds lets Clockify's reports catch up after an edit. */
  requestClockifySync(triggeredBy: string, opts?: { delaySeconds?: number }): Promise<void>;
  /** Read the schedules saved in Settings and apply them (pg-boss keeps them in Postgres, so every instance follows). */
  applySchedules(): Promise<void>;
  /** Run now: queue one run of a job. */
  requestRun(job: JobId, triggeredBy: string): Promise<void>;
  stop(): Promise<void>;
}

export function clockifyConfigured(config: Config): boolean {
  return !!config.clockify.apiKey && config.clockify.workspaceIds.length > 0;
}

/**
 * Background jobs on pg-boss. Its queue lives in the same Postgres (schema
 * "pgboss"), so it moves to RDS with everything else and works across several
 * API instances: the schedule fires once, and only one sync runs at a time.
 * Which jobs run and when comes from job_settings (Settings -> Scheduled jobs).
 */
export async function startJobs({ config, db, log }: { config: Config; db: Db; log: FastifyBaseLogger }): Promise<Jobs> {
  const boss = new PgBoss({ connectionString: config.database.url, ssl: config.database.ssl, max: 3, schema: 'pgboss' });
  boss.on('error', (err) => log.error({ err: { message: err.message } }, 'jobs: pg-boss error'));
  await boss.start();
  const syncOn = clockifyConfigured(config);
  await ensureSyncSetting(db, config.clockify.syncCron);

  // Last days.
  await boss.createQueue(STAFF_DEPARTURES_QUEUE, { policy: 'stately', retryLimit: 2, expireInSeconds: 600 }).catch(() => {});
  await boss.work<RunJobData>(STAFF_DEPARTURES_QUEUE, async ([job]) => {
    await recordRun(db, 'last_days', job?.data?.triggeredBy ?? null, async () => {
      const done = await withTransaction(db, (tx) => processDepartures(tx, { timeZone: config.timeZone, workspaceIds: config.clockify.workspaceIds, via: 'job' }));
      if (done.length) log.info({ staff: done.length, accountsTurnedOff: done.filter((d) => d.accountTurnedOff).length }, 'staff: last days processed');
      const clients = await withTransaction(db, (tx) => processClientDepartures(tx, { timeZone: config.timeZone, workspaceIds: config.clockify.workspaceIds, via: 'job' }));
      if (clients.length) log.info({ clients: clients.length }, 'clients: last days processed');
      const reminders = await withTransaction(db, (tx) => processResumeReminders(tx, { timeZone: config.timeZone, workspaceIds: config.clockify.workspaceIds }));
      if (reminders) log.info({ reminders }, 'clients: resume reminders raised');
      return { counts: { staff: done.length, clients: clients.length, resumeReminders: reminders } };
    });
  });

  const client = syncOn
    ? createClockifyClient({ apiKey: config.clockify.apiKey!, apiUrl: config.clockify.apiUrl, reportsUrl: config.clockify.reportsUrl })
    : null;

  // Make sessions ahead. Without Clockify it makes drafts only and says so (clockifyOff).
  await boss.createQueue(AUTO_SESSIONS_QUEUE, { policy: 'stately', retryLimit: 0, expireInSeconds: 3600 }).catch(() => {});
  await boss.work<RunJobData>(AUTO_SESSIONS_QUEUE, async ([job]) => {
    const triggeredBy = job?.data?.triggeredBy ?? null;
    await recordRun(db, 'auto_sessions', triggeredBy, async () => ({ counts: { ...(await runAutoSessions({ db, config, clockify: client }, { triggeredBy })) } }));
  });

  // Clockify sync. "stately": at most one sync queued and one running; extra requests collapse.
  if (client) {
    await boss.createQueue(CLOCKIFY_SYNC_QUEUE, { policy: 'stately', retryLimit: 0, expireInSeconds: 1800 }).catch(() => {});
    await boss.work<SyncJobData>(CLOCKIFY_SYNC_QUEUE, async ([job]) => {
      if (!job) return;
      await recordRun(db, 'clockify_sync', job.data.triggeredBy ?? null, async () => {
        const results = await runClockifySync({ db, config, client, log }, { trigger: job.data.trigger, triggeredBy: job.data.triggeredBy ?? null });
        const sum = (k: 'fetched' | 'inserted' | 'updated' | 'removed') => results.reduce((n, r) => n + r[k], 0);
        const failed = results.filter((r) => r.status === 'failed').length;
        const ran = results.filter((r) => r.status === 'succeeded').length;
        return {
          outcome: failed ? 'failed' : ran ? 'success' : 'skipped',
          errorCode: failed ? 'sync_failed' : undefined,
          counts: { workspaces: results.length, fetched: sum('fetched'), inserted: sum('inserted'), updated: sum('updated'), removed: sum('removed'), failedWorkspaces: failed },
        };
      });
    });
  } else {
    log.warn('clockify: CLOCKIFY_API_KEY or CLOCKIFY_WORKSPACE_IDS not set; sync is off');
  }

  const dataFor = (job: JobId): object => (job === 'clockify_sync' ? ({ trigger: 'schedule' } satisfies SyncJobData) : ({ triggeredBy: null } satisfies RunJobData));
  const applySchedules = async () => {
    for (const s of await loadJobSettings(db)) {
      const queue = QUEUES[s.job];
      if (s.enabled && (s.job !== 'clockify_sync' || syncOn)) {
        await boss.schedule(queue, scheduleToCron(s.schedule), dataFor(s.job), { tz: config.timeZone });
      } else {
        await boss.unschedule(queue).catch(() => {});
      }
    }
  };
  await applySchedules();

  // Once at start-up so a restart (or a deploy) catches up on last days that have passed.
  if ((await loadJobSettings(db)).find((s) => s.job === 'last_days')?.enabled) await boss.send(STAFF_DEPARTURES_QUEUE, {});

  const requestClockifySync: Jobs['requestClockifySync'] = async (triggeredBy, opts = {}) => {
    if (!syncOn) throw new Error('clockify sync is off');
    await boss.send(CLOCKIFY_SYNC_QUEUE, { trigger: 'manual', triggeredBy } satisfies SyncJobData, opts.delaySeconds ? { startAfter: opts.delaySeconds } : {});
  };
  return {
    requestClockifySync,
    applySchedules,
    async requestRun(job, triggeredBy) {
      if (job === 'clockify_sync') return requestClockifySync(triggeredBy);
      await boss.send(QUEUES[job], { triggeredBy } satisfies RunJobData);
    },
    stop: () => boss.stop({ graceful: true }),
  };
}
