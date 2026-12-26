import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_KEY_PERMISSIONS, DEFAULT_GRANTS } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { createApiKey, listApiKeys, revokeApiKey } from '../src/auth/api-keys.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const pw = 'password-1234';
const SERVICE = { email: 'assistant@example.test', name: 'Claude assistant', role: 'scheduler' as const, password: pw };
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: pw };

let t: TestCtx;
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const get = (url: string, headers: Record<string, string>) => t.app.inject({ method: 'GET', url, headers });
const auditCount = async (action: string) =>
  Number((await t.db.query<{ n: string }>('SELECT count(*) AS n FROM audit_log WHERE action = $1', [action])).rows[0]!.n);

beforeAll(async () => {
  t = await setup();
  for (const u of [SERVICE, OWNER]) await createUser(t.db, u, { userId: null, via: 'cli' });
});
afterAll(async () => {
  await t?.close();
});

describe('API keys', () => {
  it('acts as its account, stores only a hash, and audits the creation', async () => {
    const k = await createApiKey(t.db, { email: SERVICE.email, name: 'Claude assistant' });
    expect(k.key).toMatch(/^vhk_[A-Za-z0-9_-]{43}$/);
    const { rows } = await t.db.query<{ key_hash: string; key_prefix: string }>('SELECT key_hash, key_prefix FROM api_keys WHERE id = $1', [k.id]);
    expect(rows[0]!.key_hash).not.toContain(k.key.slice(4));
    expect(k.key.startsWith(rows[0]!.key_prefix)).toBe(true);
    expect(await auditCount('api_key.created')).toBe(1);

    const res = await get('/api/auth/session', bearer(k.key));
    expect(res.statusCode).toBe(200);
    expect(res.json().user.email).toBe(SERVICE.email);
    expect((await get('/api/standing-sessions/options', bearer(k.key))).statusCode).toBe(200);
    expect((await listApiKeys(t.db))[0]!.lastUsedAt).not.toBeNull();
  });

  it('never goes beyond the key’s permissions, even on an owner account', async () => {
    const k = await createApiKey(t.db, { email: OWNER.email, name: 'Narrow', permissions: ['staff.read'] });
    const perms = (await get('/api/auth/session', bearer(k.key))).json().user.permissions;
    expect(perms).toEqual(['staff.read']);
    expect((await get('/api/staff', bearer(k.key))).statusCode).toBe(200);
    expect((await get('/api/audit-events', bearer(k.key))).statusCode).toBe(403);
    expect((await get('/api/standing-sessions/options', bearer(k.key))).statusCode).toBe(403);
  });

  it('only allows scheduling permissions on a key', async () => {
    await expect(createApiKey(t.db, { email: OWNER.email, name: 'Too wide', permissions: ['users.manage' as never] })).rejects.toThrow();
    expect(API_KEY_PERMISSIONS).not.toContain('settings.access');
  });

  it('refuses revoked, expired, unknown and turned-off keys, and audits real-looking ones', async () => {
    const before = await auditCount('auth.api_key.rejected');

    const revoked = await createApiKey(t.db, { email: SERVICE.email, name: 'To revoke' });
    expect(await revokeApiKey(t.db, revoked.id)).toBe(true);
    expect(await revokeApiKey(t.db, revoked.id)).toBe(false);
    expect(await auditCount('api_key.revoked')).toBe(1);
    expect((await get('/api/auth/session', bearer(revoked.key))).statusCode).toBe(401);

    const expired = await createApiKey(t.db, { email: SERVICE.email, name: 'Old' });
    await t.db.query(`UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = $1`, [expired.id]);
    expect((await get('/api/auth/session', bearer(expired.key))).statusCode).toBe(401);

    expect((await get('/api/auth/session', bearer('not-a-key'))).statusCode).toBe(401);
    expect(await auditCount('auth.api_key.rejected')).toBe(before + 2);

    const live = await createApiKey(t.db, { email: SERVICE.email, name: 'Account off' });
    await t.db.query('UPDATE users SET is_active = false WHERE email = $1', [SERVICE.email]);
    expect((await get('/api/auth/session', bearer(live.key))).statusCode).toBe(401);
    await t.db.query('UPDATE users SET is_active = true WHERE email = $1', [SERVICE.email]);
  });

  it('can’t change the name of the account it acts for', async () => {
    const k = await createApiKey(t.db, { email: SERVICE.email, name: 'Rename' });
    const res = await t.app.inject({ method: 'PUT', url: '/api/auth/name', headers: { ...bearer(k.key), ...CSRF }, payload: { name: 'Someone Else' } });
    expect(res.statusCode).toBe(403);
    expect((await get('/api/auth/session', bearer(k.key))).json().user.name).toBe(SERVICE.name);
  });

  it('still needs the CSRF header for changes, and leaves cookie sign-in and Basic headers alone', async () => {
    const k = await createApiKey(t.db, { email: SERVICE.email, name: 'CSRF' });
    expect((await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: bearer(k.key) })).statusCode).toBe(403);
    // Logging out with a key ends nothing: the key keeps working.
    expect((await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...bearer(k.key), ...CSRF } })).statusCode).toBe(204);
    expect((await get('/api/auth/session', bearer(k.key))).statusCode).toBe(200);

    const cookie = await signIn(t, OWNER.email, OWNER.password);
    expect((await get('/api/auth/session', { ...cookie, authorization: 'Basic dXNlcjpwYXNz' })).json().user.email).toBe(OWNER.email);
  });
});

describe('the Assistant role', () => {
  it('starts without delete, publishing or anything that changes Settings, even with a full key', async () => {
    const email = 'duet@example.test';
    await createUser(t.db, { email, name: 'Duet', role: 'assistant', password: pw }, { userId: null, via: 'cli' });
    const k = await createApiKey(t.db, { email, name: 'Duet' });
    const perms: string[] = (await get('/api/auth/session', bearer(k.key))).json().user.permissions;
    expect([...perms].sort()).toEqual([...DEFAULT_GRANTS.assistant].sort());
    expect(perms).not.toContain('appointments.delete');
    for (const p of ['schedule.publish', 'settings.access', 'users.manage', 'billing.edit', 'time_off.approve', 'data.export']) expect(perms).not.toContain(p);
  });
});
