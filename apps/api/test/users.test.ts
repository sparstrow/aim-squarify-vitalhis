import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import type { Mailer, MailMessage } from '../src/mail/mailer.ts';
import { createUser } from '../src/users/create.ts';
import { changeCredentials } from '../src/users/update.ts';
import { CSRF, sessionCookie, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-users';
const pw = 'password-1234';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: pw };
const ADMIN = { email: 'admin@example.test', name: 'Admin One', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched One', role: 'scheduler' as const, password: pw };
const NOBODY = '00000000-0000-4000-8000-000000000000';

class FakeMailer implements Mailer {
  sent: MailMessage[] = [];
  fail = false;
  async send(m: MailMessage) {
    if (this.fail) throw new Error('smtp down');
    this.sent.push(m);
  }
}

let t: TestCtx;
let app: TestCtx['app'];
const mailer = new FakeMailer();
const h: Record<string, Record<string, string>> = {};
let staffId: string;

const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const tokenOf = (link: string) => new URL(link).hash.replace('#token=', '');
const add = async (email: string, role = 'staff', name = 'New Person', as = h.owner!) => req('POST', '/api/users', as, { name, email, role });
const accept = (link: string, name = 'New Person') => req('POST', '/api/invites/accept', CSRF, { token: tokenOf(link), name, password: 'a-good-password' });
const login = (email: string, password: string) => req('POST', '/api/auth/login', CSRF, { email, password });
const lastAudit = async (action: string) => (await t.db.query(`SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, APP_URL: 'http://app.test' });
  app = await buildApp({ config: t.config, db: t.db, mailer });
  for (const u of [OWNER, ADMIN, SCHEDULER]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic') ON CONFLICT DO NOTHING`, [WS]);
  staffId = (await t.db.query(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-ana', 'Ana (BT)', now()) RETURNING id`, [WS])).rows[0].id;
});
afterAll(async () => {
  await app?.close();
  await t?.close();
});

describe('users page', () => {
  it('needs users.manage on every route', async () => {
    const s = h.scheduler!;
    expect((await req('GET', '/api/users', s)).statusCode).toBe(403);
    expect((await add('x@example.test', 'staff', 'X', s)).statusCode).toBe(403);
    expect((await req('PATCH', `/api/users/${NOBODY}`, s, { role: 'admin' })).statusCode).toBe(403);
    expect((await req('POST', `/api/users/${NOBODY}/link`, s)).statusCode).toBe(403);
    expect((await req('DELETE', `/api/users/${NOBODY}`, s)).statusCode).toBe(403);
    expect((await req('GET', '/api/users', CSRF)).statusCode).toBe(401);
  });

  it('adds a user who can be connected before they set a password, then sets one with the link', async () => {
    const res = await add(' Ana@Example.TEST ', 'staff', 'Ana B');
    expect(res.statusCode).toBe(201);
    const { user, emailSent, link } = res.json();
    expect(user).toMatchObject({ name: 'Ana B', email: 'ana@example.test', role: 'staff', status: 'waiting', staff: [] });
    expect(emailSent).toBe(true);
    expect(mailer.sent.at(-1)!.to).toBe('ana@example.test');
    expect(mailer.sent.at(-1)!.text).not.toMatch(/Ana B/);
    const audit = await lastAudit('invite.created');
    expect(audit).toMatchObject({ entity_type: 'user', entity_id: user.id, metadata: { role: 'staff', emailSent: true } });
    expect(JSON.stringify(audit)).not.toMatch(/example|Ana/);

    // No password yet: the same answer as a wrong password.
    expect((await login('ana@example.test', 'anything-at-all')).json().error.code).toBe('invalid_credentials');

    // Connected on the Staff page, as today.
    const options = (await req('GET', '/api/staff/linkable-users', h.owner!)).json().users;
    expect(options.map((u: { id: string }) => u.id)).toContain(user.id);
    expect((await req('PUT', `/api/staff/${staffId}/user`, h.owner!, { userId: user.id })).statusCode).toBe(200);
    const listed = (await req('GET', '/api/users', h.admin!)).json().users.find((u: { id: string }) => u.id === user.id);
    expect(listed).toMatchObject({ status: 'waiting', staff: [{ id: staffId, name: 'Ana (BT)' }] });

    expect((await req('POST', '/api/invites/inspect', CSRF, { token: tokenOf(link) })).json()).toMatchObject({ email: 'ana@example.test', name: 'Ana B' });
    const ok = await accept(link, 'Ana Banana');
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ id: user.id, role: 'staff', name: 'Ana Banana' });
    expect(sessionCookie(ok, t.config.cookie.name)).toBeTruthy();
    expect((await login('ana@example.test', 'a-good-password')).statusCode).toBe(200);
    expect((await accept(link)).statusCode).toBe(404);

    // Still connected, and now set up: no removing.
    const after = (await req('GET', '/api/users', h.admin!)).json().users.find((u: { id: string }) => u.id === user.id);
    expect(after).toMatchObject({ status: 'active', linkExpiresAt: null, staff: [{ id: staffId }] });
    expect((await req('DELETE', `/api/users/${user.id}`, h.owner!)).json().error.code).toBe('already_set_up');
  });

  it('refuses an email that has an account or an open staff invite', async () => {
    expect((await add(OWNER.email)).json().error.code).toBe('email_taken');
    const bob = (await t.db.query(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-bob', 'Bob (BT)', now()) RETURNING id`, [WS])).rows[0].id;
    expect((await req('POST', `/api/staff/${bob}/invite`, h.owner!, { email: 'bob@example.test', role: 'staff' })).statusCode).toBe(201);
    expect((await add('bob@example.test')).json().error.code).toBe('already_invited');
    const list = (await req('GET', '/api/users', h.owner!)).json();
    expect(list.invites).toMatchObject([{ email: 'bob@example.test', role: 'staff', staff: { id: bob, name: 'Bob (BT)' } }]);
    expect(JSON.stringify(list)).not.toMatch(/password|token/);
    expect((await add('not-an-email')).statusCode).toBe(400);
  });

  it('a new link replaces the old one; without email the link comes back to share', async () => {
    const first = (await add('cara@example.test', 'scheduler')).json();
    mailer.fail = true;
    const second = await req('POST', `/api/users/${first.user.id}/link`, h.admin!);
    mailer.fail = false;
    expect(second.statusCode).toBe(201);
    expect(second.json().emailSent).toBe(false);
    expect((await accept(first.link)).statusCode).toBe(404);

    await t.db.query(`UPDATE user_invites SET expires_at = now() - interval '1 minute' WHERE user_id = $1 AND revoked_at IS NULL`, [first.user.id]);
    expect((await accept(second.json().link)).statusCode).toBe(404);
    const listed = (await req('GET', '/api/users', h.owner!)).json().users.find((u: { id: string }) => u.id === first.user.id);
    expect(listed).toMatchObject({ status: 'waiting', linkExpiresAt: null });
  });

  it('the role picked after adding is the one they get', async () => {
    const { user, link } = (await add('dee@example.test', 'staff')).json();
    expect((await req('PATCH', `/api/users/${user.id}`, h.owner!, { role: 'accountant', name: 'Dee D' })).json()).toMatchObject({ role: 'accountant', name: 'Dee D' });
    expect((await lastAudit('user.role_changed')).metadata).toEqual({ from: 'staff', to: 'accountant' });
    expect((await lastAudit('user.updated')).metadata).toEqual({ changed: ['name'] });
    expect((await accept(link)).json().user.role).toBe('accountant');
  });

  it('turning an account off signs them out and stops an unused link', async () => {
    const { user, link } = (await add('eve@example.test')).json();
    expect((await req('PATCH', `/api/users/${user.id}`, h.owner!, { isActive: false })).json().status).toBe('off');
    expect((await accept(link)).statusCode).toBe(404);
    expect((await req('POST', `/api/users/${user.id}/link`, h.owner!)).json().error.code).toBe('turned_off');
    await req('PATCH', `/api/users/${user.id}`, h.owner!, { isActive: true });
    const ok = await accept(link);
    expect(ok.statusCode).toBe(200);
    const cookie = { ...CSRF, cookie: `${t.config.cookie.name}=${sessionCookie(ok, t.config.cookie.name)}` };
    expect((await req('GET', '/api/auth/session', cookie)).statusCode).toBe(200);
    await req('PATCH', `/api/users/${user.id}`, h.admin!, { isActive: false });
    expect((await req('GET', '/api/auth/session', cookie)).statusCode).toBe(401);
  });

  it('removing an unused account stops its link, unlinks staff and frees the email', async () => {
    const cy = (await t.db.query(`INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-cy', 'Cy (BT)', now()) RETURNING id`, [WS])).rows[0].id;
    const { user, link } = (await add('cy@example.test')).json();
    await req('PUT', `/api/staff/${cy}/user`, h.owner!, { userId: user.id });
    expect((await req('DELETE', `/api/users/${user.id}`, h.owner!)).statusCode).toBe(204);
    expect((await lastAudit('user.removed')).metadata).toEqual({ unlinkedStaffIds: [cy] });
    expect((await accept(link)).statusCode).toBe(404);
    expect((await t.db.query(`SELECT user_id FROM staff WHERE id = $1`, [cy])).rows[0].user_id).toBeNull();
    expect((await req('DELETE', `/api/users/${user.id}`, h.owner!)).statusCode).toBe(404);
    expect((await add('cy@example.test')).statusCode).toBe(201);
  });

  it('lets anyone change their own name, and nothing else', async () => {
    const id = (await t.db.query(`SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL`, [SCHEDULER.email])).rows[0].id;
    const changes = async () => Number((await t.db.query(`SELECT count(*) FROM audit_log WHERE action = 'user.updated' AND entity_id = $1`, [id])).rows[0].count);
    const res = await req('PUT', '/api/auth/name', h.scheduler!, { name: '  Sched Two ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ id, name: 'Sched Two', role: 'scheduler' });
    expect((await req('GET', '/api/auth/session', h.scheduler!)).json().user.name).toBe('Sched Two');
    expect(await lastAudit('user.updated')).toEqual({ entity_type: 'user', entity_id: id, metadata: { changed: ['name'], via: 'self' } });
    // The same name again changes nothing, so it leaves no record.
    const before = await changes();
    await req('PUT', '/api/auth/name', h.scheduler!, { name: 'Sched Two' });
    expect(await changes()).toBe(before);
    for (const body of [{ name: '   ' }, { name: 'x'.repeat(201) }, {}, { name: 'Sneaky', role: 'owner' }, { name: 'Sneaky', id: NOBODY }])
      expect((await req('PUT', '/api/auth/name', h.scheduler!, body)).statusCode).toBe(400);
    expect((await req('PUT', '/api/auth/name', CSRF, { name: 'Nobody' })).statusCode).toBe(401);
    expect((await req('PUT', '/api/auth/name', { cookie: h.scheduler!.cookie! }, { name: 'Forged' })).statusCode).toBe(403);
    expect((await req('GET', '/api/auth/session', h.scheduler!)).json().user).toMatchObject({ name: 'Sched Two', role: 'scheduler' });
  });

  describe('password reset links', () => {
    const idOf = async (email: string) => (await t.db.query(`SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL`, [email])).rows[0].id as string;
    const sendReset = (id: string, as = h.owner!) => req('POST', `/api/users/${id}/link`, as);
    /** An account that has a password, made the way the app makes one. */
    async function setUp(email: string) {
      const { user, link } = (await add(email, 'staff', 'Rita R')).json();
      const res = await accept(link, 'Rita R');
      const cookie = { ...CSRF, cookie: `${t.config.cookie.name}=${sessionCookie(res, t.config.cookie.name)}` };
      return { id: user.id as string, cookie };
    }
    const newPassword = (link: string) => req('POST', '/api/invites/accept', CSRF, { token: tokenOf(link), name: 'Someone Else', password: 'the-new-password' });
    /** The link as the person gets it, from the last email. */
    const emailed = () => mailer.sent.at(-1)!.text.match(/http:\/\/app\.test\S+/)![0];

    it('emails the link to its owner only; using it replaces the password and signs out other sessions', async () => {
      const { id, cookie } = await setUp('rita@example.test');
      const res = await sendReset(id);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ reset: true, emailSent: true, link: null, user: { status: 'active' } });
      expect(res.json().user.linkExpiresAt).not.toBeNull();
      const mail = mailer.sent.at(-1)!;
      expect(mail.to).toBe('rita@example.test');
      expect(mail.subject).toBe('Reset your VitalHIS password');
      expect(mail.text).not.toMatch(/Rita/);
      const audit = await lastAudit('user.password_reset_requested');
      expect(audit).toMatchObject({ entity_type: 'user', entity_id: id, metadata: { role: 'staff', emailSent: true } });
      expect(JSON.stringify(audit)).not.toMatch(/example|Rita|token/);
      // Nothing changes until the link is used.
      expect((await login('rita@example.test', 'a-good-password')).statusCode).toBe(200);

      const link = emailed();
      expect((await req('POST', '/api/invites/inspect', CSRF, { token: tokenOf(link) })).json()).toMatchObject({ email: 'rita@example.test', reset: true });
      // Locked out by wrong passwords: the reset clears it.
      await t.db.query(`UPDATE users SET locked_until = now() + interval '1 hour', failed_login_count = 3 WHERE id = $1`, [id]);
      const ok = await newPassword(link);
      expect(ok.statusCode).toBe(200);
      // The password changes, the name doesn't.
      expect(ok.json().user).toMatchObject({ id, name: 'Rita R', role: 'staff' });
      expect((await req('GET', '/api/auth/session', cookie)).statusCode).toBe(401);
      expect((await login('rita@example.test', 'a-good-password')).statusCode).toBe(401);
      expect((await login('rita@example.test', 'the-new-password')).statusCode).toBe(200);
      expect((await newPassword(link)).statusCode).toBe(404);
      expect(await lastAudit('user.password_reset')).toMatchObject({ entity_type: 'user', entity_id: id, metadata: { sessionsRevoked: expect.any(Number) } });
    });

    it('gives the link to the sender only when it could not be emailed, for 24 hours', async () => {
      const { id } = await setUp('sam@example.test');
      mailer.fail = true;
      const first = (await sendReset(id)).json();
      const second = (await sendReset(id)).json();
      mailer.fail = false;
      expect(first).toMatchObject({ reset: true, emailSent: false });
      expect(first.link).toContain('/accept-invite#token=');
      // A newer link replaces the older one.
      expect((await newPassword(first.link)).statusCode).toBe(404);
      const open = `FROM user_invites WHERE user_id = $1 AND revoked_at IS NULL AND accepted_at IS NULL`;
      const { hours } = (await t.db.query(`SELECT extract(epoch FROM expires_at - created_at) / 3600 AS hours ${open}`, [id])).rows[0];
      expect(Number(hours)).toBeCloseTo(24, 0);
      await t.db.query(`UPDATE user_invites SET expires_at = now() - interval '1 minute' WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
      expect((await newPassword(second.link)).statusCode).toBe(404);
    });

    it('stops working when the account is turned off, changes role or gets a new password another way', async () => {
      const { id } = await setUp('tess@example.test');
      const makeLink = async () => {
        await sendReset(id);
        return emailed();
      };

      let link = await makeLink();
      await req('PATCH', `/api/users/${id}`, h.owner!, { isActive: false });
      expect((await sendReset(id)).json().error.code).toBe('turned_off');
      await req('PATCH', `/api/users/${id}`, h.owner!, { isActive: true });
      expect((await newPassword(link)).statusCode).toBe(404);

      link = await makeLink();
      await req('PATCH', `/api/users/${id}`, h.owner!, { role: 'scheduler' });
      expect((await newPassword(link)).statusCode).toBe(404);

      link = await makeLink();
      await changeCredentials(t.db, { from: 'tess@example.test', email: 'tess@example.test', password: 'set-on-the-server' }, { userId: null, via: 'cli' });
      expect((await newPassword(link)).statusCode).toBe(404);
    });

    it('takes the same access as giving the role, and is not for your own account', async () => {
      const owner = await idOf(OWNER.email);
      expect((await sendReset(owner, h.admin!)).json().error.code).toBe('owner_only');
      expect((await sendReset(owner)).json().error.code).toBe('self');
      expect((await sendReset(await idOf(SCHEDULER.email), h.scheduler!)).statusCode).toBe(403);
    });
  });

  it('protects owners and your own account', async () => {
    const id = async (email: string) => (await t.db.query(`SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL`, [email])).rows[0].id;
    const owner = await id(OWNER.email);
    const admin = await id(ADMIN.email);
    expect((await add('z@example.test', 'owner', 'Z', h.admin!)).json().error.code).toBe('owner_only');
    expect((await req('PATCH', `/api/users/${owner}`, h.admin!, { isActive: false })).json().error.code).toBe('owner_only');
    expect((await req('PATCH', `/api/users/${owner}`, h.owner!, { role: 'admin' })).json().error.code).toBe('self');
    expect((await req('PATCH', `/api/users/${admin}`, h.admin!, { role: 'staff' })).json().error.code).toBe('self');
    const sched = await id(SCHEDULER.email);
    expect((await req('PATCH', `/api/users/${sched}`, h.admin!, { role: 'owner' })).json().error.code).toBe('owner_only');
    expect((await req('PATCH', `/api/users/${sched}`, h.admin!, {})).statusCode).toBe(400);
  });
});
