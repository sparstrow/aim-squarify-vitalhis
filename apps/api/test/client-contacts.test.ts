import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientsResponseSchema } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-contacts';
const pw = 'password-1234';
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };
const STAFF = { email: 'staff@example.test', name: 'Staff', role: 'staff' as const, password: pw };

let t: TestCtx;
let sched: Record<string, string>;
let staff: Record<string, string>;
let ana: string;
let ben: string;
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0];
const search = async (text: string) =>
  ((await req('POST', '/api/clients/query', sched, { search: text, tab: 'all' })).json().clients as { id: string }[]).map((c) => c.id);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [SCHEDULER, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
  sched = await signIn(t, SCHEDULER.email, pw);
  staff = await signIn(t, STAFF.email, pw);
  const add = async (p: string, name: string) =>
    (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, p, name])).rows[0]!.id;
  ana = await add('p1', 'Ana Child (AC)');
  ben = await add('p2', 'Ben Child (BC)');
});
afterAll(async () => t?.close());

describe('parents and contacts', () => {
  it('adds, lists, changes and removes contacts, audited with ids only', async () => {
    const added = await req('POST', `/api/clients/${ana}/contacts`, sched, { name: '  Maria Lopez ', relationship: 'Mother', email: 'Maria.Lopez@Example.com', phone: ' (555) 123-4567 ' });
    expect(added.statusCode).toBe(201);
    expect(added.json().contacts).toEqual([{ id: expect.any(String), name: 'Maria Lopez', relationship: 'Mother', email: 'Maria.Lopez@Example.com', phone: '(555) 123-4567' }]);
    const id = added.json().contacts[0].id;
    expect(await lastAudit('client.contact_created')).toEqual({ entity_id: ana, metadata: { contactId: id, hasEmail: true, hasPhone: true } });

    await req('POST', `/api/clients/${ana}/contacts`, sched, { name: 'Jon Lopez', relationship: null, email: '', phone: null });
    const list = await req('GET', `/api/clients/${ana}/contacts`, sched);
    expect(list.json().contacts.map((c: { name: string; email: string | null }) => [c.name, c.email])).toEqual([
      ['Maria Lopez', 'Maria.Lopez@Example.com'],
      ['Jon Lopez', null],
    ]);
    expect(await lastAudit('client.contacts_viewed')).toEqual({ entity_id: ana, metadata: { count: 2 } });

    const changed = await req('PUT', `/api/clients/${ana}/contacts/${id}`, sched, { name: 'Maria Lopez', relationship: 'Guardian', email: 'maria@example.com', phone: '+1 555 987 6543 ext. 12' });
    expect(changed.json().contacts[0]).toMatchObject({ relationship: 'Guardian', email: 'maria@example.com', phone: '+1 555 987 6543 ext. 12' });
    expect((await lastAudit('client.contact_updated')).metadata).toEqual({ contactId: id, changed: ['relationship', 'email', 'phone'] });

    expect((await req('DELETE', `/api/clients/${ana}/contacts/${id}`, sched)).json().contacts).toHaveLength(1);
    expect((await req('DELETE', `/api/clients/${ana}/contacts/${id}`, sched)).statusCode).toBe(404);
    // Soft delete: kept for the audit log.
    expect((await t.db.query(`SELECT deleted_at FROM client_contacts WHERE id = $1`, [id])).rows[0].deleted_at).not.toBeNull();
    // Another client's contact can't be changed through this one.
    const jon = (await req('GET', `/api/clients/${ana}/contacts`, sched)).json().contacts[0].id;
    expect((await req('PUT', `/api/clients/${ben}/contacts/${jon}`, sched, { name: 'X', relationship: null, email: null, phone: null })).statusCode).toBe(404);
  });

  it('validates without echoing input, and needs client permissions', async () => {
    const bad = await req('POST', `/api/clients/${ben}/contacts`, sched, { name: 'Sam', relationship: null, email: 'not-an-email', phone: null });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toContain('not-an-email');
    expect((await req('POST', `/api/clients/${ben}/contacts`, sched, { name: '  ', relationship: null, email: null, phone: null })).statusCode).toBe(400);
    for (const phone of ['call me', '12345']) {
      const res = await req('POST', `/api/clients/${ben}/contacts`, sched, { name: 'Sam', relationship: null, email: null, phone });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(phone);
    }
    expect((await req('GET', `/api/clients/00000000-0000-0000-0000-000000000000/contacts`, sched)).statusCode).toBe(404);
    expect((await req('GET', `/api/clients/${ben}/contacts`, staff)).statusCode).toBe(403);
    expect((await req('POST', `/api/clients/${ben}/contacts`, staff, { name: 'Sam', relationship: null, email: null, phone: null })).statusCode).toBe(403);
  });

  it('the Clients search finds a client by a parent’s name or email, in any case', async () => {
    await req('POST', `/api/clients/${ben}/contacts`, sched, { name: 'Priya Natarajan', relationship: 'Mother', email: 'priya.n@familymail.test', phone: null });
    expect(await search('PRIYA.N@familymail')).toEqual([ben]);
    expect(await search('natarajan')).toEqual([ben]);
    expect(await search('Ben Child')).toEqual([ben]);
    // Removed contacts don't match.
    expect(await search('maria@example.com')).toEqual([]);
    const audit = await lastAudit('clients.viewed');
    expect(JSON.stringify(audit.metadata)).not.toContain('maria');
  });

  it('the Clients list shows the first contact and how many there are, only to people who can see clients', async () => {
    const cam = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p3', 'Cam Child (CC)') RETURNING id`, [WS])).rows[0]!.id;
    const row = async () => {
      const res = await req('POST', '/api/clients/query', sched, { tab: 'all' });
      return (clientsResponseSchema.parse(res.json()).clients.find((c) => c.id === cam))!;
    };
    expect(await row()).toMatchObject({ contact: null, contactCount: 0 });

    const first = (await req('POST', `/api/clients/${cam}/contacts`, sched, { name: 'First Parent', relationship: null, email: '', phone: null })).json().contacts[0].id;
    await req('POST', `/api/clients/${cam}/contacts`, sched, { name: 'Second Parent', relationship: null, email: 'second@familymail.test', phone: null });
    expect(await row()).toMatchObject({ contact: { name: 'First Parent', email: null }, contactCount: 2 });

    // A removed contact no longer counts.
    await req('DELETE', `/api/clients/${cam}/contacts/${first}`, sched);
    expect(await row()).toMatchObject({ contact: { name: 'Second Parent', email: 'second@familymail.test' }, contactCount: 1 });

    const audit = JSON.stringify((await lastAudit('clients.viewed')).metadata);
    expect(audit).not.toContain('Parent');
    expect(audit).not.toContain('familymail');

    const denied = await req('POST', '/api/clients/query', staff, { tab: 'all' });
    expect(denied.statusCode).toBe(403);
    expect(denied.body).not.toContain('familymail');
  });
});
