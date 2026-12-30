import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_GRANTS, STAFF_RECENT_DAYS } from '@vitalhis/shared';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-export';
const OTHER_WS = 'ws-other';
const TZ = 'America/Toronto';
const DAY = 86_400_000;
const MISSING_UUID = '00000000-0000-4000-8000-000000000000';

const OWNER = { email: 'owner@example.test', name: 'Owner User', role: 'owner' as const, password: 'owner-password-123' };
const SCHEDULER = { email: 'sched@example.test', name: 'Scheduler User', role: 'scheduler' as const, password: 'sched-password-123' };
const THERAPIST = { email: 'ther@example.test', name: 'Therapist User', role: 'staff' as const, password: 'ther-password-123' };

const task = (name: string, active = true, rateCents: number | null = null) => ({
  name,
  active,
  rateCents,
  currency: rateCents === null ? null : 'CAD',
});

const TEMPLATES: ProjectForSync[] = [
  {
    id: 't-brampton',
    name: 'Project Template - Brampton',
    archived: false,
    tasks: [task('Speech Therapy', true, 16000), task('OT - Clinic', true, 16000)],
  },
];

let projects: ProjectForSync[] = [];
let entries: Record<string, unknown>[] = [];

class FakeClockify implements ClockifyClient {
  createProjectFromTemplate = async (): Promise<never> => {
    throw new Error('not used');
  };
  async listWorkspaces() {
    return [{ id: WS, name: 'Clinic' }];
  }
  async listCustomFields() {
    return [];
  }
  async detailedReport() {
    return entries;
  }
  async listProjectsForSync() {
    return [...projects, ...TEMPLATES];
  }
  getEntry = (): never => {
    throw new Error('not used');
  };
  updateEntry = async () => {};
  deleteEntry = async () => {};
  createEntry = async (): Promise<never> => {
    throw new Error('not used');
  };
  listProjects = async () => [];
  listTasks = async () => [];
  listTags = async () => [];
}

function entry(id: string, userId: string, userName: string, projectId: string, startIso: string, seconds = 3600) {
  const start = new Date(startIso);
  return {
    _id: id,
    description: '',
    userId,
    userName,
    projectId,
    projectName: projectId,
    taskId: 't1',
    taskName: 'Speech Therapy',
    billable: true,
    timeInterval: { start: start.toISOString(), end: new Date(start.getTime() + seconds * 1000).toISOString(), duration: seconds },
    rate: 0,
    amount: 0,
    tags: [],
  };
}

// ─── Minimal ZIP + XLSX reader using node:zlib (no extra test deps) ───

function unzipXlsx(buf: Buffer): Map<string, string> {
  // Locate End of Central Directory (signature 0x06054b50).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a valid ZIP archive');

  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, string>();

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('Invalid central directory header');
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');

    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid local file header');
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw) : (() => { throw new Error(`Unsupported zip method ${method}`); })();
    files.set(name, data.toString('utf8'));

    offset += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

interface ParsedCell {
  ref: string;
  colIndex: number;
  t: string | null;
  styleIndex: number | null;
  isFormula: boolean;
  value: string | number | null;
  numFmt: string | null;
  bold: boolean;
}

interface ParsedWorkbook {
  sheetName: string;
  frozenRows: number;
  columnWidths: number[];
  rows: (ParsedCell | null)[][];
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (const ch of letters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
  return idx - 1;
}

function serialToIsoDate(serial: number): string {
  return new Date((serial - 25569) * DAY).toISOString().slice(0, 10);
}

function parseXlsx(buf: Buffer): ParsedWorkbook {
  const files = unzipXlsx(buf);
  const workbookXml = files.get('xl/workbook.xml') ?? '';
  const sheetXml = files.get('xl/worksheets/sheet1.xml') ?? '';
  const sharedStringsXml = files.get('xl/sharedStrings.xml') ?? '';
  const stylesXml = files.get('xl/styles.xml') ?? '';

  const sheetName = decodeXml(workbookXml.match(/<sheet[^>]*\bname="([^"]+)"/)?.[1] ?? '');

  const paneMatch = sheetXml.match(/<pane\b([^>]*)\/>/);
  const frozenRows =
    paneMatch && /\bstate="frozen"/.test(paneMatch[1]!)
      ? Number(paneMatch[1]!.match(/\bySplit="(\d+)"/)?.[1] ?? 0)
      : 0;

  const columnWidths: number[] = [];
  for (const m of sheetXml.matchAll(/<col\b[^>]*\bwidth="([^"]+)"[^>]*\/>/g)) {
    columnWidths.push(Number(m[1]));
  }

