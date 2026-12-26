import pg from 'pg';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { loadConfig, type Config } from '../src/config.ts';
import { createPool, type Db } from '../src/db/pool.ts';
import { migrate } from '../src/db/migrate.ts';
import { buildApp } from '../src/app.ts';
import type { Jobs } from '../src/jobs/index.ts';
import type { ClockifyClient } from '../src/clockify/client.ts';
import type { SquareClient } from '../src/square/client.ts';
import type { Ai } from '../src/lib/ai.ts';

/** Admin connection used only to (re)create the throwaway test database. */
const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://vitalhis:vitalhis_dev_only@localhost:15432/vitalhis';
/** Override (TEST_DB_NAME) to run several test runs side by side without sharing a database. */
const TEST_DB = process.env.TEST_DB_NAME ?? 'vitalhis_test';

export interface TestCtx {
  app: FastifyInstance;
  db: Db;
  config: Config;
  close: () => Promise<void>;
}

export async function setup(
  env: Record<string, string> = {},
  jobs: (Pick<Jobs, 'requestClockifySync'> & Partial<Pick<Jobs, 'applySchedules' | 'requestRun'>>) | null = null,
  clockify: ClockifyClient | null = null,
  ai: Ai | null = null,
  square: ((db: Db) => SquareClient) | null = null,
): Promise<TestCtx> {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DB}`);
  await admin.end();

  const url = new URL(ADMIN_URL);
  url.pathname = `/${TEST_DB}`;
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: url.toString(),
    LOGIN_MAX_FAILURES: '3',
    LOGIN_RATE_LIMIT_PER_MINUTE: '1000',
    ...env,
  });
  const db = createPool(config);
  await migrate(db);
  const app = await buildApp({ config, db, jobs, clockify, ai, square: square?.(db) ?? null });
  return {
    app,
    db,
    config,
    close: async () => {
      await app.close();
      await db.end();
    },
  };
}

export function sessionCookie(res: LightMyRequestResponse, name: string): string | undefined {
  return res.cookies.find((c) => c.name === name && c.value)?.value;
}

export const CSRF = { 'x-vitalhis-csrf': '1' };

export async function signIn(t: TestCtx, email: string, password: string): Promise<Record<string, string>> {
  const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.statusCode}`);
  return { ...CSRF, cookie: `${t.config.cookie.name}=${sessionCookie(res, t.config.cookie.name)}` };
}
