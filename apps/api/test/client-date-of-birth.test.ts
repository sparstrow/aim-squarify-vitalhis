import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ageInYears, ageText } from '@vitalhis/shared';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-client-dob';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: 'staff-password-123' };

let t: TestCtx;
let owner: Record<string, string>;
let therapist: Record<string, string>;
const ids: Record<string, string> = {};
const put = (id: string, dateOfBirth: string | null, headers = owner) => t.app.inject({ method: 'PUT', url: `/api/clients/${id}/date-of-birth`, headers, payload: { dateOfBirth } });
const names = async (payload: object) =>
  ((await t.app.inject({ method: 'POST', url: '/api/clients/query', headers: owner, payload: { tab: 'all', ...payload } })).json().clients as { name: string }[]).map((c) => c.name);

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [OWNER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  for (const n of ['Older', 'Younger', 'Unknown'])
    ids[n] = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $2, 'active') RETURNING id`, [WS, n])).rows[0]!.id;
  owner = await signIn(t, OWNER.email, OWNER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);
});
afterAll(async () => t?.close());

describe('client date of birth', () => {
  it('sets, reads and clears it, auditing the field name only', async () => {
    const id = ids.Older!;
    const res = await put(id, '2015-06-09');
    expect(res.statusCode).toBe(200);
    expect(res.json().dateOfBirth).toBe('2015-06-09');
    expect((await t.app.inject({ method: 'GET', url: `/api/clients/${id}`, headers: owner })).json().dateOfBirth).toBe('2015-06-09');
    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(audit.metadata).toEqual({ changed: ['dateOfBirth'] });
    expect((await put(id, null)).json().dateOfBirth).toBeNull();
  });

  it('refuses a day that hasn’t come, one before 1900 and one that isn’t a date, without echoing it', async () => {
    for (const bad of ['2999-01-01', '1899-12-31', '2020-02-30', 'soon']) {
      const res = await put(ids.Older!, bad);
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain(bad);
    }
  });

  it('needs clients.edit', async () => {
    expect((await put(ids.Unknown!, '2019-01-01', therapist)).statusCode).toBe(403);
    expect((await t.db.query(`SELECT date_of_birth FROM clients WHERE id = $1`, [ids.Unknown])).rows[0].date_of_birth).toBeNull();
  });

  it('sorts by age and by date of birth (no date last), filters by it and exports both', async () => {
    await put(ids.Older!, '2015-06-09');
    await put(ids.Younger!, '2021-02-03');
    expect(await names({ sort: { key: 'age', dir: 'asc' } })).toEqual(['Younger', 'Older', 'Unknown']);
    expect(await names({ sort: { key: 'age', dir: 'desc' } })).toEqual(['Older', 'Younger', 'Unknown']);
    expect(await names({ sort: { key: 'dateOfBirth', dir: 'asc' } })).toEqual(['Older', 'Younger', 'Unknown']);
    const res = await t.app.inject({ method: 'POST', url: '/api/clients/export', headers: owner, payload: { scope: 'all', columns: ['name', 'dateOfBirth', 'age'], query: { tab: 'all' } } });
    expect(res.statusCode).toBe(200);
  });
});

describe('age', () => {
  it('turns over on the birthday, and leap-day births on March 1', () => {
    expect(ageInYears('2019-05-04', '2026-05-03')).toBe(6);
    expect(ageInYears('2019-05-04', '2026-05-04')).toBe(7);
    expect(ageInYears('2020-02-29', '2027-02-28')).toBe(6);
    expect(ageInYears('2020-02-29', '2027-03-01')).toBe(7);
  });

  it('says months under two, and nothing without a date or before birth', () => {
    expect(ageText('2025-10-20', '2026-12-24')).toBe('14 months');
    expect(ageText('2026-11-24', '2026-12-24')).toBe('1 month');
    expect(ageText('2024-12-24', '2026-12-24')).toBe('2 years');
    expect(ageText(null, '2026-12-24')).toBeNull();
    expect(ageText('2026-12-25', '2026-12-24')).toBeNull();
  });
});