  // Parse shared strings (<si><t ...>...</t></si>).
  const sharedStrings: string[] = [];
  for (const si of sharedStringsXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const text = [...si[1]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1]!)).join('');
    sharedStrings.push(text);
  }

  // Parse custom numFmts, fonts (bold), and cellXfs.
  const numFmts = new Map<number, string>();
  for (const nf of stylesXml.matchAll(/<numFmt\b[^>]*\bnumFmtId="(\d+)"[^>]*\bformatCode="([^"]+)"/g)) {
    numFmts.set(Number(nf[1]), decodeXml(nf[2]!));
  }
  const fontsSection = stylesXml.match(/<fonts\b[^>]*>([\s\S]*?)<\/fonts>/)?.[1] ?? '';
  const fontBold: boolean[] = [];
  for (const f of fontsSection.matchAll(/<font\b[^>]*>([\s\S]*?)<\/font>/g)) {
    fontBold.push(/<b\s*\/?>/.test(f[1]!));
  }
  const xfsSection = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? '';
  const cellXfs: { numFmt: string | null; bold: boolean }[] = [];
  for (const xf of xfsSection.matchAll(/<xf\b([^>]*)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
    const attrs = xf[1]!;
    const numFmtId = Number(attrs.match(/\bnumFmtId="(\d+)"/)?.[1] ?? 0);
    const fontId = Number(attrs.match(/\bfontId="(\d+)"/)?.[1] ?? 0);
    cellXfs.push({ numFmt: numFmts.get(numFmtId) ?? null, bold: fontBold[fontId] ?? false });
  }

  // Parse rows and cells.
  const rows: (ParsedCell | null)[][] = [];
  for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const rowCells: (ParsedCell | null)[] = [];
    for (const c of rowMatch[1]!.matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]!;
      const inner = c[2] ?? '';
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1] ?? '';
      const colIndex = colLettersToIndex(ref);
      const t = attrs.match(/\bt="([^"]+)"/)?.[1] ?? null;
      const sAttr = attrs.match(/\bs="(\d+)"/)?.[1];
      const styleIndex = sAttr !== undefined ? Number(sAttr) : null;
      const isFormula = /<f\b/.test(inner);
      const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
      let value: string | number | null = null;
      if (vMatch) {
        if (t === 's') value = sharedStrings[Number(vMatch[1])] ?? '';
        else value = Number(vMatch[1]);
      }
      const xf = styleIndex !== null ? cellXfs[styleIndex] : undefined;
      while (rowCells.length <= colIndex) rowCells.push(null);
      rowCells[colIndex] = {
        ref: attrs.match(/\br="([^"]+)"/)?.[1] ?? '',
        colIndex,
        t,
        styleIndex,
        isFormula,
        value,
        numFmt: xf?.numFmt ?? null,
        bold: xf?.bold ?? false,
      };
    }
    while (rowCells.length < columnWidths.length) rowCells.push(null);
    rows.push(rowCells);
  }

  return { sheetName, frozenRows, columnWidths, rows };
}

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let scheduler: Record<string, string>;
let therapist: Record<string, string>;

const exportClients = (payload: unknown, headers = owner) =>
  t.app.inject({ method: 'POST', url: '/api/clients/export', headers, payload: payload as object });
