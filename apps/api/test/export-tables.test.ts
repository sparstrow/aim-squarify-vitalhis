import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AUDIT_ACTION_LABELS, DEFAULT_GRANTS, PERMISSIONS, ROLES, ROLE_LABELS } from '@vitalhis/shared';
import type { ClockifyClient, ProjectForSync } from '../src/clockify/client.ts';
import { runClockifySync } from '../src/clockify/sync.ts';
import { clinicToday } from '../src/lib/clinic-time.ts';
import { createUser } from '../src/users/create.ts';
import { CSRF, setup, signIn, type TestCtx } from './helpers.ts';

const WS = 'ws-export-tables';
const OTHER_WS = 'ws-export-other';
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
    tasks: [task('Speech Therapy', true, 16000), task('OT - Clinic', true, 17500)],
  },
  {
    id: 't-mississauga',
    name: 'Project Template - Mississauga',
    archived: false,
    tasks: [task('Speech Therapy', true, 16500)],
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
    return [
      { id: 'cf-loc', name: 'Location', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
      { id: 'cf-room', name: 'Room no.', type: 'TXT', status: 'VISIBLE', allowedValues: [], defaultValue: null },
    ];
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

function makeEntry(opts: {
  id: string;
  userId: string;
  userName: string;
  projectId: string;
  projectName: string;
  taskName: string;
  startIso: string;
  seconds: number | null;
  billable?: boolean;
  amountCents?: number;
  location?: string | null;
  room?: string | null;
  tags?: string[];
}) {
  const start = new Date(opts.startIso);
  const end = opts.seconds === null ? null : new Date(start.getTime() + opts.seconds * 1000).toISOString();
  return {
    _id: opts.id,
    description: '',
    userId: opts.userId,
    userName: opts.userName,
    projectId: opts.projectId,
    projectName: opts.projectName,
    taskId: 't1',
    taskName: opts.taskName,
    billable: opts.billable ?? true,
    timeInterval: { start: start.toISOString(), end, duration: opts.seconds },
    rate: 16000,
    amount: opts.amountCents ?? 16000,
    tags: (opts.tags ?? []).map((name, i) => ({ _id: `tag-${i}`, name })),
    customFields: [
      ...(opts.location ? [{ customFieldId: 'cf-loc', value: opts.location }] : []),
      ...(opts.room ? [{ customFieldId: 'cf-room', value: opts.room }] : []),
    ],
  };
}

// ─── Minimal multi-sheet ZIP + XLSX reader (node:zlib only) ───

function unzipXlsx(buf: Buffer): Map<string, string> {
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
  isFormula: boolean;
  value: string | number | null;
  numFmt: string | null;
  bold: boolean;
}

interface ParsedSheet {
  name: string;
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

function serialToIsoDateTime(serial: number): string {
  return new Date(Math.round((serial - 25569) * DAY)).toISOString().slice(0, 19);
}

function parseXlsxSheets(buf: Buffer): ParsedSheet[] {
  const files = unzipXlsx(buf);
  const workbookXml = files.get('xl/workbook.xml') ?? '';
  const relsXml = files.get('xl/_rels/workbook.xml.rels') ?? '';
  const sharedStringsXml = files.get('xl/sharedStrings.xml') ?? '';
  const stylesXml = files.get('xl/styles.xml') ?? '';

  const sharedStrings: string[] = [];
  for (const si of sharedStringsXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    const text = [...si[1]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => decodeXml(t[1]!)).join('');
    sharedStrings.push(text);
  }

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

  const relTargets = new Map<string, string>();
  for (const r of relsXml.matchAll(/<Relationship\b([^>]*)\/>/g)) {
    const attrs = r[1]!;
    const id = attrs.match(/\bId="([^"]+)"/)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) relTargets.set(id, target.replace(/^\/?/, ''));
  }

  const sheets: ParsedSheet[] = [];
  let sheetIdx = 0;
  for (const sm of workbookXml.matchAll(/<sheet\b([^>]*)\/>/g)) {
    sheetIdx++;
    const attrs = sm[1]!;
    const name = decodeXml(attrs.match(/\bname="([^"]+)"/)?.[1] ?? '');
    const rId = attrs.match(/\br:id="([^"]+)"/)?.[1];
    const relTarget = rId ? relTargets.get(rId) : undefined;
    const sheetPath = relTarget
      ? relTarget.startsWith('xl/')
        ? relTarget
        : `xl/${relTarget}`
      : `xl/worksheets/sheet${sheetIdx}.xml`;
    const sheetXml = files.get(sheetPath) ?? '';

    const paneMatch = sheetXml.match(/<pane\b([^>]*)\/>/);
    const frozenRows =
      paneMatch && /\bstate="frozen"/.test(paneMatch[1]!)
        ? Number(paneMatch[1]!.match(/\bySplit="(\d+)"/)?.[1] ?? 0)
        : 0;

    const columnWidths: number[] = [];
    for (const m of sheetXml.matchAll(/<col\b[^>]*\bwidth="([^"]+)"[^>]*\/>/g)) {
      columnWidths.push(Number(m[1]));
    }

    const rows: (ParsedCell | null)[][] = [];
    for (const rowMatch of sheetXml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowCells: (ParsedCell | null)[] = [];
      for (const c of rowMatch[1]!.matchAll(/<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const cAttrs = c[1]!;
        const inner = c[2] ?? '';
        const colLetters = cAttrs.match(/\br="([A-Z]+)\d+"/)?.[1] ?? '';
        const colIndex = colLettersToIndex(colLetters);
        const t = cAttrs.match(/\bt="([^"]+)"/)?.[1] ?? null;
        const sAttr = cAttrs.match(/\bs="(\d+)"/)?.[1];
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
          ref: cAttrs.match(/\br="([^"]+)"/)?.[1] ?? '',
          colIndex,
          t,
          isFormula,
          value,
          numFmt: xf?.numFmt ?? null,
          bold: xf?.bold ?? false,
        };
      }
      while (rowCells.length < columnWidths.length) rowCells.push(null);
      rows.push(rowCells);
    }

    sheets.push({ name, frozenRows, columnWidths, rows });
  }
  return sheets;
}

const parseXlsx = (buf: Buffer) => parseXlsxSheets(buf)[0]!;

let t: TestCtx;
const fake = new FakeClockify();
let owner: Record<string, string>;
let scheduler: Record<string, string>;
let therapist: Record<string, string>;
let ownerUserId: string;

