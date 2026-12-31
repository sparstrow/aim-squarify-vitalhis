import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_STATUS_BILLING,
  decideStatusBilling,
  feeServiceFor,
  freeLeft,
  type ClinicSettings,
  type StatusBilling,
  type StatusPreviewResponse,
} from '@vitalhis/shared';
import { ClockifyError, type ApiEntry, type ClockifyClient, type EntryUpdate } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { demoClockify } from '../src/demo/clockify.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-status-billing';
const TZ = 'America/Toronto';
const STATUS_FIELD = 'cf-status';

const STATUS_OPTIONS = [
  'Completed',
  'No Show',
  'Cancellation - More than 24hr Notice (Non-Billable)',
  'Cancellation - Less than 24hr Notice (Billable)',
  'Free Emergency Cancellation',
  'Therapist Cancellation',
  'To Be Confirmed',
];

const OWNER = { email: 'owner@example.test', name: 'Owner', role: 'owner' as const, password: 'owner-password-123' };
const NO_BILL = { email: 'nobill@example.test', name: 'No Billing', role: 'admin' as const, password: 'nobill-password-123' };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: 'sched-password-123' };

const PROJECTS = [
  { id: 'p1', name: 'Client One' },
  { id: 'p2', name: 'Client Two' },
  { id: 'p3', name: 'Client No Fee' },
];

const INITIAL_TASKS: Record<string, { id: string; name: string }[]> = {
  p1: [
    { id: 't1aba', name: 'ABA Direct - Clinic' },
    { id: 't1feeaba', name: 'Cancellation Fee - ABA Clinic' },
    { id: 't1slp', name: 'Speech Therapy - Clinic' },
    { id: 't1feeslp', name: 'Cancellation Fee - SLP' },
  ],
  p2: [
    { id: 't2aba', name: 'ABA Direct - Clinic' },
    { id: 't2feeaba', name: 'Cancellation Fee - ABA Clinic' },
  ],
  p3: [
    { id: 't3aba', name: 'ABA Direct - Clinic' },
    // Deliberately no cancellation fee service for p3
  ],
};

const TAGS = [
  { id: 'g1', name: 'Free Emergency Cancellation (Legacy)' },
  { id: 'g2', name: 'Coverage' },
];

interface Stored {
  id: string;
  projectId: string | null;
  taskId: string | null;
  billable: boolean;
  tagIds: string[];
  start: string;
  end: string;
  custom: { customFieldId: string; value: unknown }[];
}

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  entries = new Map<string, Stored>();
  tasks: Record<string, { id: string; name: string }[]> = structuredClone(INITIAL_TASKS);
  updates: { id: string; body: EntryUpdate }[] = [];
  updateDelayMs = 0;

  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [
      {
        id: STATUS_FIELD,
        name: 'Session Status',
        type: 'DROPDOWN_SINGLE',
        status: 'VISIBLE',
        allowedValues: STATUS_OPTIONS,
        defaultValue: 'Completed',
      },
    ];
  }
  async detailedReport() {
    const allTasks = [...Object.values(INITIAL_TASKS).flat(), { id: 't1old', name: 'ABA Direct - Clinic' }];
    return [...this.entries.values()].map((e) => ({
      _id: e.id,
      description: '',
      userId: 'u1',
      userName: 'Therapist One',
      projectId: e.projectId,
      projectName: e.projectId ? PROJECTS.find((p) => p.id === e.projectId)!.name : null,
      taskId: e.taskId,
      taskName: e.taskId ? allTasks.find((t) => t.id === e.taskId)!.name : null,
      billable: e.billable,
      timeInterval: {
        start: e.start,
        end: e.end,
        duration: Math.round((Date.parse(e.end) - Date.parse(e.start)) / 1000),
      },
      rate: 16000,
      amount: e.billable ? Math.round((16000 * (Date.parse(e.end) - Date.parse(e.start))) / 3_600_000) : 0,
      tags: e.tagIds.map((id) => ({ _id: id, name: TAGS.find((t) => t.id === id)!.name })),
      customFields: e.custom,
      isLocked: false,
    }));
  }
  async getEntry(_ws: string, id: string): Promise<ApiEntry> {
    const e = this.entries.get(id);
    if (!e) throw new ClockifyError('Not found', 404);
    return {
      id: e.id,
      description: '',
      projectId: e.projectId,
      taskId: e.taskId,
      billable: e.billable,
      tagIds: e.tagIds,
      isLocked: false,
      timeInterval: { start: e.start, end: e.end },
      customFieldValues: e.custom,
    };
  }
  async updateEntry(_ws: string, id: string, body: EntryUpdate) {
    if (this.updateDelayMs > 0) await new Promise((r) => setTimeout(r, this.updateDelayMs));
    this.updates.push({ id, body });
    const e = this.entries.get(id)!;
    Object.assign(e, {
      projectId: body.projectId,
      taskId: body.taskId,
      billable: body.billable,
      tagIds: body.tagIds,
      start: body.start,
      end: body.end,
      custom: body.customFields,
    });
  }
  async createEntry(): Promise<ApiEntry> {
    throw new Error('not used');
  }
  async listProjects() {
    return PROJECTS;
  }
  async listTasks(_ws: string, projectId: string) {
    return this.tasks[projectId] ?? [];
  }
  async listTags() {
    return TAGS;
  }
  async deleteEntry() {}
  async listProjectsForSync() {
    return [];
  }
}

