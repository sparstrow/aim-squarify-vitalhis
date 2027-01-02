import { createHash } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { markActor } from '../lib/change-actor.ts';
import { ClockifyError, reportEntrySchema, type ClockifyClient, type ProjectForSync } from './client.ts';
import type { StatusBilling } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { syncStaff } from './staff.ts';
import { fillServicesFromReport } from './services-fill.ts';
import { refreshServiceState } from './service-usage.ts';
import { dropStaleCoverage } from '../lib/session-type.ts';
import { dropStaleTimeOff } from '../lib/time-off-sessions.ts';
import { loadNameRules, loadStatusBilling } from '../lib/clinic-settings.ts';
import { isLateSql } from '../lib/status-billing.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { recordPrices } from '../lib/pricing.ts';

export type SyncTrigger = 'schedule' | 'manual' | 'cli';

export interface SyncOptions {
  trigger: SyncTrigger;
  triggeredBy?: string | null;
  /** Defaults to now minus CLOCKIFY_SYNC_LOOKBACK_DAYS. */
  from?: Date;
  /** Defaults to now plus CLOCKIFY_SYNC_LOOKAHEAD_DAYS, so sessions booked ahead are included. */
  to?: Date;
}

export interface WorkspaceSyncResult {
  workspaceId: string;
  status: 'succeeded' | 'failed' | 'skipped';
  fetched: number;
  inserted: number;
  updated: number;
  removed: number;
  /** Clients (Clockify projects) seen this run. */
  clients: number;
  /** Staff on the entries fetched this run, and how many were new or renamed. */
  staff: number;
  staffAdded: number;
  staffRenamed: number;
  /** Services added to clients and staff from this run's sessions. */
  clientServicesAdded: number;
  /** Review notifications opened and closed. */
  reviewsOpened: number;
  reviewsResolved: number;
  error: string | null;
}

interface SyncDeps {
  db: Db;
  config: Config;
  client: ClockifyClient;
  log?: Pick<FastifyBaseLogger, 'info' | 'error'>;
}

const DAY_MS = 86_400_000;
/**
 * Days per report request. With the padding below each request spans 30 days:
 * some Clockify plans refuse longer report ranges.
 */
const CHUNK_DAYS = 26;
const UPSERT_BATCH = 500;
/** Extra time requested on both sides of each report range (see syncWorkspace). */
export const FETCH_PAD_MS = 2 * DAY_MS;
/** A session written here this recently isn't marked removed for missing from the report. */
const RECENT_LOCAL_MINUTES = 10;

/**
 * Fetch [start, end). If the workspace's plan still refuses the range, split it
 * in half and try again. Halves leave no gaps even with Clockify's day snapping,
 * because adjacent requests cover adjacent (or overlapping) calendar days.
 */
export async function fetchRange(client: ClockifyClient, workspaceId: string, start: Date, end: Date): Promise<unknown[]> {
  try {
    return await client.detailedReport(workspaceId, start, end);
  } catch (err) {
    const span = end.getTime() - start.getTime();
    if (!(err instanceof ClockifyError && err.code === 'plan_date_range') || span <= 2 * DAY_MS) throw err;
    const mid = new Date(start.getTime() + Math.floor(span / 2));
    return [...(await fetchRange(client, workspaceId, start, mid)), ...(await fetchRange(client, workspaceId, mid, end))];
  }
}

