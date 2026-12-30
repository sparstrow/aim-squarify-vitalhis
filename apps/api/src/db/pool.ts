import pg from 'pg';
import type { Config } from '../config.ts';
import { markActor } from '../lib/change-actor.ts';

// Return BIGINT (int8) as string so audit ids never lose precision.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => v);

export type Db = pg.Pool;
export type DbClient = pg.Pool | pg.PoolClient;

export function createPool(config: Config): Db {
  const pool = new pg.Pool({
    connectionString: config.database.url,
    ssl: config.database.ssl,
    max: 10,
    idleTimeoutMillis: 30_000,
    // Stop runaway queries instead of holding a connection forever.
    statement_timeout: 15_000,
    application_name: 'vitalhis-api',
  });
  // An idle client erroring (e.g. the DB restarted) must not crash the process.
  pool.on('error', () => {});
  return pool;
}

export async function withTransaction<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await markActor(client);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
