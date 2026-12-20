import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_GRANTS, NEVER_GRANTED } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** The whole Settings area needs "Settings access": Owner and Admin only, never Admin (no billing). */

const pw = 'password-1234';
const people = {
  owner: { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: pw },
  admin: { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw },
  office: { email: 'office@example.test', name: 'Office', role: 'admin_no_billing' as const, password: pw },
};

let t: TestCtx;
const headers: Record<string, Record<string, string>> = {};

beforeAll(async () => {
  t = await setup();
  for (const [k, p] of Object.entries(people)) {
    await createUser(t.db, p, { userId: null, via: 'cli' });
    headers[k] = await signIn(t, p.email, p.password);
  }
});
afterAll(async () => t.close());

const ROUTES: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; url: string; payload?: unknown }[] = [
  { method: 'PUT', url: '/api/settings', payload: {} },
  { method: 'GET', url: '/api/users' },
  { method: 'POST', url: '/api/users', payload: {} },
  { method: 'PUT', url: '/api/roles', payload: {} },
  { method: 'POST', url: '/api/roles/export', payload: {} },
  { method: 'GET', url: '/api/audit-events' },
  { method: 'POST', url: '/api/audit-events/query', payload: {} },
  { method: 'POST', url: '/api/audit-events/export', payload: {} },
  { method: 'GET', url: '/api/notification-settings' },
  { method: 'PUT', url: '/api/notification-settings', payload: {} },
  { method: 'POST', url: '/api/holidays', payload: {} },
  { method: 'PUT', url: '/api/holidays/00000000-0000-0000-0000-000000000000', payload: {} },
  { method: 'DELETE', url: '/api/holidays/00000000-0000-0000-0000-000000000000' },
  { method: 'GET', url: '/api/holidays/00000000-0000-0000-0000-000000000000/sessions' },
];

const call = (who: string, r: (typeof ROUTES)[number]) =>
  t.app.inject({ method: r.method, url: r.url, headers: headers[who], payload: r.payload as object | undefined });

describe('Settings access', () => {
  it('is a default of Owner and Admin only, never of Admin (no billing)', () => {
    expect(DEFAULT_GRANTS.owner).toContain('settings.access');
    expect(DEFAULT_GRANTS.admin).toContain('settings.access');
    expect(DEFAULT_GRANTS.admin_no_billing).not.toContain('settings.access');
    expect(DEFAULT_GRANTS.scheduler).not.toContain('settings.access');
    expect(NEVER_GRANTED.admin_no_billing).toContain('settings.access');
  });

  it('the session carries it for Owner and Admin, not for Admin (no billing)', async () => {
    const perms = async (who: string) =>
      (await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: headers[who] })).json().user.permissions as string[];
    expect(await perms('owner')).toContain('settings.access');
    expect(await perms('admin')).toContain('settings.access');
    const office = await perms('office');
    expect(office).not.toContain('settings.access');
    expect(office).toContain('users.manage');
  });

  for (const r of ROUTES) {
    it(`${r.method} ${r.url.replace(/[0-9a-f-]{36}/, ':id')}: Admin (no billing) is refused, Owner and Admin are not`, async () => {
      expect((await call('office', r)).statusCode).toBe(403);
      expect((await call('admin', r)).statusCode).not.toBe(403);
      expect((await call('owner', r)).statusCode).not.toBe(403);
    });
  }

  it('still lets everyone signed in read the settings, and Admin (no billing) read roles for invites', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/settings', headers: headers.office })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/roles', headers: headers.office })).statusCode).toBe(200);
  });

  it('Roles & access refuses to give it to Admin (no billing)', async () => {
    const roles = (await t.app.inject({ method: 'GET', url: '/api/roles', headers: headers.owner })).json().roles as {
      role: string;
      permissions: string[];
    }[];
    const cur = roles.find((r) => r.role === 'admin_no_billing')!.permissions;
    const res = await t.app.inject({
      method: 'PUT',
      url: '/api/roles',
      headers: headers.owner,
      payload: { grants: { admin_no_billing: [...cur, 'settings.access'] } },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error?.code ?? res.json().code).toBe('never_granted');
  });

  it('an Admin cannot take it away from their own role', async () => {
    const roles = (await t.app.inject({ method: 'GET', url: '/api/roles', headers: headers.admin })).json().roles as {
      role: string;
      permissions: string[];
    }[];
    const cur = roles.find((r) => r.role === 'admin')!.permissions;
    const res = await t.app.inject({
      method: 'PUT',
      url: '/api/roles',
      headers: headers.admin,
      payload: { grants: { admin: cur.filter((p) => p !== 'settings.access') } },
    });
    expect(res.statusCode).toBe(403);
  });
});