describe('status billing (pure helpers)', () => {
  const rules: StatusBilling = { ...DEFAULT_STATUS_BILLING, enabled: true };

  it('feeServiceFor picks the longest matching prefix ignoring case and punctuation', () => {
    const fees = [
      { service: 'ABA Direct', fee: 'Cancellation Fee - ABA Generic' },
      { service: 'ABA Direct - Clinic', fee: 'Cancellation Fee - ABA Clinic' },
      { service: 'ABA Direct - In home', fee: 'Cancellation Fee - ABA In home' },
    ];
    expect(feeServiceFor('ABA Direct - Clinic (1:1)', fees)).toBe('Cancellation Fee - ABA Clinic');
    expect(feeServiceFor('aba direct in-home', fees)).toBe('Cancellation Fee - ABA In home');
    expect(feeServiceFor('ABA Direct - Community', fees)).toBe('Cancellation Fee - ABA Generic');
    expect(feeServiceFor('Speech Therapy', fees)).toBeNull();
    expect(feeServiceFor(null, fees)).toBeNull();
  });

  it('freeLeft handles day vs session modes, 0 allowed, and same day twice', () => {
    const dayRule: StatusBilling = { ...rules, freePerMonth: 1, freeCovers: 'day' };
    expect(freeLeft([], '2026-05-10', dayRule)).toBe(true);
    expect(freeLeft(['2026-05-10'], '2026-05-10', dayRule)).toBe(true);
    expect(freeLeft(['2026-05-10', '2026-05-10'], '2026-05-10', dayRule)).toBe(true);
    expect(freeLeft(['2026-05-10'], '2026-05-11', dayRule)).toBe(false);

    const twoDays: StatusBilling = { ...rules, freePerMonth: 2, freeCovers: 'day' };
    expect(freeLeft(['2026-05-10', '2026-05-10'], '2026-05-11', twoDays)).toBe(true);
    expect(freeLeft(['2026-05-10', '2026-05-11'], '2026-05-12', twoDays)).toBe(false);

    const sessionRule: StatusBilling = { ...rules, freePerMonth: 1, freeCovers: 'session' };
    expect(freeLeft([], '2026-05-10', sessionRule)).toBe(true);
    expect(freeLeft(['2026-05-10'], '2026-05-10', sessionRule)).toBe(false);

    const noneRule: StatusBilling = { ...rules, freePerMonth: 0, freeCovers: 'day' };
    expect(freeLeft([], '2026-05-10', noneRule)).toBe(false);
    expect(freeLeft(['2026-05-10'], '2026-05-10', noneRule)).toBe(false);
  });

  const orig = { taskId: 't-aba', billable: true };
  const unbilledOrig = { taskId: 't-aba', billable: false };
  const feeState = { taskId: 't-fee', billable: true };

  it.each([
    {
      name: 'more than 24h notice -> not billed, service unchanged, records undo',
      input: { picked: 'Cancellation - More than 24hr Notice (Non-Billable)', now: orig, before: null, isFee: false, feeTaskId: 't-fee', free: true },
      want: { taskId: 't-aba', billable: false, status: 'Cancellation - More than 24hr Notice (Non-Billable)', outcome: 'not_billed', before: orig },
    },
    {
      name: 'therapist cancellation -> not billed, service unchanged',
      input: { picked: 'Therapist Cancellation', now: orig, before: null, isFee: false, feeTaskId: 't-fee', free: true },
      want: { taskId: 't-aba', billable: false, status: 'Therapist Cancellation', outcome: 'not_billed', before: orig },
    },
    {
      name: 'late cancellation with free left -> free status, not billed',
      input: { picked: 'Cancellation - Less than 24hr Notice (Billable)', now: orig, before: null, isFee: false, feeTaskId: 't-fee', free: true },
      want: { taskId: 't-aba', billable: false, status: 'Free Emergency Cancellation', outcome: 'free', before: orig },
    },
    {
      name: 'late cancellation with no free left -> fee service, billable',
      input: { picked: 'Cancellation - Less than 24hr Notice (Billable)', now: orig, before: null, isFee: false, feeTaskId: 't-fee', free: false },
      want: { taskId: 't-fee', billable: true, status: 'Cancellation - Less than 24hr Notice (Billable)', outcome: 'fee', before: orig },
    },
    {
      name: 'late cancellation already non-billable -> stays non-billable, uses no free',
      input: { picked: 'No Show', now: unbilledOrig, before: null, isFee: false, feeTaskId: 't-fee', free: true },
      want: { taskId: 't-aba', billable: false, status: 'No Show', outcome: 'was_not_billed', before: null },
    },
    {
      name: 'late cancellation already on fee service -> keeps fee service, no undo',
      input: { picked: 'No Show', now: feeState, before: null, isFee: true, feeTaskId: null, free: false },
      want: { taskId: 't-fee', billable: true, status: 'No Show', outcome: 'fee', before: null },
    },
    {
      name: 'late cancellation without matching fee service -> billing untouched',
      input: { picked: 'No Show', now: orig, before: null, isFee: false, feeTaskId: null, free: false },
      want: { taskId: 't-aba', billable: true, status: 'No Show', outcome: 'no_fee_service', before: null },
    },
    {
      name: 'free status picked directly with free left -> free',
      input: { picked: 'Free Emergency Cancellation', now: orig, before: null, isFee: false, feeTaskId: 't-fee', free: true },
      want: { taskId: 't-aba', billable: false, status: 'Free Emergency Cancellation', outcome: 'free', before: orig },
    },
    {
      name: 'free status picked directly over limit -> free_over_limit',
      input: { picked: 'Free Emergency Cancellation', now: orig, before: null, isFee: false, feeTaskId: 't-fee', free: false },
      want: { taskId: 't-aba', billable: false, status: 'Free Emergency Cancellation', outcome: 'free_over_limit', before: orig },
    },
    {
      name: 'back to Completed with valid undo -> restored',
      input: { picked: 'Completed', now: feeState, before: orig, isFee: false, feeTaskId: 't-fee', free: false },
      want: { taskId: 't-aba', billable: true, status: 'Completed', outcome: 'restored', before: null },
    },
    {
      name: 'back to Completed without undo -> none',
      input: { picked: 'Completed', now: feeState, before: null, isFee: true, feeTaskId: null, free: false },
      want: { taskId: 't-fee', billable: true, status: 'Completed', outcome: 'none', before: null },
    },
    {
      name: 'switching from fee to more than 24h -> restores service, sets not billed',
      input: { picked: 'Cancellation - More than 24hr Notice (Non-Billable)', now: feeState, before: orig, isFee: false, feeTaskId: 't-fee', free: false },
      want: { taskId: 't-aba', billable: false, status: 'Cancellation - More than 24hr Notice (Non-Billable)', outcome: 'not_billed', before: orig },
    },
  ])('decideStatusBilling: $name', ({ input, want }) => {
    expect(decideStatusBilling(input, rules)).toEqual(want);
  });
});

