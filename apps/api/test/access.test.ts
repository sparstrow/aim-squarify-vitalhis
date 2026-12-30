import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import type { Mailer, MailMessage } from '../src/mail/mailer.ts';
import { createUser } from '../src/users/create.ts';
import { buildApp } from '../src/app.ts';
import { CSRF, sessionCookie, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-access';
const DAY = 86_400_000;
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: pw };
const ADMIN = { email: 'admin@example.test', name: 'Admin One', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: pw };
const ACCOUNTANT = { email: 'acct@example.test', name: 'Acct One', role: 'accountant' as const, password: pw };

const task = (name: string, rateCents: number) => ({ name, active: true, rateCents, currency: 'CAD' });
const projects: ProjectForSync[] = [
  { id: 'p-template', name: 'Project Template - Brampton', archived: false, tasks: [task('ABA Direct', 18000)] },
  { id: 'p-alpha', name: 'Alpha Client (AC)', archived: false, tasks: [task('ABA Direct', 18000)] },
];
const entries = [
  {
    _id: 'e1',
    description: '',
    userId: 'u-ana',
    userName: 'Ana (BT)',
    projectId: 'p-alpha',
    projectName: 'Alpha Client (AC)',
    taskId: 't1',
    taskName: 'ABA Direct',
    billable: true,
    timeInterval: { start: new Date(Date.now() - DAY).toISOString(), end: new Date(Date.now() - DAY + 3600_000).toISOString(), duration: 3600 },
    rate: 18000,
    amount: 18000,
    tags: [],
  },
];

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [];
  }
  async detailedReport() {
    return entries;
  }
  async listProjectsForSync() {
    return projects;
  }
  getEntry = (): never => {
    throw new Error('not used');
  };
  updateEntry = async () => {};
  deleteEntry = async () => {};
  createEntry = async (): Promise<never> => {
    throw new Error("not used");
  };
  listProjects = async () => [];
  listTasks = async () => [];
  listTags = async () => [];
}

class FakeMailer implements Mailer {
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
  }
}

let t: TestCtx;
const mailer = new FakeMailer();
let app: TestCtx['app'];
const h: Record<string, Record<string, string>> = {};
let staffId: string;
let staff2Id: string;

const range = { from: new Date(Date.now() - 7 * DAY).toISOString(), to: new Date(Date.now() + DAY).toISOString() };
const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const tokenOf = (link: string) => new URL(link).hash.replace('#token=', '');

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, APP_URL: 'http://app.test' }, null, new FakeClockify());
  // The same database, with the fake mailer.
  app = await buildApp({ config: t.config, db: t.db, clockify: new FakeClockify(), mailer });
  for (const u of [OWNER, ADMIN, SCHEDULER, ACCOUNTANT]) await createUser(t.db, u, { userId: null, via: 'cli' });
  for (const u of [OWNER, ADMIN, SCHEDULER, ACCOUNTANT]) h[u.role] = await signIn(t, u.email, u.password);
  await runClockifySync({ db: t.db, config: t.config, client: new FakeClockify() }, { trigger: 'manual' });
  staffId = (await t.db.query(`SELECT id FROM staff WHERE clockify_user_id = 'u-ana'`)).rows[0].id;
  staff2Id = (
    await t.db.query(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-bob', 'Bob (BT)', now()) RETURNING id`, [WS])
  ).rows[0].id;
});
afterAll(async () => {
  await app?.close();
  await t?.close();
});