/**
 * A stable string for change detection. Clockify returns the same entry with
 * object keys and array items (e.g. customFields) in a different order from one
 * call to the next, so both are sorted. Only used for hashing.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).sort().join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

interface Row {
  clockify_id: string;
  clockify_user_id: string | null;
  user_name: string | null;
  clockify_project_id: string | null;
  project_name: string | null;
  clockify_client_id: string | null;
  client_name: string | null;
  clockify_task_id: string | null;
  task_name: string | null;
  description: string | null;
  start_at: string;
  end_at: string | null;
  duration_seconds: number | null;
  billable: boolean;
  rate_cents: number | null;
  amount_cents: number | null;
  currency: string | null;
  raw: unknown;
  source_hash: string;
}

/** Turn a report entry into a row. Returns the id alone if the entry is malformed. */
export function toRow(raw: unknown, defaultCurrency: string): { row: Row } | { invalidId: string | null } {
  const parsed = reportEntrySchema.safeParse(raw);
  if (!parsed.success) {
    const id = (raw as { _id?: unknown; id?: unknown } | null)?._id ?? (raw as { id?: unknown } | null)?.id;
    return { invalidId: typeof id === 'string' ? id : null };
  }
  const e = parsed.data;
  const id = e._id ?? e.id;
  const start = new Date(e.timeInterval.start);
  if (!id || Number.isNaN(start.getTime())) return { invalidId: id ?? null };
  const end = e.timeInterval.end ? new Date(e.timeInterval.end) : null;
  const duration =
    e.timeInterval.duration ?? (end && !Number.isNaN(end.getTime()) ? Math.round((end.getTime() - start.getTime()) / 1000) : null);
  return {
    row: {
      clockify_id: id,
      clockify_user_id: e.userId ?? null,
      user_name: e.userName ?? null,
      clockify_project_id: e.projectId ?? null,
      project_name: e.projectName ?? null,
      clockify_client_id: e.clientId ?? null,
      client_name: e.clientName ?? null,
      clockify_task_id: e.taskId ?? null,
      task_name: e.taskName ?? null,
      description: e.description || null,
      start_at: start.toISOString(),
      end_at: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
      duration_seconds: duration === null ? null : Math.round(duration),
      billable: e.billable ?? false,
      rate_cents: e.rate == null ? null : Math.round(e.rate),
      amount_cents: e.amount == null ? null : Math.round(e.amount),
      currency: (e.currency ?? e.hourlyRate?.currency ?? defaultCurrency)?.toUpperCase() ?? null,
      raw,
      source_hash: createHash('sha256').update(canonicalJson(raw)).digest('hex'),
    },
  };
}

/** Sets `location` from the configured custom field in `raw` (trimmed, spaces collapsed; empty = null). */
/** A custom field's text value on the raw entry: trimmed, inner whitespace collapsed, blank = NULL. */
const customFieldText = (param: string) => `NULLIF(regexp_replace(trim((
      SELECT cf->>'value'
        FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(raw->'customFields') = 'array' THEN raw->'customFields' ELSE '[]'::jsonb END
             ) AS cf
       WHERE cf->>'customFieldId' = ${param}::text AND jsonb_typeof(cf->'value') = 'string'
       LIMIT 1
    )), '[[:space:]]+', ' ', 'g'), '')`;

/** Is a switch on, on the raw entry? */
const customFieldOn = (param: string) => `EXISTS (
      SELECT 1
        FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(raw->'customFields') = 'array' THEN raw->'customFields' ELSE '[]'::jsonb END
             ) AS cf
       WHERE cf->>'customFieldId' = ${param}::text AND lower(cf->>'value') = 'true')`;

/**
 * Re-derives location ($2), room ($3), session_status ($4), session_type ($5) and free_cancellation ($6) from every entry in the workspace ($1),
 * so a changed field id, or a value filled in later in Clockify, shows up on the next sync.
 * Only rows that differ are written.
 */
const customFieldsSql = (policy: StatusBilling) => `
  UPDATE clockify_time_entries t
     SET location = d.loc, room = d.room, session_status = d.status, session_type = d.type, free_cancellation = d.free AND ${isLateSql('d.status', policy)}
    FROM (
      SELECT id, ${customFieldText('$2')} AS loc, ${customFieldText('$3')} AS room, ${customFieldText('$4')} AS status, ${customFieldText('$5')} AS type, ${customFieldOn('$6')} AS free
        FROM clockify_time_entries
       WHERE workspace_id = $1
    ) d
   WHERE t.id = d.id AND (t.location IS DISTINCT FROM d.loc OR t.room IS DISTINCT FROM d.room OR t.session_status IS DISTINCT FROM d.status OR t.session_type IS DISTINCT FROM d.type
          OR t.free_cancellation <> (d.free AND ${isLateSql('d.status', policy)}))`;

const RECORD_COLUMNS = `
  clockify_id text, clockify_user_id text, user_name text, clockify_project_id text, project_name text,
  clockify_client_id text, client_name text, clockify_task_id text, task_name text, description text,
  start_at timestamptz, end_at timestamptz, duration_seconds integer, billable boolean,
  rate_cents bigint, amount_cents bigint, currency text, raw jsonb, source_hash text`;