const exportStaff = (payload: unknown, headers = owner) =>
  t.app.inject({ method: 'POST', url: '/api/staff/export', headers, payload: payload as object });

let alphaId: string;
let betaId: string;
let oldId: string;
let formulaId: string;
let deletedClientId: string;
let otherWsClientId: string;

let anaId: string;
let benId: string;
let deletedStaffId: string;
let otherWsStaffId: string;

beforeAll(async () => {
  t = await setup({ CLOCKIFY_API_KEY: 'k', CLOCKIFY_WORKSPACE_IDS: WS, CLOCKIFY_SYNC_LOOKBACK_DAYS: '30', TIME_ZONE: TZ }, null, fake);
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, SCHEDULER, { userId: null, via: 'cli' });
  await createUser(t.db, THERAPIST, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);

  projects = [
    { id: 'p-alpha', name: 'Alpha Client (AC)', archived: false, tasks: [task('Speech Therapy', true, 16000), task('OT - Clinic', true, 16000)] },
    { id: 'p-beta', name: 'Beta Client (BC)', archived: false, tasks: [task('Speech Therapy', true, 17500)] },
    { id: 'p-old', name: 'Old Archived (OA)', archived: true, tasks: [] },
    { id: 'p-formula', name: '=SUM(A1:A2) Formula Client', archived: false, tasks: [] },
  ];

  // Put Alpha's last session at 2026-01-16T02:00:00Z -> in America/Toronto (UTC-5) that is 2026-01-15 21:00!
  // Put Ana's recent sessions within the last 30 days (relative to now), plus an upcoming session.
  const now = Date.now();
  const recent1 = new Date(now - 3 * DAY).toISOString();
  const recent2 = new Date(now - 1 * DAY).toISOString();
  const upcoming = new Date(now + 4 * DAY).toISOString();

  entries = [
    entry('e-alpha-past', 'u-ben', 'Ben', 'p-alpha', '2026-01-16T02:00:00Z', 3600),
    entry('e-alpha-future', 'u-ana', 'Ana (SLP)', 'p-alpha', upcoming, 3600),
    entry('e-ana-1', 'u-ana', 'Ana (SLP)', 'p-beta', recent1, 3600),
    entry('e-ana-2', 'u-ana', 'Ana (SLP)', 'p-beta', recent2, 1800), // total recent for Ana = 2 sessions, 5400s = 1.5h
  ];

  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });
  // Synced clients start as New; these tests are about clients already in care.
  await t.db.query(`UPDATE clients SET care_status = 'active'`);

  const cid = async (name: string) => (await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE name = $1`, [name])).rows[0]!.id;
  const sid = async (name: string) => (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE name = $1`, [name])).rows[0]!.id;
  const staffByName = async (name: string) => (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE name = $1`, [name])).rows[0]!.id;

  alphaId = await cid('Alpha Client (AC)');
  betaId = await cid('Beta Client (BC)');
  oldId = await cid('Old Archived (OA)');
  formulaId = await cid('=SUM(A1:A2) Formula Client');

  anaId = await staffByName('Ana (SLP)');
  benId = await staffByName('Ben');

  // Assign Brampton price group to Alpha, care status 'on_hold' to Beta, services to Alpha and Ana.
  const bramptonId = (await t.db.query<{ id: string }>(`SELECT id FROM price_groups WHERE name = 'Brampton'`)).rows[0]!.id;
  await t.db.query(`UPDATE clients SET price_group_id = $2 WHERE id = $1`, [alphaId, bramptonId]);
  await t.db.query(`UPDATE clients SET care_status = 'on_hold' WHERE id = $1`, [betaId]);

  const speechId = await sid('Speech Therapy');
  const otId = await sid('OT - Clinic');
  await t.app.inject({ method: 'PUT', url: `/api/clients/${alphaId}/services`, headers: owner, payload: { serviceIds: [speechId, otId] } });
  await t.app.inject({ method: 'PUT', url: `/api/clients/${betaId}/services`, headers: owner, payload: { serviceIds: [] } });
  await t.app.inject({ method: 'PUT', url: `/api/staff/${anaId}/services`, headers: owner, payload: { services: [{ id: speechId }, { id: otId }] } });
  await t.app.inject({ method: 'PUT', url: `/api/staff/${benId}/services`, headers: owner, payload: { services: [] } });

  // Give Ana a full_name and linked app account; mark Ben inactive.
  const therUserId = (await t.db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [THERAPIST.email])).rows[0]!.id;
  await t.db.query(`UPDATE staff SET full_name = 'Ana Maria Lopez', user_id = $2 WHERE id = $1`, [anaId, therUserId]);
  await t.db.query(`UPDATE staff SET active = false WHERE id = $1`, [benId]);

  // Insert another workspace plus one soft-deleted and one other-workspace row for clients and staff.
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Other Clinic')`, [OTHER_WS]);
  deletedClientId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clients (workspace_id, clockify_project_id, name, deleted_at) VALUES ($1, 'p-del', 'Deleted Client', now()) RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  otherWsClientId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clients (workspace_id, clockify_project_id, name) VALUES ($1, 'p-other', 'Other Workspace Client') RETURNING id`,
      [OTHER_WS],
    )
  ).rows[0]!.id;
  deletedStaffId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at, deleted_at) VALUES ($1, 'u-del', 'Deleted Staff', now(), now()) RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  otherWsStaffId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO staff (workspace_id, clockify_user_id, name, name_seen_at) VALUES ($1, 'u-other', 'Other Workspace Staff', now()) RETURNING id`,
      [OTHER_WS],
    )
  ).rows[0]!.id;
});

