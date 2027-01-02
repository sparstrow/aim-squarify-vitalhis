import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import {
  APPOINTMENT_READ_PERMISSIONS,
  EXPORT_MAX_ROWS,
  appointmentsExportSchema,
  appointmentsFacetsQuerySchema,
  appointmentsQuerySchema,
  can,
  countFilterConditions,
  filterFieldNames,
  type AppointmentExportColumn,
  type AppointmentFilterField,
  type AppointmentFilterOptions,
  type AppointmentGroupBy,
  type AppointmentGroupSummary,
  type AppointmentSort,
  type AppointmentsFacetsResponse,
  type AppointmentsResponse,
  type FacetBucket,
  type FilterOption,
  type NameRules,
  type SyncStatus,
  SESSION_TYPE_LABELS,
  SESSION_WARNING_LABELS,
  isWarningNote,
  type DraftWarning,
  type SessionType,
  type SessionTypeInfo,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsSql, ownSessionsUserId, seesBillable, seesMoney, seesWarnings } from '../auth/scope.ts';
import { loadNameRules } from '../lib/clinic-settings.ts';
import { rowStatus, shownStatusSql } from '../lib/session-status.ts';
import { coveredNameSql, loadSessionTypes, sessionTypeSql } from '../lib/session-type.ts';
import { loadTimeOffInfo } from '../lib/time-off-sessions.ts';
import { missingAssistantIds } from '../lib/assistant.ts';
import { seriesKinds } from '../lib/booked-series.ts';
import { sessionWarnings } from '../lib/session-warnings.ts';
import { sessionPeople } from '../lib/session-people.ts';
import { clinicDaysApart, clinicTimeLabel, clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { compileFilterTree, invalidFilter, type SqlCustomBuilder, type SqlFieldMap } from '../lib/filter-sql.ts';
import { buildWorkbook, dateCell, moneyCell, numberCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';
import { clockifyConfigured, type Jobs } from '../jobs/index.ts';
import { STALE_RUN_MINUTES } from '../clockify/sync.ts';

interface Row {
  id: string;
  workspace_id: string;
  start_at: Date;
  end_at: Date | null;
  duration_seconds: number | null;
  project_name: string | null;
  task_name: string | null;
  user_name: string | null;
  billable: boolean;
  amount_cents: string | null;
  currency: string | null;
  location: string | null;
  room: string | null;
  session_status: string | null;
  free_cancellation: boolean;
}

const typeLabel = (t: SessionType | undefined) => (t ? SESSION_TYPE_LABELS[t] : null);

/** For the audit: which kind of filter, never the value. */
const filterKind = (v: string | null | undefined) => (v === undefined ? 'all' : v === null ? 'not_set' : 'one');

const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** What the scheduling checks found, by session id. A session that isn't checked has no entry. */
type Warned = ReadonlyMap<string, DraftWarning[]>;

/** The kinds of problem of a session, without the notes (no hours set, a dyad). */
const problemKinds = (warnings: readonly DraftWarning[] | undefined) => [...new Set((warnings ?? []).filter((w) => !isWarningNote(w)).map((w) => w.kind))];

/** The sessions with something to check, and how many problems each has. */
const problemCounts = (warned: Warned) => [...warned].flatMap(([id, list]) => { const n = problemKinds(list).length; return n ? [{ id, n }] : []; });

/** Warnings are worked out, not stored, so their filter is a list of the ids that have them. */
const warningsFilter = (warned: Warned): SqlCustomBuilder => (op, values, bind, field) => {
  const having = (test: (kinds: string[]) => boolean) => bind([...warned].flatMap(([id, list]) => (test(problemKinds(list)) ? [id] : [])));
  const any = () => `e.id = ANY(${having((k) => k.length > 0)}::uuid[])`;
  if (op === 'is_empty') return `(NOT (${any()}))`;
  if (op === 'is_not_empty') return `(${any()})`;
  if (op !== 'is' && op !== 'is_not') throw invalidFilter(field);
  if (values.length === 0) return null;
  const has = [`e.id = ANY(${having((k) => k.some((kind) => values.includes(kind)))}::uuid[])`, ...(values.includes('') ? [`NOT (${any()})`] : [])].join(' OR ');
  return op === 'is' ? `(${has})` : `(NOT (${has}))`;
};

/** A column's clinic clock time, "HH:MM". */
const clockSql = (column: 'start_at' | 'end_at', timeZoneParam: string) => `to_char(${column} AT TIME ZONE ${timeZoneParam}, 'HH24:MI')`;

function appointmentFieldMap(timeZone: string, billable: boolean, statusExpr: string, rules: NameRules, warned: Warned): SqlFieldMap<AppointmentFilterField> {
  return {
    // Only reached with schedule.plan: loadWarned refuses it otherwise.
    warnings: { kind: 'custom', build: warningsFilter(warned) },
    startTime: { kind: 'text', expr: (bind) => clockSql('start_at', bind(timeZone)) },
    endTime: { kind: 'text', expr: (bind) => clockSql('end_at', bind(timeZone)) },
    // Only reached with billing access: buildAppointmentsQuery refuses it otherwise.
    amount: { kind: 'number', expr: '(CASE WHEN billable THEN amount_cents / 100.0 END)' },
    client: { kind: 'text', expr: 'project_name' },
    service: { kind: 'text', expr: 'task_name' },
    staff: { kind: 'text', expr: 'user_name' },
    location: { kind: 'text', expr: 'location' },
    room: { kind: 'text', expr: 'room' },
    status: { kind: 'text', expr: statusExpr },
    type: { kind: 'text', expr: sessionTypeSql('e', rules) },
    coveringFor: { kind: 'text', expr: coveredNameSql('e', rules) },
    // Needs billing.status, checked the same way.
    billable: { kind: 'boolean', expr: 'billable' },
    duration: { kind: 'number', expr: '(duration_seconds / 60.0)' },
    date: { kind: 'date', expr: (bind) => `(start_at AT TIME ZONE ${bind(timeZone)})::date` },
  };
}

function groupSql(groupBy: Exclude<AppointmentGroupBy, 'none'>, tzParamIdx: number, statusExpr: string, typeExpr: string): { keyExpr: string; orderExpr: string } {
  switch (groupBy) {
    case 'client':
      return { keyExpr: "NULLIF(project_name, '')", orderExpr: "lower(NULLIF(project_name, '')) ASC NULLS LAST, NULLIF(project_name, '') ASC NULLS LAST" };
    case 'service':
      return { keyExpr: "NULLIF(task_name, '')", orderExpr: "lower(NULLIF(task_name, '')) ASC NULLS LAST, NULLIF(task_name, '') ASC NULLS LAST" };
    case 'staff':
      return { keyExpr: "NULLIF(user_name, '')", orderExpr: "lower(NULLIF(user_name, '')) ASC NULLS LAST, NULLIF(user_name, '') ASC NULLS LAST" };
    case 'location':
      return { keyExpr: "NULLIF(location, '')", orderExpr: "lower(NULLIF(location, '')) ASC NULLS LAST, NULLIF(location, '') ASC NULLS LAST" };
    case 'room':
      return { keyExpr: "NULLIF(room, '')", orderExpr: "lower(NULLIF(room, '')) ASC NULLS LAST, NULLIF(room, '') ASC NULLS LAST" };
    case 'status':
      return { keyExpr: `NULLIF(${statusExpr}, '')`, orderExpr: `lower(NULLIF(${statusExpr}, '')) ASC NULLS LAST, NULLIF(${statusExpr}, '') ASC NULLS LAST` };
    case 'type':
      return { keyExpr: typeExpr, orderExpr: `${typeExpr} ASC NULLS LAST` };
    case 'date': {
      const expr = `to_char((start_at AT TIME ZONE $${tzParamIdx})::date, 'YYYY-MM-DD')`;
      return { keyExpr: expr, orderExpr: `${expr} DESC NULLS LAST` };
    }
    case 'billable': {
      const expr = "CASE WHEN billable THEN 'true' ELSE 'false' END";
      return { keyExpr: expr, orderExpr: `${expr} DESC` };
    }
  }
}

/** `tz` is the placeholder of the clinic time zone, for the two clock-time sorts. */
function sortSql(sort: AppointmentSort | undefined, tz: string, statusExpr: string, typeExpr: string): string {
  if (!sort) return 'start_at DESC, id DESC';
  const dir = sort.dir === 'asc' ? 'ASC' : 'DESC';
  switch (sort.key) {
    case 'start':
      return `start_at ${dir}, id ${dir}`;
    case 'client':
      return `lower(NULLIF(project_name, '')) ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'service':
      return `lower(NULLIF(task_name, '')) ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'staff':
      return `lower(NULLIF(user_name, '')) ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'startTime':
      return `${clockSql('start_at', tz)} ${dir}, start_at DESC, id DESC`;
    case 'endTime':
      return `${clockSql('end_at', tz)} ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'location':
      return `lower(NULLIF(location, '')) ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'room':
      return `lower(NULLIF(room, '')) ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'status':
      return `lower(NULLIF(${statusExpr}, '')) ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'type':
      return `${typeExpr} ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'billable':
      // Ascending reads alphabetically: Billable, then Non-billable.
      return `(NOT billable) ${dir}, start_at DESC, id DESC`;
    case 'duration':
      return `duration_seconds ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'warnings':
      // Ascending puts the ones with the most warnings first; none go last either way.
      return `w.problems ${sort.dir === 'asc' ? 'DESC' : 'ASC'} NULLS LAST, start_at DESC, id DESC`;
    case 'amount':
      return `(CASE WHEN billable THEN amount_cents ELSE NULL END) ${dir} NULLS LAST, start_at DESC, id DESC`;
  }
}

const APPOINTMENT_SELECT_COLUMNS = `id, workspace_id, start_at, end_at, duration_seconds, project_name, task_name, user_name,
              billable, amount_cents, currency, location, room, session_status, free_cancellation`;

const billingOnly = () => new HttpError(403, 'billing_only', 'Session amounts need billing access.');
const billableOnly = () => new HttpError(403, 'billing_only', 'Your access doesn’t include whether sessions are billable.');

const warningsOnly = () => new HttpError(403, 'plan_only', 'Your access doesn’t include session warnings.');

/**
 * Runs the scheduling checks on every session in the query's dates, when the query needs them: to show,
 * count, filter or sort by. All of them, not one page, as the count and the filter are over the whole
 * list. Null when they weren't asked for.
 */
async function loadWarned(db: Db, config: Config, q: z.output<typeof appointmentsQuerySchema>, allowed: boolean): Promise<Warned | null> {
  const filtered = filterFieldNames(q.filter).includes('warnings');
  if (!allowed) {
    if (q.warnings || filtered) throw warningsOnly();
    return null;
  }
  if (!q.warnings && !filtered && q.sort?.key !== 'warnings') return null;
  return sessionWarnings(db, config.clockify.workspaceIds, config.timeZone, { startingFrom: q.from, startingBefore: q.to });
}

/** Shared WHERE / ORDER BY builder for both /api/appointments/query and /api/appointments/export ('all'). Expects alias `e`. */
function buildAppointmentsQuery(
  q: z.output<typeof appointmentsQuerySchema>,
  config: Config,
  ownUserId: string | null,
  money: boolean,
  billable: boolean,
  rules: NameRules,
  warned: Warned | null,
) {
  const problems = warned ? problemCounts(warned) : [];
  const search = q.search ? likePattern(q.search) : null;
  // location / room: undefined = all, null = not set, a name = that one.
  const baseParams: unknown[] = [q.from, q.to, q.location ?? null, search, config.clockify.workspaceIds, q.location === null, q.room ?? null, q.room === null, ownUserId, q.warnings === 'only' ? problems.map((p) => p.id) : null];
  // Filtering by amount would reveal amounts, so it needs billing access like the column does.
  if (!money && filterFieldNames(q.filter).includes('amount')) throw billingOnly();
  // The same for whether a session is billable.
  if (!billable && (q.tab !== 'all' || q.groupBy === 'billable' || filterFieldNames(q.filter).includes('billable'))) throw billableOnly();
  const statusExpr = shownStatusSql('e', rules, billable);
  const typeExpr = sessionTypeSql('e', rules);
  const compiled = compileFilterTree(q.filter, appointmentFieldMap(config.timeZone, billable, statusExpr, rules, warned ?? new Map()), baseParams.length + 1);
  const filterParams = [...baseParams, ...compiled.params];

  // Only workspaces that are still configured: dropping one from the config hides its data.
  const baseWhere = `e.deleted_in_source_at IS NULL
        AND e.workspace_id = ANY($5::text[])
        AND e.start_at >= $1 AND e.start_at < $2
        AND ($3::text IS NULL OR lower(e.location) = lower($3))
        AND (NOT $6::boolean OR e.location IS NULL)
        AND ($7::text IS NULL OR lower(e.room) = lower($7))
        AND (NOT $8::boolean OR e.room IS NULL)
        AND ${ownSessionsSql(9, 'e')}
        AND ($10::uuid[] IS NULL OR e.id = ANY($10::uuid[]))
        AND ($4::text IS NULL OR e.project_name ILIKE $4 OR e.task_name ILIKE $4 OR e.user_name ILIKE $4)${compiled.sql ? `\n        AND ${compiled.sql}` : ''}`;

  const tabClause = q.tab === 'billable' ? '\n        AND e.billable' : q.tab === 'non_billable' ? '\n        AND NOT e.billable' : '';
  const tabWhere = `${baseWhere}${tabClause}`;

  const needsTz = q.groupBy === 'date';
  const tzParamIdx = filterParams.length + 1;
  const groupParams = needsTz ? [...filterParams, config.timeZone] : filterParams;
  const groupDef = q.groupBy !== 'none' ? groupSql(q.groupBy, tzParamIdx, statusExpr, typeExpr) : null;
  // Sorting by amount would reveal amounts: without billing.read it falls back to the default order.
  // The same without what the checks found.
  const sort = (q.sort?.key === 'amount' && !money) || (q.sort?.key === 'billable' && !billable) || (q.sort?.key === 'warnings' && !warned) ? undefined : q.sort;
  const clockSort = sort?.key === 'startTime' || sort?.key === 'endTime';
  // The group queries don't sort, so they mustn't get a time zone only the sort uses.
  const orderParams = clockSort && !needsTz ? [...groupParams, config.timeZone] : [...groupParams];
  // How many problems each session has, joined only to sort by it.
  let sortJoin = '';
  if (sort?.key === 'warnings') {
    orderParams.push(problems.map((p) => p.id), problems.map((p) => p.n));
    sortJoin = `LEFT JOIN unnest($${orderParams.length - 1}::uuid[], $${orderParams.length}::int[]) AS w(session_id, problems) ON w.session_id = e.id`;
  }
  const sorted = sortSql(sort, `$${tzParamIdx}`, statusExpr, typeExpr);
  const orderBy = groupDef ? `${groupDef.orderExpr}, ${sorted}` : sorted;

  return { filterParams, baseWhere, tabWhere, groupParams, orderParams, sortJoin, groupDef, orderBy, problemIds: problems.map((p) => p.id), filterFields: filterFieldNames(q.filter) };
}

function appointmentExportColumns(keys: readonly AppointmentExportColumn[], timeZone: string, billable: boolean, rules: NameRules, types: Map<string, SessionTypeInfo>, warned: Warned): XlsxColumn<Row>[] {
  const cols: XlsxColumn<Row>[] = [];
  for (const key of keys) {
    switch (key) {
      case 'client':
        cols.push({ header: 'Client', width: 28, cell: (r) => textCell(r.project_name) });
        break;
      case 'date':
        cols.push({ header: 'Date', width: 14, cell: (r) => dateCell(r.start_at, timeZone) });
        break;
      case 'start':
        cols.push({ header: 'Start', width: 12, cell: (r) => textCell(clinicTimeLabel(timeZone, r.start_at)) });
        break;
      case 'end':
        cols.push({
          header: 'End',
          width: 14,
          cell: (r) => {
            if (!r.end_at) return textCell('Running');
            const days = clinicDaysApart(timeZone, r.start_at, r.end_at);
            return textCell(`${clinicTimeLabel(timeZone, r.end_at)}${days > 0 ? ` +${days}d` : ''}`);
          },
        });
        break;
      case 'service':
        cols.push({ header: 'Service', width: 24, cell: (r) => textCell(r.task_name) });
        break;
      case 'staff':
        cols.push({ header: 'Staff', width: 22, cell: (r) => textCell(r.user_name) });
        break;
      case 'location':
        cols.push({ header: 'Location', width: 18, cell: (r) => textCell(r.location) });
        break;
      case 'room':
        cols.push({ header: 'Room', width: 14, cell: (r) => textCell(r.room) });
        break;
      case 'status':
        cols.push({ header: 'Status', width: 28, cell: (r) => textCell(rowStatus(r, rules, billable)?.label ?? null) });
        break;
      case 'type':
        cols.push({ header: 'Session type', width: 14, cell: (r) => textCell(typeLabel(types.get(r.id)?.type)) });
        break;
      case 'coveringFor':
        cols.push({ header: 'Covering for', width: 22, cell: (r) => textCell(types.get(r.id)?.coveringFor?.name ?? null) });
        break;
      case 'billable':
        cols.push({ header: 'Billable', width: 14, cell: (r) => textCell(r.billable ? 'Billable' : 'Non-billable') });
        break;
      case 'duration':
        cols.push({
          header: 'Duration',
          width: 12,
          cell: (r) => (r.duration_seconds === null ? null : numberCell(r.duration_seconds / 86_400, '[h]:mm')),
        });
        break;
      case 'amount':
        cols.push({
          header: 'Amount',
          width: 14,
          cell: (r) => (r.billable && r.amount_cents !== null ? moneyCell(Number(r.amount_cents), r.currency) : null),
        });
        break;
      case 'warnings':
        cols.push({ header: 'Warnings', width: 48, cell: (r) => textCell(problemKinds(warned.get(r.id)).map((k) => SESSION_WARNING_LABELS[k]).join('; ') || null) });
        break;
    }
  }
  return cols;
}

export async function appointmentRoutes(
  app: FastifyInstance,
  { config, db, jobs }: { config: Config; db: Db; jobs: Pick<Jobs, 'requestClockifySync'> | null },
) {
  const linkedStaffCount = async (userId: string) => {
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM staff WHERE user_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
      [userId, config.clockify.workspaceIds],
    );
    return rows[0]!.n;
  };

  app.post('/api/appointments/query', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const q = appointmentsQuerySchema.parse(req.body);
    // Staff accounts see only their linked staff's sessions, and no amounts.
    const ownUserId = ownSessionsUserId(req);
    const own = ownUserId !== null;
    // Amounts need billing.read (Staff-role accounts never have it).
    const money = seesMoney(req);
    const billable = seesBillable(req);
    const rules = await loadNameRules(db);
    const warned = await loadWarned(db, config, q, seesWarnings(req));
    const built = buildAppointmentsQuery(q, config, ownUserId, money, billable, rules, warned);

    const rowParams = [...built.orderParams, q.pageSize, (q.page - 1) * q.pageSize];
    const limitIdx = rowParams.length - 1;
    const offsetIdx = rowParams.length;

    const { rows } = await db.query<Row>(
      `SELECT ${APPOINTMENT_SELECT_COLUMNS}
         FROM clockify_time_entries e ${built.sortJoin}
        WHERE ${built.tabWhere}
        ORDER BY ${built.orderBy}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      rowParams,
    );

    const { rows: totals } = await db.query<{ count: number; total_seconds: string; billable_seconds: string; billable_cents: string; currency: string | null }>(
      `SELECT count(*)::int AS count,
              coalesce(sum(duration_seconds), 0)::bigint AS total_seconds,
              coalesce(sum(duration_seconds) FILTER (WHERE billable), 0)::bigint AS billable_seconds,
              coalesce(sum(amount_cents) FILTER (WHERE billable), 0)::bigint AS billable_cents,
              CASE WHEN count(DISTINCT currency) = 1 THEN min(currency) END AS currency
         FROM clockify_time_entries e WHERE ${built.tabWhere}`,
      built.filterParams,
    );
    const t = totals[0]!;
    let withWarnings: number | undefined;
    if (q.warnings && warned) {
      const { rows: n } = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM clockify_time_entries e WHERE ${built.tabWhere} AND e.id = ANY($${built.filterParams.length + 1}::uuid[])`,
        [...built.filterParams, built.problemIds],
      );
      withWarnings = n[0]!.n;
    }

    const { rows: tabRows } = await db.query<{ all: number; billable: number; non_billable: number }>(
      `SELECT count(*)::int AS all,
              count(*) FILTER (WHERE billable)::int AS billable,
              count(*) FILTER (WHERE NOT billable)::int AS non_billable
         FROM clockify_time_entries e WHERE ${built.baseWhere}`,
      built.filterParams,
    );
    const tabCounts = billable ? tabRows[0]! : { all: tabRows[0]!.all, billable: 0, non_billable: 0 };

    let groups: AppointmentGroupSummary[] | undefined;
    if (built.groupDef) {
      const { rows: groupRows } = await db.query<{ key: string | null; count: number; total_seconds: string }>(
        `SELECT ${built.groupDef.keyExpr} AS key,
                count(*)::int AS count,
                coalesce(sum(duration_seconds), 0)::bigint AS total_seconds
           FROM clockify_time_entries e
          WHERE ${built.tabWhere}
          GROUP BY ${built.groupDef.keyExpr}
          ORDER BY ${built.groupDef.orderExpr}
          LIMIT 500`,
        built.groupParams,
      );
      groups = groupRows.map((g) => ({ key: g.key, count: g.count, totalSeconds: Number(g.total_seconds) }));
    }

    const [people, missingAssistant, inSeries, types, offInfo] = await Promise.all([
      sessionPeople(
        db,
        req,
        rows.map((r) => r.id),
      ),
      missingAssistantIds(
        db,
        config.timeZone,
        rows.map((r) => r.id),
      ),
      seriesKinds(
        db,
        rows.map((r) => r.id),
      ),
      loadSessionTypes(
        db,
        rows.map((r) => r.id),
        rules,
        config.timeZone,
      ),
      loadTimeOffInfo(
        db,
        rows.map((r) => r.id),
        rules,
      ),
    ]);

    // PHI was read: record who, when, how much. Never search text or filter values (they may be client names).
    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      metadata: {
        count: rows.length,
        page: q.page,
        from: q.from,
        to: q.to,
        location: filterKind(q.location),
        room: filterKind(q.room),
        hasSearch: !!q.search,
        tab: q.tab,
        groupBy: q.groupBy,
        scope: own ? 'own' : 'all',
        filterFields: built.filterFields,
        conditionCount: countFilterConditions(q.filter),
        ...(q.warnings ? { warnings: q.warnings, withWarnings } : {}),
      },
    });

    const body: AppointmentsResponse = {
      appointments: rows.map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        startAt: r.start_at.toISOString(),
        endAt: r.end_at?.toISOString() ?? null,
        durationSeconds: r.duration_seconds,
        clientName: r.project_name,
        serviceName: r.task_name,
        staffName: r.user_name,
        billable: billable ? r.billable : null,
        amountCents: !money || r.amount_cents === null ? null : Number(r.amount_cents),
        currency: r.currency,
        location: r.location,
        room: r.room,
        status: rowStatus(r, rules, billable),
        ...(q.warnings && warned?.has(r.id) ? { warnings: warned.get(r.id) } : {}),
        ...(missingAssistant.has(r.id) ? { assistantMissing: true } : {}),
        ...(inSeries.has(r.id) ? { recurring: inSeries.get(r.id) } : {}),
        ...people.get(r.id),
        ...types.get(r.id),
        ...offInfo.get(r.id),
      })),
      page: q.page,
      pageSize: q.pageSize,
      summary: {
        count: t.count,
        totalSeconds: Number(t.total_seconds),
        billableSeconds: billable ? Number(t.billable_seconds) : null,
        billableAmountCents: money ? Number(t.billable_cents) : 0,
        currency: t.currency,
        ...(withWarnings === undefined ? {} : { withWarnings }),
      },
      tabCounts,
      ...(groups ? { groups } : {}),
      ...(own ? { own: { linkedStaff: await linkedStaffCount(ownUserId) } } : {}),
    };
    return body;
  });

  app.post(
    '/api/appointments/export',
    { preHandler: [requirePermission(db, APPOINTMENT_READ_PERMISSIONS), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = appointmentsExportSchema.parse(req.body);
      const ownUserId = ownSessionsUserId(req);
      const money = seesMoney(req);
      const billable = seesBillable(req);
      if (!billable && body.columns.includes('billable')) throw billableOnly();
      if (!money && (body.columns.includes('amount') || (body.scope === 'all' && body.query.sort?.key === 'amount'))) {
        throw billingOnly();
      }
      const wantsWarnings = body.columns.includes('warnings');
      if (wantsWarnings && !seesWarnings(req)) throw warningsOnly();

      let rows: Row[];
      let warned: Warned | null = null;
      let extraMetadata: Record<string, unknown> = {};
      const rules = await loadNameRules(db);

      if (body.scope === 'all') {
        warned = await loadWarned(db, config, body.query, seesWarnings(req));
        const built = buildAppointmentsQuery(body.query, config, ownUserId, money, billable, rules, warned);
        const params = [...built.orderParams, EXPORT_MAX_ROWS + 1];
        const limitIdx = params.length;
        const result = await db.query<Row>(
          `SELECT ${APPOINTMENT_SELECT_COLUMNS}
             FROM clockify_time_entries e ${built.sortJoin}
            WHERE ${built.tabWhere}
            ORDER BY ${built.orderBy}
            LIMIT $${limitIdx}`,
          params,
        );
        if (result.rows.length > EXPORT_MAX_ROWS) {
          throw new HttpError(
            400,
            'export_too_large',
            `More than ${EXPORT_MAX_ROWS.toLocaleString()} appointments match. Narrow your filters and try again.`,
          );
        }
        rows = result.rows;
        extraMetadata = {
          from: body.query.from,
          to: body.query.to,
          location: filterKind(body.query.location),
          room: filterKind(body.query.room),
          hasSearch: !!body.query.search,
          tab: body.query.tab,
          groupBy: body.query.groupBy,
          filterFields: built.filterFields,
          conditionCount: countFilterConditions(body.query.filter),
          ...(body.query.warnings ? { warnings: body.query.warnings } : {}),
        };
      } else {
        const uniqueIds = [...new Set(body.ids)];
        const result = await db.query<Row>(
          `SELECT ${APPOINTMENT_SELECT_COLUMNS}
             FROM clockify_time_entries
            WHERE id = ANY($1::uuid[])
              AND deleted_in_source_at IS NULL
              AND workspace_id = ANY($2::text[])
              AND ${ownSessionsSql(3)}`,
          [uniqueIds, config.clockify.workspaceIds, ownUserId],
        );
        const byId = new Map(result.rows.map((r) => [r.id, r]));
        rows = uniqueIds.map((id) => byId.get(id)).filter((r): r is Row => r !== undefined);
      }

      if (wantsWarnings && !warned) warned = await sessionWarnings(db, config.clockify.workspaceIds, config.timeZone, { ids: rows.map((r) => r.id) });
      const wantsType = body.columns.includes('type') || body.columns.includes('coveringFor');
      const types = wantsType ? await loadSessionTypes(db, rows.map((r) => r.id), rules, config.timeZone) : new Map<string, SessionTypeInfo>();
      const columns = appointmentExportColumns(body.columns, config.timeZone, billable, rules, types, warned ?? new Map());
      const buffer = await buildWorkbook('Appointments', columns, rows);

      // Audit before sending (fail closed). Never names, search text or filter values.
      await writeAudit(db, {
        ...auditContext(req),
        action: 'appointments.exported',
        outcome: 'success',
        entityType: 'clockify_time_entries',
        metadata: {
          count: rows.length,
          scope: body.scope,
          columns: body.columns,
          ownOnly: ownUserId !== null,
          ...extraMetadata,
        },
      });

      return sendXlsx(reply, `appointments-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );

  // Value lists with counts for the Filter dropdown over the selected date range.
  // Lists client names, so it is a PHI read and audited.
  app.post('/api/appointments/facets', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const q = appointmentsFacetsQuerySchema.parse(req.body);
    const ownUserId = ownSessionsUserId(req);
    const billable = seesBillable(req);
    const rules = await loadNameRules(db);
    const facet = async (column: 'task_name' | 'location' | 'room'): Promise<FacetBucket[]> => {
      const { rows } = await db.query<{ value: string | null; count: number }>(
        `SELECT mode() WITHIN GROUP (ORDER BY NULLIF(${column}, '')) AS value,
                count(*)::int AS count
           FROM clockify_time_entries e
          WHERE e.deleted_in_source_at IS NULL
            AND e.workspace_id = ANY($3::text[])
            AND e.start_at >= $1 AND e.start_at < $2
            AND ${ownSessionsSql(4, 'e')}
          GROUP BY lower(NULLIF(${column}, ''))
          ORDER BY (lower(NULLIF(${column}, '')) IS NULL), count(*) DESC, 1`,
        [q.from, q.to, config.clockify.workspaceIds, ownUserId],
      );
      return rows.map((r) => ({ value: r.value, count: r.count }));
    };

    /**
     * Every client or staff member, whatever the dates: someone with no session in them is listed
     * with 0, so a filter can be set first and the dates moved after. Names come from sessions on
     * any date (own sessions only for those accounts) and, for people who may see that list, from
     * the client or staff list itself, which also has those with no session yet.
     */
    const people = async (column: 'project_name' | 'user_name', table: 'clients' | 'staff'): Promise<FacetBucket[]> => {
      const seesList = ownUserId === null && can(req.auth!.user.permissions, `${table}.read`);
      const { rows } = await db.query<{ value: string | null; count: number }>(
        `SELECT coalesce(mode() WITHIN GROUP (ORDER BY n.name) FILTER (WHERE n.in_range), mode() WITHIN GROUP (ORDER BY n.name)) AS value,
                count(*) FILTER (WHERE n.in_range)::int AS count
           FROM (SELECT NULLIF(e.${column}, '') AS name, e.start_at >= $1 AND e.start_at < $2 AS in_range
                   FROM clockify_time_entries e
                  WHERE e.deleted_in_source_at IS NULL
                    AND e.workspace_id = ANY($3::text[])
                    AND ${ownSessionsSql(4, 'e')}
                 UNION ALL
                 SELECT NULLIF(p.name, ''), false
                   FROM ${table} p
                  WHERE $5::boolean AND p.deleted_at IS NULL AND p.workspace_id = ANY($3::text[])) n
          GROUP BY lower(n.name)
         HAVING lower(n.name) IS NOT NULL OR count(*) FILTER (WHERE n.in_range) > 0
          ORDER BY (lower(n.name) IS NULL), 2 DESC, lower(n.name)`,
        [q.from, q.to, config.clockify.workspaceIds, ownUserId, seesList],
      );
      return rows.map((r) => ({ value: r.value, count: r.count }));
    };

    /** Values that aren't one column: its status, or its clock time. */
    const derived = async (from: string, value: string, order: string, extra: unknown[] = []): Promise<FacetBucket[]> => {
      const { rows } = await db.query<{ value: string | null; count: number }>(
        `SELECT ${value} AS value, count(*)::int AS count
           FROM clockify_time_entries e ${from}
          WHERE e.deleted_in_source_at IS NULL
            AND e.workspace_id = ANY($3::text[])
            AND e.start_at >= $1 AND e.start_at < $2
            AND ${ownSessionsSql(4, 'e')}
          GROUP BY 1
          ORDER BY ${order}`,
        [q.from, q.to, config.clockify.workspaceIds, ownUserId, ...extra],
      );
      return rows.map((r) => ({ value: r.value, count: r.count }));
    };
    const [client, service, staff, location, room, status, type, coveringFor, startTime, endTime] = await Promise.all([
      people('project_name', 'clients'),
      facet('task_name'),
      people('user_name', 'staff'),
      facet('location'),
      facet('room'),
      derived(`CROSS JOIN LATERAL (SELECT NULLIF(${shownStatusSql('e', rules, billable)}, '') AS st) s`, 's.st', '(s.st IS NULL), count(*) DESC, 1'),
      derived(`CROSS JOIN LATERAL (SELECT ${sessionTypeSql('e', rules)} AS ty) s`, 's.ty', '(s.ty IS NULL), count(*) DESC, 1'),
      // Coverage only: the others have nobody to count.
      derived(`JOIN LATERAL (SELECT ${coveredNameSql('e', rules)} AS name, ${sessionTypeSql('e', rules)} AS ty) s ON s.ty = 'coverage'`, 's.name', '(s.name IS NULL), count(*) DESC, 1'),
      derived('', clockSql('start_at', '$5'), '1', [config.timeZone]),
      derived('', clockSql('end_at', '$5'), '1', [config.timeZone]),
    ]);

    // Sessions per kind of warning, over the same dates; one with none counts under the empty value.
    let warnings: FacetBucket[] | undefined;
    if (seesWarnings(req)) {
      const found = await sessionWarnings(db, config.clockify.workspaceIds, config.timeZone, { startingFrom: q.from, startingBefore: q.to });
      const counts = new Map<string, number>();
      for (const list of found.values()) for (const kind of problemKinds(list)) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      const all = client.reduce((n, b) => n + b.count, 0);
      const none = all - problemCounts(found).length;
      warnings = [...[...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)), ...(none > 0 ? [{ value: null, count: none }] : [])];
    }

    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.facets_viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      metadata: { from: q.from, to: q.to, scope: ownUserId ? 'own' : 'all' },
    });

    const body: AppointmentsFacetsResponse = { client, service, staff, location, room, status, type, coveringFor, startTime, endTime, ...(warnings ? { warnings } : {}) };
    return body;
  });

  // Location and room names with counts only (no client data), for the filters. Spellings that
  // differ only in case are one value; the most used spelling is shown.
  app.get('/api/appointments/filter-options', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const ownUserId = ownSessionsUserId(req);
    const options = async (column: 'location' | 'room', fieldId: string | null): Promise<FilterOption> => {
      if (!fieldId) return { enabled: false, values: [], notSetCount: 0 };
      const { rows } = await db.query<{ name: string | null; count: number }>(
        `SELECT mode() WITHIN GROUP (ORDER BY ${column}) AS name, count(*)::int AS count
           FROM clockify_time_entries
          WHERE deleted_in_source_at IS NULL AND workspace_id = ANY($1::text[]) AND ${ownSessionsSql(2)}
          GROUP BY lower(${column})
          ORDER BY count(*) DESC, 1`,
        [config.clockify.workspaceIds, ownUserId],
      );
      return {
        enabled: true,
        values: rows.filter((r) => r.name !== null).map((r) => ({ name: r.name!, count: r.count })),
        notSetCount: rows.find((r) => r.name === null)?.count ?? 0,
      };
    };
    const body: AppointmentFilterOptions = {
      location: await options('location', config.clockify.locationFieldId),
      room: await options('room', config.clockify.roomFieldId),
    };
    return body;
  });

  app.get('/api/clockify/sync-status', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async () => {
    const ids = config.clockify.workspaceIds;
    const { rows } = await db.query<{
      id: string;
      name: string | null;
      status: 'running' | 'succeeded' | 'failed' | null;
      stale: boolean;
      started_at: Date | null;
      finished_at: Date | null;
      fetched_count: number;
      inserted_count: number;
      updated_count: number;
      removed_count: number;
      error: string | null;
      last_success_at: Date | null;
    }>(
      `SELECT ids.id, w.name, r.status, r.started_at, r.finished_at, r.fetched_count, r.inserted_count,
              r.updated_count, r.removed_count, r.error,
              (r.status = 'running' AND r.started_at < now() - make_interval(mins => $2)) AS stale,
              (SELECT max(finished_at) FROM clockify_sync_runs WHERE workspace_id = ids.id AND status = 'succeeded') AS last_success_at
         FROM unnest($1::text[]) WITH ORDINALITY AS ids(id, ord)
         LEFT JOIN clockify_workspaces w ON w.id = ids.id
         LEFT JOIN LATERAL (
           SELECT * FROM clockify_sync_runs WHERE workspace_id = ids.id ORDER BY id DESC LIMIT 1
         ) r ON true
        ORDER BY ids.ord`,
      [ids, STALE_RUN_MINUTES],
    );
    const body: SyncStatus = {
      configured: clockifyConfigured(config) && !!jobs,
      workspaces: rows.map((r) => ({
        id: r.id,
        name: r.name ?? 'Clockify workspace',
        lastSuccessAt: r.last_success_at?.toISOString() ?? null,
        lastRun: r.status
          ? {
              status: r.stale ? 'failed' : r.status,
              startedAt: r.started_at!.toISOString(),
              finishedAt: r.finished_at?.toISOString() ?? null,
              fetched: r.fetched_count,
              inserted: r.inserted_count,
              updated: r.updated_count,
              removed: r.removed_count,
              error: r.stale ? 'The sync was interrupted. It will run again on schedule.' : r.error,
            }
          : null,
      })),
    };
    return body;
  });

  app.post('/api/clockify/sync', { preHandler: requirePermission(db, 'clockify.sync') }, async (req, reply) => {
    if (!jobs || !clockifyConfigured(config)) {
      throw new HttpError(409, 'not_configured', 'Clockify isn’t connected yet. Set CLOCKIFY_API_KEY and CLOCKIFY_WORKSPACE_IDS on the server.');
    }
    await jobs.requestClockifySync(req.auth!.user.id);
    await writeAudit(db, { ...auditContext(req), action: 'clockify.sync.requested', outcome: 'success', entityType: 'clockify_workspace' });
    return reply.code(202).send({ queued: true });
  });
}