const DATA_COLUMNS = `clockify_user_id, user_name, clockify_project_id, project_name, clockify_client_id, client_name,
  clockify_task_id, task_name, description, start_at, end_at, duration_seconds, billable, rate_cents, amount_cents,
  currency, raw, source_hash`;

const UPSERT_SQL = `
  INSERT INTO clockify_time_entries (workspace_id, clockify_id, ${DATA_COLUMNS})
  SELECT $1, clockify_id, ${DATA_COLUMNS}
    FROM jsonb_to_recordset($2::jsonb) AS r(${RECORD_COLUMNS})
  ON CONFLICT (workspace_id, clockify_id) DO UPDATE SET
    ${DATA_COLUMNS.split(',')
      .map((c) => `${c.trim()} = EXCLUDED.${c.trim()}`)
      .join(', ')},
    last_changed_at = now(),
    deleted_in_source_at = NULL
  WHERE clockify_time_entries.source_hash IS DISTINCT FROM EXCLUDED.source_hash
     OR clockify_time_entries.deleted_in_source_at IS NOT NULL
  RETURNING (xmax = 0) AS inserted`;

/** Service names are matched after trimming and collapsing inner whitespace. */
export const serviceName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** "Project Template - Brampton" is the rate card of the price group "Brampton", not a client. */
const TEMPLATE_RE = /^project template\s*[-–—:]\s*(.+)$/i;
export const templateName = (projectName: string) => TEMPLATE_RE.exec(projectName.trim())?.[1]?.trim() || null;
export const CUSTOM_GROUP_NAME = 'Custom rates';

type RateCard = Map<string, { cents: number; currency: string }>;

/** Active tasks that carry a rate, by service name. */
function rateCard(p: ProjectForSync, defaultCurrency: string): RateCard {
  const card: RateCard = new Map();
  for (const t of p.tasks) {
    const name = serviceName(t.name);
    if (name && t.active && t.rateCents !== null) card.set(name, { cents: t.rateCents, currency: t.currency ?? defaultCurrency });
  }
  return card;
}

/**
 * Which template a client's Clockify rates say it is on. Only services both cards price are compared;
 * a template matches when every one of them is equal.
 */
export function matchRates(client: RateCard, templates: { id: string; card: RateCard }[]): { match: 'template' | 'custom' | 'ambiguous' | 'none'; templateId: string | null } {
  let compared = false;
  const exact: string[] = [];
  for (const t of templates) {
    const shared = [...client.keys()].filter((k) => t.card.has(k));
    if (!shared.length) continue;
    compared = true;
    if (shared.every((k) => t.card.get(k)!.cents === client.get(k)!.cents)) exact.push(t.id);
  }
  if (exact.length === 1) return { match: 'template', templateId: exact[0]! };
  if (exact.length > 1) return { match: 'ambiguous', templateId: null };
  return { match: compared ? 'custom' : 'none', templateId: null };
}

/**
 * Clients follow Clockify's projects (name, archived; gone = deleted_at set, back = cleared). Template
 * projects become price groups instead, with their task rates. Services are the distinct task names;
 * one is active while an active project has it as an active task. Each client's own task rates are
 * stored and compared with the templates (rate_match / suggested_price_group_id); the price group a
 * client is on is never changed here.
 * An empty project list is treated as a bad response, not "everything was deleted".
 * listedAt: when the list was asked for. A client added in the app after that isn't in it yet, so it is
 * left alone until the next sync.
 */