afterAll(async () => t?.close());

describe('export permissions and billing rule', () => {
  it('requires sign-in, read permission AND data.export', async () => {
    const clientPayload = { scope: 'selected', columns: ['name'], ids: [alphaId] };
    const staffPayload = { scope: 'selected', columns: ['name'], ids: [anaId] };

    // Unauthenticated -> 401
    expect((await exportClients(clientPayload, CSRF)).statusCode).toBe(401);
    expect((await exportStaff(staffPayload, CSRF)).statusCode).toBe(401);

    // Therapist (no read, no data.export) -> 403
    expect((await exportClients(clientPayload, therapist)).statusCode).toBe(403);
    expect((await exportStaff(staffPayload, therapist)).statusCode).toBe(403);

    // Scheduler has clients.read + staff.read, but NOT data.export by default -> 403
    expect((await exportClients(clientPayload, scheduler)).statusCode).toBe(403);
    expect((await exportStaff(staffPayload, scheduler)).statusCode).toBe(403);

    // Granting data.export to therapist WITHOUT clients.read/staff.read still gives 403
    await t.app.inject({
      method: 'PUT',
      url: '/api/roles',
      headers: owner,
      payload: { grants: { staff: [...DEFAULT_GRANTS.staff, 'data.export'] } },
    });
    expect((await exportClients(clientPayload, therapist)).statusCode).toBe(403);
    expect((await exportStaff(staffPayload, therapist)).statusCode).toBe(403);
    await t.app.inject({
      method: 'PUT',
      url: '/api/roles',
      headers: owner,
      payload: { grants: { staff: [...DEFAULT_GRANTS.staff] } },
    });

    // Granting data.export to scheduler allows both exports (without pricing)
    await t.app.inject({
      method: 'PUT',
      url: '/api/roles',
      headers: owner,
      payload: { grants: { scheduler: [...DEFAULT_GRANTS.scheduler, 'data.export'] } },
    });
    try {
      expect((await exportClients(clientPayload, scheduler)).statusCode).toBe(200);
      expect((await exportStaff(staffPayload, scheduler)).statusCode).toBe(200);

      // Billing rule: scheduler has no billing.read -> priceGroup column or pricing filter/group refused with 403 billing_only
      const badCol = await exportClients({ scope: 'selected', columns: ['name', 'priceGroup'], ids: [alphaId] }, scheduler);
      expect(badCol.statusCode).toBe(403);
      expect(badCol.json().error.code).toBe('billing_only');

      const badGroup = await exportClients(
        { scope: 'all', columns: ['name'], query: { groupBy: 'priceGroup' } },
        scheduler,
      );
      expect(badGroup.statusCode).toBe(403);
      expect(badGroup.json().error.code).toBe('billing_only');

      const badFilter = await exportClients(
        {
          scope: 'all',
          columns: ['name'],
          query: { filter: { match: 'all', items: [{ field: 'priceGroup', op: 'is_empty', values: [] }] } },
        },
        scheduler,
      );
      expect(badFilter.statusCode).toBe(403);
      expect(badFilter.json().error.code).toBe('billing_only');
    } finally {
      await t.app.inject({
        method: 'PUT',
        url: '/api/roles',
        headers: owner,
        payload: { grants: { scheduler: [...DEFAULT_GRANTS.scheduler] } },
      });
    }
  });
});

