// Local preview only: a second demo API on 3012, beside the main checkout. Needs apps/api/.env.wt (never committed).
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { buildApp } from '../app.ts';
import { demoClockify } from './clockify.ts';
import { demoEnv } from './env.ts';
const config = loadConfig({ ...demoEnv(), PORT: '3012', WEB_ORIGIN: 'http://demo.localhost:5184', CLOCKIFY_API_KEY: 'demo' });
const db = createPool(config);
const app = await buildApp({ config, db, clockify: demoClockify(db), jobs: { requestClockifySync: async () => {} } as never });
await app.listen({ port: config.port, host: '0.0.0.0' });
