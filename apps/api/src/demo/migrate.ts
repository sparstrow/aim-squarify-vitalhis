/**
 * Applies new migrations to the demo database without rebuilding it (a rebuild signs everyone out).
 * `pnpm --filter @vitalhis/api demo:migrate`
 */
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { migrate } from '../db/migrate.ts';
import { demoEnv } from './env.ts';

const db = createPool(loadConfig(demoEnv()));
await migrate(db);
await db.end();