describe('dollar values by role', () => {
  it('scheduler gets sessions without amounts; accountant gets them', async () => {
    const q = { ...range, page: 1, pageSize: 100, sort: { key: 'amount', dir: 'desc' } };
    const sched = (await req('POST', '/api/appointments/query', h.scheduler!, q)).json();
    expect(sched.appointments).toHaveLength(1);
    expect(sched.appointments[0].amountCents).toBeNull();
    expect(sched.summary.billableAmountCents).toBe(0);
    expect(sched.summary.billableSeconds).toBe(sched.summary.totalSeconds);
    const acct = (await req('POST', '/api/appointments/query', h.accountant!, q)).json();
    expect(acct.appointments[0].amountCents).toBe(18000);
    expect(acct.summary.billableAmountCents).toBe(18000);

    const id = sched.appointments[0].id;
    expect((await req('GET', `/api/appointments/${id}`, h.scheduler!)).json().amountCents).toBeNull();
    expect((await req('GET', `/api/appointments/${id}`, h.accountant!)).json().amountCents).toBe(18000);
  });

  it('a session names its client’s and therapist’s profiles only to someone who may open them', async () => {
    const q = { ...range, page: 1, pageSize: 100 };
    const clientId = (await t.db.query(`SELECT id FROM clients WHERE clockify_project_id = 'p-alpha'`)).rows[0].id;
    const listed = (await req('POST', '/api/appointments/query', h.scheduler!, q)).json().appointments[0];
    expect(listed).toMatchObject({ clientId, staffId });
    expect((await req('GET', `/api/appointments/${listed.id}`, h.scheduler!)).json()).toMatchObject({ clientId, staffId });

    // Their own session, without See clients or See staff: names only.
    const ana = await createUser(t.db, { email: 'own.sessions@example.test', name: 'Own Sessions', role: 'staff', password: pw }, { userId: null, via: 'cli' });
    await t.db.query(`UPDATE staff SET user_id = $1 WHERE id = $2`, [ana, staffId]);
    const own = await signIn(t, 'own.sessions@example.test', pw);
    const mine = (await req('POST', '/api/appointments/query', own, q)).json().appointments[0];
    expect(mine).toMatchObject({ id: listed.id, clientName: 'Alpha Client (AC)' });
    const one = (await req('GET', `/api/appointments/${listed.id}`, own)).json();
    for (const s of [mine, one]) {
      expect(s).not.toHaveProperty('clientId');
      expect(s).not.toHaveProperty('staffId');
    }
    await t.db.query(`UPDATE staff SET user_id = NULL WHERE id = $1`, [staffId]);
  });

  it('scheduler gets clients without price groups or rates, and cannot filter or set them', async () => {
    const list = (await req('POST', '/api/clients/query', h.scheduler!, { tab: 'all' })).json();
    expect(list.clients[0]).toMatchObject({ name: 'Alpha Client (AC)', priceGroup: null, rateMatch: 'none', suggestedPriceGroup: null });
    const clientId = list.clients[0].id;
    expect((await req('GET', `/api/clients/${clientId}`, h.scheduler!)).json()).toMatchObject({ rates: [], priceGroup: null });
    const facets = (await req('POST', '/api/clients/facets', h.scheduler!, {})).json();
    expect(facets).toMatchObject({ priceGroup: [], rateMatch: [], priceCheck: [] });

    const byGroup = await req('POST', '/api/clients/query', h.scheduler!, { tab: 'all', filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is_empty' }] } });
    expect(byGroup.statusCode).toBe(403);
    expect((await req('POST', '/api/clients/query', h.scheduler!, { tab: 'all', groupBy: 'rateMatch' })).statusCode).toBe(403);
    expect((await req('POST', '/api/clients/order', h.scheduler!, { tab: 'all', groupBy: 'rateMatch' })).statusCode).toBe(403);
    expect((await req('GET', '/api/price-groups', h.scheduler!)).statusCode).toBe(403);
    expect((await req('PUT', `/api/clients/${clientId}/price-group`, h.scheduler!, { priceGroupId: null })).statusCode).toBe(403);
    expect((await req('POST', '/api/clients/bulk-update', h.scheduler!, { ids: [clientId], changes: { priceGroupId: null } })).statusCode).toBe(403);
    // Care status is fine.
    expect((await req('POST', '/api/clients/bulk-update', h.scheduler!, { ids: [clientId], changes: { careStatus: 'on_hold' } })).statusCode).toBe(200);
  });

  it('accountant sees and sets price groups and rates', async () => {
    const list = (await req('POST', '/api/clients/query', h.accountant!, { tab: 'all' })).json();
    const clientId = list.clients[0].id;
    const detail = (await req('GET', `/api/clients/${clientId}`, h.accountant!)).json();
    expect(detail.rates[0]).toMatchObject({ serviceName: 'ABA Direct', rateCents: 18000 });
    expect(detail.suggestedPriceGroup?.name).toBe('Brampton');
    const set = await req('PUT', `/api/clients/${clientId}/price-group`, h.accountant!, { priceGroupId: detail.suggestedPriceGroup.id });
    expect(set.statusCode).toBe(200);
    expect(set.json().priceGroup.name).toBe('Brampton');
  });

  it('scheduler gets the services catalogue without rates or price groups', async () => {
    const sched = (await req('GET', '/api/services/catalog', h.scheduler!)).json();
    expect(sched.priceGroups).toEqual([]);
    expect(sched.services.find((s: { name: string }) => s.name === 'ABA Direct')).toMatchObject({ rates: {}, currency: null });
    const acct = (await req('GET', '/api/services/catalog', h.accountant!)).json();
    expect(acct.priceGroups.map((g: { name: string }) => g.name)).toContain('Brampton');
  });

  it('scheduler and accountant cannot manage access or read the audit log', async () => {
    for (const r of ['scheduler', 'accountant']) {
      expect((await req('GET', `/api/staff/${staffId}/access`, h[r]!)).statusCode).toBe(403);
      expect((await req('POST', `/api/staff/${staffId}/invite`, h[r]!, { email: 'x@example.test', role: 'staff' })).statusCode).toBe(403);
      expect((await req('PUT', `/api/staff/${staffId}/email`, h[r]!, { email: 'x@example.test' })).statusCode).toBe(403);
      expect((await req('GET', '/api/audit-events', h[r]!)).statusCode).toBe(403);
    }
  });
});

describe('saving an email to invite later', () => {
  it('saves, normalizes and clears the email without sending anything; the audit holds no address', async () => {
    const before = mailer.sent.length;
    const res = await req('PUT', `/api/staff/${staff2Id}/email`, h.admin!, { email: '  Bob@Example.TEST ' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ account: null, invite: null, savedEmail: 'bob@example.test' });
    expect(mailer.sent.length).toBe(before);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'staff.email_saved' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ cleared: false });
    expect(JSON.stringify(rows[0].metadata)).not.toContain('bob');

    expect((await req('PUT', `/api/staff/${staff2Id}/email`, h.admin!, { email: 'not-an-email' })).statusCode).toBe(400);
    expect((await req('GET', `/api/staff/${staff2Id}/access`, h.admin!)).json().savedEmail).toBe('bob@example.test');

    expect((await req('PUT', `/api/staff/${staff2Id}/email`, h.admin!, { email: '' })).json().savedEmail).toBeNull();
    expect((await req('PUT', `/api/staff/00000000-0000-0000-0000-000000000000/email`, h.admin!, { email: null })).statusCode).toBe(404);
  });
});

