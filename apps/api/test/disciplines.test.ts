import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-disciplines';
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const STAFF = { email: 'staff@example.test', name: 'Staff One', role: 'staff' as const, password: 'staff-password-123' };
const MISSING = '00000000-0000-4000-8000-000000000000';

let t: TestCtx;
let owner: Record<string, string>;
let staff: Record<string, string>;

type Catalog = {
  disciplines: { id: string; name: string; serviceCount: number }[];
  services: { id: string; name: string; disciplineId: string | null }[];
};
const catalog = async () => (await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: owner })).json() as Catalog;
const disciplineId = async (name: string) => (await catalog()).disciplines.find((d) => d.name === name)!.id;
const serviceId = async (name: string) => (await t.db.query(`SELECT id FROM services WHERE name = $1`, [name])).rows[0].id as string;
const serviceDiscipline = async (name: string) => (await t.db.query(`SELECT discipline_id FROM services WHERE name = $1`, [name])).rows[0].discipline_id as string | null;
const lastAudit = async (action: string) =>
  (await t.db.query(`SELECT entity_id, metadata FROM audit_log WHERE action = $1 ORDER BY id DESC LIMIT 1`, [action])).rows[0] as
    | { entity_id: string | null; metadata: Record<string, unknown> }
    | undefined;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [OWNER, STAFF]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  staff = await signIn(t, STAFF.email, STAFF.password);
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  await t.db.query(
    `INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'ABA Direct', 'client'), ($1, 'Speech Therapy', 'client'),
            ($1, 'OT - Clinic', 'client'), ($1, 'Admin Hours', 'internal')`,
    [WS],
  );
});
afterAll(async () => t?.close());