export async function syncClients(db: DbClient, workspaceId: string, projects: ProjectForSync[], defaultCurrency = 'CAD', listedAt: Date | null = null) {
  if (!projects.length) return;
  const templates = projects.filter((p) => templateName(p.name) && !p.archived);
  const clientProjects = projects.filter((p) => !templateName(p.name));

  await db.query(
    `INSERT INTO clients (workspace_id, clockify_project_id, name, archived)
     SELECT $1, id, name, archived FROM jsonb_to_recordset($2::jsonb) AS r(id text, name text, archived boolean)
     ON CONFLICT (workspace_id, clockify_project_id) DO UPDATE
       SET name = EXCLUDED.name, archived = EXCLUDED.archived, deleted_at = NULL
     WHERE clients.name IS DISTINCT FROM EXCLUDED.name
        OR clients.archived IS DISTINCT FROM EXCLUDED.archived
        OR clients.deleted_at IS NOT NULL`,
    [workspaceId, JSON.stringify(clientProjects.map((p) => ({ id: p.id, name: p.name.trim() || p.id, archived: p.archived })))],
  );
  await db.query(
    `UPDATE clients SET deleted_at = now()
      WHERE workspace_id = $1 AND deleted_at IS NULL AND NOT (clockify_project_id = ANY($2::text[]))
        AND ($3::timestamptz IS NULL OR created_at < $3)`,
    [workspaceId, clientProjects.map((p) => p.id), listedAt],
  );

  // Services: every task name, templates included.
  const services = new Map<string, boolean>();
  for (const p of projects) {
    for (const t of p.tasks) {
      const name = serviceName(t.name);
      if (name) services.set(name, (services.get(name) ?? false) || (t.active && !p.archived));
    }
  }
  await db.query(
    `INSERT INTO services (workspace_id, name, active)
     SELECT $1, name, active FROM jsonb_to_recordset($2::jsonb) AS r(name text, active boolean)
     ON CONFLICT (workspace_id, name) DO UPDATE SET active = EXCLUDED.active
     WHERE services.active IS DISTINCT FROM EXCLUDED.active`,
    [workspaceId, JSON.stringify([...services].map(([name, active]) => ({ name, active })))],
  );
  await db.query(`UPDATE services SET active = false WHERE workspace_id = $1 AND active AND NOT (name = ANY($2::text[]))`, [
    workspaceId,
    [...services.keys()],
  ]);
  const { rows: svc } = await db.query<{ id: string; name: string }>(`SELECT id, name FROM services WHERE workspace_id = $1`, [workspaceId]);
  const serviceId = new Map(svc.map((r) => [r.name, r.id]));

  // Price groups: one per (non-archived) template, plus the workspace's Custom rates group.
  await db.query(
    `INSERT INTO price_groups (workspace_id, name, kind, clockify_project_id, for_new_clients)
     SELECT $1, name, 'template', id, template FROM jsonb_to_recordset($2::jsonb) AS r(id text, name text, template boolean)
     ON CONFLICT (workspace_id, clockify_project_id) DO UPDATE SET name = EXCLUDED.name, for_new_clients = EXCLUDED.for_new_clients, deleted_at = NULL
     WHERE price_groups.name IS DISTINCT FROM EXCLUDED.name OR price_groups.for_new_clients IS DISTINCT FROM EXCLUDED.for_new_clients OR price_groups.deleted_at IS NOT NULL`,
    [workspaceId, JSON.stringify(templates.map((p) => ({ id: p.id, name: templateName(p.name), template: !!p.template })))],
  );
  await db.query(
    `UPDATE price_groups SET deleted_at = now()
      WHERE workspace_id = $1 AND kind = 'template' AND deleted_at IS NULL AND NOT (clockify_project_id = ANY($2::text[]))`,
    [workspaceId, templates.map((p) => p.id)],
  );
  await db.query(
    `INSERT INTO price_groups (workspace_id, name, kind) VALUES ($1, $2, 'custom')
     ON CONFLICT (workspace_id) WHERE kind = 'custom' DO NOTHING`,
    [workspaceId, CUSTOM_GROUP_NAME],
  );
  const { rows: groups } = await db.query<{ id: string; kind: string; clockify_project_id: string | null }>(
    `SELECT id, kind, clockify_project_id FROM price_groups WHERE workspace_id = $1 AND deleted_at IS NULL`,
    [workspaceId],
  );
  const groupByProject = new Map(groups.filter((g) => g.clockify_project_id).map((g) => [g.clockify_project_id!, g.id]));
  const customGroupId = groups.find((g) => g.kind === 'custom')!.id;

  const templateCards = templates.map((p) => ({ id: groupByProject.get(p.id)!, card: rateCard(p, defaultCurrency) }));
  const rateRows = (owner: string, card: RateCard) =>
    [...card].flatMap(([name, r]) => (serviceId.has(name) ? [{ owner, service_id: serviceId.get(name)!, rate_cents: r.cents, currency: r.currency }] : []));

  await replaceRates(db, 'price_group_rates', 'price_group_id', templateCards.flatMap((t) => rateRows(t.id, t.card)), groups.map((g) => g.id));

  const { rows: clientRows } = await db.query<{ id: string; clockify_project_id: string }>(
    `SELECT id, clockify_project_id FROM clients
      WHERE workspace_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2 OR clockify_project_id = ANY($3::text[]))`,
    [workspaceId, listedAt, clientProjects.map((p) => p.id)],
  );
  const clientId = new Map(clientRows.map((r) => [r.clockify_project_id, r.id]));
  const cards = clientProjects.map((p) => ({ id: clientId.get(p.id)!, card: rateCard(p, defaultCurrency) }));
  await replaceRates(db, 'client_rates', 'client_id', cards.flatMap((c) => rateRows(c.id, c.card)), clientRows.map((r) => r.id));

  const matches = cards.map((c) => {
    const m = matchRates(c.card, templateCards);
    return { id: c.id, rate_match: m.match, suggested: m.templateId ?? (m.match === 'custom' ? customGroupId : null) };
  });
  await db.query(
    `UPDATE clients c SET rate_match = r.rate_match, suggested_price_group_id = r.suggested
       FROM jsonb_to_recordset($1::jsonb) AS r(id uuid, rate_match text, suggested uuid)
      WHERE c.id = r.id
        AND (c.rate_match IS DISTINCT FROM r.rate_match OR c.suggested_price_group_id IS DISTINCT FROM r.suggested)`,
    [JSON.stringify(matches)],
  );
}