describe('invites', () => {
  let link: string;

  it('owner invites a staff member by email; the email holds only a link', async () => {
    const res = await req('POST', `/api/staff/${staffId}/invite`, h.owner!, { email: 'Ana@Example.test', role: 'scheduler' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.emailSent).toBe(true);
    expect(body.access.invite).toMatchObject({ email: 'ana@example.test', role: 'scheduler', expired: false });
    // Sending an invite saves the address, so a later invite starts from it.
    expect(body.access.savedEmail).toBe('ana@example.test');
    expect(body.link).toMatch(/^http:\/\/app\.test\/accept-invite#token=/);
    link = body.link;
    const mail = mailer.sent.at(-1)!;
    expect(mail.to).toBe('ana@example.test');
    expect(mail.text).toContain(link);
    expect(mail.text).not.toMatch(/Ana|Alpha|scheduler/i);

    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'invite.created' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ role: 'scheduler', emailSent: true, replacedInvite: false });
    expect(JSON.stringify(rows[0].metadata)).not.toMatch(/example|token/);
  });

  it('a second invite replaces the first, whose link stops working', async () => {
    const res = await req('POST', `/api/staff/${staffId}/invite`, h.owner!, { email: 'ana@example.test', role: 'scheduler' });
    expect(res.statusCode).toBe(201);
    expect((await req('POST', '/api/invites/inspect', CSRF, { token: tokenOf(link) })).statusCode).toBe(404);
    link = res.json().link;
  });

  it('only an owner can invite an Owner; others are refused', async () => {
    expect((await req('POST', `/api/staff/${staff2Id}/invite`, h.admin!, { email: 'bob@example.test', role: 'owner' })).json().error.code).toBe('owner_only');
    expect((await req('POST', `/api/staff/${staff2Id}/invite`, h.owner!, { email: OWNER.email, role: 'staff' })).json().error.code).toBe('email_taken');
  });

  it('the invite page shows the email, then accepting creates a linked, signed-in account', async () => {
    const token = tokenOf(link);
    const peek = await req('POST', '/api/invites/inspect', CSRF, { token });
    expect(peek.statusCode).toBe(200);
    expect(peek.json()).toMatchObject({ email: 'ana@example.test', name: 'Ana (BT)' });

    const accept = await req('POST', '/api/invites/accept', CSRF, { token, name: 'Ana B', password: 'short' });
    expect(accept.statusCode).toBe(400);
    const ok = await req('POST', '/api/invites/accept', CSRF, { token, name: 'Ana B', password: 'a-good-password' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ email: 'ana@example.test', role: 'scheduler' });
    const cookie = { ...CSRF, cookie: `${t.config.cookie.name}=${sessionCookie(ok, t.config.cookie.name)}` };
    expect((await req('GET', '/api/auth/session', cookie)).json().user.name).toBe('Ana B');

    const access = (await req('GET', `/api/staff/${staffId}/access`, h.owner!)).json();
    expect(access.invite).toBeNull();
    expect(access.account).toMatchObject({ name: 'Ana B', email: 'ana@example.test', role: 'scheduler', isActive: true });

    // Used once only.
    expect((await req('POST', '/api/invites/accept', CSRF, { token, name: 'X', password: 'a-good-password' })).statusCode).toBe(404);
    // And the staff member now has an account.
    expect((await req('POST', `/api/staff/${staffId}/invite`, h.owner!, { email: 'other@example.test', role: 'staff' })).json().error.code).toBe('already_linked');
    // The new account can sign in with its password.
    await signIn(t, 'ana@example.test', 'a-good-password');
  });

  it('expired and cancelled invites are refused', async () => {
    const res = await req('POST', `/api/staff/${staff2Id}/invite`, h.admin!, { email: 'bob@example.test', role: 'staff' });
    const token = tokenOf(res.json().link);
    await t.db.query(`UPDATE user_invites SET expires_at = now() - interval '1 minute' WHERE staff_id = $1 AND revoked_at IS NULL`, [staff2Id]);
    expect((await req('POST', '/api/invites/inspect', CSRF, { token })).statusCode).toBe(404);
    expect((await req('GET', `/api/staff/${staff2Id}/access`, h.admin!)).json().invite.expired).toBe(true);

    const again = (await req('POST', `/api/staff/${staff2Id}/invite`, h.admin!, { email: 'bob@example.test', role: 'staff' })).json();
    const cancel = await req('DELETE', `/api/staff/${staff2Id}/invite`, h.admin!);
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json().invite).toBeNull();
    expect((await req('POST', '/api/invites/accept', CSRF, { token: tokenOf(again.link), name: 'Bob', password: 'a-good-password' })).statusCode).toBe(404);
  });
});

