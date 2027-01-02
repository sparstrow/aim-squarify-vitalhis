import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import {
  EXPORT_MAX_ROWS,
  STANDING_WARNING_LABELS,
  can,
  countFilterConditions,
  filterFieldNames,
  standingBulkDeleteSchema,
  standingBulkUpdateSchema,
  standingExportSchema,
  standingQuerySchema,
  standingSessionInputSchema,
  REPEAT_LABELS,
  weekMinutes,
  type BookingStatus,
  type StandingBulkResult,
  type StandingExportColumn,
  type StandingFilterField,
  type StandingGroupBy,
  type StandingListResponse,
  type StandingListRow,
  type StandingOptions,
  type StandingSort,
  type StandingTab,
  isWarningNote,
  type OfferedService,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { findClient, loadStanding, type AgreedClient } from '../lib/agreed-schedule.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { serviceDatesSql } from '../lib/staff-offers.ts';
import { loadListedNames, withEvery } from '../lib/filter-values.ts';
import { compileFilterTree, invalidFilter, type SqlCustomBuilder, type SqlFieldMap } from '../lib/filter-sql.ts';
import { buildWorkbook, dateCell, numberCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';
import { deleteStandingSession, updateStandingSession } from './standing-sessions.ts';

/**
 * The Standing sessions page: every client's standing weekly sessions, checked, filtered, grouped and
 * paged, their Excel export, and bulk changes. Adding and editing one uses the per-client routes.
 * PHI: `schedule.plan` on every route, every read and write audited with ids and counts only. A therapist
 * (`appointments.read_own`) may list their own, without the warnings: those are for whoever plans.
 *
 * A clinic has a few hundred standing sessions, so each request checks them all (the To check tab
 * needs that) and pages the result here.
 */

const COLUMN_FIELDS: SqlFieldMap<Exclude<StandingFilterField, 'checks'>> = {
  client: { kind: 'text', expr: 'c.name' },
  service: { kind: 'text', expr: 'sv.name' },
  staff: { kind: 'text', expr: 'st.name' },
  location: { kind: 'text', expr: 'ss.location' },
  room: { kind: 'text', expr: 'ss.room' },
  weekday: { kind: 'text', expr: 'ss.weekday::text' },
  start: { kind: 'text', expr: "to_char(ss.start_time, 'HH24:MI')" },
  duration: { kind: 'number', expr: 'ss.minutes' },
  startsOn: { kind: 'date', expr: 'ss.starts_on' },
  endsOn: { kind: 'date', expr: 'ss.ends_on' },
};

/** Checks are worked out here, not stored, so their filter is a list of the ids that have them. */
function checksFilter(all: Map<string, StandingListRow>): SqlCustomBuilder {
  return (op, values, bind, field) => {
    const rows = [...all.values()];
    const flagged = () => rows.filter((s) => s.warnings.length > 0).map((s) => s.id);
    if (op === 'is_empty') return `(NOT (ss.id = ANY(${bind(flagged())}::uuid[])))`;
    if (op === 'is_not_empty') return `(ss.id = ANY(${bind(flagged())}::uuid[]))`;
    if (op !== 'is' && op !== 'is_not') throw invalidFilter(field);
    if (values.length === 0) return null;
    const ids = rows.filter((s) => (s.warnings.length ? s.warnings.some((w) => values.includes(w.kind)) : values.includes(''))).map((s) => s.id);
    const has = `ss.id = ANY(${bind(ids)}::uuid[])`;
    return op === 'is' ? `(${has})` : `(NOT (${has}))`;
  };
}

/** The warnings of a row in the order the Warnings column sorts by: how many, then which. */
const checksKey = (s: StandingListRow) => `${String(99 - s.warnings.length).padStart(2, '0')} ${s.warnings.map((w) => STANDING_WARNING_LABELS[w.kind]).sort().join(';')}`;

const GROUP_SQL: Record<Exclude<StandingGroupBy, 'none'>, string> = {
  client: 'lower(c.name)',
  service: 'lower(sv.name)',
  staff: 'lower(st.name)',
  location: 'lower(ss.location) NULLS LAST',
  room: 'lower(ss.room) NULLS LAST',
  weekday: 'ss.weekday',
};

const DAY_ORDER = 'ss.weekday, ss.start_time, lower(c.name), ss.id';

/** The Checks sort is done by `orderByChecks`: SQL can't see warnings. */
function sortSql(sort: StandingSort | undefined): string {
  if (!sort) return DAY_ORDER;
  const dir = sort.dir === 'asc' ? 'ASC' : 'DESC';
  switch (sort.key) {
    case 'checks':
      return DAY_ORDER;
    case 'time':
      return `ss.start_time ${dir}, ${DAY_ORDER}`;
    case 'location':
      return `lower(ss.location) ${dir} NULLS LAST, ${DAY_ORDER}`;
    case 'room':
      return `lower(ss.room) ${dir} NULLS LAST, ${DAY_ORDER}`;
    case 'day':
      return `ss.weekday ${dir}, ss.start_time ${dir}, lower(c.name), ss.id`;
    case 'client':
      return `lower(c.name) ${dir}, ${DAY_ORDER}`;
    case 'service':
      return `lower(sv.name) ${dir}, ${DAY_ORDER}`;
    case 'staff':
      return `lower(st.name) ${dir}, ${DAY_ORDER}`;
    case 'duration':
      return `ss.minutes ${dir}, ${DAY_ORDER}`;
    case 'startsOn':
      return `ss.starts_on ${dir}, ${DAY_ORDER}`;
    case 'endsOn':
      return `ss.ends_on ${dir} NULLS LAST, ${DAY_ORDER}`;
  }
}

const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const startMinutes = (s: StandingListRow) => Number(s.start.slice(0, 2)) * 60 + Number(s.start.slice(3, 5));

/** No more dates to come. */
const isEnded = (s: StandingListRow) => s.checkedOn === null;
/** "No hours set" is a note, not something to check. */
const needsCheck = (s: StandingListRow) => !isEnded(s) && s.warnings.some((w) => !isWarningNote(w));
const inTab = (s: StandingListRow, tab: StandingTab) =>
  tab === 'all' || (tab === 'ended' ? isEnded(s) : tab === 'to_check' ? needsCheck(s) : !isEnded(s));

function groupKey(groupBy: Exclude<StandingGroupBy, 'none'>, s: StandingListRow): string | null {
  switch (groupBy) {
    case 'client':
      return s.clientName;
    case 'service':
      return s.serviceName;
    case 'staff':
      return s.staffName;
    case 'weekday':
      return String(s.weekday);
    default:
      return s[groupBy];
  }
}

/** Values with counts, most used first; spellings that differ only in case are one value. */
function buckets(values: readonly (string | null)[]) {
  const out = new Map<string, { value: string | null; count: number }>();
  for (const value of values) {
    const key = value?.toLowerCase() ?? '';
    const b = out.get(key);
    if (b) b.count++;
    else out.set(key, { value, count: 1 });
  }
  return [...out.values()].sort((a, b) => Number(a.value === null) - Number(b.value === null) || b.count - a.count || (a.value ?? '').localeCompare(b.value ?? ''));
}

/** Every standing session of the configured workspaces, checked, by id. */
async function loadAll(q: DbClient, config: Config): Promise<Map<string, StandingListRow>> {
  const { rows: clients } = await q.query<AgreedClient & { name: string }>(
    `SELECT c.id, c.workspace_id, c.clockify_project_id, c.name FROM clients c
      WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[])
        AND EXISTS (SELECT 1 FROM standing_sessions ss WHERE ss.client_id = c.id AND ss.deleted_at IS NULL)`,
    [config.clockify.workspaceIds],
  );
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const standing = await loadStanding(q, config, clients);
  return new Map(standing.map((s) => [s.id, { ...s, clientName: names.get(s.clientId)! }]));
}

type Query = z.output<typeof standingQuerySchema>;

/** The matches of a query (search and filter) in its order, before the tab. */
async function match(q: DbClient, config: Config, query: Query, all: Map<string, StandingListRow>): Promise<StandingListRow[]> {
  const search = query.search ? likePattern(query.search) : null;
  const compiled = compileFilterTree(query.filter, { ...COLUMN_FIELDS, checks: { kind: 'custom', build: checksFilter(all) } }, 5);
  const order = [query.groupBy === 'none' ? null : GROUP_SQL[query.groupBy], sortSql(query.sort)].filter(Boolean).join(', ');
  const { rows } = await q.query<{ id: string }>(
    `SELECT ss.id FROM standing_sessions ss
       JOIN clients c ON c.id = ss.client_id
       JOIN services sv ON sv.id = ss.service_id
       JOIN staff st ON st.id = ss.staff_id
      WHERE ss.deleted_at IS NULL AND c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[])
        AND ($2::text IS NULL OR c.name ILIKE $2 OR sv.name ILIKE $2 OR st.name ILIKE $2)
        AND ($3::uuid IS NULL OR ss.staff_id = $3) AND ($4::uuid IS NULL OR ss.client_id = $4)
        ${compiled.sql ? `AND ${compiled.sql}` : ''}
      ORDER BY ${order}`,
    [config.clockify.workspaceIds, search, query.staffId ?? null, query.clientId ?? null, ...compiled.params],
  );
  // A row added since `all` was loaded has no checks yet; it shows on the next load.
  const found = rows.flatMap((r) => all.get(r.id) ?? []);
  const wanted = query.onlyWarnings ? found.filter(needsCheck) : found;
  return query.sort?.key === 'checks' ? orderByChecks(wanted, query) : wanted;
}

/** Most warnings first when ascending; rows with none go last either way. Grouping still comes first. */
function orderByChecks(rows: StandingListRow[], query: Query): StandingListRow[] {
  const flip = query.sort!.dir === 'asc' ? 1 : -1;
  const groupBy = query.groupBy;
  const rank = new Map<string | null, number>();
  if (groupBy !== 'none') for (const s of rows) {
    const key = groupKey(groupBy, s)?.toLowerCase() ?? null;
    if (!rank.has(key)) rank.set(key, rank.size);
  }
  const groupRank = (s: StandingListRow) => (groupBy === 'none' ? 0 : rank.get(groupKey(groupBy, s)?.toLowerCase() ?? null)!);
  // The SQL order is the tie-break: sort() is stable.
  return [...rows].sort(
    (a, b) =>
      groupRank(a) - groupRank(b) ||
      Number(a.warnings.length === 0) - Number(b.warnings.length === 0) ||
      flip * checksKey(a).localeCompare(checksKey(b)),
  );
}

/** For the audit: what was asked for, never the search text or filter values (they may be names). */
const queryMetadata = (q: Query) => ({
  tab: q.tab,
  groupBy: q.groupBy,
  hasSearch: !!q.search,
  ...(q.staffId ? { staffId: q.staffId } : {}),
  ...(q.clientId ? { clientId: q.clientId } : {}),
  filterFields: filterFieldNames(q.filter),
  conditionCount: countFilterConditions(q.filter),
  ...(q.onlyWarnings ? { onlyWarnings: true } : {}),
});

function exportColumns(keys: readonly StandingExportColumn[]): XlsxColumn<StandingListRow>[] {
  const day = (iso: string | null) => (iso ? new Date(`${iso}T12:00:00Z`) : null);
  const columns: Record<StandingExportColumn, XlsxColumn<StandingListRow>> = {
    client: { header: 'Client', width: 28, cell: (r) => textCell(r.clientName) },
    day: { header: 'Day', width: 12, cell: (r) => textCell(WEEKDAY_NAMES[r.weekday - 1]) },
    repeats: { header: 'Repeats', width: 14, cell: (r) => textCell(REPEAT_LABELS[r.everyWeeks]) },
    start: { header: 'Start', width: 10, cell: (r) => textCell(r.start) },
    end: { header: 'End', width: 10, cell: (r) => textCell(clock(startMinutes(r) + r.minutes)) },
    duration: { header: 'Duration', width: 12, cell: (r) => numberCell(r.minutes / 1440, '[h]:mm') },
    service: { header: 'Service', width: 24, cell: (r) => textCell(r.serviceName) },
    staff: { header: 'Therapist', width: 22, cell: (r) => textCell(r.staffName) },
    location: { header: 'Location', width: 18, cell: (r) => textCell(r.location) },
    room: { header: 'Room', width: 14, cell: (r) => textCell(r.room) },
    startsOn: { header: 'From', width: 14, cell: (r) => dateCell(day(r.startsOn), 'UTC') },
    endsOn: { header: 'Until', width: 14, cell: (r) => dateCell(day(r.endsOn), 'UTC') },
    checks: { header: 'Warnings', width: 48, cell: (r) => textCell(r.warnings.map((w) => STANDING_WARNING_LABELS[w.kind]).join('; ')) },
  };
  return keys.map((k) => columns[k]);
}

export async function standingSessionListRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const plan = requirePermission(db, 'schedule.plan');
  const audit = (
    req: FastifyRequest,
    action: 'standing_sessions.viewed' | 'standing_sessions.options_viewed' | 'standing_sessions.exported',
    metadata: Record<string, unknown>,
  ) => writeAudit(db, { ...auditContext(req), action, outcome: 'success', entityType: 'standing_sessions', metadata });

  app.post('/api/standing-sessions/query', { preHandler: requirePermission(db, ['schedule.plan', 'appointments.read_own']) }, async (req) => {
    const q = standingQuerySchema.parse(req.body);
    let all = await loadAll(db, config);
    let own: StandingListResponse['own'];
    if (!can(req.auth!.user.permissions, 'schedule.plan')) {
      const { rows: mine } = await db.query<{ id: string }>(`SELECT id FROM staff WHERE user_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [req.auth!.user.id, config.clockify.workspaceIds]);
      const ids = new Set(mine.map((s) => s.id));
      all = new Map([...all].filter(([, s]) => ids.has(s.staffId)).map(([id, s]) => [id, { ...s, warnings: [] }]));
      own = { linkedStaff: ids.size };
    }
    const { rows: disciplines } = await db.query<{ id: string; name: string }>(`SELECT id, name FROM disciplines WHERE deleted_at IS NULL ORDER BY lower(name)`);
    const matches = await match(db, config, q, all);
    const rows = matches.filter((s) => inTab(s, q.tab));
    const everyone = [...all.values()];
    const inOpenTab = everyone.filter((s) => inTab(s, q.tab));
    // Counts are for the open tab; the values are everyone's, with 0 when the tab has none.
    const listed = await loadListedNames(db, config.clockify.workspaceIds, req.auth!.user.permissions, !!own);
    const every = (value: (s: StandingListRow) => string | null, names: string[] = []) => withEvery(buckets(inOpenTab.map(value)), [...everyone.map(value), ...names]);

    let groups: StandingListResponse['groups'];
    if (q.groupBy !== 'none') {
      const byKey = new Map<string, { key: string | null; count: number; minutes: number }>();
      for (const s of rows) {
        const key = groupKey(q.groupBy, s);
        const id = key === null ? '' : `v:${key.toLowerCase()}`;
        const g = byKey.get(id) ?? { key, count: 0, minutes: 0 };
        g.count++;
        g.minutes += weekMinutes([s]);
        byKey.set(id, g);
      }
      groups = [...byKey.values()];
    }

    const page = rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
    await audit(req, 'standing_sessions.viewed', { count: page.length, page: q.page, ...queryMetadata(q), ...(own ? { own: true } : {}) });
    const count = (tab: StandingTab) => matches.filter((s) => inTab(s, tab)).length;
    const body: StandingListResponse = {
      rows: page,
      page: q.page,
      pageSize: q.pageSize,
      summary: { count: rows.length, minutes: weekMinutes(rows), withWarnings: rows.filter(needsCheck).length },
      tabCounts: { current: count('current'), to_check: count('to_check'), ended: count('ended'), all: matches.length },
      ...(groups ? { groups } : {}),
      disciplines,
      ...(own ? { own } : {}),
      facets: {
        client: every((s) => s.clientName, listed.client),
        service: every((s) => s.serviceName, listed.service),
        staff: every((s) => s.staffName, listed.staff),
        location: every((s) => s.location, listed.location),
        room: every((s) => s.room, listed.room),
        weekday: buckets(inOpenTab.map((s) => String(s.weekday))),
        start: every((s) => s.start.slice(0, 5)).sort((a, b) => a.value!.localeCompare(b.value!)),
        // One count per kind a session has; with none it counts under the empty value.
        checks: withEvery(
          buckets(inOpenTab.flatMap((s) => (s.warnings.length ? [...new Set(s.warnings.map((w) => w.kind))] : [null]))),
          own ? [] : [...Object.keys(STANDING_WARNING_LABELS), null],
        ),
      },
    };
    return body;
  });

  // Who a standing session can be for and with: clients with a service to book, and active therapists.
  app.get('/api/standing-sessions/options', { preHandler: plan }, async (req) => {
    const clients = await db.query<{ id: string; name: string }>(
      `SELECT c.id, c.name FROM clients c
        WHERE c.deleted_at IS NULL AND c.workspace_id = ANY($1::text[])
          AND EXISTS (SELECT 1 FROM client_services cs JOIN services s ON s.id = cs.service_id AND s.kind = 'client'
                       WHERE cs.client_id = c.id AND cs.deleted_at IS NULL)
        ORDER BY lower(c.name)`,
      [config.clockify.workspaceIds],
    );
    const staff = await db.query<{ id: string; name: string; bookingStatus: BookingStatus; serviceIds: string[]; serviceDates: OfferedService[] }>(
      `SELECT st.id, st.name, st.booking_status AS "bookingStatus",
              coalesce((SELECT array_agg(ss.service_id ORDER BY ss.service_id) FROM staff_services ss JOIN services sv ON sv.id = ss.service_id AND sv.kind = 'client'
                         WHERE ss.staff_id = st.id AND ss.deleted_at IS NULL), '{}') AS "serviceIds",
              ${serviceDatesSql('st.id')} AS "serviceDates"
         FROM staff st
        WHERE st.deleted_at IS NULL AND st.active AND st.workspace_id = ANY($1::text[]) ORDER BY lower(st.name)`,
      [config.clockify.workspaceIds],
    );
    await audit(req, 'standing_sessions.options_viewed', { clients: clients.rows.length, staff: staff.rows.length });
    const body: StandingOptions = { clients: clients.rows, staff: staff.rows };
    return body;
  });

  app.post('/api/standing-sessions/export', { preHandler: [plan, requirePermission(db, 'data.export')] }, async (req, reply) => {
    const body = standingExportSchema.parse(req.body);
    const all = await loadAll(db, config);
    let rows: StandingListRow[];
    if (body.scope === 'all') {
      rows = (await match(db, config, body.query, all)).filter((s) => inTab(s, body.query.tab));
      if (rows.length > EXPORT_MAX_ROWS) {
        throw new HttpError(400, 'export_too_large', `More than ${EXPORT_MAX_ROWS.toLocaleString()} recurring sessions match. Narrow your filters and try again.`);
      }
    } else {
      rows = [...new Set(body.ids)].flatMap((id) => all.get(id) ?? []);
    }
    const buffer = await buildWorkbook('Recurring sessions', exportColumns(body.columns), rows);
    // Audit before sending (fail closed).
    await audit(req, 'standing_sessions.exported', {
      count: rows.length,
      scope: body.scope,
      columns: body.columns,
      ...(body.scope === 'all' ? queryMetadata(body.query) : {}),
    });
    return sendXlsx(reply, `standing-sessions-${clinicToday(config.timeZone)}.xlsx`, buffer);
  });

  /** Each one on its own, in its own transaction with its audit event, so one refusal doesn't stop the rest. */
  async function bulk(ids: readonly string[], change: (tx: DbClient, client: AgreedClient, standingId: string) => Promise<boolean>): Promise<StandingBulkResult> {
    const results: StandingBulkResult['results'] = [];
    for (const id of new Set(ids)) {
      try {
        const done = await withTransaction(db, async (tx) => {
          const { rows } = await tx.query<{ client_id: string }>(`SELECT client_id FROM standing_sessions WHERE id = $1 AND deleted_at IS NULL`, [id]);
          if (!rows[0]) throw new HttpError(404, 'not_found', 'This recurring session no longer exists.');
          return change(tx, await findClient(tx, config, rows[0].client_id, true), id);
        });
        results.push({ id, status: done ? 'done' : 'unchanged' });
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        results.push({ id, status: 'failed', message: err.message });
      }
    }
    const count = (s: string) => results.filter((r) => r.status === s).length;
    return { done: count('done'), unchanged: count('unchanged'), failed: count('failed'), results };
  }

  app.post('/api/standing-sessions/bulk-update', { preHandler: plan }, async (req) => {
    const { ids, changes } = standingBulkUpdateSchema.parse(req.body);
    return bulk(ids, (tx, client, standingId) =>
      updateStandingSession(
        tx,
        req,
        client,
        standingId,
        (before) => {
          const next = standingSessionInputSchema.safeParse({
            ...before,
            ...(changes.staffId ? { staffId: changes.staffId } : {}),
            ...(changes.place ?? {}),
            ...(changes.endsOn !== undefined ? { endsOn: changes.endsOn } : {}),
          });
          // The schema's messages ("The end date is before the start date") hold no values.
          if (!next.success) throw new HttpError(400, 'validation_failed', `${next.error.issues[0]!.message}.`);
          return next.data;
        },
        { bulk: true },
      ),
    );
  });

  app.post('/api/standing-sessions/bulk-delete', { preHandler: plan }, async (req) => {
    const { ids } = standingBulkDeleteSchema.parse(req.body);
    return bulk(ids, async (tx, client, standingId) => {
      await deleteStandingSession(tx, req, client.id, standingId, { bulk: true });
      return true;
    });
  });
}
