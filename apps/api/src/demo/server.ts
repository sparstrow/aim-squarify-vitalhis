/**
 * Runs the API against the demo database with the Clockify stand-in, on port 3002, for the demo
 * web app at http://demo.localhost:5174. No background sync. `pnpm --filter @vitalhis/api demo:api`
 */
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { buildApp } from '../app.ts';
import { demoClockify } from './clockify.ts';
import { demoEnv } from './env.ts';

const config = loadConfig(demoEnv());
const db = createPool(config);
const app = await buildApp({
  config,
  db,
  clockify: demoClockify(db),
  jobs: null,
});
const shutdown = async () => {
  await app.close();
  await db.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
await app.listen({ port: config.port, host: '0.0.0.0' });
