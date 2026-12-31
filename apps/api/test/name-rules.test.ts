import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_NAME_RULES as R,
  isAssistantService,
  canAddTag,
  isCancelledSession,
  isFeeService,
  nameRulesSchema,
  normName,
  sessionSetting,
  type ClinicSettings,
  type NameRules,
} from '@vitalhis/shared';
import { cancelledSql, startsWithAnySql } from '../src/lib/clinic-settings.ts';
import { fillServicesFromReport } from '../src/clockify/services-fill.ts';
import { withTransaction } from '../src/db/pool.ts';
import { createUser } from '../src/users/create.ts';
import { setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-name-rules';
const pw = 'password-1234';
const ADMIN = { email: 'admin@example.test', name: 'Admin', role: 'admin' as const, password: pw };
const SCHEDULER = { email: 'sched@example.test', name: 'Sched', role: 'scheduler' as const, password: pw };

let t: TestCtx;
const h: Record<string, Record<string, string>> = {};
const req = (method: 'GET' | 'PUT', url: string, headers: Record<string, string>, payload?: unknown) =>
  t.app.inject({ method, url, headers, ...(payload !== undefined ? { payload: payload as object } : {}) });

const custom: NameRules = {
  ...R,
  assistantService: 'Behaviour Assistant',
  cancellationTags: ['No show', 'Cancel'],
  feeServices: ['Parking fee'],
  settingWords: { ...R.settingWords, in_home: ['Home visit'] },
  settingTags: { ...R.settingTags, school: ['School', 'Daycare'] },
};

beforeAll(async () => {
  t = await setup({ CLOCKIFY_WORKSPACE_IDS: WS });
  for (const u of [ADMIN, SCHEDULER]) {
    await createUser(t.db, u, { userId: null, via: 'cli' });
    h[u.role] = await signIn(t, u.email, u.password);
  }
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Clinic')`, [WS]);
});
afterAll(async () => t?.close());

describe('name rules (shared helpers)', () => {
  it('compare names ignoring case and punctuation', () => {
    expect(normName('  ABA Direct - In-Home ')).toBe('aba direct in home');
    expect(isAssistantService('therapy  assistance', R)).toBe(true);
    expect(isAssistantService('Therapy Assistance - Clinic', R)).toBe(false);
    expect(isAssistantService(null, R)).toBe(false);
  });

  it('read cancellations, fees and settings as the old fixed rules did by default', () => {
    expect(isCancelledSession('Cancellation Fee - ABA', [], R)).toBe(true);
    expect(isCancelledSession('ABA Direct - Clinic', ['Cancellation - 24hr Notice (Non-Billable)'], R)).toBe(true);
    expect(isCancelledSession('ABA Direct - Clinic', ['Unit 411'], R)).toBe(false);
    // With a status, the status decides and the tag is ignored.
    expect(isCancelledSession('ABA Direct - Clinic', ['Cancellation - 24hr Notice (Non-Billable)'], R, 'Completed')).toBe(false);
    expect(isCancelledSession('ABA Direct - Clinic', [], R, 'Therapist Cancellation')).toBe(true);
    expect([canAddTag('community', R), canAddTag('Holiday', R), canAddTag('Coverage', R)]).toEqual([true, false, false]);
    expect(isFeeService('Late pick up', R)).toBe(true);
    expect(isFeeService('Late Pickup Fee', R)).toBe(true);
    expect(isFeeService('ABA Direct', R)).toBe(false);
    expect(sessionSetting('ABA Direct - Inhome', [], R)).toBe('in_home');
    expect(sessionSetting('Speech Therapy (Clinic)', [], R)).toBe('clinic');
    expect(sessionSetting('Clinical Supervision', [], R)).toBeNull(); // whole words only
    expect(sessionSetting('Cancellation fee - Clinic', [], R)).toBeNull();
  });

  it('follow the clinic’s own rules', () => {
    expect(isAssistantService('Behaviour Assistant', custom)).toBe(true);
    expect(isAssistantService('Therapy Assistance', custom)).toBe(false);
    expect(isCancelledSession('ABA', ['No-show'], custom)).toBe(true);
    expect(isFeeService('Parking Fee', custom)).toBe(true);
    expect(sessionSetting('ABA - Home Visit', [], custom)).toBe('in_home');
    expect(sessionSetting('ABA - In home', [], custom)).toBeNull();
    expect(sessionSetting('ABA - Clinic', ['daycare'], custom)).toBe('school');
  });

  it('validates: no empty or punctuation-only names, no unknown keys, each word once', () => {
    expect(nameRulesSchema.safeParse({ ...R, assistantService: ' ' }).success).toBe(false);
    expect(nameRulesSchema.safeParse({ ...R, feeServices: ['---'] }).success).toBe(false);
    expect(nameRulesSchema.safeParse({ ...R, extra: 1 }).success).toBe(false);
    expect(nameRulesSchema.safeParse({ ...R, settingWords: { ...R.settingWords, garden: [] } }).success).toBe(false);
    expect(nameRulesSchema.parse({ ...R, cancellationTags: ['Cancel', 'cancel', 'CANCEL!'] }).cancellationTags).toEqual(['Cancel']);
  });
});

describe('name rules in SQL', () => {
  const rows: [string | null, string[], string | null][] = [
    ['Cancellation Fee - ABA', [], null],
    ['ABA Direct', ['Cancellation - 24hr Notice (Non-Billable)'], null],
    ['ABA Direct', ['No-Show'], null],
    ['ABA Direct', ['Unit 411'], null],
    [null, [], null],
    ["O'Brien’s fee", ["Parent's request"], null],
    ['ABA Direct', [], 'Cancellation - More than 24hr Notice (Non-Billable)'],
    ['ABA Direct', [], 'Free Emergency Cancellation'],
    ['ABA Direct', [], 'No Show'],
  ];
  it('cancelledSql agrees with isCancelledSession, for the defaults and for custom rules', async () => {
    for (const rules of [R, custom]) {
      for (const [task, tags, status] of rows) {
        const { rows: out } = await t.db.query<{ c: boolean }>(
          `SELECT ${cancelledSql('e', rules)} AS c FROM (VALUES ($1::text, $2::text[], $3::text)) AS e(task_name, tags, session_status)`,
          [task, tags, status],
        );
        expect(out[0]!.c, `${task} ${tags.join('|')} ${status}`).toBe(isCancelledSession(task, tags, rules, status));
      }
    }
  });
  it('turns names into plain literals, so quotes and wildcards in a rule can’t change the query', async () => {
    const sql = startsWithAnySql('x', ["O'Brien", '100%', 'a_b']);
    expect(sql).not.toContain("O'Brien");
    expect(sql).not.toContain('a_b');
    const { rows: out } = await t.db.query<{ m: boolean }>(`SELECT ${sql} AS m FROM (VALUES ('o brien clinic'), ('abc')) AS v(x)`);
    expect(out.map((r) => r.m)).toEqual([true, false]);
    expect(startsWithAnySql('x', [])).toBe('false');
  });
});

describe('name rules setting', () => {
  it('everyone signed in reads them; only users.manage changes them; bad rules are refused', async () => {
    expect(((await req('GET', '/api/settings', h.scheduler!)).json() as ClinicSettings).nameRules).toEqual(R);
    expect((await req('PUT', '/api/settings', h.scheduler!, { nameRules: custom })).statusCode).toBe(403);
    expect((await req('PUT', '/api/settings', h.admin!, { nameRules: { ...custom, assistantService: '' } })).statusCode).toBe(400);
    expect((await req('PUT', '/api/settings', h.admin!, { nameRules: { assistantService: 'X' } })).statusCode).toBe(400);
  });

  it('saves them as a whole, audits the change by name only, and the server uses them', async () => {
    const res = await req('PUT', '/api/settings', h.admin!, { nameRules: custom });
    expect(res.statusCode).toBe(200);
    expect((res.json() as ClinicSettings).nameRules).toEqual(custom);
    expect(((await req('GET', '/api/settings', h.scheduler!)).json() as ClinicSettings).nameRules).toEqual(custom);
    // The same rules again change nothing and write no audit event.
    await req('PUT', '/api/settings', h.admin!, { nameRules: custom });
    const audits = (await t.db.query(`SELECT metadata FROM audit_log WHERE action = 'settings.updated' ORDER BY id`)).rows.map((r) => r.metadata);
    expect(audits).toEqual([{ changed: ['nameRules'] }]);

    // Services fill skips the clinic's own fee names.
    const svc = (await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, kind) VALUES ($1, 'Parking fee', 'client') RETURNING id`, [WS])).rows[0]!.id;
    expect(svc).toBeTruthy();
    const filled = await withTransaction(t.db, (tx) => fillServicesFromReport(tx, WS, [{ project_id: 'p1', task_name: 'Parking Fee' }], 'test'));
    expect(filled.fees).toBe(1);
    expect(filled.matched).toBe(0);

    // Restore defaults.
    expect(((await req('PUT', '/api/settings', h.admin!, { nameRules: R })).json() as ClinicSettings).nameRules).toEqual(R);
  });
});
