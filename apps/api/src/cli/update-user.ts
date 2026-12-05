/**
 * Change an account's sign-in email and password.
 *
 *   pnpm user:update --from owner@example.test --email jane@clinic.ca
 *
 * The new password is read from VITALHIS_NEW_USER_PASSWORD, or prompted for
 * (hidden, twice) - never passed as an argument, so it stays out of shell history.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { changeCredentials, credentialsSchema } from '../users/update.ts';
import { promptHidden } from './prompt.ts';

const { values } = parseArgs({ options: { from: { type: 'string' }, email: { type: 'string' } } });

let password = process.env.VITALHIS_NEW_USER_PASSWORD;
if (!password) {
  password = await promptHidden('New password (12+ characters): ');
  if (password !== (await promptHidden('Repeat new password: '))) {
    console.error('Passwords do not match.');
    process.exit(1);
  }
}
const parsed = credentialsSchema.safeParse({ ...values, password });
if (!parsed.success) {
  console.error('Invalid input:', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  process.exit(1);
}

const db = createPool(loadConfig());
try {
  const found = await changeCredentials(db, parsed.data, { userId: null, via: 'cli' });
  if (found) console.log(`Updated ${parsed.data.from} -> ${parsed.data.email}. Open sessions were signed out.`);
  else {
    console.error('No active account has that email.');
    process.exitCode = 1;
  }
} catch (err) {
  const msg = (err as { code?: string }).code === '23505' ? 'An account with the new email already exists.' : (err as Error).message;
  console.error(msg);
  process.exitCode = 1;
} finally {
  await db.end();
}
