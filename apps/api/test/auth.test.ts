import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditKind } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { CSRF, sessionCookie, setup, type TestCtx } from './helpers.ts';

let t: TestCtx;
const OWNER = { email: 'owner@example.test', name: 'Test Owner', role: 'owner' as const, password: 'correct-horse-battery' };
const STAFF = { email: 'staff@example.test', name: 'Test Staff', role: 'staff' as const, password: 'staff-password-123' };

beforeAll(async () => {
  t = await setup();
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
});
afterAll(async () => t?.close());

async function login(email: string, password: string) {
  return t.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { email, password } });
}
async function lastAudit(action: string) {
  const { rows } = await t.db.query('SELECT * FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1', [action]);
  return rows[0];
}
const cookieHeader = (token: string) => ({ cookie: `${t.config.cookie.name}=${token}` });

describe('health', () => {
  it('reports ok', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });
});

describe('sign in', () => {
  it('signs in, sets a hardened cookie, and audits it', async () => {
    const res = await login(OWNER.email, OWNER.password);
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email: OWNER.email, role: 'owner', permissions: ['audit.read', 'appointments.read', 'appointments.create', 'appointments.edit', 'appointments.delete', 'clients.read', 'clients.edit', 'clients.create', 'services.read', 'services.edit', 'staff.read', 'staff.edit', 'locations.read', 'locations.edit', 'time_off.request', 'time_off.approve', 'clockify.sync', 'schedule.plan', 'schedule.publish', 'billing.status', 'billing.read', 'billing.edit', 'invoices.read', 'invoices.prepare', 'invoices.send', 'users.manage', 'settings.access', 'data.export', 'ai_chat.use', 'procedures.read', 'knowledge.read', 'chat.use', 'chat.create_groups', 'chat.read_all'] });
    expect(res.headers['cache-control']).toBe('no-store');
    const cookie = res.cookies.find((c) => c.name === t.config.cookie.name)!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Strict');
    expect(cookie.maxAge).toBeUndefined();
    expect((await lastAudit('auth.login.succeeded')).actor_email).toBe(OWNER.email);
  });

  it('accepts the email in any case', async () => {
    expect((await login(OWNER.email.toUpperCase(), OWNER.password)).statusCode).toBe(200);
  });

  it('rejects an unknown account with the same message, without logging the typed email', async () => {
    const res = await login('nobody@example.test', 'whatever-password');
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('invalid_credentials');
    const ev = await lastAudit('auth.login.failed');
    expect(ev.actor_email).toBeNull();
    expect(ev.metadata).toEqual({ reason: 'unknown_account' });
  });

  it('locks the account after repeated failures, even for the right password', async () => {
    for (let i = 0; i < 2; i++) expect((await login(STAFF.email, 'wrong-password')).statusCode).toBe(401);
    expect((await login(STAFF.email, 'wrong-password')).statusCode).toBe(429);
    const res = await login(STAFF.email, STAFF.password);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('account_locked');
    expect((await lastAudit('auth.login.locked')).outcome).toBe('denied');
    await t.db.query('UPDATE users SET locked_until = NULL WHERE email = $1', [STAFF.email]);
    expect((await login(STAFF.email, STAFF.password)).statusCode).toBe(200);
  });

  it('blocks state-changing requests without the CSRF header', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: OWNER.email, password: OWNER.password } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('csrf_failed');
  });

  it('reports validation errors without echoing values', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', headers: CSRF, payload: { email: 'not-an-email', password: 'secret-value' } });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain('not-an-email');
    expect(res.body).not.toContain('secret-value');
  });
});

describe('sessions', () => {
  it('returns the session, then ends it on logout', async () => {
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    const ok = await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: cookieHeader(token) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().idleTimeoutSeconds).toBe(15 * 60);

    const out = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...CSRF, ...cookieHeader(token) } });
    expect(out.statusCode).toBe(204);
    const after = await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: cookieHeader(token) });
    expect(after.statusCode).toBe(401);
  });

  it('stores only a hash of the session token', async () => {
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    const { rowCount } = await t.db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [token]);
    expect(rowCount).toBe(0);
  });

  it('logs the user off after inactivity and audits it', async () => {
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    await t.db.query(`UPDATE sessions SET last_seen_at = now() - interval '1 hour' WHERE revoked_at IS NULL`);
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: cookieHeader(token) });
    expect(res.statusCode).toBe(401);
    expect((await lastAudit('auth.session.expired')).actor_email).toBe(OWNER.email);
  });

  it('follows the clinic’s inactivity setting at once, and off means no time limit', async () => {
    const setIdle = (minutes: number) => t.db.query('UPDATE clinic_settings SET idle_sign_out_minutes = $1 WHERE id', [minutes]);
    const awayFor = (minutes: number) => t.db.query(`UPDATE sessions SET last_seen_at = now() - make_interval(mins => $1) WHERE revoked_at IS NULL`, [minutes]);
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    const session = () => t.app.inject({ method: 'GET', url: '/api/auth/session', headers: cookieHeader(token) });
    try {
      // Off: a long absence doesn't end it.
      await setIdle(0);
      await awayFor(6 * 60);
      expect((await session()).json().idleTimeoutSeconds).toBeNull();
      // Longer: inside the new limit.
      await setIdle(60);
      await awayFor(45);
      expect((await session()).json().idleTimeoutSeconds).toBe(3600);
      // Back on and shorter: applies to sign-ins already open.
      await awayFor(45);
      await setIdle(30);
      expect((await session()).statusCode).toBe(401);
      // Past the longest sign-in: goes on while off, and ends once there's a limit again.
      const other = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
      const otherStatus = async () => (await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: cookieHeader(other) })).statusCode;
      await t.db.query(`UPDATE sessions SET expires_at = now() - interval '3 days' WHERE revoked_at IS NULL`);
      await setIdle(0);
      expect(await otherStatus()).toBe(200);
      await setIdle(720);
      expect(await otherStatus()).toBe(401);
    } finally {
      await setIdle(15);
    }
  });

  it('ignores a forged token', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/session', headers: cookieHeader('forged') });
    expect(res.statusCode).toBe(401);
  });
});

