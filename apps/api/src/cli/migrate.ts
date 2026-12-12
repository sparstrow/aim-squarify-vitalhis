import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { migrate } from '../db/migrate.ts';

const db = createPool(loadConfig());
try {
  const n = await migrate(db, undefined, (m) => console.log(m));
  console.log(n ? `Done: ${n} migration(s) applied.` : 'Database is up to date.');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
