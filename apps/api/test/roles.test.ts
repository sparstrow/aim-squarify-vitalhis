import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_GRANTS } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: pw };
const ADMIN = { email: 'admin@example.test', name: 'Admin One', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: pw };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: pw };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const req = (method: 'GET' | 'POST' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const roleOf = (body: { roles: { role: string; permissions: string[] }[] }, role: string) => body.roles.find((r) => r.role === role)!;

beforeAll(async () => {
  t = await setup();
  for (const u of [OWNER, ADMIN, SCHEDULER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  for (const u of [OWNER, ADMIN, SCHEDULER, THERAPIST]) h[u.role] = await signIn(t, u.email, u.password);
});
afterAll(async () => {
  await t?.close();
});

describe('roles & access', () => {
  it('lists every role with its stored permissions, defaults and account counts', async () => {
    const res = await req('GET', '/api/roles', h.admin!);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.roles.map((r: { role: string }) => r.role)).toEqual(['owner', 'admin', 'admin_no_billing', 'accountant', 'scheduler', 'staff', 'assistant']);
    for (const r of body.roles) expect(r.permissions).toEqual(DEFAULT_GRANTS[r.role as keyof typeof DEFAULT_GRANTS]);
    expect(roleOf(body, 'owner')).toMatchObject({ locked: true, accounts: 1 });
    expect(roleOf(body, 'scheduler')).toMatchObject({ locked: false, accounts: 1, label: 'Scheduler' });
  });

  it('is for owners and admins only', async () => {
    for (const r of ['scheduler', 'staff']) {
      expect((await req('GET', '/api/roles', h[r]!)).statusCode).toBe(403);
      expect((await req('PUT', '/api/roles', h[r]!, { grants: { staff: [] } })).statusCode).toBe(403);
    }
  });

  it('applies a change on the next request, adds required permissions, and audits it', async () => {
    expect((await req('GET', '/api/audit-events', h.scheduler!)).statusCode).toBe(403);
    expect((await req('GET', '/api/auth/session', h.scheduler!)).json().user.permissions).not.toContain('billing.read');

    // billing.edit needs billing.read; it is added.
    const res = await req('PUT', '/api/roles', h.admin!, { grants: { scheduler: [...DEFAULT_GRANTS.scheduler, 'audit.read', 'settings.access', 'billing.edit'] } });
    expect(res.statusCode).toBe(200);
    expect(roleOf(res.json(), 'scheduler').permissions).toEqual(expect.arrayContaining(['audit.read', 'settings.access', 'billing.read', 'billing.edit']));

    // The scheduler's existing session picks it up at once.
    expect((await req('GET', '/api/audit-events', h.scheduler!)).statusCode).toBe(200);
    expect((await req('GET', '/api/auth/session', h.scheduler!)).json().user.permissions).toEqual(expect.arrayContaining(['billing.read', 'billing.edit']));

    const { rows } = await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'role.permissions_changed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0]).toMatchObject({ entity_type: 'role', entity_id: 'scheduler' });
    expect(rows[0].metadata).toEqual({ role: 'scheduler', added: ['audit.read', 'billing.read', 'billing.edit', 'settings.access'], removed: [] });

    // Taking it away again.
    const back = await req('PUT', '/api/roles', h.owner!, { grants: { scheduler: [...DEFAULT_GRANTS.scheduler] } });
    expect(roleOf(back.json(), 'scheduler').permissions).toEqual(DEFAULT_GRANTS.scheduler);
    expect((await req('GET', '/api/audit-events', h.scheduler!)).statusCode).toBe(403);
  });

  it('can take everything away from a role', async () => {
    const res = await req('PUT', '/api/roles', h.owner!, { grants: { staff: [] } });
    expect(roleOf(res.json(), 'staff').permissions).toEqual([]);
    expect((await req('POST', '/api/calendar/query', h.staff!, { from: new Date().toISOString(), to: new Date(Date.now() + 86_400_000).toISOString() })).statusCode).toBe(403);
    await req('PUT', '/api/roles', h.owner!, { grants: { staff: ['appointments.read_own'] } });
  });

  it('never changes the Owner role, and nobody locks their own role out', async () => {
    const owner = await req('PUT', '/api/roles', h.admin!, { grants: { owner: ['audit.read'] } });
    expect(owner.statusCode).toBe(403);
    expect(owner.json().error.code).toBe('role_locked');
    expect((await req('PUT', '/api/roles', h.owner!, { grants: { owner: [] } })).json().error.code).toBe('role_locked');

    const self = await req('PUT', '/api/roles', h.admin!, { grants: { admin: ['audit.read', 'staff.read'] } });
    expect(self.statusCode).toBe(403);
    expect(self.json().error.code).toBe('self_lockout');
    // Nothing was changed by the refused requests.
    expect(roleOf((await req('GET', '/api/roles', h.owner!)).json(), 'admin').permissions).toEqual(DEFAULT_GRANTS.admin);

    // An owner may change the admin role, which then can't manage access.
    const res = await req('PUT', '/api/roles', h.owner!, { grants: { admin: ['staff.read', 'audit.read'] } });
    expect(roleOf(res.json(), 'admin').permissions).toEqual(['audit.read', 'staff.read']);
    expect((await req('GET', '/api/roles', h.admin!)).statusCode).toBe(403);
    await req('PUT', '/api/roles', h.owner!, { grants: { admin: [...DEFAULT_GRANTS.admin] } });

    const { rows } = await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'access.denied' AND metadata->>'reason' IN ('role_locked', 'self_lockout')`);
    expect(rows[0].n).toBe(3);
  });

  it('rejects unknown roles and permissions', async () => {
    expect((await req('PUT', '/api/roles', h.owner!, { grants: { scheduler: ['nope.read'] } })).statusCode).toBe(400);
    expect((await req('PUT', '/api/roles', h.owner!, { grants: { boss: [] } })).statusCode).toBe(400);
    expect((await req('PUT', '/api/roles', h.owner!, { grants: {} })).statusCode).toBe(400);
  });

  it('gives scheduling to Owner, Admin and Scheduler only; publishing brings planning with it', async () => {
    const body = (await req('GET', '/api/roles', h.admin!)).json();
    for (const r of ['owner', 'admin', 'scheduler']) expect(roleOf(body, r).permissions).toEqual(expect.arrayContaining(['schedule.plan', 'schedule.publish']));
    for (const r of ['accountant', 'staff']) expect(roleOf(body, r).permissions).not.toContain('schedule.plan');
    expect((roleOf(body, 'scheduler') as unknown as { description: string }).description).toBe('Front desk and scheduling coordinator.');

    const res = await req('PUT', '/api/roles', h.owner!, { grants: { staff: ['appointments.read_own', 'schedule.publish'] } });
    expect(roleOf(res.json(), 'staff').permissions).toEqual(expect.arrayContaining(['schedule.plan', 'schedule.publish', 'appointments.create', 'clients.read', 'staff.read']));
    await req('PUT', '/api/roles', h.owner!, { grants: { staff: [...DEFAULT_GRANTS.staff] } });
  });
});
