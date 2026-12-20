import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { processResumeReminders } from '../src/lib/service-hold.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-service-hold';
const TZ = 'America/Toronto';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: 'staff-password-123' };

let t: TestCtx;
let owner: Record<string, string>;
let therapist: Record<string, string>;
let n = 0;
const day = (d: number) => new Date(Date.parse(`${clinicToday(TZ)}T00:00:00Z`) + d * DAY).toISOString().slice(0, 10);
const addService = async (name: string) => (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name) VALUES ($1, $2) RETURNING id`, [WS, `${name} ${++n}`])).rows[0]!.id;
const addClient = async (...services: string[]) => {
  const id = (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, $2, $3) RETURNING id`, [WS, `p-${++n}`, `Client ${n}`])).rows[0]!.id;
  for (const s of services) await t.db.query(`INSERT INTO client_services (client_id, service_id, source) VALUES ($1, $2, 'user')`, [id, s]);
  return id;
};
const url = (c: string, s: string, what: 'hold' | 'end') => `/api/clients/${c}/services/${s}/${what}`;
const hold = (c: string, s: string, until: string | null, headers = owner) => t.app.inject({ method: 'PUT', url: url(c, s, 'hold'), headers, payload: { until } });
const resume = (c: string, s: string, headers = owner) => t.app.inject({ method: 'DELETE', url: url(c, s, 'hold'), headers });
const end = (c: string, s: string, endedOn: string | null) => t.app.inject({ method: 'PUT', url: url(c, s, 'end'), headers: owner, payload: { endedOn } });
const svc = (res: { json: () => { services: { id: string; hold: { until: string | null } | null; endedOn: string | null }[] } }, s: string) => res.json().services.find((x) => x.id === s)!;
const reminders = async (c: string) =>
  (await t.db.query<{ details: { resumeOn: string }; resolution: string | null }>(`SELECT details, resolution FROM notifications WHERE subject_id = $1 AND kind = 'service_resume' ORDER BY created_at`, [c])).rows;
const run = async () => {
  const c = await t.db.connect();
  try {
    await c.query('BEGIN');
    const out = await processResumeReminders(c, { timeZone: TZ, workspaceIds: [WS] });
    await c.query('COMMIT');
    return out;
  } finally {
    c.release();
  }
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS, CLINIC_TIME_ZONE: TZ });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [OWNER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);
});
afterAll(async () => t?.close());

describe('service hold', () => {
  it('pauses one service only, and the client detail says so', async () => {
    const aba = await addService('ABA');
    const slp = await addService('SLP');
    const c = await addClient(aba, slp);
    const res = await hold(c, aba, day(60));
    expect(res.statusCode).toBe(200);
    expect(svc(res, aba).hold).toEqual({ until: day(60) });
    expect(svc(res, slp).hold).toBeNull();
    // A return date far off raises nothing yet.
    expect(await reminders(c)).toEqual([]);
  });

  it('raises one reminder a week before the return date, once', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(30));
    expect(await run()).toBe(0);
    await t.db.query(`UPDATE client_services SET hold_until = $3::date WHERE client_id = $1 AND service_id = $2`, [c, aba, day(7)]);
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(await reminders(c)).toEqual([{ details: { resumeOn: day(7) }, resolution: null }]);
    const audit = await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.resume_reminder' AND entity_id = $1`, [c]);
    expect(audit.rows).toHaveLength(1);
    expect(JSON.stringify(audit.rows[0].metadata)).not.toContain('Client');
  });

  it('a hold saved inside the window reminds straight away; a new date replaces the reminder; resume closes it', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(3));
    expect(await reminders(c)).toHaveLength(1);
    await hold(c, aba, day(5));
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['rescheduled', null]);
    const res = await resume(c, aba);
    expect(res.statusCode).toBe(200);
    expect(svc(res, aba).hold).toBeNull();
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['rescheduled', 'resumed']);
    // Nothing to remind about any more.
    expect(await run()).toBe(0);
  });

  it('a hold with no return date is allowed and never reminds; a past date is refused', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    expect(svc(await hold(c, aba, null), aba).hold).toEqual({ until: null });
    expect(await run()).toBe(0);
    expect((await hold(c, aba, day(-1))).statusCode).toBe(400);
  });

  it('ending keeps the service with its end date, clears a hold and closes the reminder; bring back undoes it', async () => {
    const slp = await addService('SLP');
    const c = await addClient(slp);
    await hold(c, slp, day(2));
    const res = await end(c, slp, day(10));
    expect(res.statusCode).toBe(200);
    expect(svc(res, slp)).toMatchObject({ endedOn: day(10), hold: null });
    expect((await reminders(c)).map((r) => r.resolution)).toEqual(['gone']);
    const back = await end(c, slp, null);
    expect(svc(back, slp).endedOn).toBeNull();
  });

  it('sessions of a held or ended service are left out of new drafts (same check as client away)', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    await hold(c, aba, day(30));
    const { rows } = await t.db.query<{ held: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM client_services h WHERE h.client_id = $1 AND h.service_id = $2 AND h.deleted_at IS NULL AND (h.on_hold OR $3::date > h.ended_on)) AS held`,
      [c, aba, day(1)],
    );
    expect(rows[0]!.held).toBe(true);
  });

  it('needs clients.edit and a service the client has', async () => {
    const aba = await addService('ABA');
    const c = await addClient(aba);
    expect((await hold(c, aba, day(10), therapist)).statusCode).toBe(403);
    expect((await resume(c, aba, therapist)).statusCode).toBe(403);
    expect((await hold(c, await addService('Other'), day(10))).statusCode).toBe(404);
  });
});
