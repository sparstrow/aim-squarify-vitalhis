import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHANGE_RECORDS, type ChangeQueryResponse } from '@vitalhis/shared';
import { createApiKey } from '../src/auth/api-keys.ts';
import { createUser } from '../src/users/create.ts';
import { withTransaction } from '../src/db/pool.ts';
import { changeActor } from '../src/lib/change-actor.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

let t: TestCtx;
let owner: Record<string, string>;
let staff: Record<string, string>;
const OWNER = { email: 'owner@example.test', name: 'Test Owner', role: 'owner' as const, password: 'correct-horse-battery' };
const STAFF = { email: 'staff@example.test', name: 'Test Staff', role: 'staff' as const, password: 'staff-password-123' };
const CLIENT = '11111111-1111-4111-8111-111111111111';

/** Tables that hold no one's changes: logs, sign-ins, chat, and what the app keeps for itself. */
const NOT_LOGGED = [
  'audit_log', 'booked_series_entries', 'chat_members', 'chat_mentions', 'chat_message_edits', 'chat_message_records',
  'chat_messages', 'chat_reactions', 'chat_scheduled_messages', 'chat_scheduled_records', 'chats', 'clockify_sync_runs', 'clockify_workspaces', 'invoice_sessions', 'job_runs',
  'notification_dismissals', 'notifications', 'push_subscriptions', 'record_changes', 'roles', 'schema_migrations',
  'session_change_queue', 'sessions', 'table_views', 'user_notification_settings', 'user_notifications',
];

beforeAll(async () => {
  t = await setup();
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, STAFF, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ('ws', 'Demo')`);
  await changeActor.run(
    () => ({ email: OWNER.email, source: 'App' }),
    () =>
      withTransaction(t.db, async (tx) => {
        await tx.query(`INSERT INTO clients (id, workspace_id, clockify_project_id, name) VALUES ($1, 'ws', 'p1', 'Made Up')`, [CLIENT]);
        await tx.query(`INSERT INTO client_contacts (client_id, name, email) VALUES ($1, 'Parent Example', 'parent@example.test')`, [CLIENT]);
      }),
  );
  await t.db.query(`UPDATE clients SET name = 'Made Up Two' WHERE id = $1`, [CLIENT]);
});
afterAll(async () => t?.close());

const query = (headers: Record<string, string>, payload: object = {}) =>
  t.app.inject({ method: 'POST', url: '/api/record-changes/query', headers, payload });
const byKey = (value: string) => ({ filter: { match: 'all', items: [{ field: 'key', op: 'contains', values: [value] }] } });

describe('field changes', () => {
  it('logs every table that isn’t deliberately left out, each with a label', async () => {
    const { rows } = await t.db.query<{ name: string; logged: boolean }>(
      `SELECT c.relname AS name,
              EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = c.relname || '_record_changes') AS logged
         FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace`,
    );
    expect(rows.filter((r) => !r.logged && !NOT_LOGGED.includes(r.name)).map((r) => r.name)).toEqual([]);
    expect(rows.filter((r) => r.logged && !(r.name in CHANGE_RECORDS)).map((r) => r.name)).toEqual([]);
  });

  it('shows the old and new value, and who made the change', async () => {
    const res = await query(owner, byKey(CLIENT));
    expect(res.statusCode).toBe(200);
    const { changes } = res.json() as ChangeQueryResponse;
    expect(changes.find((c) => c.table === 'clients' && c.field === 'name' && c.type === 'update')).toMatchObject({
      oldValue: 'Made Up',
      newValue: 'Made Up Two',
      actorEmail: null,
      recordKey: CLIENT,
    });
    expect(changes.find((c) => c.table === 'clients' && c.field === 'name' && c.type === 'insert')).toMatchObject({ oldValue: null, newValue: 'Made Up', actorEmail: OWNER.email });
    // The client's key brings up what belongs to them.
    expect(changes.some((c) => c.table === 'client_contacts')).toBe(true);
    // The "type:id" shown under Events works too.
    expect((await query(owner, byKey(`clients:${CLIENT}`))).json().changes).toHaveLength(changes.length);
  });

  it('names the signed-in user on a change made through the app', async () => {
    const res = await t.app.inject({ method: 'PUT', url: '/api/auth/name', headers: owner, payload: { name: 'Renamed Owner' } });
    expect(res.statusCode).toBeLessThan(300);
    const { changes } = (await query(owner)).json() as ChangeQueryResponse;
    expect(changes.find((c) => c.table === 'users' && c.field === 'name' && c.type === 'update')).toMatchObject({ actorEmail: OWNER.email, oldValue: 'Test Owner', newValue: 'Renamed Owner' });
  });

  it('never keeps passwords', async () => {
    const { rows } = await t.db.query(`SELECT DISTINCT new_value FROM record_changes WHERE field = 'password_hash'`);
    expect(rows).toEqual([{ new_value: '(not kept)' }]);
  });

  it('can’t be edited or emptied', async () => {
    await expect(t.db.query('DELETE FROM record_changes')).rejects.toThrow('append-only');
    await expect(t.db.query('TRUNCATE record_changes')).rejects.toThrow('append-only');
  });

  it('is for people with audit and Settings access, never an API key', async () => {
    expect((await query(staff)).statusCode).toBe(403);
    expect((await query(CSRF)).statusCode).toBe(401);
    const { key } = await createApiKey(t.db, { email: OWNER.email, name: 'Assistant' });
    expect((await query({ ...CSRF, authorization: `Bearer ${key}` })).statusCode).toBe(403);
  });

  it('hides money and billable from someone who can’t see them', async () => {
    const ADMIN = { email: 'admin@example.test', name: 'Test Admin', role: 'admin' as const, password: 'admin-password-123' };
    await createUser(t.db, ADMIN, { userId: null, via: 'cli' });
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'admin' AND permission IN ('billing.read', 'billing.status')`);
    await t.db.query(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, clockify_project_id, start_at, end_at, billable, rate_cents, tags, raw, source_hash)
       VALUES ('ws', 'e1', 'p1', now(), now() + interval '1 hour', true, 12345, '{"Invoice: Non-Billable",Home}', '{}', 'h')`,
    );
    const admin = await signIn(t, ADMIN.email, ADMIN.password);
    const sessions = async (headers: Record<string, string>) =>
      Object.fromEntries(((await query(headers, byKey(CLIENT))).json() as ChangeQueryResponse).changes.filter((c) => c.table === 'clockify_time_entries').map((c) => [c.field, c.newValue]));
    expect(await sessions(owner)).toMatchObject({ rate_cents: '$123.45', billable: 'Yes', tags: 'Invoice: Non-Billable, Home' });
    expect(await sessions(admin)).toMatchObject({ rate_cents: '(no access)', billable: '(no access)', tags: 'Home' });
  });

  it('audits the read without the searched value', async () => {
    await query(owner, byKey(CLIENT));
    const { rows } = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'audit.viewed' AND entity_type = 'record_changes' ORDER BY id DESC LIMIT 1`);
    expect(rows[0].metadata).toMatchObject({ filterFields: ['key'] });
    expect(JSON.stringify(rows[0].metadata)).not.toContain(CLIENT);
  });
});