describe('disciplines', () => {
  it('starts with ABA, Speech and OT, and services without one', async () => {
    const c = await catalog();
    expect(c.disciplines.map((d) => [d.name, d.serviceCount])).toEqual([
      ['ABA', 0],
      ['OT', 0],
      ['Speech', 0],
    ]);
    expect(c.services.every((s) => s.disciplineId === null)).toBe(true);
  });

  it('sets and clears a service\'s discipline, and audits it', async () => {
    const aba = await disciplineId('ABA');
    const sid = await serviceId('ABA Direct');
    const res = await t.app.inject({ method: 'PATCH', url: `/api/services/${sid}`, headers: owner, payload: { disciplineId: aba } });
    expect(res.json()).toEqual({ id: sid, kind: 'client', disciplineId: aba, dyadAllowed: false });
    expect((await lastAudit('service.updated'))).toEqual({ entity_id: sid, metadata: { changed: ['discipline'], disciplineId: aba } });
    expect((await catalog()).disciplines.find((d) => d.name === 'ABA')!.serviceCount).toBe(1);

    // Type and discipline together; then clearing.
    const both = await t.app.inject({ method: 'PATCH', url: `/api/services/${sid}`, headers: owner, payload: { kind: 'internal', disciplineId: null } });
    expect(both.json()).toEqual({ id: sid, kind: 'internal', disciplineId: null, dyadAllowed: false });
    expect((await lastAudit('service.updated'))!.metadata).toEqual({ changed: ['kind', 'discipline'], kind: 'internal', disciplineId: null });
    await t.app.inject({ method: 'PATCH', url: `/api/services/${sid}`, headers: owner, payload: { kind: 'client', disciplineId: aba } });
  });

  it('validates service edits', async () => {
    const sid = await serviceId('Speech Therapy');
    const patch = (payload: unknown) => t.app.inject({ method: 'PATCH', url: `/api/services/${sid}`, headers: owner, payload: payload as object });
    expect((await patch({})).statusCode).toBe(400);
    expect((await patch({ disciplineId: 'not-a-uuid' })).statusCode).toBe(400);
    const unknown = await patch({ disciplineId: MISSING });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe('invalid_discipline');
    expect(unknown.json().error.message).not.toContain(MISSING);
    expect(await serviceDiscipline('Speech Therapy')).toBeNull();
  });

  it('bulk-sets the discipline, leaving the type alone', async () => {
    const ot = await disciplineId('OT');
    const ids = [await serviceId('OT - Clinic'), await serviceId('Admin Hours')];
    const bulk = (payload: Record<string, unknown>, headers = owner) => t.app.inject({ method: 'POST', url: '/api/services/bulk-update', headers, payload });
    expect((await bulk({ ids, disciplineId: ot })).json()).toEqual({ updated: 2, unchanged: 0 });
    const { rows } = await t.db.query(`SELECT name, kind, discipline_id FROM services WHERE id = ANY($1::uuid[]) ORDER BY name`, [ids]);
    expect(rows).toEqual([
      { name: 'Admin Hours', kind: 'internal', discipline_id: ot },
      { name: 'OT - Clinic', kind: 'client', discipline_id: ot },
    ]);
    expect((await lastAudit('services.bulk_updated'))!.metadata).toEqual({ requested: 2, updated: 2, disciplineId: ot });
    // Clearing one; the other already has none after.
    expect((await bulk({ ids: [ids[1]], disciplineId: null })).json()).toEqual({ updated: 1, unchanged: 0 });
    expect((await bulk({ ids: [ids[1]], disciplineId: null })).json()).toEqual({ updated: 0, unchanged: 1 });
    expect((await bulk({ ids })).statusCode).toBe(400);
    expect((await bulk({ ids, disciplineId: MISSING })).statusCode).toBe(400);
    expect((await bulk({ ids, disciplineId: ot }, staff)).statusCode).toBe(403);
  });

  it('adds, renames and refuses duplicate names', async () => {
    const add = (name: string) => t.app.inject({ method: 'POST', url: '/api/disciplines', headers: owner, payload: { name } });
    const res = await add('  Physiotherapy ');
    expect(res.statusCode).toBe(201);
    const pt = res.json() as { id: string; name: string; serviceCount: number };
    expect(pt).toMatchObject({ name: 'Physiotherapy', serviceCount: 0 });
    expect(await lastAudit('discipline.created')).toEqual({ entity_id: pt.id, metadata: {} });

    const dup = await add('speech');
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('duplicate_name');
    expect(dup.json().error.message).not.toContain('speech');
    expect((await add('   ')).statusCode).toBe(400);

    const rename = (id: string, name: string) => t.app.inject({ method: 'PATCH', url: `/api/disciplines/${id}`, headers: owner, payload: { name } });
    expect((await rename(pt.id, 'PT')).json()).toEqual({ id: pt.id, name: 'PT', serviceCount: 0 });
    expect(await lastAudit('discipline.updated')).toEqual({ entity_id: pt.id, metadata: { changed: ['name'] } });
    expect((await rename(pt.id, 'aba')).statusCode).toBe(409);
    expect((await rename(MISSING, 'Music')).statusCode).toBe(404);
    expect((await catalog()).disciplines.map((d) => d.name)).toEqual(['ABA', 'OT', 'PT', 'Speech']);
  });

  it('deletes a discipline and clears it from its services', async () => {
    const aba = await disciplineId('ABA');
    const res = await t.app.inject({ method: 'DELETE', url: `/api/disciplines/${aba}`, headers: owner });
    expect(res.json()).toEqual({ id: aba, servicesCleared: 1 });
    expect(await serviceDiscipline('ABA Direct')).toBeNull();
    expect(await lastAudit('discipline.deleted')).toEqual({ entity_id: aba, metadata: { servicesCleared: 1 } });
    expect((await catalog()).disciplines.map((d) => d.name)).not.toContain('ABA');
    expect((await t.app.inject({ method: 'DELETE', url: `/api/disciplines/${aba}`, headers: owner })).statusCode).toBe(404);
    // Setting a deleted one is refused; the name is free again.
    const sid = await serviceId('ABA Direct');
    expect((await t.app.inject({ method: 'PATCH', url: `/api/services/${sid}`, headers: owner, payload: { disciplineId: aba } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: '/api/disciplines', headers: owner, payload: { name: 'ABA' } })).statusCode).toBe(201);
  });

  it('refuses staff', async () => {
    const ot = await disciplineId('OT');
    expect((await t.app.inject({ method: 'POST', url: '/api/disciplines', headers: staff, payload: { name: 'Music' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PATCH', url: `/api/disciplines/${ot}`, headers: staff, payload: { name: 'Music' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/disciplines/${ot}`, headers: staff })).statusCode).toBe(403);
  });
});