describe('audit log', () => {
  it('lets an owner read it, and records that read', async () => {
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    const res = await t.app.inject({ method: 'GET', url: '/api/audit-events?limit=2', headers: cookieHeader(token) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.events).toHaveLength(2);
    expect(body.nextCursor).toBe(body.events[1].id);
    const next = await t.app.inject({ method: 'GET', url: `/api/audit-events?limit=2&before=${body.nextCursor}`, headers: cookieHeader(token) });
    expect(BigInt(next.json().events[0].id)).toBeLessThan(BigInt(body.nextCursor));
    expect((await lastAudit('audit.viewed')).actor_email).toBe(OWNER.email);
  });

  it('searches it by column, keeping pages steady as it grows, without recording the values', async () => {
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    const search = (payload: Record<string, unknown>) =>
      t.app.inject({ method: 'POST', url: '/api/audit-events/query', headers: { ...CSRF, ...cookieHeader(token) }, payload });
    const filter = { match: 'all', items: [{ field: 'user', op: 'contains', values: [OWNER.email] }] };
    const first = (await search({ filter, limit: 2 })).json();
    expect(first.events.every((e: { actorEmail: string }) => e.actorEmail === OWNER.email)).toBe(true);
    const second = (await search({ filter, limit: 2, page: 2, upTo: first.upTo })).json();
    const ids = [...first.events, ...second.events].map((e: { id: string }) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const key of ['when', 'user', 'event', 'result', 'record', 'ipAddress']) {
      expect((await search({ sort: { key, dir: 'asc' } })).statusCode).toBe(200);
    }
    const oldest = (await search({ sort: { key: 'when', dir: 'asc' }, limit: 1 })).json().events[0];
    expect(BigInt(oldest.id)).toBeLessThan(BigInt(ids.at(-1)!));
    const viewed = await lastAudit('audit.viewed');
    expect(JSON.stringify(viewed.metadata)).not.toContain(OWNER.email);
  });

  it('narrows to changes, views or sign-ins, together with other filters', async () => {
    const token = sessionCookie(await login(OWNER.email, OWNER.password), t.config.cookie.name)!;
    const search = (kind: string, op = 'is') =>
      t.app.inject({
        method: 'POST',
        url: '/api/audit-events/query',
        headers: { ...CSRF, ...cookieHeader(token) },
        payload: { filter: { match: 'all', items: [{ field: 'kind', op, values: [kind] }, { field: 'user', op: 'contains', values: [OWNER.email] }] } },
      });
    const actions = async (kind: string) => (await search(kind)).json().events.map((e: { action: string }) => e.action) as string[];
    const access = await actions('access');
    expect(access).toContain('auth.login.succeeded');
    expect(access).not.toContain('audit.viewed');
    const views = await actions('views');
    expect(views).toContain('audit.viewed');
    expect(views).not.toContain('auth.login.succeeded');
    expect(await actions('changes')).not.toContain('audit.viewed');
    expect((await search('nonsense')).statusCode).toBe(400);
    expect((await search('views', 'contains')).statusCode).toBe(400);
    expect((['appointment.updated', 'chat.message_sent', 'clients.exported', 'chats.listed', 'roles.exported', 'role.permissions_changed', 'access.denied'] as const).map(auditKind)).toEqual(['changes', 'changes', 'views', 'views', 'views', 'access', 'access']);
  });

  it('denies staff, and audits the denial', async () => {
    const token = sessionCookie(await login(STAFF.email, STAFF.password), t.config.cookie.name)!;
    const res = await t.app.inject({ method: 'GET', url: '/api/audit-events', headers: cookieHeader(token) });
    expect(res.statusCode).toBe(403);
    const ev = await lastAudit('access.denied');
    expect(ev.actor_email).toBe(STAFF.email);
    expect(ev.metadata.permission).toBe('audit.read');
  });

  it('requires sign-in', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/audit-events' })).statusCode).toBe(401);
  });

  it('cannot be edited, deleted or truncated', async () => {
    await expect(t.db.query(`UPDATE audit_log SET action = 'x'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    await expect(t.db.query('TRUNCATE audit_log')).rejects.toThrow(/append-only/);
  });
});
