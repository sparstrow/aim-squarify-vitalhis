import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_NAME_RULES, DEFAULT_STATUS_BILLING, type AppointmentDetail, type Cancellations, type EditOptions, type StatusPreviewResponse } from '@vitalhis/shared';
import { type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { unchangedSinceSync } from '../src/lib/clockify-entry.ts';
import { billedAs } from '../src/lib/invoicing.ts';
import { clinicInstant, clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

/** The free emergency cancellation as a switch of its own in Clockify (CLOCKIFY_FREE_FIELD_ID), beside the status. */
const WS = 'ws-switch';
const pw = 'correct horse battery staple';
const LATE = 'Cancellation - Less than 24hr Notice (Billable)';
const FREE = 'Free Emergency Cancellation';
const TASKS = [{ id: 'taba', name: 'ABA Direct - Clinic' }, { id: 'tfee', name: 'Cancellation Fee - ABA Clinic' }];

interface Stored { id: string; taskId: string; billable: boolean; start: string; end: string; custom: { customFieldId: string; value: unknown }[] }
const entries = new Map<string, Stored>();
const fake = {
  listWorkspaces: async () => [{ id: WS, name: 'W' }],
  listCustomFields: async () => [{ id: 'f-status', name: 'Session Status', type: 'DROPDOWN_SINGLE', status: 'VISIBLE', allowedValues: ['Completed', 'No Show', LATE, 'Cancellation - More than 24hr Notice (Non-Billable)', FREE, 'Therapist Cancellation'], defaultValue: 'Completed' }],
  listProjects: async () => [{ id: 'p1', name: 'Client One' }],
  listTasks: async () => TASKS,
  listProjectsForSync: async () => [{ id: 'p1', name: 'Client One', archived: false, tasks: TASKS.map((x) => ({ name: x.name, active: true, rateCents: 10000, currency: 'CAD' })) }],
  detailedReport: async (_ws: string, from: Date, to: Date) =>
    [...entries.values()].filter((e) => new Date(e.start) >= from && new Date(e.start) < to).map((e) => ({
      _id: e.id, userId: 'u1', userName: 'Ann Therapist', projectId: 'p1', projectName: 'Client One', taskId: e.taskId, taskName: TASKS.find((x) => x.id === e.taskId)!.name, billable: e.billable, rate: 10000, amount: e.billable ? 10000 : 0, currency: 'CAD',
      timeInterval: { start: e.start, end: e.end, duration: 3600 }, customFields: e.custom, isLocked: false,
    })),
  getEntry: async (_ws: string, id: string): Promise<ApiEntry> => {
    const e = entries.get(id)!;
    return { id, description: '', projectId: 'p1', taskId: e.taskId, billable: e.billable, tagIds: [], isLocked: false, timeInterval: { start: e.start, end: e.end }, customFieldValues: e.custom };
  },
  updateEntry: async (_ws: string, id: string, b: EntryUpdate) => {
    entries.set(id, { id, taskId: b.taskId!, billable: b.billable, start: b.start, end: b.end, custom: b.customFields });
  },
} as unknown as ClockifyClient;

let t: TestCtx;
let h: Record<string, string>;
let month: string;
const sync = () => runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
const put = (id: string, day: number, o: { status?: string; on?: unknown; billable?: boolean } = {}) => {
  const start = clinicInstant(t.config.timeZone, `${month}-${String(day).padStart(2, '0')}`, 600);
  entries.set(id, { id, taskId: 'taba', billable: o.billable ?? true, start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString(), custom: [...(o.status ? [{ customFieldId: 'f-status', value: o.status }] : []), ...(o.on === undefined ? [] : [{ customFieldId: 'f-free', value: o.on }])] });
};
const row = async (id: string) => (await t.db.query(`SELECT id, session_status, free_cancellation, billable, clockify_task_id FROM clockify_time_entries WHERE clockify_id = $1`, [id])).rows[0];
const inClockify = (id: string) => entries.get(id)!.custom.find((f) => f.customFieldId === 'f-free')?.value;
const save = async (id: string, change: { status?: string; useFree?: boolean }, headers = h) => {
  const e = entries.get(id)!;
  return t.app.inject({ method: 'PATCH', url: `/api/appointments/${(await row(id)).id}`, headers, payload: { projectId: 'p1', taskId: e.taskId, start: e.start, end: e.end, location: null, room: null, ...change } });
};
const preview = async (id: string, status: string, useFree?: boolean) =>
  (await t.app.inject({ method: 'POST', url: '/api/appointments/status-preview', headers: h, payload: { ids: [(await row(id)).id], status, useFree } })).json<StatusPreviewResponse>().sessions[0]!;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_STATUS_FIELD_ID: 'f-status', CLOCKIFY_FREE_FIELD_ID: 'f-free' }, null, fake);
  await createUser(t.db, { email: 'owner@example.test', name: 'Owner', role: 'owner', password: pw }, { userId: null, via: 'cli' });
  h = await signIn(t, 'owner@example.test', pw);
  await t.db.query(`UPDATE clinic_settings SET status_billing = $1`, [JSON.stringify({ ...DEFAULT_STATUS_BILLING, enabled: true })]);
  month = clinicToday(t.config.timeZone).slice(0, 7);
});
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  entries.clear();
  await t.db.query(`DELETE FROM clockify_time_entries`);
});

