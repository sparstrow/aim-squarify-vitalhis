/** Local development only: create the DEV_OWNER_* account from .env if it's missing. */
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { createUser } from '../users/create.ts';

const config = loadConfig();
if (config.env === 'production') {
  console.error('Refusing to seed a production database.');
  process.exit(1);
}
const email = process.env.DEV_OWNER_EMAIL;
const password = process.env.DEV_OWNER_PASSWORD;
if (!email || !password) {
  console.error('Set DEV_OWNER_EMAIL and DEV_OWNER_PASSWORD in apps/api/.env first.');
  process.exit(1);
}

const db = createPool(config);
try {
  const { rowCount } = await db.query('SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NULL', [email.toLowerCase()]);
  if (rowCount) {
    console.log(`Dev owner ${email} already exists.`);
  } else {
    await createUser(db, { email, name: 'Dev Owner', role: 'owner', password }, { userId: null, via: 'cli' });
    console.log(`Created dev owner ${email}.`);
  }
} finally {
  await db.end();
}
