/**
 * Create a sign-in account. Used to bootstrap the first owner before the app
 * has a user-management screen.
 *
 *   pnpm user:create --email jane@clinic.ca --name "Jane Doe" --role owner
 *
 * The password is read from VITALHIS_NEW_USER_PASSWORD, or prompted for
 * (hidden) - never passed as an argument, so it stays out of shell history.
 */
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { createUser, newUserSchema } from '../users/create.ts';

function promptHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

const { values } = parseArgs({
  options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'staff' } },
});

const password = process.env.VITALHIS_NEW_USER_PASSWORD || (await promptHidden('Password (12+ characters): '));
const parsed = newUserSchema.safeParse({ ...values, password });
if (!parsed.success) {
  console.error('Invalid input:', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  process.exit(1);
}

const db = createPool(loadConfig());
try {
  const id = await createUser(db, parsed.data, { userId: null, via: 'cli' });
  console.log(`Created ${parsed.data.role} ${parsed.data.email} (${id}).`);
} catch (err) {
  const msg = (err as { code?: string }).code === '23505' ? 'An account with that email already exists.' : (err as Error).message;
  console.error(msg);
  process.exitCode = 1;
} finally {
  await db.end();
}
