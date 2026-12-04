import { loadConfig } from './config.ts';
import { createPool } from './db/pool.ts';
import { buildApp } from './app.ts';

const config = loadConfig();
const db = createPool(config);
const app = await buildApp({ config, db });

const shutdown = async () => {
  await app.close();
  await db.end();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.port, host: '0.0.0.0' });
