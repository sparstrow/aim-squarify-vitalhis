import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createUser } from '../src/users/create.ts';
import { processClientDepartures } from '../src/lib/client-departures.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-client-departures';
const TZ = 'America/Toronto';
const DAY = 86_400_000;
const OWNER = { email: 'owner@example.test', name: 'Owner One', role: 'owner' as const, password: 'owner-password-123' };
const THERAPIST = { email: 'ther@example.test', name: 'Ther One', role: 'staff' as const, password: 'staff-password-123' };

let t: TestCtx;
let owner: Record<string, string>;
let therapist: Record<string, string>;
let n = 0;
/** The clinic's today, n days on. */
const day = (d: number) => new Date(Date.parse(`${clinicToday(TZ)}T00:00:00Z`) + d * DAY).toISOString().slice(0, 10);
const addClient = async (care = 'active') =>
  (await t.db.query<{ id: string }>(`INSERT INTO clients (workspace_id, clockify_project_id, name, care_status) VALUES ($1, $2, $3, $4) RETURNING id`, [WS, `p-${++n}`, `Client ${n}`, care]))
    .rows[0]!.id;
const put = (id: string, lastDay: string | null, headers = owner) => t.app.inject({ method: 'PUT', url: `/api/clients/${id}/last-day`, headers, payload: { lastDay } });
const notifications = async (id: string) =>
  (await t.db.query(`SELECT kind, subject_type, details FROM notifications WHERE subject_id = $1`, [id])).rows;
const run = async () => {
  const c = await t.db.connect();
  try {
    await c.query('BEGIN');
    const out = await processClientDepartures(c, { timeZone: TZ, workspaceIds: [WS], via: 'job' });
    await c.query('COMMIT');
    return out;
  } finally {
    c.release();
  }
};
const care = async (id: string) => (await t.db.query(`SELECT care_status FROM clients WHERE id = $1`, [id])).rows[0].care_status;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS, CLINIC_TIME_ZONE: TZ });
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
  for (const u of [OWNER, THERAPIST]) await createUser(t.db, u, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);
});
afterAll(async () => t?.close());

describe('client last day', () => {
  it('a day ahead is kept and changes nothing; the job stops them the day after and notifies once', async () => {
    const id = await addClient();
    const res = await put(id, day(10));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ lastDay: day(10), careStatus: 'active' });

    // On the last day itself they're still active.
    await t.db.query(`UPDATE clients SET last_day = $2::date WHERE id = $1`, [id, day(0)]);
    expect(await run()).toEqual([]);

    await t.db.query(`UPDATE clients SET last_day = $2::date WHERE id = $1`, [id, day(-1)]);
    expect(await run()).toEqual([{ clientId: id }]);
    expect(await care(id)).toBe('discharged');
    expect(await notifications(id)).toEqual([{ kind: 'client_left', subject_type: 'client', details: { lastDay: day(-1) } }]);
    expect(await run()).toEqual([]);

    // Set back to active by hand: it stays.
    await t.app.inject({ method: 'PUT', url: `/api/clients/${id}/care-status`, headers: owner, payload: { careStatus: 'active' } });
    expect(await run()).toEqual([]);
    expect(await care(id)).toBe('active');

    const audit = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'client.left' AND entity_id = $1`, [id])).rows;
    expect(audit.map((a) => a.metadata)).toEqual([{ notified: true, via: 'job' }]);
  });

  it('a day already passed acts on save, and shows in the notification list', async () => {
    const id = await addClient('on_hold');
    const res = await put(id, day(-3));
    expect(res.json()).toMatchObject({ lastDay: day(-3), careStatus: 'discharged' });
    const list = await t.app.inject({ method: 'POST', url: '/api/notifications/query', headers: owner, payload: { status: 'open' } });
    expect(list.json().notifications.find((x: { subject: { id: string } }) => x.subject.id === id)).toMatchObject({
      kind: 'client_left',
      subject: { type: 'client' },
      left: { lastDay: day(-3), account: 'none' },
    });
  });

  it('a client already stopped gets no notification', async () => {
    const id = await addClient('discharged');
    await put(id, day(-1));
    expect(await notifications(id)).toEqual([]);
  });

  it('with the setting off they still stop, without a notification', async () => {
    await t.app.inject({ method: 'PUT', url: '/api/notification-settings', headers: owner, payload: { settings: { client_left: false } } });
    const id = await addClient();
    expect((await put(id, day(-1))).json().careStatus).toBe('discharged');
    expect(await notifications(id)).toEqual([]);
  });

  it('can be cleared, needs clients.edit and a real date', async () => {
    const id = await addClient();
    await put(id, day(5));
    expect((await put(id, null)).json().lastDay).toBeNull();
    expect((await put(id, day(5), therapist)).statusCode).toBe(403);
    expect((await put(id, '2026-02-30')).statusCode).toBe(400);
  });
});
