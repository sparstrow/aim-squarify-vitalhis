import { loadConfig } from './config.ts';
import { createPool } from './db/pool.ts';
import { startMyNotifications } from './lib/my-notifications.ts';
import { startScheduledMessages } from './lib/chat-scheduled.ts';
import { createPushSender } from './lib/push.ts';
import { buildApp } from './app.ts';
import { startJobs, type Jobs } from './jobs/index.ts';

const config = loadConfig();
const db = createPool(config);

// Jobs need the app's logger, and routes need the jobs: start the app, then attach.
let jobs: Jobs | null = null;
const app = await buildApp({
  config,
  db,
  jobs: {
    requestClockifySync: (userId) => (jobs ? jobs.requestClockifySync(userId) : Promise.reject(new Error('jobs not started'))),
    applySchedules: () => (jobs ? jobs.applySchedules() : Promise.reject(new Error('jobs not started'))),
    requestRun: (job, userId) => (jobs ? jobs.requestRun(job, userId) : Promise.reject(new Error('jobs not started'))),
  },
});
jobs = await startJobs({ config, db, log: app.log });
const stopMyNotifications = startMyNotifications({ db, config, push: createPushSender(config), warn: (m) => app.log.warn(m) });
const stopScheduledMessages = startScheduledMessages({ db, push: createPushSender(config), warn: (m) => app.log.warn(m) });

const shutdown = async () => {
  await stopMyNotifications();
  await stopScheduledMessages();
  await app.close();
  await jobs?.stop();
  await db.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.port, host: '0.0.0.0' });