describe('changing access', () => {
  it('changes the role, takes effect at once, and is audited', async () => {
    const ana = await signIn(t, 'ana@example.test', 'a-good-password');
    expect((await req('GET', '/api/services/catalog', ana)).json().priceGroups).toEqual([]);
    const res = await req('PATCH', `/api/staff/${staffId}/account`, h.admin!, { role: 'accountant' });
    expect(res.statusCode).toBe(200);
    expect(res.json().account.role).toBe('accountant');
    expect((await req('GET', '/api/services/catalog', ana)).json().priceGroups).not.toEqual([]);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'user.role_changed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ from: 'scheduler', to: 'accountant', staffId });
  });

  it('turning an account off ends its sessions; turning it on lets it sign in again', async () => {
    const ana = await signIn(t, 'ana@example.test', 'a-good-password');
    expect((await req('PATCH', `/api/staff/${staffId}/account`, h.owner!, { isActive: false })).json().account.isActive).toBe(false);
    expect((await req('GET', '/api/auth/session', ana)).statusCode).toBe(401);
    await expect(signIn(t, 'ana@example.test', 'a-good-password')).rejects.toThrow();
    await req('PATCH', `/api/staff/${staffId}/account`, h.owner!, { isActive: true });
    await signIn(t, 'ana@example.test', 'a-good-password');
  });

  it('refuses changing your own access, and admins changing owners', async () => {
    const ownerId = (await t.db.query(`SELECT id FROM users WHERE email = $1`, [OWNER.email])).rows[0].id;
    const adminId = (await t.db.query(`SELECT id FROM users WHERE email = $1`, [ADMIN.email])).rows[0].id;
    await t.db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [staff2Id, ownerId]);
    expect((await req('PATCH', `/api/staff/${staff2Id}/account`, h.owner!, { role: 'admin' })).json().error.code).toBe('self');
    expect((await req('PATCH', `/api/staff/${staff2Id}/account`, h.admin!, { isActive: false })).json().error.code).toBe('owner_only');
    await t.db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [staff2Id, adminId]);
    expect((await req('PATCH', `/api/staff/${staff2Id}/account`, h.admin!, { role: 'staff' })).json().error.code).toBe('self');
    // An admin may not promote to Owner; an owner may.
    expect((await req('PATCH', `/api/staff/${staffId}/account`, h.admin!, { role: 'owner' })).json().error.code).toBe('owner_only');
    expect((await req('PATCH', `/api/staff/${staffId}/account`, h.owner!, { role: 'owner' })).json().account.role).toBe('owner');
  });
});
