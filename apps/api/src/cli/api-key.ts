/**
 * Make, list and revoke API keys (docs/api-keys). Run on the server, so only someone with access to
 * it (the owner) can do this. Every create and revoke is in the audit log.
 *
 *   pnpm apikey create --email assistant@clinic.ca --name "Claude assistant" [--create-account] [--days 90] [--permissions appointments.read,appointments.edit]
 *   pnpm apikey list
 *   pnpm apikey revoke --id <key id>
 *
 * In production (Coolify terminal): `node dist/cli/api-key.js create …`.
 *
 * --create-account makes the account first (Assistant role) with a long random password that is
 * never shown, so nobody can sign in to it with a password; it's only used through its key.
 * The key is printed once. It's never stored, so copy it straight into the program's secret store.
 */
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { API_KEY_PERMISSIONS } from '@vitalhis/shared';
import { loadConfig } from '../config.ts';
import { createPool } from '../db/pool.ts';
import { ApiKeyError, createApiKey, listApiKeys, newApiKeySchema, revokeApiKey } from '../auth/api-keys.ts';
import { createUser } from '../users/create.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    days: { type: 'string' },
    permissions: { type: 'string' },
    'create-account': { type: 'boolean', default: false },
    id: { type: 'string' },
  },
});
const command = positionals[0];

const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

if (!command || !['create', 'list', 'revoke'].includes(command)) {
  fail(`Usage: apikey create --email … --name … [--create-account] [--days 90] [--permissions a,b]\n       apikey list\n       apikey revoke --id …\nPermissions a key can have: ${API_KEY_PERMISSIONS.join(', ')}`);
}

const db = createPool(loadConfig());
try {
  if (command === 'create') {
    const parsed = newApiKeySchema.safeParse({
      email: values.email,
      name: values.name,
      permissions: values.permissions?.split(',').map((p) => p.trim()).filter(Boolean),
      expiresInDays: values.days === undefined ? undefined : Number(values.days),
    });
    if (!parsed.success) fail(`Invalid input: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    const input = parsed.data!;
    if (values['create-account']) {
      await createUser(db, { email: input.email, name: input.name, role: 'assistant', password: randomBytes(48).toString('base64url') }, { userId: null, via: 'cli' });
      console.log(`Created the account ${input.email} (Assistant role, no usable password).`);
    }
    const k = await createApiKey(db, input);
    console.log(`Key ${k.id} for ${input.email}, until ${k.expiresAt.toISOString().slice(0, 10)}.`);
    console.log(`Can: ${k.permissions.join(', ')}`);
    console.log('\nThe key (shown only now, copy it into the program\'s secret store):\n');
    console.log(k.key);
  } else if (command === 'list') {
    const rows = await listApiKeys(db);
    if (!rows.length) console.log('No API keys.');
    for (const r of rows) {
      const state = r.revokedAt ? 'revoked' : r.expiresAt && r.expiresAt <= new Date() ? 'expired' : 'active';
      const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '-');
      console.log(`${r.id}  ${state.padEnd(7)}  ${r.keyPrefix}…  ${r.name} (${r.email})  made ${day(r.createdAt)}  expires ${day(r.expiresAt)}  last used ${day(r.lastUsedAt)}`);
    }
  } else {
    if (!values.id) fail('Give the key id: apikey revoke --id …');
    console.log((await revokeApiKey(db, values.id!)) ? 'Revoked. It stops working on its next request.' : 'No active key with that id.');
  }
} catch (err) {
  const msg =
    err instanceof ApiKeyError ? err.message : (err as { code?: string }).code === '23505' ? 'An account with that email already exists. Leave out --create-account.' : (err as Error).message;
  console.error(msg);
  process.exitCode = 1;
} finally {
  await db.end();
}
