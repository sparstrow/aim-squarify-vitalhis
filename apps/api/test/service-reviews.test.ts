import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-reviews';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const ADMIN = { email: 'admin@example.test', name: 'Admin One', role: 'admin' as const, password: 'admin-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };

const task = (name: string) => ({ name, active: true, rateCents: null, currency: null });
const TASKS = [task('Speech Therapy'), task('OT - Clinic'), task('ABA Direct'), task('Respite Care')];
const projects: ProjectForSync[] = [
  { id: 'p-alpha', name: 'Alpha Client (AC)', archived: false, tasks: TASKS },
  { id: 'p-beta', name: 'Beta Client (BC)', archived: false, tasks: TASKS },
];
let entries: Record<string, unknown>[] = [];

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

function entry(id: string, projectId: string, taskName: string, startMs: number) {
  return {
    _id: id,
    description: '',
    userId: 'u-ana',
    userName: 'Ana (SLP)',
    projectId,
    projectName: projectId,
    taskId: taskName,
    taskName,
    billable: true,
    timeInterval: { start: new Date(startMs).toISOString(), end: new Date(startMs + 3600_000).toISOString(), duration: 3600 },
    rate: 0,
    amount: 0,
    tags: [],
  };
}

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let admin: Record<string, string>;
let staff: Record<string, string>;
const sync = () => runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
const id = async (sql: string, params: unknown[]) => (await t.db.query(sql, params)).rows[0].id as string;
const clientId = (name: string) => id(`SELECT id FROM clients WHERE name = $1`, [name]);
const serviceId = (name: string) => id(`SELECT id FROM services WHERE name = $1`, [name]);
const anaId = () => id(`SELECT id FROM staff WHERE clockify_user_id = 'u-ana'`, []);

type Linked = { id: string; name: string; source: string; sessions: number; needsReview: boolean; addedBy: string | null };
const clientServices = async (cid: string) =>
  (await t.app.inject({ method: 'GET', url: `/api/clients/${cid}`, headers: owner })).json().services as Linked[];
const staffServices = async () =>
  ((await t.app.inject({ method: 'GET', url: '/api/staff', headers: owner })).json().staff as { clockifyUserId: string; services: Linked[] }[]).find(
    (s) => s.clockifyUserId === 'u-ana',
  )!.services;
const summary = async (headers: Record<string, string>) => (await t.app.inject({ method: 'GET', url: '/api/notifications/summary', headers })).json().open as number;
const list = async (status: 'open' | 'closed', headers = owner) =>
  (await t.app.inject({ method: 'POST', url: '/api/notifications/query', headers, payload: { status } })).json().notifications as {
    id: string;
    subject: { type: string; name: string };
    service: { name: string };
    link: { source: string; sessions: number } | null;
    resolved: { resolution: string; by: string | null } | null;
    dismissedAt: string | null;
  }[];
