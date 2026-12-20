import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-client-start';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: 'staff-password-123' };

let t: TestCtx;
let owner: Record<string, string>;
let therapist: Record<string, string>;
let n = 0;
const addClient = async (lastDay: string | null = null) =>
  (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status, last_day) VALUES ($1, $2, $3, 'active', $4) RETURNING id`, [WS, `p-${++n}`, `Client ${n}`, lastDay]))
    .rows[0]!.id;
const putStart = (id: string, startDate: string | null, headers = owner) => t.app.inject({ method: 'PUT', url: `/api/clients/${id}/start-date`, headers, payload: { startDate } });
const putLast = (id: string, lastDay: string | null) => t.app.inject({ method: 'PUT', url: `/api/clients/${id}/last-day`, headers: owner, payload: { lastDay } });

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [OWNER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);
});
afterAll(async () => t?.close());

describe('client start date', () => {
  it('sets, reads and clears it, auditing the field name only', async () => {
    const id = await addClient();
    expect((await t.app.inject({ method: 'GET', url: `/api/clients/${id}`, headers: owner })).json().startDate).toBeNull();
    const res = await putStart(id, '2027-03-01');
    expect(res.statusCode).toBe(200);
    expect(res.json().startDate).toBe('2027-03-01');
    expect((await t.app.inject({ method: 'GET', url: `/api/clients/${id}`, headers: owner })).json().startDate).toBe('2027-03-01');
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(audit.metadata).toEqual({ changed: ['startDate'] });
    expect(JSON.stringify(audit.metadata)).not.toContain('2027');
    expect((await putStart(id, null)).json().startDate).toBeNull();
  });

  it('refuses a start date after the last day, and a last day before the start date, without echoing values', async () => {
    const id = await addClient('2027-06-01');
    const late = await putStart(id, '2027-07-01');
    expect(late.statusCode).toBe(400);
    expect(late.body).not.toContain('2027');
    expect((await putStart(id, '2027-06-01')).statusCode).toBe(200);
    const early = await putLast(id, '2027-05-01');
    expect(early.statusCode).toBe(400);
    expect(early.body).not.toContain('2027');
    expect((await putStart(id, 'not-a-date')).statusCode).toBe(400);
  });

  it('needs clients.edit', async () => {
    const id = await addClient();
    expect((await putStart(id, '2027-03-01', therapist)).statusCode).toBe(403);
    expect((await t.db.query(`SELECT start_date FROM clients WHERE id = $1`, [id])).rows[0].start_date).toBeNull();
  });
});