// Appointments fixtures
let apptAnaBillableId: string;
let apptBenNonBillableId: string;
let apptFormulaRunningId: string;
let apptOvernightId: string;
let apptDeletedId: string;
let apptOtherWsId: string;

// Services fixtures
let speechServiceId: string;
let otServiceId: string;
let adminServiceId: string;
let otherWsServiceId: string;
let bramptonPgId: string;
let mississaugaPgId: string;
let slpDisciplineId: string;

// Locations / rooms fixtures
let locWithUnitsId: string;
let locNoUnitsId: string;
let unitAId: string;
let unitBId: string;
const USAGE_WEEK = '2026-01-12'; // Monday

// Notes fixtures
let alphaClientId: string;
let anaStaffId: string;
let validClientNoteId: string;
let invalidLocNoteId: string;

const setRoleGrants = (role: 'scheduler' | 'staff', grants: readonly string[]) =>
  t.app.inject({ method: 'PUT', url: '/api/roles', headers: owner, payload: { grants: { [role]: [...grants] } } });

beforeAll(async () => {
  t = await setup(
    {
      CLOCKIFY_API_KEY: 'k',
      CLOCKIFY_WORKSPACE_IDS: WS,
      CLOCKIFY_SYNC_LOOKBACK_DAYS: '30',
      CLOCKIFY_LOCATION_FIELD_ID: 'cf-loc',
      CLOCKIFY_ROOM_FIELD_ID: 'cf-room',
      TIME_ZONE: TZ,
    },
    null,
    fake,
  );
  await createUser(t.db, OWNER, { userId: null, via: 'cli' });
  await createUser(t.db, SCHEDULER, { userId: null, via: 'cli' });
  await createUser(t.db, THERAPIST, { userId: null, via: 'cli' });
  owner = await signIn(t, OWNER.email, OWNER.password);
  scheduler = await signIn(t, SCHEDULER.email, SCHEDULER.password);
  therapist = await signIn(t, THERAPIST.email, THERAPIST.password);

  ownerUserId = (await t.db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [OWNER.email])).rows[0]!.id;
  const therUserId = (await t.db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [THERAPIST.email])).rows[0]!.id;

  projects = [
    { id: 'p-alpha', name: 'Alpha Child', archived: false, tasks: [task('Speech Therapy', true, 16000), task('OT - Clinic', true, 17500), task('Admin Prep', false, null)] },
    { id: 'p-formula', name: '=HYPERLINK("http://evil") Child', archived: false, tasks: [task('Speech Therapy', true, 16000)] },
  ];

  // Appointments in the week of 2026-01-12 (America/Toronto = UTC-5 in January):
  // - e-ana-billable: 2026-01-16T02:00:00Z => 2026-01-15 9:00 PM - 10:30 PM (5400s = 1:30), billable, $240.00
  // - e-ben-nonbill:  2026-01-14T15:00:00Z => 2026-01-14 10:00 AM - 10:45 AM (2700s = 0:45), non-billable, amount 9900 (should export blank!)
  // - e-ana-room-overlap: 2026-01-14T15:15:00Z => overlaps e-ben-nonbill in Room 101 (different staff & client -> peak 2!)
  // - e-overnight:    2026-01-15T04:30:00Z => 2026-01-14 11:30 PM -> 2026-01-15 12:30 AM (+1d)
  // - e-running:      2026-01-13T14:00:00Z => 2026-01-13 9:00 AM, end = null (Running), formula client name
  entries = [
    makeEntry({
      id: 'e-ana-billable',
      userId: 'u-ana',
      userName: 'Ana (SLP)',
      projectId: 'p-alpha',
      projectName: 'Alpha Child',
      taskName: 'Speech Therapy',
      startIso: '2026-01-16T02:00:00Z',
      seconds: 5400,
      billable: true,
      amountCents: 24000,
      location: 'Oakville',
      room: '101',
      tags: ['In-Clinic', 'Supervised'],
    }),
    makeEntry({
      id: 'e-ben-nonbill',
      userId: 'u-ben',
      userName: 'Ben (OT)',
      projectId: 'p-alpha',
      projectName: 'Alpha Child',
      taskName: 'OT - Clinic',
      startIso: '2026-01-14T15:00:00Z',
      seconds: 2700,
      billable: false,
      amountCents: 9900,
      location: 'Oakville',
      room: '101',
      tags: [],
    }),
    makeEntry({
      id: 'e-ana-room-overlap',
      userId: 'u-ana',
      userName: 'Ana (SLP)',
      projectId: 'p-formula',
      projectName: '=HYPERLINK("http://evil") Child',
      taskName: 'Speech Therapy',
      startIso: '2026-01-14T15:15:00Z',
      seconds: 1800,
      billable: true,
      amountCents: 8000,
      location: 'Oakville',
      room: '101',
      tags: ['Urgent'],
    }),
    makeEntry({
      id: 'e-overnight',
      userId: 'u-ben',
      userName: 'Ben (OT)',
      projectId: 'p-alpha',
      projectName: 'Alpha Child',
      taskName: 'Speech Therapy',
      startIso: '2026-01-15T04:30:00Z',
      seconds: 3600,
      billable: true,
      amountCents: 16000,
      location: 'Oakville',
      room: '201',
    }),
    makeEntry({
      id: 'e-running',
      userId: 'u-ana',
      userName: 'Ana (SLP)',
      projectId: 'p-formula',
      projectName: '=HYPERLINK("http://evil") Child',
      taskName: 'Speech Therapy',
      startIso: '2026-01-13T14:00:00Z',
      seconds: null,
      billable: true,
      amountCents: 0,
      location: null,
      room: null,
    }),
  ];

  await runClockifySync({ db: t.db, config: t.config, client: fake }, { trigger: 'manual' });

  const entryId = async (clockifyId: string) =>
    (await t.db.query<{ id: string }>(`SELECT id FROM clockify_time_entries WHERE clockify_id = $1`, [clockifyId])).rows[0]!.id;

  apptAnaBillableId = await entryId('e-ana-billable');
  apptBenNonBillableId = await entryId('e-ben-nonbill');
  apptFormulaRunningId = await entryId('e-running');
  apptOvernightId = await entryId('e-overnight');

  // Insert a soft-deleted entry and another workspace + entry + service
  await t.db.query(`INSERT INTO clockify_workspaces (id, name) VALUES ($1, 'Other Clinic')`, [OTHER_WS]);
  apptDeletedId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, start_at, end_at, duration_seconds, project_name, task_name, user_name, billable, deleted_in_source_at, source_hash, raw)
       VALUES ($1, 'e-deleted', '2026-01-14T16:00:00Z', '2026-01-14T17:00:00Z', 3600, 'Deleted Client', 'Speech Therapy', 'Ana (SLP)', true, now(), 'h1', '{}'::jsonb)
       RETURNING id`,
      [WS],
    )
  ).rows[0]!.id;
  apptOtherWsId = (
    await t.db.query<{ id: string }>(
      `INSERT INTO clockify_time_entries (workspace_id, clockify_id, start_at, end_at, duration_seconds, project_name, task_name, user_name, billable, source_hash, raw)
       VALUES ($1, 'e-other-ws', '2026-01-14T16:00:00Z', '2026-01-14T17:00:00Z', 3600, 'Other WS Client', 'Speech Therapy', 'Ana (SLP)', true, 'h2', '{}'::jsonb)
       RETURNING id`,
      [OTHER_WS],
    )
  ).rows[0]!.id;

  // Link Therapist user account to Ana (SLP)
  anaStaffId = (await t.db.query<{ id: string }>(`SELECT id FROM staff WHERE name = 'Ana (SLP)'`)).rows[0]!.id;
  await t.db.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [anaStaffId, therUserId]);

  alphaClientId = (await t.db.query<{ id: string }>(`SELECT id FROM clients WHERE name = 'Alpha Child'`)).rows[0]!.id;

  // Services, discipline, price groups, client link
  speechServiceId = (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE name = 'Speech Therapy'`)).rows[0]!.id;
  otServiceId = (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE name = 'OT - Clinic'`)).rows[0]!.id;
  adminServiceId = (await t.db.query<{ id: string }>(`SELECT id FROM services WHERE name = 'Admin Prep'`)).rows[0]!.id;
  otherWsServiceId = (
    await t.db.query<{ id: string }>(`INSERT INTO services (workspace_id, name, active, kind) VALUES ($1, 'Other WS Service', true, 'client') RETURNING id`, [OTHER_WS])
  ).rows[0]!.id;

  bramptonPgId = (await t.db.query<{ id: string }>(`SELECT id FROM price_groups WHERE name = 'Brampton'`)).rows[0]!.id;
  mississaugaPgId = (await t.db.query<{ id: string }>(`SELECT id FROM price_groups WHERE name = 'Mississauga'`)).rows[0]!.id;

  const discRes = await t.app.inject({ method: 'POST', url: '/api/disciplines', headers: owner, payload: { name: 'Speech-Language' } });
  slpDisciplineId = discRes.json().id;
  await t.app.inject({ method: 'PATCH', url: `/api/services/${speechServiceId}`, headers: owner, payload: { disciplineId: slpDisciplineId } });
  await t.app.inject({ method: 'PATCH', url: `/api/services/${adminServiceId}`, headers: owner, payload: { kind: 'internal' } });
  await t.app.inject({ method: 'PUT', url: `/api/clients/${alphaClientId}/services`, headers: owner, payload: { serviceIds: [speechServiceId] } });

  // Add one Speech Therapy session in "last week" (previous Monday..Sunday in TZ) so Sessions last week > 0
  await t.db.query(
    `INSERT INTO clockify_time_entries (workspace_id, clockify_id, start_at, end_at, duration_seconds, project_name, task_name, user_name, billable, source_hash, raw)
     VALUES ($1, 'e-last-week', (date_trunc('week', now() AT TIME ZONE $2) - interval '4 days') AT TIME ZONE $2,
             (date_trunc('week', now() AT TIME ZONE $2) - interval '4 days' + interval '1 hour') AT TIME ZONE $2,
             3600, 'Alpha Child', 'Speech Therapy', 'Ana (SLP)', true, 'h3', '{}'::jsonb)`,
    [WS, TZ],
  );

  // Locations, units, rooms (distinct from seeded Brampton/Mississauga)
  const loc1 = await t.app.inject({
    method: 'POST',
    url: '/api/locations',
    headers: owner,
    payload: { name: 'Oakville Clinic', clockifyValue: 'Oakville', address: '123 Main St' },
  });
  expect(loc1.statusCode).toBe(201);
  locWithUnitsId = loc1.json().id;
  unitAId = (await t.app.inject({ method: 'POST', url: `/api/locations/${locWithUnitsId}/units`, headers: owner, payload: { name: 'Unit A' } })).json().id;
  unitBId = (await t.app.inject({ method: 'POST', url: `/api/locations/${locWithUnitsId}/units`, headers: owner, payload: { name: 'Unit B' } })).json().id;
  await t.app.inject({
    method: 'POST',
    url: `/api/locations/${locWithUnitsId}/rooms`,
    headers: owner,
    payload: { name: 'Room 101', unitId: unitAId, clockifyValue: '101', capacity: 1, disciplineIds: [slpDisciplineId] },
  });
  await t.app.inject({
    method: 'POST',
    url: `/api/locations/${locWithUnitsId}/rooms`,
    headers: owner,
    payload: { name: 'Room 201', unitId: unitBId, clockifyValue: '201', capacity: 2, disciplineIds: [] },
  });
  await t.app.inject({
    method: 'POST',
    url: `/api/locations/${locWithUnitsId}/rooms`,
    headers: owner,
    payload: { name: 'Lobby Gym', unitId: null, clockifyValue: 'Gym', capacity: 3, disciplineIds: [] },
  });

  const loc2 = await t.app.inject({
    method: 'POST',
    url: '/api/locations',
    headers: owner,
    payload: { name: 'Milton Clinic', clockifyValue: 'Milton', address: null },
  });
  locNoUnitsId = loc2.json().id;
  await t.app.inject({
    method: 'POST',
    url: `/api/locations/${locNoUnitsId}/rooms`,
    headers: owner,
    payload: { name: 'Solo Room', unitId: null, clockifyValue: 'S1', capacity: 1, disciplineIds: [] },
  });

  // Notes across client, staff, location, service (one invalidated, one formula text)
  const cNoteRes = await t.app.inject({
    method: 'POST',
    url: `/api/notes/client/${alphaClientId}`,
    headers: owner,
    payload: { body: '=SUM(A1:A5) Sensitive clinical note for Alpha' },
  });
  validClientNoteId = cNoteRes.json().notes[0].id;

  await t.app.inject({
    method: 'POST',
    url: `/api/notes/staff/${anaStaffId}`,
    headers: scheduler,
    payload: { body: 'Ana prefers morning sessions' },
  });

  const lNoteRes = await t.app.inject({
    method: 'POST',
    url: `/api/notes/location/${locWithUnitsId}`,
    headers: owner,
    payload: { body: 'Parking lot repaving on Friday' },
  });
  invalidLocNoteId = lNoteRes.json().notes[0].id;
  await t.app.inject({
    method: 'POST',
    url: `/api/notes/${invalidLocNoteId}/invalidate`,
    headers: owner,
    payload: { reason: 'Rescheduled to next month' },
  });

  await t.app.inject({
    method: 'POST',
    url: `/api/notes/service/${speechServiceId}`,
    headers: owner,
    payload: { body: 'Requires SLP license' },
  });
});

afterAll(async () => t?.close());

describe('export permissions across all 6 new endpoints', () => {
  it('enforces authentication, read permission, and data.export on every endpoint', async () => {
    const calls: { url: string; payload?: object }[] = [
      { url: '/api/appointments/export', payload: { scope: 'selected', columns: ['client'], ids: [apptAnaBillableId] } },
      { url: '/api/services/export', payload: { scope: 'selected', columns: ['name'], ids: [speechServiceId] } },
      { url: '/api/notes/export', payload: { query: {} } },
      { url: '/api/audit-events/export', payload: { scope: 'all' } },
      { url: '/api/locations/export', payload: { locationId: locWithUnitsId, unitId: null, week: USAGE_WEEK } },
      { url: '/api/roles/export' },
    ];

    // 1. Unauthenticated -> 401
    for (const c of calls) {
      const res = await t.app.inject({ method: 'POST', url: c.url, headers: CSRF, payload: c.payload });
      expect(res.statusCode, `401 for ${c.url}`).toBe(401);
    }

    // 2. Scheduler without data.export -> 403 on every endpoint
    for (const c of calls) {
      const res = await t.app.inject({ method: 'POST', url: c.url, headers: scheduler, payload: c.payload });
      expect(res.statusCode, `403 for scheduler on ${c.url}`).toBe(403);
    }

    // 3. Therapist WITH data.export (only has appointments.read_own + time_off.request + data.export):
    //    allowed on appointments, refused on the other 5!
    await setRoleGrants('staff', [...DEFAULT_GRANTS.staff, 'data.export']);
    try {
      expect((await t.app.inject({ method: 'POST', url: calls[0]!.url, headers: therapist, payload: calls[0]!.payload })).statusCode).toBe(200);
      for (const c of calls.slice(1)) {
        const res = await t.app.inject({ method: 'POST', url: c.url, headers: therapist, payload: c.payload });
        expect(res.statusCode, `403 for therapist+export on ${c.url}`).toBe(403);
      }
    } finally {
      await setRoleGrants('staff', DEFAULT_GRANTS.staff);
    }
  });
});

describe('appointments export', () => {
  it('refuses amount column and sort-by-amount without billing.read, and enforces own-sessions scoping', async () => {
    await setRoleGrants('scheduler', [...DEFAULT_GRANTS.scheduler, 'data.export']);
    await setRoleGrants('staff', [...DEFAULT_GRANTS.staff, 'data.export']);
    try {
      // Scheduler (no billing.read): amount column -> 403 billing_only
      const badCol = await t.app.inject({
        method: 'POST',
        url: '/api/appointments/export',
        headers: scheduler,
        payload: { scope: 'selected', columns: ['client', 'amount'], ids: [apptAnaBillableId] },
      });
      expect(badCol.statusCode).toBe(403);
      expect(badCol.json().error.code).toBe('billing_only');

      // Scheduler (no billing.read): sort by amount -> 403 billing_only
      const badSort = await t.app.inject({
        method: 'POST',
        url: '/api/appointments/export',
        headers: scheduler,
        payload: {
          scope: 'all',
          columns: ['client'],
          query: { from: '2026-01-12T00:00:00Z', to: '2026-01-19T00:00:00Z', sort: { key: 'amount', dir: 'desc' } },
        },
      });
      expect(badSort.statusCode).toBe(403);
      expect(badSort.json().error.code).toBe('billing_only');

      // Scheduler without money columns/sort succeeds
      const okSched = await t.app.inject({
        method: 'POST',
        url: '/api/appointments/export',
        headers: scheduler,
        payload: { scope: 'selected', columns: ['client', 'staff'], ids: [apptAnaBillableId, apptBenNonBillableId] },
      });
      expect(okSched.statusCode).toBe(200);
      expect(parseXlsx(okSched.rawPayload).rows.length).toBe(3);

      // Therapist (appointments.read_own, linked to Ana): ids drops Ben's session
      const ownIds = await t.app.inject({
        method: 'POST',
        url: '/api/appointments/export',
        headers: therapist,
        payload: { scope: 'selected', columns: ['staff', 'client'], ids: [apptBenNonBillableId, apptAnaBillableId] },
      });
      expect(ownIds.statusCode).toBe(200);
      const wbIds = parseXlsx(ownIds.rawPayload);
      expect(wbIds.rows.slice(1).map((r) => r[0]?.value)).toEqual(['Ana (SLP)']);

      // Therapist: scope 'all' returns only Ana's sessions (never Ben's)
      const ownAll = await t.app.inject({
        method: 'POST',
        url: '/api/appointments/export',
        headers: therapist,
        payload: {
          scope: 'all',
          columns: ['staff'],
          query: { from: '2026-01-12T00:00:00Z', to: '2026-01-19T00:00:00Z' },
        },
      });
      expect(ownAll.statusCode).toBe(200);
      const staffCol = parseXlsx(ownAll.rawPayload).rows.slice(1).map((r) => r[0]?.value);
      expect(staffCol.length).toBe(3);
      expect(staffCol.every((s) => s === 'Ana (SLP)')).toBe(true);

      // Therapist requesting amount -> 403 billing_only
      const therMoney = await t.app.inject({
        method: 'POST',
        url: '/api/appointments/export',
        headers: therapist,
        payload: { scope: 'selected', columns: ['amount'], ids: [apptAnaBillableId] },
      });
      expect(therMoney.statusCode).toBe(403);
      expect(therMoney.json().error.code).toBe('billing_only');
    } finally {
      await setRoleGrants('scheduler', DEFAULT_GRANTS.scheduler);
      await setRoleGrants('staff', DEFAULT_GRANTS.staff);
    }
  });

  it('exports all columns in clinic time zone, keeps ids order, skips deleted/other-ws, and audits without PHI', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/export',
      headers: owner,
      payload: {
        scope: 'selected',
        columns: ['client', 'date', 'start', 'end', 'service', 'staff', 'location', 'room', 'billable', 'tags', 'duration', 'amount'],
        ids: [apptBenNonBillableId, MISSING_UUID, apptDeletedId, apptOtherWsId, apptFormulaRunningId, apptOvernightId, apptAnaBillableId],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="appointments-${clinicToday(TZ)}.xlsx"`);
    expect(res.headers['cache-control']).toBe('no-store');

    const wb = parseXlsx(res.rawPayload);
    expect(wb.name).toBe('Appointments');
    expect(wb.frozenRows).toBe(1);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual([
      'Client', 'Date', 'Start', 'End', 'Service', 'Staff', 'Location', 'Room', 'Billable', 'Tags', 'Duration', 'Amount',
    ]);
    expect(wb.rows[0]!.every((c) => c?.bold)).toBe(true);

    // 4 valid rows in requested order
    expect(wb.rows.length).toBe(5);
    const [benRow, runningRow, overnightRow, anaRow] = wb.rows.slice(1);

    // Ben non-billable: 2026-01-14 10:00 AM - 10:45 AM, Non-billable, Duration 45m, Amount empty!
    expect(benRow![0]?.value).toBe('Alpha Child');
    expect(serialToIsoDate(benRow![1]!.value as number)).toBe('2026-01-14');
    expect(benRow![2]?.value).toBe('10:00 AM');
    expect(benRow![3]?.value).toBe('10:45 AM');
    expect(benRow![4]?.value).toBe('OT - Clinic');
    expect(benRow![5]?.value).toBe('Ben (OT)');
    expect(benRow![6]?.value).toBe('Oakville');
    expect(benRow![7]?.value).toBe('101');
    expect(benRow![8]?.value).toBe('Non-billable');
    expect(benRow![9]).toBeNull();
    expect(benRow![10]?.numFmt).toBe('[h]:mm');
    expect(benRow![10]?.value).toBeCloseTo(2700 / 86_400, 6);
    expect(benRow![11]).toBeNull();

    // Formula + running session: string cell (no formula!), End = 'Running', Duration = null
    expect(runningRow![0]?.value).toBe('=HYPERLINK("http://evil") Child');
    expect(runningRow![0]?.t).toBe('s');
    expect(runningRow![0]?.isFormula).toBe(false);
    expect(runningRow![3]?.value).toBe('Running');
    expect(runningRow![10]).toBeNull();

    // Overnight session: 2026-01-15T04:30:00Z -> 2026-01-14 11:30 PM to 12:30 AM +1d
    expect(serialToIsoDate(overnightRow![1]!.value as number)).toBe('2026-01-14');
    expect(overnightRow![2]?.value).toBe('11:30 PM');
    expect(overnightRow![3]?.value).toBe('12:30 AM +1d');

    // Ana billable: 2026-01-16T02:00:00Z -> 2026-01-15 9:00 PM - 10:30 PM, Tags, Duration 1:30, Amount $240.00
    expect(serialToIsoDate(anaRow![1]!.value as number)).toBe('2026-01-15');
    expect(anaRow![2]?.value).toBe('9:00 PM');
    expect(anaRow![3]?.value).toBe('10:30 PM');
    expect(anaRow![8]?.value).toBe('Billable');
    expect(anaRow![9]?.value).toBe('In-Clinic, Supervised');
    expect(anaRow![10]?.value).toBeCloseTo(5400 / 86_400, 6);
    expect(anaRow![11]?.value).toBe(240);
    expect(anaRow![11]?.numFmt).toBe('$#,##0.00');

    // Scope 'all' with search + filter + page=5 (ignored)
    const allRes = await t.app.inject({
      method: 'POST',
      url: '/api/appointments/export',
      headers: owner,
      payload: {
        scope: 'all',
        columns: ['client', 'billable'],
        query: {
          from: '2026-01-12T00:00:00Z',
          to: '2026-01-19T00:00:00Z',
          tab: 'billable',
          search: 'Alpha',
          page: 5,
          pageSize: 100,
        },
      },
    });
    expect(allRes.statusCode).toBe(200);
    expect(parseXlsx(allRes.rawPayload).rows.length).toBe(3); // 2 billable Alpha sessions + header

    const { rows: auditRows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'appointments.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.entity_type).toBe('clockify_time_entries');
    expect(auditRows[0]!.metadata).toMatchObject({
      count: 2,
      scope: 'all',
      columns: ['client', 'billable'],
      ownOnly: false,
      tab: 'billable',
      hasSearch: true,
    });
    const serialized = JSON.stringify(auditRows[0]!.metadata);
    expect(serialized).not.toContain('Alpha');
    expect(serialized).not.toContain('Ana');
  });
});