describe('clients export', () => {
  it('writes the scheduling columns, with Not set where nothing is filled in', async () => {
    await t.db.query(`UPDATE clients SET dyad = 'no_parents', gender = 'female' WHERE id = $1`, [alphaId]);
    const res = await exportClients({ scope: 'selected', columns: ['name', 'dyad', 'goal', 'standing', 'gender', 'availability', 'missing'], ids: [alphaId] });
    await t.db.query(`UPDATE clients SET dyad = NULL, gender = NULL WHERE id = $1`, [alphaId]);
    const [header, row] = parseXlsx(res.rawPayload).rows;
    expect(header!.map((c) => c?.value)).toEqual(['Client', 'Dyad', 'Weekly goal', 'Recurring sessions', 'Gender', 'Client availability', 'Missing information']);
    expect(row!.slice(1).map((c) => c?.value)).toEqual([
      'No, the parents said no',
      'Not set',
      'Not set',
      'Female',
      'Not set',
      'Therapist for a service, Parent email, Weekly goal, Recurring sessions, Service location, Client availability, Session days',
    ]);
  });

  it('exports ids in exact order, skips missing/soft-deleted/other-workspace, formats cells, and sets headers', async () => {
    const res = await exportClients({
      scope: 'selected',
      columns: ['services', 'name', 'priceGroup', 'careStatus', 'lastSession', 'nextSession'],
      ids: [betaId, MISSING_UUID, deletedClientId, otherWsClientId, formulaId, alphaId],
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="clients-${clinicToday(TZ)}.xlsx"`);
    expect(res.headers['cache-control']).toBe('no-store');

    const wb = parseXlsx(res.rawPayload);
    expect(wb.sheetName).toBe('Clients');
    expect(wb.frozenRows).toBe(1);
    expect(wb.columnWidths.length).toBe(6);
    expect(wb.columnWidths.every((w) => w >= 12)).toBe(true);

    // Header row: exact requested order, bold, NO "Archived in Clockify" since none of these 3 are archived.
    const headerRow = wb.rows[0]!;
    expect(headerRow.map((c) => c?.value)).toEqual(['Services', 'Client', 'Price group', 'Status', 'Last session', 'Next session']);
    expect(headerRow.every((c) => c?.bold)).toBe(true);

    // 3 data rows in exact requested order: Beta, Formula, Alpha
    expect(wb.rows.length).toBe(4);
    const [betaRow, formulaRow, alphaRow] = wb.rows.slice(1);

    // Beta: no services (empty cell), 'Not assigned' price group, 'On hold', has last session, no next session
    expect(betaRow![0]).toBeNull();
    expect(betaRow![1]?.value).toBe('Beta Client (BC)');
    expect(betaRow![1]?.t).toBe('s');
    expect(betaRow![2]?.value).toBe('Not assigned');
    expect(betaRow![3]?.value).toBe('On hold');
    expect(betaRow![4]?.numFmt).toBe('yyyy-mm-dd');
    expect(betaRow![5]).toBeNull();

    // Formula client: stored as String (t="s"), never a Formula (<f>), and empty cells for no sessions
    expect(formulaRow![1]?.value).toBe('=SUM(A1:A2) Formula Client');
    expect(formulaRow![1]?.t).toBe('s');
    expect(formulaRow![1]?.isFormula).toBe(false);
    expect(formulaRow![4]).toBeNull();
    expect(formulaRow![5]).toBeNull();

    // Alpha: services joined alphabetically, Brampton price group, Active, clinic-local date 2026-01-15 (UTC was Jan 16 02:00Z)
    expect(alphaRow![0]?.value).toBe('OT - Clinic, Speech Therapy');
    expect(alphaRow![1]?.value).toBe('Alpha Client (AC)');
    expect(alphaRow![2]?.value).toBe('Brampton');
    expect(alphaRow![3]?.value).toBe('Active');
    expect(alphaRow![4]?.t).toBeNull(); // Excel numeric/date cell
    expect(alphaRow![4]?.numFmt).toBe('yyyy-mm-dd');
    expect(serialToIsoDate(alphaRow![4]!.value as number)).toBe('2026-01-15');
    expect(alphaRow![5]?.numFmt).toBe('yyyy-mm-dd');
    expect(typeof alphaRow![5]?.value).toBe('number');
  });

  it('adds "Archived in Clockify" right after Client only when name is requested and an exported client is archived', async () => {
    const withName = await exportClients({
      scope: 'page',
      columns: ['careStatus', 'name', 'priceGroup'],
      ids: [alphaId, oldId],
    });
    expect(withName.statusCode).toBe(200);
    const wb = parseXlsx(withName.rawPayload);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual(['Status', 'Client', 'Archived in Clockify', 'Price group']);
    expect(wb.rows[1]!.map((c) => c?.value)).toEqual(['Active', 'Alpha Client (AC)', 'No', 'Brampton']);
    expect(wb.rows[2]!.map((c) => c?.value)).toEqual(['Active', 'Old Archived (OA)', 'Yes', 'Not assigned']);

    // Without 'name' column, no "Archived in Clockify" column even when an archived client is exported
    const withoutName = await exportClients({
      scope: 'selected',
      columns: ['careStatus', 'priceGroup'],
      ids: [oldId],
    });
    expect(withoutName.statusCode).toBe(200);
    expect(parseXlsx(withoutName.rawPayload).rows[0]!.map((c) => c?.value)).toEqual(['Status', 'Price group']);
  });

  it('scope "all" follows tab, search, filter, groupBy, sort and ignores paging', async () => {
    // All tab with page=2, pageSize=100 (query would return 0 rows on page 2) still returns every client, sorted by name desc
    const page2Query = await t.app.inject({
      method: 'POST',
      url: '/api/clients/query',
      headers: owner,
      payload: { tab: 'all', page: 2, pageSize: 100, sort: { key: 'name', dir: 'desc' } },
    });
    expect(page2Query.json().clients).toHaveLength(0);

    const everyone = await exportClients({
      scope: 'all',
      columns: ['name'],
      query: { tab: 'all', page: 2, pageSize: 100, sort: { key: 'name', dir: 'desc' } },
    });
    expect(everyone.statusCode).toBe(200);
    const wbAll = parseXlsx(everyone.rawPayload);
    expect(wbAll.rows.slice(1).map((r) => r[0]?.value)).toEqual([
      'Old Archived (OA)',
      'Beta Client (BC)',
      'Alpha Client (AC)',
      '=SUM(A1:A2) Formula Client',
    ]);

    // Archived tab returns only Old Archived
    const archivedOnly = await exportClients({
      scope: 'all',
      columns: ['name'],
      query: { tab: 'archived', page: 5, pageSize: 100 },
    });
    const wbArchived = parseXlsx(archivedOnly.rawPayload);
    expect(wbArchived.rows[0]!.map((c) => c?.value)).toEqual(['Client', 'Archived in Clockify']);
    expect(wbArchived.rows.slice(1).map((r) => [r[0]?.value, r[1]?.value])).toEqual([['Old Archived (OA)', 'Yes']]);

    // GroupBy + sort matches /api/clients/query order (careStatus: active before on_hold)
    const groupedQuery = await t.app.inject({
      method: 'POST',
      url: '/api/clients/query',
      headers: owner,
      payload: { tab: 'all', groupBy: 'careStatus', sort: { key: 'name', dir: 'desc' } },
    });
    const groupedExport = await exportClients({
      scope: 'all',
      columns: ['name', 'careStatus'],
      query: { tab: 'all', groupBy: 'careStatus', sort: { key: 'name', dir: 'desc' }, page: 3, pageSize: 100 },
    });
    expect(groupedExport.statusCode).toBe(200);
    expect(parseXlsx(groupedExport.rawPayload).rows.slice(1).map((r) => r[0]?.value)).toEqual(
      groupedQuery.json().clients.map((c: { name: string }) => c.name),
    );

    // Search + filter tree
    const filtered = await exportClients({
      scope: 'all',
      columns: ['name', 'careStatus'],
      query: {
        tab: 'all',
        search: 'Client',
        filter: { match: 'all', items: [{ field: 'careStatus', op: 'is', values: ['on_hold'] }] },
      },
    });
    expect(filtered.statusCode).toBe(200);
    expect(parseXlsx(filtered.rawPayload).rows.slice(1).map((r) => r[0]?.value)).toEqual(['Beta Client (BC)']);

    // Check audit row for 'all' scope: has safe flags and NO client names, NO search text, NO filter values
    const { rows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'clients.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0]!.entity_type).toBe('clients');
    expect(rows[0]!.metadata).toMatchObject({
      count: 1,
      scope: 'all',
      columns: ['name', 'careStatus'],
      tab: 'all',
      filterFields: ['careStatus'],
      conditionCount: 1,
      searched: true,
    });
    const serialized = JSON.stringify(rows[0]!.metadata);
    expect(serialized).not.toContain('Beta');
    expect(serialized).not.toContain('Client');
    expect(serialized).not.toContain('on_hold');
  });
});

describe('staff export', () => {
  it('writes the scheduling columns, with Not set where nothing is filled in', async () => {
    await t.db.query(`UPDATE staff SET min_week_hours = 20, max_week_hours = 30 WHERE id = $1`, [anaId]);
    const res = await exportStaff({ scope: 'selected', columns: ['name', 'availability', 'weekHours', 'booking', 'gender', 'missing'], ids: [anaId] });
    await t.db.query(`UPDATE staff SET min_week_hours = NULL, max_week_hours = NULL WHERE id = $1`, [anaId]);
    const [header, row] = parseXlsx(res.rawPayload).rows;
    expect(header!.map((c) => c?.value)).toEqual(['Name', 'Full name', 'Availability', 'Weekly hours goal', 'Booking', 'Gender', 'Missing information']);
    expect(row!.slice(2, 6).map((c) => c?.value)).toEqual(['Not set', '20–30 h', 'Open', 'Not set']);
    expect(row![6]?.value).toContain('Availability, ');
    expect(row![6]?.value).not.toContain('Weekly hours goal');
  });

  it('exports staff in ids order with Name + Full name, numbers, dates, skips deleted/other workspace, and audits safely', async () => {
    const res = await exportStaff({
      scope: 'all',
      columns: ['status', 'name', 'services', 'account', 'lastSession', 'nextSession', 'sessions', 'hours'],
      ids: [benId, MISSING_UUID, deletedStaffId, otherWsStaffId, anaId],
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="staff-${clinicToday(TZ)}.xlsx"`);
    expect(res.headers['cache-control']).toBe('no-store');

    const wb = parseXlsx(res.rawPayload);
    expect(wb.sheetName).toBe('Staff');
    expect(wb.frozenRows).toBe(1);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual([
      'Status',
      'Name',
      'Full name',
      'Services offered',
      'App account',
      'Last session',
      'Next session',
      `Sessions (${STAFF_RECENT_DAYS} d)`,
      `Hours (${STAFF_RECENT_DAYS} d)`,
    ]);
    expect(wb.rows[0]!.every((c) => c?.bold)).toBe(true);

    expect(wb.rows.length).toBe(3);
    const [benRow, anaRow] = wb.rows.slice(1);

    // Ben: Inactive, no full_name (empty), no services (empty), no account (empty), lastSession 2026-01-15, no nextSession (empty), 0 sessions, 0.0 hours
    expect(benRow![0]?.value).toBe('Inactive');
    expect(benRow![1]?.value).toBe('Ben');
    expect(benRow![2]).toBeNull();
    expect(benRow![3]).toBeNull();
    expect(benRow![4]).toBeNull();
    expect(benRow![5]?.numFmt).toBe('yyyy-mm-dd');
    expect(serialToIsoDate(benRow![5]!.value as number)).toBe('2026-01-15');
    expect(benRow![6]).toBeNull();
    expect(benRow![7]?.value).toBe(0);
    expect(benRow![7]?.t).toBeNull();
    expect(benRow![8]?.value).toBe(0);
    expect(benRow![8]?.numFmt).toBe('0.0');

    // Ana: Active, full name, services joined, linked account name, last/next session dates, 2 sessions, 1.5 hours
    expect(anaRow![0]?.value).toBe('Active');
    expect(anaRow![1]?.value).toBe('Ana (SLP)');
    expect(anaRow![2]?.value).toBe('Ana Maria Lopez');
    expect(anaRow![3]?.value).toBe('OT - Clinic, Speech Therapy');
    expect(anaRow![4]?.value).toBe('Therapist User');
    expect(anaRow![5]?.numFmt).toBe('yyyy-mm-dd');
    expect(anaRow![6]?.numFmt).toBe('yyyy-mm-dd');
    expect(anaRow![7]?.value).toBe(2);
    expect(anaRow![8]?.value).toBe(1.5);
    expect(anaRow![8]?.numFmt).toBe('0.0');

    // Audit row has count, scope, columns, and NO staff names
    const { rows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'staff.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(rows[0]!.entity_type).toBe('staff');
    expect(rows[0]!.metadata).toEqual({
      count: 2,
      scope: 'all',
      columns: ['status', 'name', 'services', 'account', 'lastSession', 'nextSession', 'sessions', 'hours'],
    });
    const serialized = JSON.stringify(rows[0]!.metadata);
    expect(serialized).not.toContain('Ana');
    expect(serialized).not.toContain('Ben');
    expect(serialized).not.toContain('Lopez');
  });
});

describe('export validation', () => {
  it('returns 400 on invalid bodies without echoing submitted values', async () => {
    const secret = 'SecretPatientName999';
    const badClients = await exportClients({ scope: 'selected', columns: ['name'], ids: [secret] });
    expect(badClients.statusCode).toBe(400);
    expect(badClients.body).not.toContain(secret);

    const dupCols = await exportClients({ scope: 'selected', columns: ['name', 'name'], ids: [alphaId] });
    expect(dupCols.statusCode).toBe(400);

    const emptyCols = await exportStaff({ scope: 'selected', columns: [], ids: [anaId] });
    expect(emptyCols.statusCode).toBe(400);

    const badStaff = await exportStaff({ scope: 'selected', columns: ['name'], ids: [secret] });
    expect(badStaff.statusCode).toBe(400);
    expect(badStaff.body).not.toContain(secret);
  });
});