describe('status billing (integration)', () => {
  let t: TestCtx;
  const fake = new FakeClockify();
  let owner: Record<string, string>;
  let noBill: Record<string, string>;
  let sched: Record<string, string>;

  beforeAll(async () => {
    t = await setup(
      {
        CLOCKIFY_API_KEY: 'key',
        CLOCKIFY_WORKSPACE_IDS: WS,
        CLOCKIFY_STATUS_FIELD_ID: STATUS_FIELD,
        CLINIC_TIME_ZONE: TZ,
      },
      null,
      fake,
    );
    await createUser(t.db, OWNER, { userId: null, via: 'cli' });
    await createUser(t.db, NO_BILL, { userId: null, via: 'cli' });
    await createUser(t.db, SCHEDULER, { userId: null, via: 'cli' });
    await t.db.query(`DELETE FROM role_permissions WHERE role = 'admin' AND permission IN ('billing.status', 'billing.read')`);
    owner = await signIn(t, OWNER.email, OWNER.password);
    noBill = await signIn(t, NO_BILL.email, NO_BILL.password);
    sched = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  });

  afterAll(async () => {
    await t.close();
  });

  const setPolicy = async (patch: Partial<StatusBilling>) => {
    const res = await t.app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: owner,
      payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, ...patch } },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as ClinicSettings;
  };

  const syncEntries = async (from = new Date('2026-04-01T00:00:00Z'), to = new Date('2026-07-01T00:00:00Z')) => {
    await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual', from, to });
  };

  const resetEntries = async (entries: Stored[]) => {
    fake.entries.clear();
    fake.tasks = structuredClone(INITIAL_TASKS);
    fake.updates = [];
    fake.updateDelayMs = 0;
    for (const e of entries) fake.entries.set(e.id, e);
    await t.db.query(`DELETE FROM clockify_time_entries`);
    await syncEntries();
  };

  const rowOf = async (clockifyId: string) => {
    const { rows } = await t.db.query<{
      id: string;
      clockify_task_id: string | null;
      task_name: string | null;
      billable: boolean;
      amount_cents: string | null;
      session_status: string | null;
      status_undo: unknown;
      start_at: Date;
      end_at: Date;
      clockify_project_id: string | null;
    }>(
      `SELECT id, clockify_task_id, task_name, billable, amount_cents, session_status, status_undo, start_at, end_at, clockify_project_id
         FROM clockify_time_entries WHERE clockify_id = $1`,
      [clockifyId],
    );
    return rows[0]!;
  };

  const patchStatus = async (
    clockifyId: string,
    status: string,
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = owner,
  ) => {
    const r = await rowOf(clockifyId);
    return t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${r.id}`,
      headers,
      payload: {
        projectId: r.clockify_project_id,
        taskId: r.clockify_task_id,
        start: r.start_at.toISOString(),
        end: r.end_at.toISOString(),
        tagIds: [],
        location: null,
        room: null,
        status,
        ...extra,
      },
    });
  };

  const entry = (id: string, opts: Partial<Stored> & { start: string; end: string }): Stored => ({
    id,
    projectId: 'p1',
    taskId: 't1aba',
    billable: true,
    tagIds: [],
    custom: [{ customFieldId: STATUS_FIELD, value: 'Completed' }],
    ...opts,
  });

  beforeEach(async () => {
    await setPolicy({ enabled: true });
    fake.updates = [];
    fake.updateDelayMs = 0;
    fake.tasks = structuredClone(INITIAL_TASKS);
  });

  it('settings save, validation, and audit (key only, never the value)', async () => {
    await setPolicy({ enabled: false });
    const getRes = await t.app.inject({ method: 'GET', url: '/api/settings', headers: sched });
    expect(getRes.statusCode).toBe(200);
    expect((getRes.json() as ClinicSettings).statusBilling).toEqual(DEFAULT_STATUS_BILLING);

    // Non-manager refused
    const denied = await t.app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: sched,
      payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, enabled: true } },
    });
    expect(denied.statusCode).toBe(403);

    // Validation rejects bad values
    const bad1 = await t.app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: owner,
      payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, freePerMonth: 99 } },
    });
    expect(bad1.statusCode).toBe(400);
    const bad2 = await t.app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: owner,
      payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, freeCovers: 'week' } },
    });
    expect(bad2.statusCode).toBe(400);
    const bad3 = await t.app.inject({
      method: 'PUT',
      url: '/api/settings',
      headers: owner,
      payload: { statusBilling: { ...DEFAULT_STATUS_BILLING, extraKey: 1 } },
    });
    expect(bad3.statusCode).toBe(400);

    // Save custom policy and verify audit has key only, no values
    const custom: StatusBilling = { ...DEFAULT_STATUS_BILLING, enabled: true, freePerMonth: 2, freeCovers: 'session' };
    const saved = await t.app.inject({ method: 'PUT', url: '/api/settings', headers: owner, payload: { statusBilling: custom } });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as ClinicSettings).statusBilling).toEqual(custom);

    const { rows: auditRows } = await t.db.query<{ metadata: any }>(
      `SELECT metadata FROM audit_log WHERE action = 'settings.updated' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.metadata).toEqual({ changed: ['statusBilling'] });
    expect(JSON.stringify(auditRows[0]!.metadata)).not.toContain('Free Emergency');
  });

  it('disabled policy changes only the status and writes no undo', async () => {
    await setPolicy({ enabled: false });
    await resetEntries([entry('e1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' })]);

    const res = await patchStatus('e1', 'Cancellation - Less than 24hr Notice (Billable)');
    expect(res.statusCode).toBe(200);
    const row = await rowOf('e1');
    expect(row.session_status).toBe('Cancellation - Less than 24hr Notice (Billable)');
    expect(row.billable).toBe(true);
    expect(row.clockify_task_id).toBe('t1aba');
    expect(row.status_undo).toBeNull();
  });

  it('more-than-24h and therapist cancellation set billable=false, amount=0, keep service', async () => {
    await resetEntries([
      entry('e1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('e2', { start: '2026-05-11T14:00:00Z', end: '2026-05-11T15:00:00Z' }),
    ]);

    const r1 = await patchStatus('e1', 'Cancellation - More than 24hr Notice (Non-Billable)');
    expect(r1.statusCode).toBe(200);
    const row1 = await rowOf('e1');
    expect(row1.session_status).toBe('Cancellation - More than 24hr Notice (Non-Billable)');
    expect(row1.billable).toBe(false);
    expect(Number(row1.amount_cents)).toBe(0);
    expect(row1.clockify_task_id).toBe('t1aba');
    expect(row1.status_undo).toEqual({
      before: { taskId: 't1aba', billable: true },
      after: { taskId: 't1aba', billable: false },
    });

    const r2 = await patchStatus('e2', 'Therapist Cancellation');
    expect(r2.statusCode).toBe(200);
    const row2 = await rowOf('e2');
    expect(row2.session_status).toBe('Therapist Cancellation');
    expect(row2.billable).toBe(false);
    expect(Number(row2.amount_cents)).toBe(0);
    expect(row2.clockify_task_id).toBe('t1aba');
  });

  it('first late -> free, same day second -> free (day mode), other day -> fee, other client unaffected, No Show same as late', async () => {
    await resetEntries([
      entry('c1d1a', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('c1d1b', { start: '2026-05-10T17:00:00Z', end: '2026-05-10T18:00:00Z' }),
      entry('c1d2', { start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
      entry('c1d3', { start: '2026-05-13T14:00:00Z', end: '2026-05-13T15:00:00Z' }),
      entry('c2d1', { projectId: 'p2', taskId: 't2aba', start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
    ]);

    // 1st late on May 10 -> Free Emergency Cancellation + not billed
    const r1 = await patchStatus('c1d1a', 'Cancellation - Less than 24hr Notice (Billable)');
    expect(r1.statusCode).toBe(200);
    const row1 = await rowOf('c1d1a');
    expect(row1.session_status).toBe('Free Emergency Cancellation');
    expect(row1.billable).toBe(false);
    expect(row1.clockify_task_id).toBe('t1aba');

    // 2nd late on same day May 10 -> still Free in 'day' mode
    const r1b = await patchStatus('c1d1b', 'No Show');
    expect(r1b.statusCode).toBe(200);
    const row1b = await rowOf('c1d1b');
    expect(row1b.session_status).toBe('Free Emergency Cancellation');
    expect(row1b.billable).toBe(false);
    expect(row1b.clockify_task_id).toBe('t1aba');

    // 3rd late on different day May 12 -> fee service + billable
    const r2 = await patchStatus('c1d2', 'Cancellation - Less than 24hr Notice (Billable)');
    expect(r2.statusCode).toBe(200);
    const row2 = await rowOf('c1d2');
    expect(row2.session_status).toBe('Cancellation - Less than 24hr Notice (Billable)');
    expect(row2.billable).toBe(true);
    expect(row2.clockify_task_id).toBe('t1feeaba');
    expect(row2.task_name).toBe('Cancellation Fee - ABA Clinic');

    // No Show on different day May 13 -> also fee service + billable
    const r3 = await patchStatus('c1d3', 'No Show');
    expect(r3.statusCode).toBe(200);
    const row3 = await rowOf('c1d3');
    expect(row3.session_status).toBe('No Show');
    expect(row3.billable).toBe(true);
    expect(row3.clockify_task_id).toBe('t1feeaba');

    // Other client is unaffected and gets their own free cancellation
    const rc2 = await patchStatus('c2d1', 'No Show');
    expect(rc2.statusCode).toBe(200);
    const rowc2 = await rowOf('c2d1');
    expect(rowc2.session_status).toBe('Free Emergency Cancellation');
    expect(rowc2.billable).toBe(false);
    expect(rowc2.clockify_task_id).toBe('t2aba');
  });

  it('unticked: the fee applies and the free one is kept; the answers say what happened and what is left', async () => {
    const LATE = 'Cancellation - Less than 24hr Notice (Billable)';
    await resetEntries([
      entry('uf1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('uf2', { start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
      entry('uf2b', { start: '2026-05-12T17:00:00Z', end: '2026-05-12T18:00:00Z' }),
      entry('uf3', { start: '2026-05-14T14:00:00Z', end: '2026-05-14T15:00:00Z' }),
    ]);
    const id1 = (await rowOf('uf1')).id;
    const preview = async (id: string, useFree?: boolean, status = LATE) =>
      (await t.app.inject({ method: 'POST', url: '/api/appointments/status-preview', headers: owner, payload: { ids: [id], status, useFree } })).json().sessions[0];
    expect(await preview(id1)).toMatchObject({ outcome: 'free', free: { left: true, usedOn: null } });
    expect(await preview(id1, false)).toMatchObject({ outcome: 'fee', free: { left: true, usedOn: null } });

    const kept = await patchStatus('uf1', LATE, { useFree: false });
    expect(kept.json().cancellations).toEqual([{ id: id1, outcome: 'fee', day: '2026-05-10', freeLeft: 1, sameDay: false }]);
    expect(await rowOf('uf1')).toMatchObject({ session_status: LATE, billable: true, clockify_task_id: 't1feeaba' });
    const { rows } = await t.db.query<{ metadata: any }>(`SELECT metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [id1]);
    expect(rows[0]!.metadata).toMatchObject({ policy: 'fee', freeDeclined: true });

    // The kept one is still there for the next, and covers the whole day.
    expect((await patchStatus('uf2', 'No Show')).json().cancellations).toMatchObject([{ outcome: 'free', freeLeft: 0, sameDay: false }]);
    expect((await patchStatus('uf2b', 'No Show')).json().cancellations).toMatchObject([{ outcome: 'free', freeLeft: 0, sameDay: true }]);
    expect(await preview((await rowOf('uf3')).id)).toMatchObject({ outcome: 'fee', free: { left: false, usedOn: '2026-05-12' } });
    expect((await patchStatus('uf3', 'No Show')).json().cancellations).toMatchObject([{ outcome: 'fee', freeLeft: 0 }]);
    // Not a late one: nothing to choose, nothing to say.
    expect((await preview((await rowOf('uf3')).id, undefined, 'Completed')).free).toBeNull();
    expect((await patchStatus('uf3', 'Completed')).json().cancellations).toBeUndefined();

    // Off: the tick does nothing.
    await setPolicy({ enabled: false });
    const off = await patchStatus('uf3', LATE, { useFree: false });
    expect(off.json().cancellations).toBeUndefined();
    expect((await rowOf('uf3')).clockify_task_id).toBe('t1aba');
  });

  it('bulk: unticked keeps every free one, ticked says who used theirs; useFree alone is no change', async () => {
    await resetEntries([
      entry('bf1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('bf2', { start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
      entry('bf3', { projectId: 'p2', taskId: 't2aba', start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
    ]);
    const ids = await Promise.all(['bf1', 'bf2', 'bf3'].map(async (k) => (await rowOf(k)).id));
    const bulk = (changes: object) => t.app.inject({ method: 'POST', url: '/api/appointments/bulk-update', headers: owner, payload: { ids, changes } });
    expect((await bulk({ useFree: false })).statusCode).toBe(400);
    const none = (await bulk({ status: 'No Show', useFree: false })).json();
    expect(none.cancellations.map((c: any) => [c.outcome, c.freeLeft])).toEqual([['fee', 1], ['fee', 1], ['fee', 1]]);
    await bulk({ status: 'Completed' });
    const used = (await bulk({ status: 'No Show' })).json();
    expect(Object.fromEntries(used.cancellations.map((c: any) => [c.id, c.outcome]))).toEqual({ [ids[0]!]: 'free', [ids[1]!]: 'fee', [ids[2]!]: 'free' });
  });

  it('session mode gives free only to one session even on the same day', async () => {
    await setPolicy({ enabled: true, freePerMonth: 1, freeCovers: 'session' });
    await resetEntries([
      entry('s1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('s2', { start: '2026-05-10T17:00:00Z', end: '2026-05-10T18:00:00Z' }),
    ]);

    expect((await patchStatus('s1', 'Cancellation - Less than 24hr Notice (Billable)')).statusCode).toBe(200);
    expect((await rowOf('s1')).session_status).toBe('Free Emergency Cancellation');

    expect((await patchStatus('s2', 'Cancellation - Less than 24hr Notice (Billable)')).statusCode).toBe(200);
    const r2 = await rowOf('s2');
    expect(r2.session_status).toBe('Cancellation - Less than 24hr Notice (Billable)');
    expect(r2.clockify_task_id).toBe('t1feeaba');
    expect(r2.billable).toBe(true);
  });

  it('month boundary in clinic time zone: 2026-05-01T02:00Z belongs to April in Toronto', async () => {
    await resetEntries([
      // 2026-05-01T02:00:00Z = 2026-04-30 22:00 EDT (April!)
      entry('apr-late', {
        start: '2026-05-01T02:00:00Z',
        end: '2026-05-01T03:00:00Z',
        billable: false,
        custom: [{ customFieldId: STATUS_FIELD, value: 'Free Emergency Cancellation' }],
      }),
      // 2026-04-15T14:00:00Z = April -> should see apr-late and get fee
      entry('apr-other', { start: '2026-04-15T14:00:00Z', end: '2026-04-15T15:00:00Z' }),
      // 2026-05-01T14:00:00Z = May 1 10:00 EDT (May!) -> should NOT see apr-late and gets free
      entry('may-first', { start: '2026-05-01T14:00:00Z', end: '2026-05-01T15:00:00Z' }),
    ]);

    expect((await patchStatus('apr-other', 'No Show')).statusCode).toBe(200);
    expect((await rowOf('apr-other')).clockify_task_id).toBe('t1feeaba');

    expect((await patchStatus('may-first', 'No Show')).statusCode).toBe(200);
    const mayRow = await rowOf('may-first');
    expect(mayRow.session_status).toBe('Free Emergency Cancellation');
    expect(mayRow.billable).toBe(false);
  });

  it('legacy tag starting with freeStatus counts as used in the same month', async () => {
    await resetEntries([
      entry('legacy', {
        start: '2026-05-03T14:00:00Z',
        end: '2026-05-03T15:00:00Z',
        billable: false,
        tagIds: ['g1'], // 'Free Emergency Cancellation (Legacy)'
        custom: [],
      }),
      entry('later', { start: '2026-05-20T14:00:00Z', end: '2026-05-20T15:00:00Z' }),
    ]);

    expect((await patchStatus('later', 'No Show')).statusCode).toBe(200);
    const r = await rowOf('later');
    expect(r.session_status).toBe('No Show');
    expect(r.clockify_task_id).toBe('t1feeaba');
    expect(r.billable).toBe(true);

    // With a status, the status counts: a session that went ahead used no free one, whatever its tag says.
    await t.db.query(`UPDATE clockify_time_entries SET session_status = 'Completed' WHERE clockify_id = 'legacy'`);
    await t.db.query(`UPDATE clockify_time_entries SET session_status = NULL, status_undo = NULL WHERE clockify_id = 'later'`);
    const preview = await t.app.inject({ method: 'POST', url: '/api/appointments/status-preview', headers: owner, payload: { ids: [r.id], status: 'No Show' } });
    expect(preview.json().sessions[0]).toMatchObject({ free: { left: true, usedOn: null } });
  });

  it('already non-billable stays non-billable and uses no free one; no fee service leaves billing untouched', async () => {
    await resetEntries([
      entry('unbilled', { start: '2026-05-05T14:00:00Z', end: '2026-05-05T15:00:00Z', billable: false }),
      entry('billed', { start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z', billable: true }),
      entry('nofee1', { projectId: 'p3', taskId: 't3aba', start: '2026-05-05T14:00:00Z', end: '2026-05-05T15:00:00Z' }),
      entry('nofee2', { projectId: 'p3', taskId: 't3aba', start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
    ]);

    // Already non-billable -> stays 'No Show', billable=false, uses no free one
    expect((await patchStatus('unbilled', 'No Show')).statusCode).toBe(200);
    const u = await rowOf('unbilled');
    expect(u.session_status).toBe('No Show');
    expect(u.billable).toBe(false);
    expect(u.status_undo).toBeNull();

    // Subsequent billed session of the same client still gets the free one
    expect((await patchStatus('billed', 'No Show')).statusCode).toBe(200);
    expect((await rowOf('billed')).session_status).toBe('Free Emergency Cancellation');

    // Client with no fee service: first gets free, second leaves service & billable untouched
    expect((await patchStatus('nofee1', 'No Show')).statusCode).toBe(200);
    expect((await rowOf('nofee1')).session_status).toBe('Free Emergency Cancellation');
    expect((await patchStatus('nofee2', 'No Show')).statusCode).toBe(200);
    const nf2 = await rowOf('nofee2');
    expect(nf2.session_status).toBe('No Show');
    expect(nf2.clockify_task_id).toBe('t3aba');
    expect(nf2.billable).toBe(true);
    expect(nf2.status_undo).toBeNull();
  });

  it('back to Completed restores service and billing and clears undo; later manual change disables restore; manual override in same request wins', async () => {
    await setPolicy({ enabled: true, freePerMonth: 0 });
    await resetEntries([
      entry('e1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('e2', { start: '2026-05-11T14:00:00Z', end: '2026-05-11T15:00:00Z' }),
      entry('e3', { start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
    ]);

    // e1: fee -> Completed restores original service & billing and clears status_undo
    expect((await patchStatus('e1', 'No Show')).statusCode).toBe(200);
    expect((await rowOf('e1')).clockify_task_id).toBe('t1feeaba');
    expect((await rowOf('e1')).status_undo).not.toBeNull();

    // An edit that doesn't touch status leaves status_undo alone
    const e1Row = await rowOf('e1');
    const locEdit = await t.app.inject({
      method: 'PATCH',
      url: `/api/appointments/${e1Row.id}`,
      headers: owner,
      payload: {
        projectId: 'p1',
        taskId: e1Row.clockify_task_id,
        start: e1Row.start_at.toISOString(),
        end: e1Row.end_at.toISOString(),
        tagIds: [],
        location: 'Main Clinic',
        room: null,
      },
    });
    expect(locEdit.statusCode).toBe(200);
    expect((await rowOf('e1')).status_undo).not.toBeNull();

    // Back to Completed -> restores service & billing and clears status_undo
    expect((await patchStatus('e1', 'Completed')).statusCode).toBe(200);
    const e1Restored = await rowOf('e1');
    expect(e1Restored.session_status).toBe('Completed');
    expect(e1Restored.clockify_task_id).toBe('t1aba');
    expect(e1Restored.billable).toBe(true);
    expect(e1Restored.status_undo).toBeNull();

    // e2: fee -> manual billable=false in separate request -> back to Completed does NOT restore
    expect((await patchStatus('e2', 'No Show')).statusCode).toBe(200);
    const e2Row = await rowOf('e2');
    expect(
      (
        await t.app.inject({
          method: 'PATCH',
          url: `/api/appointments/${e2Row.id}`,
          headers: owner,
          payload: {
            projectId: 'p1',
            taskId: e2Row.clockify_task_id,
            start: e2Row.start_at.toISOString(),
            end: e2Row.end_at.toISOString(),
            billable: false,
            tagIds: [],
            location: null,
            room: null,
          },
        })
      ).statusCode,
    ).toBe(200);
    expect((await patchStatus('e2', 'Completed')).statusCode).toBe(200);
    const e2After = await rowOf('e2');
    expect(e2After.clockify_task_id).toBe('t1feeaba');
    expect(e2After.billable).toBe(false);
    expect(e2After.status_undo).toBeNull();

    // e3: manual service/billable in the same request as status wins and clears status_undo
    expect((await patchStatus('e3', 'No Show', { taskId: 't1slp', billable: false })).statusCode).toBe(200);
    const e3After = await rowOf('e3');
    expect(e3After.session_status).toBe('No Show');
    expect(e3After.clockify_task_id).toBe('t1slp');
    expect(e3After.billable).toBe(false);
    expect(e3After.status_undo).toBeNull();
  });

  it('free_status_missing returns 409 and saves nothing; service_gone returns 409 and saves nothing', async () => {
    await resetEntries([
      entry('e1', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      // Archived original task: not in active tasks, so task_name fallback finds the fee rule,
      // and restoring back to Completed throws 409 service_gone.
      entry('e-old', { taskId: 't1old', start: '2026-05-11T14:00:00Z', end: '2026-05-11T15:00:00Z' }),
    ]);

    // Configure a freeStatus that isn't an option in Clockify
    await setPolicy({ enabled: true, freeStatus: 'Not A Clockify Option' });
    const missing = await patchStatus('e1', 'No Show');
    expect(missing.statusCode).toBe(409);
    expect(missing.json().error.code).toBe('free_status_missing');
    expect(missing.json().error.message).toBe('The free cancellation status isn’t a choice in Clockify. Check Settings → Cancellations.');
    expect(fake.updates).toHaveLength(0);
    expect((await rowOf('e1')).session_status).toBe('Completed');

    // Charge fee on e-old (archived task falls back to row.task_name to find fee service), then try to restore
    await setPolicy({ enabled: true, freePerMonth: 0 });
    expect((await patchStatus('e-old', 'No Show')).statusCode).toBe(200);
    expect((await rowOf('e-old')).clockify_task_id).toBe('t1feeaba');
    const updatesBefore = fake.updates.length;

    const gone = await patchStatus('e-old', 'Completed');
    expect(gone.statusCode).toBe(409);
    expect(gone.json().error.code).toBe('service_gone');
    expect(gone.json().error.message).toBe('The session’s original service isn’t active in Clockify any more. Pick the service yourself.');
    expect(fake.updates).toHaveLength(updatesBefore);
    expect((await rowOf('e-old')).clockify_task_id).toBe('t1feeaba');
  });

  it('changing start date in PATCH uses the new start date for the monthly free check', async () => {
    await resetEntries([
      // Already used free in May
      entry('may-used', {
        start: '2026-05-05T14:00:00Z',
        end: '2026-05-05T15:00:00Z',
        billable: false,
        custom: [{ customFieldId: STATUS_FIELD, value: 'Free Emergency Cancellation' }],
      }),
      // Originally in May, moved to June in the same PATCH as status -> June has free left!
      entry('moved', { start: '2026-05-20T14:00:00Z', end: '2026-05-20T15:00:00Z' }),
    ]);

    const res = await patchStatus('moved', 'No Show', {
      start: '2026-06-05T14:00:00Z',
      end: '2026-06-05T15:00:00Z',
    });
    expect(res.statusCode).toBe(200);
    const after = await rowOf('moved');
    expect(after.session_status).toBe('Free Emergency Cancellation');
    expect(after.billable).toBe(false);
  });

  it('bulk two late ones for same client: earliest gets free, later gets fee, results in request order', async () => {
    await resetEntries([
      entry('early', { start: '2026-05-05T14:00:00Z', end: '2026-05-05T15:00:00Z' }),
      entry('late', { start: '2026-05-20T14:00:00Z', end: '2026-05-20T15:00:00Z' }),
    ]);
    const earlyRow = await rowOf('early');
    const lateRow = await rowOf('late');

    // Send late BEFORE early in request order; earliest must still get the free one
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/bulk-update',
      headers: owner,
      payload: { ids: [lateRow.id, earlyRow.id], changes: { status: 'Cancellation - Less than 24hr Notice (Billable)' } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().results.map((r: any) => r.id)).toEqual([lateRow.id, earlyRow.id]);
    expect(res.json().updated).toBe(2);

    const earlyAfter = await rowOf('early');
    const lateAfter = await rowOf('late');
    expect(earlyAfter.session_status).toBe('Free Emergency Cancellation');
    expect(earlyAfter.billable).toBe(false);
    expect(earlyAfter.clockify_task_id).toBe('t1aba');

    expect(lateAfter.session_status).toBe('Cancellation - Less than 24hr Notice (Billable)');
    expect(lateAfter.billable).toBe(true);
    expect(lateAfter.clockify_task_id).toBe('t1feeaba');
  });

  it('two parallel PATCHes for same client on different days give only one free cancellation', async () => {
    await resetEntries([
      entry('par1', { start: '2026-05-05T14:00:00Z', end: '2026-05-05T15:00:00Z' }),
      entry('par2', { start: '2026-05-15T14:00:00Z', end: '2026-05-15T15:00:00Z' }),
    ]);
    fake.updateDelayMs = 40;

    const [r1, r2] = await Promise.all([
      patchStatus('par1', 'Cancellation - Less than 24hr Notice (Billable)'),
      patchStatus('par2', 'Cancellation - Less than 24hr Notice (Billable)'),
    ]);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);

    const rows = [await rowOf('par1'), await rowOf('par2')];
    const freeCount = rows.filter((r) => r.session_status === 'Free Emergency Cancellation' && !r.billable).length;
    const feeCount = rows.filter((r) => r.clockify_task_id === 't1feeaba' && r.billable).length;
    expect(freeCount).toBe(1);
    expect(feeCount).toBe(1);
  });

  it('no-billing user triggers policy and sees no billing words in preview or response', async () => {
    await resetEntries([
      entry('nb1', { start: '2026-05-05T14:00:00Z', end: '2026-05-05T15:00:00Z' }),
      entry('nb2', { start: '2026-05-12T14:00:00Z', end: '2026-05-12T15:00:00Z' }),
      entry('nb3', { start: '2026-05-18T14:00:00Z', end: '2026-05-18T15:00:00Z', billable: false }),
    ]);
    const [r1, r2, r3] = await Promise.all([rowOf('nb1'), rowOf('nb2'), rowOf('nb3')]);

    // Preview More than 24hr -> outcome 'not_billed' masked to 'none', status stripped
    const prevNotBilled = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/status-preview',
      headers: noBill,
      payload: { ids: [r1.id], status: 'Cancellation - More than 24hr Notice' },
    });
    expect(prevNotBilled.statusCode).toBe(200);
    expect(prevNotBilled.json()).toEqual({
      enabled: true,
      sessions: [{ id: r1.id, outcome: 'none', status: 'Cancellation - More than 24hr Notice', service: null, free: null }],
    });
    expect(prevNotBilled.body.toLowerCase()).not.toContain('bill');

    // Preview Less than 24hr: nb1 is free, nb2 a fee. nb3 isn't billed, but reads like any other so the answer can't tell them.
    const prevLate = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/status-preview',
      headers: noBill,
      payload: { ids: [r2.id, r1.id, r3.id], status: 'Cancellation - Less than 24hr Notice' },
    });
    expect(prevLate.statusCode).toBe(200);
    expect(prevLate.json()).toEqual({
      enabled: true,
      sessions: [
        { id: r2.id, outcome: 'fee', status: 'Cancellation - Less than 24hr Notice', service: 'Cancellation Fee - ABA Clinic', free: { left: false, usedOn: '2026-05-05' } },
        { id: r1.id, outcome: 'free', status: 'Free Emergency Cancellation', service: null, free: { left: true, usedOn: null } },
        { id: r3.id, outcome: 'fee', status: 'Cancellation - Less than 24hr Notice', service: 'Cancellation Fee - ABA Clinic', free: { left: false, usedOn: '2026-05-05' } },
      ],
    });
    expect(prevLate.body.toLowerCase()).not.toContain('bill');

    // Trigger PATCH as no-billing user (omits billable) -> policy still sets billable=false on nb1
    const saved1 = await patchStatus('nb1', 'Cancellation - Less than 24hr Notice', {}, noBill);
    expect(saved1.statusCode).toBe(200);
    expect(saved1.json().billable).toBeNull();
    expect(saved1.json().savedStatus).toBe('Free Emergency Cancellation');
    expect(JSON.stringify(saved1.json().status).toLowerCase()).not.toContain('bill');
    expect((await rowOf('nb1')).billable).toBe(false);
    expect((await rowOf('nb1')).session_status).toBe('Free Emergency Cancellation');

    // Trigger PATCH on nb2 as no-billing user -> fee service + billable=true in DB, stripped in response
    const saved2 = await patchStatus('nb2', 'Cancellation - Less than 24hr Notice', {}, noBill);
    expect(saved2.statusCode).toBe(200);
    expect(saved2.json().billable).toBeNull();
    expect(saved2.json().savedStatus).toBe('Cancellation - Less than 24hr Notice');
    expect(saved2.json().serviceName).toBe('Cancellation Fee - ABA Clinic');
    expect(JSON.stringify(saved2.json().status).toLowerCase()).not.toContain('bill');
    expect((await rowOf('nb2')).clockify_task_id).toBe('t1feeaba');
  });

  it('preview writes nothing, ignores unknown ids, matches what saving does, and audits counts only', async () => {
    await resetEntries([
      entry('p1s1', { start: '2026-05-05T14:00:00Z', end: '2026-05-05T15:00:00Z' }),
      entry('p1s2', { start: '2026-05-15T14:00:00Z', end: '2026-05-15T15:00:00Z' }),
    ]);
    const [s1, s2] = await Promise.all([rowOf('p1s1'), rowOf('p1s2')]);
    const unknownId = '11111111-1111-4111-8111-111111111111';

    const previewRes = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/status-preview',
      headers: owner,
      payload: { ids: [s2.id, unknownId, s1.id], status: 'Cancellation - Less than 24hr Notice (Billable)' },
    });
    expect(previewRes.statusCode).toBe(200);
    const preview = previewRes.json() as StatusPreviewResponse;
    expect(preview).toEqual({
      enabled: true,
      sessions: [
        {
          id: s2.id,
          outcome: 'fee',
          status: 'Cancellation - Less than 24hr Notice (Billable)',
          service: 'Cancellation Fee - ABA Clinic',
          free: { left: false, usedOn: '2026-05-05' },
        },
        {
          id: s1.id,
          outcome: 'free',
          status: 'Free Emergency Cancellation',
          service: null,
          free: { left: true, usedOn: null },
        },
      ],
    });
    // Nothing written to Clockify or DB
    expect(fake.updates).toHaveLength(0);
    expect((await rowOf('p1s1')).session_status).toBe('Completed');
    expect((await rowOf('p1s2')).session_status).toBe('Completed');

    // Audit recorded counts only
    const { rows: previewAudits } = await t.db.query<{ metadata: any }>(
      `SELECT metadata FROM audit_log WHERE action = 'appointments.status_previewed' ORDER BY id DESC LIMIT 1`,
    );
    expect(previewAudits[0]!.metadata).toEqual({ requested: 3, found: 2 });

    // Now actually bulk-save and confirm outcomes match preview
    const bulkRes = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/bulk-update',
      headers: owner,
      payload: { ids: [s2.id, s1.id], changes: { status: 'Cancellation - Less than 24hr Notice (Billable)' } },
    });
    expect(bulkRes.statusCode).toBe(200);
    expect((await rowOf('p1s1')).session_status).toBe('Free Emergency Cancellation');
    expect((await rowOf('p1s1')).clockify_task_id).toBe('t1aba');
    expect((await rowOf('p1s2')).session_status).toBe('Cancellation - Less than 24hr Notice (Billable)');
    expect((await rowOf('p1s2')).task_name).toBe('Cancellation Fee - ABA Clinic');

    // Check appointment.updated audit metadata: changed + policy outcome, no names or values
    const { rows: editAudits } = await t.db.query<{ entity_id: string; metadata: any }>(
      `SELECT entity_id, metadata FROM audit_log WHERE action = 'appointment.updated' AND entity_id = ANY($1::text[]) ORDER BY id`,
      [[s1.id, s2.id]],
    );
    const byEntity = new Map(editAudits.map((a) => [a.entity_id, a.metadata]));
    expect(byEntity.get(s1.id).changed).toEqual(expect.arrayContaining(['billable', 'status']));
    expect(byEntity.get(s1.id).policy).toBe('free');
    expect(byEntity.get(s2.id).changed).toEqual(expect.arrayContaining(['service', 'status']));
    expect(byEntity.get(s2.id).policy).toBe('fee');
    expect(JSON.stringify(editAudits)).not.toContain('Cancellation');
    expect(JSON.stringify(editAudits)).not.toContain('Client One');
  });

  it('Clockify sync does not apply cancellation policy and preserves status_undo', async () => {
    await setPolicy({ enabled: true, freePerMonth: 0 });
    await resetEntries([
      entry('in-app', { start: '2026-05-10T14:00:00Z', end: '2026-05-10T15:00:00Z' }),
      entry('in-clockify', {
        start: '2026-05-11T14:00:00Z',
        end: '2026-05-11T15:00:00Z',
        billable: true,
        taskId: 't1aba',
        custom: [{ customFieldId: STATUS_FIELD, value: 'Cancellation - More than 24hr Notice (Non-Billable)' }],
      }),
    ]);

    // Sync brought in 'in-clockify' with More than 24h status, billable=true -> sync must NOT change billing
    const syncedOnly = await rowOf('in-clockify');
    expect(syncedOnly.session_status).toBe('Cancellation - More than 24hr Notice (Non-Billable)');
    expect(syncedOnly.billable).toBe(true);
    expect(syncedOnly.status_undo).toBeNull();

    // Edit 'in-app' here so status_undo is set, then run sync again -> status_undo must be kept
    expect((await patchStatus('in-app', 'No Show')).statusCode).toBe(200);
    const undoBeforeSync = (await rowOf('in-app')).status_undo;
    expect(undoBeforeSync).toEqual({
      before: { taskId: 't1aba', billable: true },
      after: { taskId: 't1feeaba', billable: true },
    });

    await syncEntries();
    expect((await rowOf('in-app')).status_undo).toEqual(undoBeforeSync);

    // Restoring after sync still works
    expect((await patchStatus('in-app', 'Completed')).statusCode).toBe(200);
    expect((await rowOf('in-app')).clockify_task_id).toBe('t1aba');
    expect((await rowOf('in-app')).status_undo).toBeNull();
  });

  it('demo Clockify includes Therapist Cancellation and all 6 cancellation fee tasks with stable alphanumeric ids', async () => {
    const demo = demoClockify(t.db);
    const fields = await demo.listCustomFields('demo');
    const statusField = fields.find((f) => f.id === 'demo-status-field');
    expect(statusField?.allowedValues).toContain('Therapist Cancellation');

    const tasks = await demo.listTasks('demo', 'nonexistent-project');
    const names = tasks.map((x) => x.name);
    for (const fee of [
      'Cancellation Fee - ABA Clinic',
      'Cancellation Fee - ABA In home',
      'Cancellation Fee - ABA Online',
      'Cancellation Fee - Supervision',
      'Cancellation Fee - OT',
      'Cancellation Fee - SLP',
    ]) {
      expect(names).toContain(fee);
    }
    for (const task of tasks) {
      expect(task.id).toMatch(/^[a-zA-Z0-9]{1,64}$/);
    }
    expect(await demo.listTasks('demo', 'nonexistent-project')).toEqual(tasks);
  });
});