describe('services export', () => {
  it('blocks rate columns without billing.read, rejects unknown rate columns, and matches catalog values', async () => {
    await setRoleGrants('scheduler', [...DEFAULT_GRANTS.scheduler, 'data.export']);
    try {
      const badRate = await t.app.inject({
        method: 'POST',
        url: '/api/services/export',
        headers: scheduler,
        payload: { scope: 'all', columns: ['name', `rate:${bramptonPgId}`], ids: [speechServiceId] },
      });
      expect(badRate.statusCode).toBe(403);
      expect(badRate.json().error.code).toBe('billing_only');

      const okNoRate = await t.app.inject({
        method: 'POST',
        url: '/api/services/export',
        headers: scheduler,
        payload: { scope: 'all', columns: ['name', 'status', 'kind'], ids: [speechServiceId] },
      });
      expect(okNoRate.statusCode).toBe(200);
    } finally {
      await setRoleGrants('scheduler', DEFAULT_GRANTS.scheduler);
    }

    // Unknown rate column -> 400
    const unknownRate = await t.app.inject({
      method: 'POST',
      url: '/api/services/export',
      headers: owner,
      payload: { scope: 'all', columns: ['name', `rate:${MISSING_UUID}`], ids: [speechServiceId] },
    });
    expect(unknownRate.statusCode).toBe(400);

    // Compare against GET /api/services/catalog
    const catalog = (await t.app.inject({ method: 'GET', url: '/api/services/catalog', headers: owner })).json();
    const speechCat = catalog.services.find((s: { id: string }) => s.id === speechServiceId);

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/services/export',
      headers: owner,
      payload: {
        scope: 'selected',
        columns: ['name', 'discipline', 'status', 'kind', `rate:${bramptonPgId}`, `rate:${mississaugaPgId}`, 'sessions', 'clients'],
        ids: [adminServiceId, MISSING_UUID, otherWsServiceId, otServiceId, speechServiceId],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="services-${clinicToday(TZ)}.xlsx"`);

    const wb = parseXlsx(res.rawPayload);
    expect(wb.name).toBe('Services');
    expect(wb.frozenRows).toBe(1);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual([
      'Service', 'Discipline', 'Status', 'Type', 'Brampton', 'Mississauga', 'Sessions last week', 'Clients taking',
    ]);
    expect(wb.rows.length).toBe(4);
    const [adminRow, otRow, speechRow] = wb.rows.slice(1);

    // Admin Prep: no discipline, Inactive, Internal, no rates
    expect(adminRow!.map((c) => c?.value ?? null)).toEqual(['Admin Prep', null, 'Inactive', 'Internal', null, null, 0, 0]);
    // OT - Clinic: Brampton $175, no Mississauga rate
    expect(otRow![0]?.value).toBe('OT - Clinic');
    expect(otRow![4]?.value).toBe(175);
    expect(otRow![4]?.numFmt).toBe('$#,##0.00');
    expect(otRow![5]).toBeNull();
    // Speech Therapy: Speech-Language discipline, Active, Client service, $160 / $165, sessionsLastWeek & clientCount match catalog
    expect(speechRow![0]?.value).toBe('Speech Therapy');
    expect(speechRow![1]?.value).toBe('Speech-Language');
    expect(speechRow![2]?.value).toBe('Active');
    expect(speechRow![3]?.value).toBe('Client service');
    expect(speechRow![4]?.value).toBe(160);
    expect(speechRow![5]?.value).toBe(165);
    expect(speechRow![6]?.value).toBe(speechCat.sessionsLastWeek);
    expect(speechRow![6]?.value).toBeGreaterThanOrEqual(1);
    expect(speechRow![7]?.value).toBe(speechCat.clientCount);
    expect(speechRow![7]?.value).toBe(2);

    const { rows: auditRows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'services.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.entity_type).toBe('services');
    expect(auditRows[0]!.metadata).toMatchObject({ count: 3, scope: 'selected' });
    expect(JSON.stringify(auditRows[0]!.metadata)).not.toContain('Speech Therapy');
  });
});

describe('notes export', () => {
  it('restricts notes to readable record types only', async () => {
    // Give therapist ONLY locations.read + data.export (not clients.read / staff.read / services.read)
    await setRoleGrants('staff', ['locations.read', 'data.export']);
    try {
      const allAllowed = await t.app.inject({
        method: 'POST',
        url: '/api/notes/export',
        headers: therapist,
        payload: { query: {} },
      });
      expect(allAllowed.statusCode).toBe(200);
      const wb = parseXlsx(allAllowed.rawPayload);
      expect(wb.rows.length).toBe(2); // header + 1 location note ONLY
      expect(wb.rows[1]![1]?.value).toBe('Location');
      expect(wb.rows[1]![0]?.value).toBe('Oakville Clinic');

      // Asking explicitly for client notes yields 0 data rows
      const clientOnly = await t.app.inject({
        method: 'POST',
        url: '/api/notes/export',
        headers: therapist,
        payload: { query: { types: ['client'] } },
      });
      expect(clientOnly.statusCode).toBe(200);
      expect(parseXlsx(clientOnly.rawPayload).rows.length).toBe(1); // header only
    } finally {
      await setRoleGrants('staff', DEFAULT_GRANTS.staff);
    }
  });

  it('exports all matching notes ignoring limit, formats invalidation & dates, protects formulas, and audits without PHI', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/notes/export',
      headers: owner,
      payload: { query: { limit: 1 } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="notes-${clinicToday(TZ)}.xlsx"`);

    const wb = parseXlsx(res.rawPayload);
    expect(wb.name).toBe('Notes');
    expect(wb.frozenRows).toBe(1);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual([
      'Record', 'Type', 'Appointment time', 'Note', 'Added by', 'Date & time', 'Status', 'Invalid reason', 'Marked invalid by', 'Marked invalid at',
    ]);
    // All 4 notes exported despite limit: 1
    expect(wb.rows.length).toBe(5);

    const clientRow = wb.rows.slice(1).find((r) => r[1]?.value === 'Client')!;
    expect(clientRow[0]?.value).toBe('Alpha Child');
    expect(clientRow[3]?.value).toBe('=SUM(A1:A5) Sensitive clinical note for Alpha');
    expect(clientRow[3]?.t).toBe('s');
    expect(clientRow[3]?.isFormula).toBe(false);
    expect(clientRow[4]?.value).toBe('Owner User');
    expect(clientRow[5]?.numFmt).toBe('yyyy-mm-dd hh:mm');
    expect(clientRow[6]?.value).toBe('Valid');
    expect(clientRow[7]).toBeNull();
    expect(clientRow[8]).toBeNull();
    expect(clientRow[9]).toBeNull();

    const locRow = wb.rows.slice(1).find((r) => r[1]?.value === 'Location')!;
    expect(locRow[6]?.value).toBe('Invalid');
    expect(locRow[7]?.value).toBe('Rescheduled to next month');
    expect(locRow[8]?.value).toBe('Owner User');
    expect(locRow[9]?.numFmt).toBe('yyyy-mm-dd hh:mm');
    expect(typeof locRow[9]?.value).toBe('number');

    // Filtered export with search & authorId: audit must not store search text or note/client names
    const filtered = await t.app.inject({
      method: 'POST',
      url: '/api/notes/export',
      headers: owner,
      payload: { query: { search: 'Sensitive', authorId: ownerUserId, status: 'valid' } },
    });
    expect(filtered.statusCode).toBe(200);
    expect(parseXlsx(filtered.rawPayload).rows.length).toBe(2);

    const { rows: auditRows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'notes.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.entity_type).toBe('notes');
    expect(auditRows[0]!.metadata).toMatchObject({
      count: 1,
      scope: 'all',
      status: 'valid',
      hasAuthorFilter: true,
      searched: true,
    });
    const serialized = JSON.stringify(auditRows[0]!.metadata);
    expect(serialized).not.toContain('Sensitive');
    expect(serialized).not.toContain('Alpha');
    expect(serialized).not.toContain('Owner');
  });
});

describe('audit log export', () => {
  it('exports page ids in exact order with human-readable labels, and supports all scope', async () => {
    const listed = (await t.app.inject({ method: 'GET', url: '/api/audit-events?limit=10', headers: owner })).json();
    const events: { id: string; action: keyof typeof AUDIT_ACTION_LABELS; actorEmail: string | null; metadata: Record<string, unknown> }[] = listed.events;
    expect(events.length).toBeGreaterThanOrEqual(3);

    // Find a CLI user.created event too so we verify 'Command line' fallback
    const cliRow = (await t.db.query<{ id: string }>(`SELECT id FROM audit_log WHERE action = 'user.created' ORDER BY id ASC LIMIT 1`)).rows[0]!;

    const requestedIds = [events[2]!.id, '999999999999', cliRow.id, events[0]!.id];
    const pageRes = await t.app.inject({
      method: 'POST',
      url: '/api/audit-events/export',
      headers: owner,
      payload: { scope: 'page', ids: requestedIds },
    });
    expect(pageRes.statusCode).toBe(200);
    expect(pageRes.headers['content-disposition']).toBe(`attachment; filename="audit-log-${clinicToday(TZ)}.xlsx"`);

    const wb = parseXlsx(pageRes.rawPayload);
    expect(wb.name).toBe('Audit log');
    expect(wb.frozenRows).toBe(1);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual(['When', 'User', 'Event', 'Result', 'Record', 'IP address']);
    // 3 valid rows in exact order (unknown id dropped)
    expect(wb.rows.length).toBe(4);
    expect(wb.rows[1]![2]?.value).toBe(AUDIT_ACTION_LABELS[events[2]!.action]);
    expect(wb.rows[2]![1]?.value).toBe('Command line');
    expect(wb.rows[2]![2]?.value).toBe(AUDIT_ACTION_LABELS['user.created']);
    expect(wb.rows[2]![3]?.value).toBe('Success');
    expect(wb.rows[3]![2]?.value).toBe(AUDIT_ACTION_LABELS[events[0]!.action]);
    expect(wb.rows[1]![0]?.numFmt).toBe('yyyy-mm-dd hh:mm:ss');
    expect(serialToIsoDateTime(wb.rows[1]![0]!.value as number)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);

    // Scope 'all' exports newest rows
    const allRes = await t.app.inject({
      method: 'POST',
      url: '/api/audit-events/export',
      headers: owner,
      payload: { scope: 'all' },
    });
    expect(allRes.statusCode).toBe(200);
    expect(parseXlsx(allRes.rawPayload).rows.length).toBeGreaterThan(4);

    const { rows: auditRows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'audit.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.entity_type).toBe('audit_log');
    expect(auditRows[0]!.metadata).toMatchObject({
      scope: 'all',
      columns: ['when', 'user', 'event', 'result', 'record', 'ipAddress'],
    });
  });
});

describe('locations (rooms) export', () => {
  it('shows Unit column only when unfiltered on a location with units, matches GET /api/locations/usage, and validates ids', async () => {
    const usage = (
      await t.app.inject({ method: 'GET', url: `/api/locations/usage?from=${USAGE_WEEK}&to=2026-01-18`, headers: owner })
    ).json();
    const bramptonUsage = usage.locations.find((l: { locationId: string }) => l.locationId === locWithUnitsId);

    // 1. Location with units, unitId: null -> includes Unit column
    const fullRes = await t.app.inject({
      method: 'POST',
      url: '/api/locations/export',
      headers: owner,
      payload: { locationId: locWithUnitsId, unitId: null, week: USAGE_WEEK },
    });
    expect(fullRes.statusCode).toBe(200);
    expect(fullRes.headers['content-disposition']).toBe(`attachment; filename="rooms-${clinicToday(TZ)}.xlsx"`);

    const wb = parseXlsx(fullRes.rawPayload);
    expect(wb.name).toBe('Rooms');
    expect(wb.frozenRows).toBe(1);
    expect(wb.rows[0]!.map((c) => c?.value)).toEqual(['Room', 'Unit', 'Clockify Room no.', 'For', 'Capacity', 'This week', 'Busiest']);
    // 3 rooms: Lobby Gym (no unit first), Room 101 (Unit A), Room 201 (Unit B)
    expect(wb.rows.length).toBe(4);
    const [gymRow, r101Row, r201Row] = wb.rows.slice(1);

    expect(gymRow!.map((c) => c?.value ?? null)).toEqual(['Lobby Gym', null, 'Gym', 'Any', 3, 0, '0 / 3']);
    // Room 101 has 3 sessions in USAGE_WEEK (e-ana-billable, e-ben-nonbill, e-ana-room-overlap), with peak 2 / 1!
    expect(r101Row!.map((c) => c?.value ?? null)).toEqual(['Room 101', 'Unit A', '101', 'Speech-Language', 1, 3, '2 / 1']);
    expect(r201Row!.map((c) => c?.value ?? null)).toEqual(['Room 201', 'Unit B', '201', 'Any', 2, 1, '1 / 2']);

    // Verify exact match with GET /api/locations/usage
    const r101Usage = bramptonUsage.rooms.find((r: { sessions: number; peak: number }) => r.sessions === 3 && r.peak === 2);
    expect(r101Usage).toBeDefined();

    // 2. Same location filtered to Unit A -> omits Unit column and returns only Unit A's room
    const unitRes = await t.app.inject({
      method: 'POST',
      url: '/api/locations/export',
      headers: owner,
      payload: { locationId: locWithUnitsId, unitId: unitAId, week: USAGE_WEEK },
    });
    expect(unitRes.statusCode).toBe(200);
    const wbUnit = parseXlsx(unitRes.rawPayload);
    expect(wbUnit.rows[0]!.map((c) => c?.value)).toEqual(['Room', 'Clockify Room no.', 'For', 'Capacity', 'This week', 'Busiest']);
    expect(wbUnit.rows.length).toBe(2);
    expect(wbUnit.rows[1]![0]?.value).toBe('Room 101');

    // 3. Location without units, unitId: null -> omits Unit column
    const noUnitsRes = await t.app.inject({
      method: 'POST',
      url: '/api/locations/export',
      headers: owner,
      payload: { locationId: locNoUnitsId, unitId: null, week: USAGE_WEEK },
    });
    expect(noUnitsRes.statusCode).toBe(200);
    const wbNoUnits = parseXlsx(noUnitsRes.rawPayload);
    expect(wbNoUnits.rows[0]!.map((c) => c?.value)).toEqual(['Room', 'Clockify Room no.', 'For', 'Capacity', 'This week', 'Busiest']);
    expect(wbNoUnits.rows[1]![0]?.value).toBe('Solo Room');

    // 4. Unknown location / mismatched unit -> 404
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/locations/export', headers: owner, payload: { locationId: MISSING_UUID, unitId: null, week: USAGE_WEEK } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await t.app.inject({ method: 'POST', url: '/api/locations/export', headers: owner, payload: { locationId: locNoUnitsId, unitId: unitAId, week: USAGE_WEEK } }))
        .statusCode,
    ).toBe(404);

    // 5. Audit event has no location/room names
    const { rows: auditRows } = await t.db.query<{ entity_type: string; entity_id: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, entity_id, metadata FROM audit_log WHERE action = 'rooms.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.entity_type).toBe('location');
    expect(auditRows[0]!.entity_id).toBe(locNoUnitsId);
    expect(auditRows[0]!.metadata).toMatchObject({ count: 1, scope: 'location', locationId: locNoUnitsId, week: USAGE_WEEK });
    const serialized = JSON.stringify(auditRows[0]!.metadata);
    expect(serialized).not.toContain('Milton');
    expect(serialized).not.toContain('Solo');
  });
});

describe('roles & access export', () => {
  it('exports a two-sheet workbook (Permissions + CRUD) reflecting saved grants with empty or JSON body', async () => {
    // Empty body (no payload) works
    const emptyBodyRes = await t.app.inject({ method: 'POST', url: '/api/roles/export', headers: owner });
    expect(emptyBodyRes.statusCode).toBe(200);
    expect(emptyBodyRes.headers['content-disposition']).toBe(`attachment; filename="roles-${clinicToday(TZ)}.xlsx"`);

    const sheets = parseXlsxSheets(emptyBodyRes.rawPayload);
    expect(sheets.map((s) => s.name)).toEqual(['Permissions', 'CRUD']);

    const [permSheet, crudSheet] = sheets as [ParsedSheet, ParsedSheet];
    expect(permSheet.frozenRows).toBe(1);
    expect(crudSheet.frozenRows).toBe(1);

    const roleHeaders = ROLES.map((r) => ROLE_LABELS[r]);
    expect(permSheet.rows[0]!.map((c) => c?.value)).toEqual(['Group', 'Permission', 'Description', ...roleHeaders]);
    expect(permSheet.rows[0]!.every((c) => c?.bold)).toBe(true);
    expect(permSheet.rows.length).toBe(PERMISSIONS.length + 1);

    // Owner has 'Yes' for 'See all sessions' and 'No' for 'See own sessions only'; Therapist has 'No' and 'Yes'
    const seeAllRow = permSheet.rows.slice(1).find((r) => r[1]?.value === 'See all sessions')!;
    const seeOwnRow = permSheet.rows.slice(1).find((r) => r[1]?.value === 'See own sessions only')!;
    const ownerCol = 3;
    const therapistCol = 3 + ROLES.indexOf('staff');
    expect(seeAllRow[ownerCol]?.value).toBe('Yes');
    expect(seeAllRow[therapistCol]?.value).toBe('No');
    expect(seeOwnRow[ownerCol]?.value).toBe('No');
    expect(seeOwnRow[therapistCol]?.value).toBe('Yes');

    // CRUD sheet headers & 'Own only' for Therapist on Calendar & appointments -> Read
    expect(crudSheet.rows[0]!.map((c) => c?.value)).toEqual(['Area', 'Operation', 'What it covers', ...roleHeaders]);
    expect(crudSheet.rows[0]!.every((c) => c?.bold)).toBe(true);
    const sessionsRead = crudSheet.rows.slice(1).find((r) => r[0]?.value === 'Calendar & appointments' && r[1]?.value === 'Read')!;
    expect(sessionsRead[ownerCol]?.value).toBe('Yes');
    expect(sessionsRead[therapistCol]?.value).toBe('Own only');
    const billingRead = crudSheet.rows.slice(1).find((r) => r[0]?.value === 'Dollar values' && r[1]?.value === 'Read')!;
    expect(billingRead[ownerCol]?.value).toBe('Yes');
    expect(billingRead[therapistCol]?.value).toBe('No');

    // Reflects saved grant changes (grant data.export to scheduler, verify Permissions sheet updates)
    await setRoleGrants('scheduler', [...DEFAULT_GRANTS.scheduler, 'data.export']);
    try {
      const updatedRes = await t.app.inject({ method: 'POST', url: '/api/roles/export', headers: owner, payload: {} });
      expect(updatedRes.statusCode).toBe(200);
      const updatedPerms = parseXlsxSheets(updatedRes.rawPayload)[0]!;
      const exportRow = updatedPerms.rows.slice(1).find((r) => r[1]?.value === 'Export to Excel')!;
      const schedCol = 3 + ROLES.indexOf('scheduler');
      expect(exportRow[schedCol]?.value).toBe('Yes');
    } finally {
      await setRoleGrants('scheduler', DEFAULT_GRANTS.scheduler);
    }

    const { rows: auditRows } = await t.db.query<{ entity_type: string; metadata: Record<string, unknown> }>(
      `SELECT entity_type, metadata FROM audit_log WHERE action = 'roles.exported' ORDER BY id DESC LIMIT 1`,
    );
    expect(auditRows[0]!.entity_type).toBe('roles');
    expect(auditRows[0]!.metadata).toMatchObject({
      count: PERMISSIONS.length,
      scope: 'all',
      roles: ROLES.length,
    });
  });
});

describe('validation across new export endpoints', () => {
  it('returns 400 on invalid bodies without echoing submitted values', async () => {
    const secret = 'SecretPatientName777';
    const cases: { url: string; payload: object }[] = [
      { url: '/api/appointments/export', payload: { scope: 'selected', columns: ['client'], ids: [secret] } },
      { url: '/api/services/export', payload: { scope: 'all', columns: ['name'], ids: [secret] } },
      { url: '/api/notes/export', payload: { query: { authorId: secret } } },
      { url: '/api/audit-events/export', payload: { scope: 'page', ids: [secret] } },
      { url: '/api/locations/export', payload: { locationId: secret, unitId: null, week: USAGE_WEEK } },
    ];
    for (const c of cases) {
      const res = await t.app.inject({ method: 'POST', url: c.url, headers: owner, payload: c.payload });
      expect(res.statusCode, `400 for ${c.url}`).toBe(400);
      expect(res.body).not.toContain(secret);
    }
  });
});
