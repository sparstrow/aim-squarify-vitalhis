/**
 * Runs the API against the demo database with the Clockify stand-in, on port 3002, for the demo
 * web app at http://demo.localhost:5174. No background sync. `pnpm --filter @vitalhis/api demo:api`
 * No schedules either: Run now on Settings > Scheduled jobs runs Make sessions ahead and Last days
 * straight away, in this process, and records the run like the real job system.
 */
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { startMyNotifications } from '../lib/my-notifications.ts';
import { startScheduledMessages } from '../lib/chat-scheduled.ts';
import { createPushSender } from '../lib/push.ts';
import { buildApp } from '../app.ts';
import { demoClockify } from './clockify.ts';
import { demoSquare } from './square.ts';
import { demoEnv } from './env.ts';
import { demoAi } from './ai.ts';
import { createAi } from '../lib/ai.ts';
import type { Jobs } from '../jobs/index.ts';
import { recordRun } from '../jobs/runs.ts';
import { runAutoSessions } from '../lib/auto-sessions.ts';
import { processDepartures } from '../lib/staff-departures.ts';
import { processClientDepartures } from '../lib/client-departures.ts';
import { withTransaction } from '../db/pool.ts';

const config = loadConfig(demoEnv());
const db = createPool(config);
const clockify = demoClockify(db);
const ws = config.clockify.workspaceIds;
const jobs: Pick<Jobs, 'requestClockifySync' | 'applySchedules' | 'requestRun'> = {
  // The stand-in writes the demo database directly: there is nothing to sync.
  requestClockifySync: async () => {},
  applySchedules: async () => {},
  async requestRun(job, triggeredBy) {
    if (job === 'auto_sessions') {
      await recordRun(db, job, triggeredBy, async () => ({ counts: { ...(await runAutoSessions({ db, config, clockify }, { triggeredBy })) } }));
    } else if (job === 'last_days') {
      await recordRun(db, job, triggeredBy, async () => {
        const staff = await withTransaction(db, (tx) => processDepartures(tx, { timeZone: config.timeZone, workspaceIds: ws, via: 'job' }));
        const clients = await withTransaction(db, (tx) => processClientDepartures(tx, { timeZone: config.timeZone, workspaceIds: ws, via: 'job' }));
        return { counts: { staff: staff.length, clients: clients.length } };
      });
    }
  },
};
// The provider in apps/api/.env when there is one, else a stand-in.
const app = await buildApp({ config, db, clockify, jobs, square: demoSquare(db), ...(createAi(config) ? {} : { ai: demoAi }) });
const stopMyNotifications = startMyNotifications({ db, config, push: createPushSender(config), warn: (m) => app.log.warn(m) });
const stopScheduledMessages = startScheduledMessages({ db, push: createPushSender(config), warn: (m) => app.log.warn(m) });
const shutdown = async () => {
  await stopMyNotifications();
  await stopScheduledMessages();
  await app.close();
  await db.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
await app.listen({ port: config.port, host: '0.0.0.0' });
