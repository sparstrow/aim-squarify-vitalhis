import { PgBoss } from 'pg-boss';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { createClockifyClient } from '../clockify/client.ts';
import { runClockifySync, type SyncTrigger } from '../clockify/sync.ts';
import { withTransaction } from '../db/pool.ts';
import { processDepartures } from '../lib/staff-departures.ts';
import { processClientDepartures } from '../lib/client-departures.ts';

export const CLOCKIFY_SYNC_QUEUE = 'clockify-sync';
/**
 * Last days that have passed. Therapists: set inactive, account off, notify (lib/staff-departures).
 * Clients: set to stopped service, notify (lib/client-departures).
 */
export const STAFF_DEPARTURES_QUEUE = 'staff-departures';
/** Just after midnight, clinic time: the day after a last day. */
const DEPARTURES_CRON = '5 0 * * *';

interface SyncJobData {
  trigger: SyncTrigger;
  triggeredBy?: string | null;
}

/** What routes need from the job system. */
export interface Jobs {
  /** Queue a sync. delaySeconds lets Clockify's reports catch up after an edit. */
  requestClockifySync(triggeredBy: string, opts?: { delaySeconds?: number }): Promise<void>;
  stop(): Promise<void>;
}

export function clockifyConfigured(config: Config): boolean {
  return !!config.clockify.apiKey && config.clockify.workspaceIds.length > 0;
}

/**
 * Background jobs on pg-boss. Its queue lives in the same Postgres (schema
 * "pgboss"), so it moves to RDS with everything else and works across several
 * API instances: the schedule fires once, and only one sync runs at a time.
 */
export async function startJobs({ config, db, log }: { config: Config; db: Db; log: FastifyBaseLogger }): Promise<Jobs> {
  const boss = new PgBoss({ connectionString: config.database.url, ssl: config.database.ssl, max: 3, schema: 'pgboss' });
  boss.on('error', (err) => log.error({ err: { message: err.message } }, 'jobs: pg-boss error'));
  await boss.start();

  // Last days: nightly, and once now so a restart (or a deploy) catches up.
  await boss.createQueue(STAFF_DEPARTURES_QUEUE, { policy: 'stately', retryLimit: 2, expireInSeconds: 600 }).catch(() => {});
  await boss.work(STAFF_DEPARTURES_QUEUE, async () => {
    const done = await withTransaction(db, (tx) => processDepartures(tx, { timeZone: config.timeZone, workspaceIds: config.clockify.workspaceIds, via: 'job' }));
    if (done.length) log.info({ staff: done.length, accountsTurnedOff: done.filter((d) => d.accountTurnedOff).length }, 'staff: last days processed');
    const clients = await withTransaction(db, (tx) => processClientDepartures(tx, { timeZone: config.timeZone, workspaceIds: config.clockify.workspaceIds, via: 'job' }));
    if (clients.length) log.info({ clients: clients.length }, 'clients: last days processed');
  });
  await boss.schedule(STAFF_DEPARTURES_QUEUE, DEPARTURES_CRON, {}, { tz: config.timeZone });
  await boss.send(STAFF_DEPARTURES_QUEUE, {});

  if (!clockifyConfigured(config)) {
    log.warn('clockify: CLOCKIFY_API_KEY or CLOCKIFY_WORKSPACE_IDS not set; sync is off');
    await boss.unschedule(CLOCKIFY_SYNC_QUEUE).catch(() => {});
    return {
      requestClockifySync: () => Promise.reject(new Error('clockify sync is off')),
      stop: () => boss.stop({ graceful: true }),
    };
  }

  // "stately": at most one sync queued and one running; extra requests collapse.
  await boss.createQueue(CLOCKIFY_SYNC_QUEUE, { policy: 'stately', retryLimit: 0, expireInSeconds: 1800 }).catch(() => {});

  const client = createClockifyClient({
    apiKey: config.clockify.apiKey!,
    apiUrl: config.clockify.apiUrl,
    reportsUrl: config.clockify.reportsUrl,
  });

  await boss.work<SyncJobData>(CLOCKIFY_SYNC_QUEUE, async ([job]) => {
    if (!job) return;
    await runClockifySync({ db, config, client, log }, { trigger: job.data.trigger, triggeredBy: job.data.triggeredBy ?? null });
  });

  if (config.clockify.syncCron) {
    await boss.schedule(CLOCKIFY_SYNC_QUEUE, config.clockify.syncCron, { trigger: 'schedule' } satisfies SyncJobData, { tz: config.timeZone });
  } else {
    await boss.unschedule(CLOCKIFY_SYNC_QUEUE).catch(() => {});
  }

  return {
    async requestClockifySync(triggeredBy, opts = {}) {
      await boss.send(CLOCKIFY_SYNC_QUEUE, { trigger: 'manual', triggeredBy } satisfies SyncJobData, opts.delaySeconds ? { startAfter: opts.delaySeconds } : {});
    },
    stop: () => boss.stop({ graceful: true }),
  };
}