/** Make the live rate rows of these owners exactly `rows` (others get deleted_at), touching only what changed. */
async function replaceRates(
  db: DbClient,
  table: 'price_group_rates' | 'client_rates',
  ownerColumn: 'price_group_id' | 'client_id',
  rows: { owner: string; service_id: string; rate_cents: number; currency: string }[],
  owners: string[],
) {
  await db.query(
    `INSERT INTO ${table} (${ownerColumn}, service_id, rate_cents, currency)
     SELECT owner, service_id, rate_cents, currency
       FROM jsonb_to_recordset($1::jsonb) AS r(owner uuid, service_id uuid, rate_cents integer, currency text)
     ON CONFLICT (${ownerColumn}, service_id) DO UPDATE
       SET rate_cents = EXCLUDED.rate_cents, currency = EXCLUDED.currency, deleted_at = NULL
     WHERE ${table}.rate_cents IS DISTINCT FROM EXCLUDED.rate_cents
        OR ${table}.currency IS DISTINCT FROM EXCLUDED.currency
        OR ${table}.deleted_at IS NOT NULL`,
    [JSON.stringify(rows)],
  );
  await db.query(
    `UPDATE ${table} t SET deleted_at = now()
      WHERE t.${ownerColumn} = ANY($1::uuid[]) AND t.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS r(owner uuid, service_id uuid)
                         WHERE r.owner = t.${ownerColumn} AND r.service_id = t.service_id)`,
    [owners, JSON.stringify(rows.map((r) => ({ owner: r.owner, service_id: r.service_id })))],
  );
}

export function chunks(from: Date, to: Date): [Date, Date][] {
  const out: [Date, Date][] = [];
  for (let s = from.getTime(); s < to.getTime(); s += CHUNK_DAYS * DAY_MS) {
    out.push([new Date(s), new Date(Math.min(s + CHUNK_DAYS * DAY_MS, to.getTime()))]);
  }
  return out;
}

function safeMessage(err: unknown): string {
  return err instanceof ClockifyError ? err.message : 'The sync failed because of an unexpected error. Check the server logs.';
}

/** Refresh workspace names from Clockify; keep the id as the name if it can't be found. */
async function upsertWorkspaces(deps: SyncDeps): Promise<void> {
  const ids = deps.config.clockify.workspaceIds;
  let names = new Map<string, string>();
  try {
    names = new Map((await deps.client.listWorkspaces()).map((w) => [w.id, w.name]));
  } catch (err) {
    deps.log?.error({ err: { message: (err as Error).message } }, 'clockify: could not list workspaces');
  }
  for (const id of ids) {
    await deps.db.query(
      `INSERT INTO clockify_workspaces (id, name) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET name = COALESCE($3, clockify_workspaces.name)
         WHERE clockify_workspaces.name IS DISTINCT FROM COALESCE($3, clockify_workspaces.name)`,
      [id, names.get(id) ?? id, names.get(id) ?? null],
    );
  }
}