const review = (kind: 'clients' | 'staff', ownerId: string, sid: string, action: 'remove' | 'keep', headers = owner) =>
  t.app.inject({ method: 'POST', url: `/api/${kind}/${ownerId}/services/${sid}/review`, headers, payload: { action } });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30' }, null, fake);
  for (const u of [OWNER, ADMIN, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  admin = await signIn(t, ADMIN.email, ADMIN.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  const now = Date.now();
  entries = [
    entry('e1', 'p-alpha', 'Speech Therapy', now - 3 * DAY),
    entry('e2', 'p-alpha', 'Speech Therapy', now - 2 * DAY),
    // Logged under the wrong service by mistake.
    entry('e3', 'p-alpha', 'ABA Direct', now - DAY),
  ];
  await sync();
  // Ana's services were added by the sync before therapists' lists were kept by hand.
  await t.db.query(
    `INSERT INTO staff_services (staff_id, service_id, source) SELECT st.id, sv.id, 'sessions' FROM staff st, services sv WHERE st.clockify_user_id = 'u-ana' AND sv.name IN ('ABA Direct', 'Speech Therapy')`,
  );
  await t.db.query(`DELETE FROM notifications`);
  await sync();
});
afterAll(async () => t?.close());

describe('services from sessions', () => {
  it('adds the services sessions use to the client, with counts, and counts the staff member’s', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    expect((await clientServices(alpha)).map((s) => [s.name, s.source, s.sessions, s.needsReview])).toEqual([
      ['ABA Direct', 'sessions', 1, false],
      ['Speech Therapy', 'sessions', 2, false],
    ]);
    expect((await staffServices()).map((s) => [s.name, s.sessions])).toEqual([
      ['ABA Direct', 1],
      ['Speech Therapy', 2],
    ]);
    expect(await summary(owner)).toBe(0);
  });

  it('keeps a service added by hand for a client with no sessions, with no review', async () => {
    const beta = await clientId('Beta Client (BC)');
    const ot = await serviceId('OT - Clinic');
    const res = await t.app.inject({ method: 'PUT', url: `/api/clients/${beta}/services`, headers: owner, payload: { serviceIds: [ot] } });
    expect(res.json().services).toEqual([expect.objectContaining({ name: 'OT - Clinic', source: 'user', sessions: 0, needsReview: false, addedBy: OWNER.name })]);
    await sync();
    expect((await clientServices(beta)).map((s) => s.name)).toEqual(['OT - Clinic']);
    expect(await summary(owner)).toBe(0);
  });
});