describe('the free emergency cancellation switch', () => {
  it('a ticked one keeps its status, turns the switch on and isn’t billed', async () => {
    put('a', 5);
    put('b', 9);
    await sync();
    const saved = (await save('a', { status: LATE })).json<AppointmentDetail & { cancellations: unknown[] }>();
    expect(saved.cancellations).toMatchObject([{ outcome: 'free', freeLeft: 0 }]);
    expect(saved.status).toMatchObject({ label: 'Cancellation - Less than 24hr Notice (Free)', kind: 'cancelled' });
    expect(saved.savedStatus).toBe(LATE);
    expect(await row('a')).toMatchObject({ session_status: LATE, free_cancellation: true, billable: false, clockify_task_id: 'taba' });
    expect(inClockify('a')).toBe(true);
    // The sync reads the same back, also when Clockify sends the switch as text.
    entries.get('a')!.custom = entries.get('a')!.custom.map((f) => (f.customFieldId === 'f-free' ? { ...f, value: 'true' } : f));
    await sync();
    expect(await row('a')).toMatchObject({ session_status: LATE, free_cancellation: true });

    // It's used: the next one that month is charged, and the switch is left alone.
    expect((await save('b', { status: 'No Show' })).json().cancellations).toMatchObject([{ outcome: 'fee', freeLeft: 0 }]);
    expect(await row('b')).toMatchObject({ session_status: 'No Show', free_cancellation: false, billable: true, clockify_task_id: 'tfee' });
    expect(inClockify('b')).toBeUndefined();
  });

  it('can be ticked and unticked afterwards, with the status as it is', async () => {
    put('a', 5);
    await sync();
    await save('a', { status: LATE, useFree: false });
    expect(await row('a')).toMatchObject({ free_cancellation: false, billable: true, clockify_task_id: 'tfee' });
    expect(await preview('a', LATE)).toMatchObject({ outcome: 'none', free: { left: true, on: false } });
    expect(await preview('a', LATE, true)).toMatchObject({ outcome: 'free' });

    expect((await save('a', { useFree: true })).json().cancellations).toMatchObject([{ outcome: 'free' }]);
    expect(await row('a')).toMatchObject({ session_status: LATE, free_cancellation: true, billable: false, clockify_task_id: 'taba' });
    expect(await preview('a', LATE)).toMatchObject({ outcome: 'none', free: { left: true, on: true } });
    expect(await preview('a', LATE, false)).toMatchObject({ outcome: 'fee', service: 'Cancellation Fee - ABA Clinic' });

    expect((await save('a', { useFree: false })).json().cancellations).toMatchObject([{ outcome: 'fee', freeLeft: 1 }]);
    expect(await row('a')).toMatchObject({ free_cancellation: false, billable: true, clockify_task_id: 'tfee' });
    expect(inClockify('a')).toBe(false);
  });

  it('goes off with a normal status, and the billing comes back', async () => {
    put('a', 5);
    // Marked in Clockify by hand, so nothing is known from before.
    put('b', 20, { status: LATE, on: true, billable: false });
    await sync();
    await save('a', { status: 'No Show', useFree: false });
    await save('b', { status: 'Completed' });
    expect(await row('b')).toMatchObject({ session_status: 'Completed', free_cancellation: false, billable: true, clockify_task_id: 'taba' });
    expect(inClockify('b')).toBe(false);
    await save('a', { useFree: true });
    await save('a', { status: 'Therapist Cancellation' });
    expect(await row('a')).toMatchObject({ free_cancellation: false, billable: false });
    expect(inClockify('a')).toBe(false);
  });

  it('only counts with a late status, and the old status still counts', async () => {
    put('done', 3, { status: 'Completed', on: true });
    put('therapist', 4, { status: 'Therapist Cancellation', on: true });
    put('off', 5, { status: LATE, on: false });
    await sync();
    for (const id of ['done', 'therapist', 'off']) expect((await row(id)).free_cancellation, id).toBe(false);
    put('old', 6, { status: FREE, billable: false });
    put('next', 8);
    await sync();
    expect(await preview('next', LATE)).toMatchObject({ outcome: 'fee', free: { left: false, usedOn: `${month}-06` } });
  });

  it('isn’t a status to pick any more; a session that has it keeps it until it’s changed', async () => {
    put('old', 6, { status: FREE, billable: false });
    put('a', 9);
    await sync();
    const options = (await t.app.inject({ method: 'GET', url: `/api/appointments/edit-options?workspaceId=${WS}`, headers: h })).json<EditOptions>();
    expect(options.statuses).toContain(LATE);
    expect(options.statuses).not.toContain(FREE);
    expect((await save('a', { status: FREE })).json().error.code).toBe('free_is_ticked');
    expect((await save('old', { status: FREE })).statusCode).toBe(200);
    await save('old', { status: LATE });
    expect(await row('old')).toMatchObject({ session_status: LATE, free_cancellation: true, billable: false });
  });

  it('bulk edit leaves a late one as it is, and ticks only what it changes', async () => {
    put('a', 5);
    put('b', 9);
    await sync();
    await save('a', { status: LATE });
    const ids = [(await row('a')).id, (await row('b')).id];
    const r = (await t.app.inject({ method: 'POST', url: '/api/appointments/bulk-update', headers: h, payload: { ids, changes: { status: LATE } } })).json();
    expect(r).toMatchObject({ unchanged: 1, updated: 1 });
    expect((await row('a')).free_cancellation).toBe(true);
    expect((await row('b')).free_cancellation).toBe(false);
  });

  it('shows on Cancellations and in the filters, and is never invoiced', async () => {
    put('a', 5);
    await sync();
    await save('a', { status: LATE });
    const c = (await t.app.inject({ method: 'GET', url: '/api/cancellations', headers: h })).json<Cancellations>();
    expect(c.sessions).toMatchObject([{ kind: 'free', billed: false }]);
    expect(c.clients).toMatchObject([{ used: 1, left: 0 }]);
    const { rows } = await t.db.query(`SELECT task_name, session_status, free_cancellation FROM clockify_time_entries`);
    expect(billedAs(rows[0], { nameRules: DEFAULT_NAME_RULES, statusBilling: DEFAULT_STATUS_BILLING })).toEqual({ off: 'free' });
  });

  it('a switch that is off is the same as one never set, so it isn’t a change made in Clockify', () => {
    const at = { start: '2026-05-01T14:00:00Z', end: '2026-05-01T15:00:00Z' };
    const api = (value?: unknown): ApiEntry => ({ id: 'x', projectId: 'p1', taskId: 't', billable: true, description: '', timeInterval: at, customFieldValues: value === undefined ? [] : [{ customFieldId: 'f-free', value }] });
    const raw = (value?: unknown) => ({ projectId: 'p1', taskId: 't', billable: true, timeInterval: at, customFields: value === undefined ? [] : [{ customFieldId: 'f-free', value }] });
    expect(unchangedSinceSync(raw(), api(false))).toBe(true);
    expect(unchangedSinceSync(raw('false'), api())).toBe(true);
    expect(unchangedSinceSync(raw('true'), api(true))).toBe(true);
    expect(unchangedSinceSync(raw(), api(true))).toBe(false);
  });
});