export async function syncWorkspace(
  deps: SyncDeps,
  workspaceId: string,
  window: { from: Date; to: Date },
  opts: SyncOptions,
): Promise<WorkspaceSyncResult> {
  const { db } = deps;
  const result: WorkspaceSyncResult = { workspaceId, status: 'skipped', fetched: 0, inserted: 0, updated: 0, removed: 0, clients: 0, staff: 0, staffAdded: 0, staffRenamed: 0, clientServicesAdded: 0, reviewsOpened: 0, reviewsResolved: 0, error: null };

  // One sync per workspace at a time, across all server instances and the CLI.
  const lockClient = await db.connect();
  try {
    const { rows: lock } = await lockClient.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [
      `clockify-sync:${workspaceId}`,
    ]);
    if (!lock[0]?.ok) return result;

    try {
      const { rows: run } = await db.query<{ id: string }>(
        `INSERT INTO clockify_sync_runs (workspace_id, trigger, triggered_by, status, window_start, window_end)
         VALUES ($1, $2, $3, 'running', $4, $5) RETURNING id`,
        [workspaceId, opts.trigger, opts.triggeredBy ?? null, window.from, window.to],
      );
      const runId = run[0]!.id;

      try {
        // Clockify snaps a report range to whole calendar days in the
        // workspace's time zone, so the exact instants we ask for aren't the
        // ones it returns. Pad every request so the window we judge removals
        // in is always fully covered; overlaps are de-duplicated by id below.
        const raw: unknown[] = [];
        for (const [s, e] of chunks(window.from, window.to)) {
          raw.push(...(await fetchRange(deps.client, workspaceId, new Date(s.getTime() - FETCH_PAD_MS), new Date(e.getTime() + FETCH_PAD_MS))));
        }

        const rows = new Map<string, Row>();
        const seenIds = new Set<string>();
        const invalidIds = new Set<string>();
        let invalidWithoutId = 0;
        for (const entry of raw) {
          const r = toRow(entry, deps.config.clockify.defaultCurrency);
          if ('row' in r) {
            rows.set(r.row.clockify_id, r.row);
            seenIds.add(r.row.clockify_id);
          } else if (r.invalidId) {
            // A malformed entry still exists in Clockify: don't mark it removed.
            invalidIds.add(r.invalidId);
            seenIds.add(r.invalidId);
          } else {
            invalidWithoutId++;
          }
        }
        const invalid = invalidIds.size + invalidWithoutId;
        // Unique entries: padded requests overlap.
        result.fetched = rows.size + invalid;

        // Clients and services come from the project list (tasks embedded), fetched before the transaction.
        const listedAt = (await db.query<{ now: Date }>('SELECT now()')).rows[0]!.now;
        const projects = await deps.client.listProjectsForSync(workspaceId);
        result.clients = projects.length;

        const client = await db.connect();
        try {
          await client.query('BEGIN');
          // Field changes: these come from Clockify, whoever asked for the sync.
          await markActor(client, { email: null, source: 'Clockify sync' });
          const all = [...rows.values()];
          for (let i = 0; i < all.length; i += UPSERT_BATCH) {
            const { rows: out } = await client.query<{ inserted: boolean }>(UPSERT_SQL, [
              workspaceId,
              JSON.stringify(all.slice(i, i + UPSERT_BATCH)),
            ]);
            for (const o of out) o.inserted ? result.inserted++ : result.updated++;
          }
          const removed = await client.query(
            `UPDATE clockify_time_entries
                SET deleted_in_source_at = now()
              WHERE workspace_id = $1
                AND start_at >= $2 AND start_at < $3
                AND deleted_in_source_at IS NULL
                AND NOT (clockify_id = ANY($4::text[]))
                -- Just booked or edited here: Clockify's report can take a moment to show it.
                AND NOT (source_hash = '' AND last_changed_at > now() - interval '${RECENT_LOCAL_MINUTES} minutes')`,
            [workspaceId, window.from, window.to, [...seenIds]],
          );
          result.removed = removed.rowCount ?? 0;
          // Location, room and status come from custom fields: re-derive them for the whole workspace,
          // so existing rows follow a change of field id.
          const { locationFieldId, roomFieldId, statusFieldId, typeFieldId, freeFieldId } = deps.config.clockify;
          await client.query(customFieldsSql(await loadStatusBilling(client)), [workspaceId, locationFieldId, roomFieldId, statusFieldId, typeFieldId, freeFieldId]);
          await dropStaleCoverage(client, workspaceId);
          await dropStaleTimeOff(client, workspaceId, await loadNameRules(client));
          await syncClients(client, workspaceId, projects, deps.config.clockify.defaultCurrency, listedAt);
          if (projects.length) await recordPrices(client, workspaceId, clinicToday(deps.config.timeZone));
          const staff = await syncStaff(client, workspaceId, all);
          result.staff = staff.seen;
          result.staffAdded = staff.added;
          result.staffRenamed = staff.renamed;
          // Services the sessions use are added to the client (never removed); then usage is recounted
          // and notifications about services opened or closed (therapists' services are kept by hand).
          const filled = await fillServicesFromReport(
            client,
            workspaceId,
            all.map((r) => ({ project_id: r.clockify_project_id, task_name: r.task_name })),
            'sync',
          );
          result.clientServicesAdded = filled.clients.added;
          const reviews = await refreshServiceState(client, workspaceId, deps.config.timeZone);
          result.reviewsOpened = reviews.opened;
          result.reviewsResolved = reviews.resolved;
          await client.query(
            `UPDATE clockify_sync_runs
                SET status = 'succeeded', finished_at = now(),
                    fetched_count = $2, inserted_count = $3, updated_count = $4, removed_count = $5,
                    error = $6
              WHERE id = $1`,
            [runId, result.fetched, result.inserted, result.updated, result.removed,
             invalid ? `${invalid} entr${invalid === 1 ? 'y was' : 'ies were'} skipped because Clockify returned them in an unexpected format.` : null],
          );
          await writeAudit(client, {
            actorUserId: opts.triggeredBy ?? null,
            action: 'clockify.sync.succeeded',
            outcome: 'success',
            entityType: 'clockify_workspace',
            entityId: workspaceId,
            metadata: { trigger: opts.trigger, fetched: result.fetched, inserted: result.inserted, updated: result.updated, removed: result.removed, invalid, clients: result.clients, staff: result.staff, staffAdded: result.staffAdded, staffRenamed: result.staffRenamed, clientServicesAdded: result.clientServicesAdded, reviewsOpened: result.reviewsOpened, reviewsResolved: result.reviewsResolved },
          });
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
        result.status = 'succeeded';
        deps.log?.info({ ...result }, 'clockify: sync succeeded');
      } catch (err) {
        result.status = 'failed';
        result.error = safeMessage(err);
        deps.log?.error({ workspaceId, err: { message: (err as Error).message } }, 'clockify: sync failed');
        await db.query(`UPDATE clockify_sync_runs SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1`, [runId, result.error]);
        await writeAudit(db, {
          actorUserId: opts.triggeredBy ?? null,
          action: 'clockify.sync.failed',
          outcome: 'failure',
          entityType: 'clockify_workspace',
          entityId: workspaceId,
          metadata: { trigger: opts.trigger, status: err instanceof ClockifyError ? err.status : null },
        });
      }
      return result;
    } finally {
      await lockClient.query('SELECT pg_advisory_unlock(hashtext($1))', [`clockify-sync:${workspaceId}`]).catch(() => {});
    }
  } finally {
    lockClient.release();
  }
}

/** Sync every configured workspace from the lookback to the lookahead (or over the given range). */
export async function runClockifySync(deps: SyncDeps, opts: SyncOptions): Promise<WorkspaceSyncResult[]> {
  const now = Date.now();
  const window = {
    from: opts.from ?? new Date(now - deps.config.clockify.lookbackDays * DAY_MS),
    to: opts.to ?? new Date(now + deps.config.clockify.lookaheadDays * DAY_MS),
  };
  await upsertWorkspaces(deps);
  const results: WorkspaceSyncResult[] = [];
  for (const id of deps.config.clockify.workspaceIds) results.push(await syncWorkspace(deps, id, window, opts));
  return results;
}

/** Hide runs stuck in 'running' after a crash: anything older than this is treated as failed. */
export const STALE_RUN_MINUTES = 30;