describe('needs review', () => {
  it('flags a sessions-added service once its session is corrected in Clockify, and notifies', async () => {
    entries[2] = entry('e3', 'p-alpha', 'Speech Therapy', Date.now() - DAY);
    await sync();
    const alpha = await clientId('Alpha Client (AC)');
    const aba = (await clientServices(alpha)).find((s) => s.name === 'ABA Direct')!;
    expect(aba).toMatchObject({ source: 'sessions', sessions: 0, needsReview: true });
    expect((await staffServices()).find((s) => s.name === 'ABA Direct')!.needsReview).toBe(true);

    // One for the client, one for the staff member; both owners and admins see them.
    expect(await summary(owner)).toBe(2);
    expect(await summary(admin)).toBe(2);
    const open = await list('open');
    expect(open.map((n) => [n.subject.type, n.subject.name, n.service.name, n.link?.sessions])).toEqual(
      expect.arrayContaining([
        ['client', 'Alpha Client (AC)', 'ABA Direct', 0],
        ['staff', 'Ana (SLP)', 'ABA Direct', 0],
      ]),
    );
    // The filter finds the client; the audit holds counts only.
    const q = await t.app.inject({
      method: 'POST',
      url: '/api/clients/query',
      headers: owner,
      payload: { tab: 'all', filter: { match: 'all', items: [{ field: 'serviceCheck', op: 'is', values: ['needs_review'] }] } },
    });
    expect(q.json().clients.map((c: { name: string }) => c.name)).toEqual(['Alpha Client (AC)']);
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'notifications.viewed' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toEqual({ status: 'open', count: 2 });
    // A second sync doesn't open duplicates.
    await sync();
    expect(await summary(owner)).toBe(2);
  });

  it('dismisses for one user only and keeps it in their history', async () => {
    const n = (await list('open')).find((x) => x.subject.type === 'staff')!;
    const res = await t.app.inject({ method: 'POST', url: `/api/notifications/${n.id}/dismiss`, headers: owner });
    expect(res.statusCode).toBe(200);
    expect(await summary(owner)).toBe(1);
    expect(await summary(admin)).toBe(2);
    const closed = await list('closed');
    expect(closed.find((x) => x.id === n.id)).toMatchObject({ resolved: null, dismissedAt: expect.any(String) });
    const { rows } = await t.db.query(`SELECT entity_id FROM audit_log WHERE action = 'notification.dismissed'`);
    expect(rows.map((r) => r.entity_id)).toEqual([n.id]);
    // Again is a no-op.
    await t.app.inject({ method: 'POST', url: `/api/notifications/${n.id}/dismiss`, headers: owner });
    expect((await t.db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'notification.dismissed'`)).rows[0].n).toBe(1);
  });

  it('Keep makes the service the user’s and closes the review for everyone', async () => {
    const ana = await anaId();
    const aba = await serviceId('ABA Direct');
    const res = await review('staff', ana, aba, 'keep');
    expect(res.statusCode).toBe(200);
    expect(res.json().services.find((s: Linked) => s.name === 'ABA Direct')).toMatchObject({ source: 'user', needsReview: false, addedBy: OWNER.name });
    expect(await summary(admin)).toBe(1);
    const closed = await list('closed', admin);
    expect(closed.find((x) => x.subject.type === 'staff')!.resolved).toEqual({ resolution: 'kept', by: OWNER.name, at: expect.any(String) });
  });

  it('Remove takes it off the profile, closes the review, and a later session never adds it back', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const aba = await serviceId('ABA Direct');
    const res = await review('clients', alpha, aba, 'remove', admin);
    expect(res.statusCode).toBe(200);
    expect(res.json().services.map((s: Linked) => s.name)).toEqual(['Speech Therapy']);
    expect(await summary(owner)).toBe(0);
    expect((await list('closed')).find((x) => x.subject.type === 'client')!.resolved).toMatchObject({ resolution: 'removed', by: ADMIN.name });

    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [alpha]);
    expect(rows[0].metadata).toMatchObject({ changed: ['services'], via: 'review', review: 'remove', serviceId: aba, removed: 1 });

    entries.push(entry('e4', 'p-alpha', 'ABA Direct', Date.now() - DAY / 2));
    await sync();
    expect((await clientServices(alpha)).map((s) => s.name)).toEqual(['Speech Therapy']);
    expect(await summary(owner)).toBe(0);
  });

  it('closes a review by itself when a session uses the service again', async () => {
    const beta = await clientId('Beta Client (BC)');
    entries.push(entry('e5', 'p-beta', 'Respite Care', Date.now() - DAY));
    await sync();
    entries.pop();
    await sync();
    // The client got Respite Care from that session. It isn’t added to the therapist: that notification closed with it.
    expect(await summary(owner)).toBe(1);
    entries.push(entry('e6', 'p-beta', 'Respite Care', Date.now() - DAY / 3));
    await sync();
    // Only the therapist’s: the service isn’t on their list.
    expect((await list('open')).map((x) => [x.subject.type, x.service.name])).toEqual([['staff', 'Respite Care']]);
    const n = (await list('closed')).find((x) => x.subject.name === 'Beta Client (BC)')!;
    expect(n.resolved).toMatchObject({ resolution: 'in_use_again', by: null });
    expect((await clientServices(beta)).find((s) => s.name === 'Respite Care')).toMatchObject({ source: 'sessions', sessions: 1, needsReview: false });
  });

  it('refuses the staff role, anonymous users, bad actions and services not on the profile', async () => {
    const alpha = await clientId('Alpha Client (AC)');
    const speech = await serviceId('Speech Therapy');
    const ot = await serviceId('OT - Clinic');
    expect((await t.app.inject({ method: 'GET', url: '/api/notifications/summary', headers: staff })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: '/api/notifications/query', headers: staff, payload: { status: 'open' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'GET', url: '/api/notifications/summary', headers: CSRF })).statusCode).toBe(401);
    expect((await review('clients', alpha, speech, 'keep', staff)).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: `/api/clients/${alpha}/services/${speech}/review`, headers: owner, payload: { action: 'x' } })).statusCode).toBe(400);
    expect((await review('clients', alpha, ot, 'remove')).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: '/api/notifications/00000000-0000-4000-8000-000000000000/dismiss', headers: owner })).statusCode).toBe(404);
  });
});
