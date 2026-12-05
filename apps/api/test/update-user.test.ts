import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { changeCredentials } from '../src/users/update.ts';
import { CSRF, setup, type TestCtx } from './helpers.ts';

let t: TestCtx;
const OLD = { email: 'owner@example.test', name: 'Test Owner', role: 'owner' as const, password: 'correct-horse-battery' };
const NEW = { email: 'jane@clinic.test', password: 'a-brand-new-password' };

beforeAll(async () => {
  t = await setup();
  await createUser(t.db, OLD, { userId: null, via: 'cli' });
});
afterAll(async () => t?.close());

const login = (email: string, password: string) =>
  t.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { email, password } });

describe('changeCredentials', () => {
  it('returns false for an unknown account', async () => {
    expect(await changeCredentials(t.db, { from: 'nobody@example.test', ...NEW }, { userId: null, via: 'cli' })).toBe(false);
  });

  it('swaps the email and password, revokes sessions and audits without values', async () => {
    const before = await login(OLD.email, OLD.password);
    expect(before.statusCode).toBe(200);
    const cookie = before.cookies[0]!;

    expect(await changeCredentials(t.db, { from: OLD.email, ...NEW }, { userId: null, via: 'cli' })).toBe(true);

    expect((await login(OLD.email, OLD.password)).statusCode).toBe(401);
    expect((await login(NEW.email, OLD.password)).statusCode).toBe(401);
    expect((await login(NEW.email, NEW.password)).statusCode).toBe(200);

    const session = await t.app.inject({ method: 'GET', url: '/api/auth/session', cookies: { [cookie.name]: cookie.value } });
    expect(session.statusCode).toBe(401);

    const { rows } = await t.db.query('SELECT * FROM audit_log WHERE action = $1', ['user.credentials_changed']);
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({ emailChanged: true, via: 'cli' });
    expect(JSON.stringify(rows[0])).not.toContain(NEW.password);
    expect(JSON.stringify(rows[0].metadata)).not.toContain('@');
  });
});
