import type { FastifyInstance } from 'fastify';
import {
  APPOINTMENT_READ_PERMISSIONS,
  appointmentsFacetsQuerySchema,
  appointmentsQuerySchema,
  countFilterConditions,
  filterFieldNames,
  type AppointmentFilterField,
  type AppointmentFilterOptions,
  type AppointmentGroupBy,
  type AppointmentGroupSummary,
  type AppointmentSort,
  type AppointmentsFacetsResponse,
  type AppointmentsResponse,
  type FacetBucket,
  type FilterOption,
  type SyncStatus,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { ownSessionsSql, ownSessionsUserId, seesMoney } from '../auth/scope.ts';
import { HttpError } from '../lib/errors.ts';
import { compileFilterTree, type SqlFieldMap } from '../lib/filter-sql.ts';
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
  tags: string[] | null;
}

/** For the audit: which kind of filter, never the value. */
const filterKind = (v: string | null | undefined) => (v === undefined ? 'all' : v === null ? 'not_set' : 'one');

const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function appointmentFieldMap(timeZone: string): SqlFieldMap<AppointmentFilterField> {
  return {
    client: { kind: 'text', expr: 'project_name' },
    service: { kind: 'text', expr: 'task_name' },
    staff: { kind: 'text', expr: 'user_name' },
    location: { kind: 'text', expr: 'location' },
    room: { kind: 'text', expr: 'room' },
    billable: { kind: 'boolean', expr: 'billable' },
    duration: { kind: 'number', expr: '(duration_seconds / 60.0)' },
    date: { kind: 'date', expr: (bind) => `(start_at AT TIME ZONE ${bind(timeZone)})::date` },
  };
}

function groupSql(groupBy: Exclude<AppointmentGroupBy, 'none'>, tzParamIdx: number): { keyExpr: string; orderExpr: string } {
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

function sortSql(sort: AppointmentSort | undefined): string {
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
    case 'duration':
      return `duration_seconds ${dir} NULLS LAST, start_at DESC, id DESC`;
    case 'amount':
      return `(CASE WHEN billable THEN amount_cents ELSE NULL END) ${dir} NULLS LAST, start_at DESC, id DESC`;
  }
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
    const search = q.search ? likePattern(q.search) : null;
    // Staff accounts see only their linked staff's sessions, and no amounts.
    const ownUserId = ownSessionsUserId(req);
    const own = ownUserId !== null;
    // Amounts need billing.read (Staff-role accounts never have it).
    const money = seesMoney(req);
    // location / room: undefined = all, null = not set, a name = that one.
    const baseParams: unknown[] = [q.from, q.to, q.location ?? null, search, config.clockify.workspaceIds, q.location === null, q.room ?? null, q.room === null, ownUserId];
    const compiled = compileFilterTree(q.filter, appointmentFieldMap(config.timeZone), baseParams.length + 1);
    const filterParams = [...baseParams, ...compiled.params];

    // Only workspaces that are still configured: dropping one from the config hides its data.
    const baseWhere = `deleted_in_source_at IS NULL
        AND workspace_id = ANY($5::text[])
        AND start_at >= $1 AND start_at < $2
        AND ($3::text IS NULL OR lower(location) = lower($3))
        AND (NOT $6::boolean OR location IS NULL)
        AND ($7::text IS NULL OR lower(room) = lower($7))
        AND (NOT $8::boolean OR room IS NULL)
        AND ${ownSessionsSql(9)}
        AND ($4::text IS NULL OR project_name ILIKE $4 OR task_name ILIKE $4 OR user_name ILIKE $4)${compiled.sql ? `\n        AND ${compiled.sql}` : ''}`;

    const tabClause = q.tab === 'billable' ? '\n        AND billable' : q.tab === 'non_billable' ? '\n        AND NOT billable' : '';
    const tabWhere = `${baseWhere}${tabClause}`;

    const needsTz = q.groupBy === 'date';
    const tzParamIdx = filterParams.length + 1;
    const groupParams = needsTz ? [...filterParams, config.timeZone] : filterParams;
    const groupDef = q.groupBy !== 'none' ? groupSql(q.groupBy, tzParamIdx) : null;
    // Sorting by amount would reveal amounts: without billing.read it falls back to the default order.
    const sort = q.sort?.key === 'amount' && !money ? undefined : q.sort;
    const orderBy = groupDef ? `${groupDef.orderExpr}, ${sortSql(sort)}` : sortSql(sort);

    const rowParams = [...groupParams, q.pageSize, (q.page - 1) * q.pageSize];
    const limitIdx = rowParams.length - 1;
    const offsetIdx = rowParams.length;

    const { rows } = await db.query<Row>(
      `SELECT id, workspace_id, start_at, end_at, duration_seconds, project_name, task_name, user_name,
              billable, amount_cents, currency, location, room, tags
         FROM clockify_time_entries
        WHERE ${tabWhere}
        ORDER BY ${orderBy}
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      rowParams,
    );

    const { rows: totals } = await db.query<{ count: number; total_seconds: string; billable_cents: string; currency: string | null }>(
      `SELECT count(*)::int AS count,
              coalesce(sum(duration_seconds), 0)::bigint AS total_seconds,
              coalesce(sum(amount_cents) FILTER (WHERE billable), 0)::bigint AS billable_cents,
              CASE WHEN count(DISTINCT currency) = 1 THEN min(currency) END AS currency
         FROM clockify_time_entries WHERE ${tabWhere}`,
      filterParams,
    );
    const t = totals[0]!;

    const { rows: tabRows } = await db.query<{ all: number; billable: number; non_billable: number }>(
      `SELECT count(*)::int AS all,
              count(*) FILTER (WHERE billable)::int AS billable,
              count(*) FILTER (WHERE NOT billable)::int AS non_billable
         FROM clockify_time_entries WHERE ${baseWhere}`,
      filterParams,
    );
    const tabCounts = tabRows[0]!;

    let groups: AppointmentGroupSummary[] | undefined;
    if (groupDef) {
      const { rows: groupRows } = await db.query<{ key: string | null; count: number; total_seconds: string }>(
        `SELECT ${groupDef.keyExpr} AS key,
                count(*)::int AS count,
                coalesce(sum(duration_seconds), 0)::bigint AS total_seconds
           FROM clockify_time_entries
          WHERE ${tabWhere}
          GROUP BY ${groupDef.keyExpr}
          ORDER BY ${groupDef.orderExpr}
          LIMIT 500`,
        groupParams,
      );
      groups = groupRows.map((g) => ({ key: g.key, count: g.count, totalSeconds: Number(g.total_seconds) }));
    }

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
        filterFields: filterFieldNames(q.filter),
        conditionCount: countFilterConditions(q.filter),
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
        billable: r.billable,
        amountCents: !money || r.amount_cents === null ? null : Number(r.amount_cents),
        currency: r.currency,
        location: r.location,
        room: r.room,
        tags: r.tags ?? [],
      })),
      page: q.page,
      pageSize: q.pageSize,
      summary: { count: t.count, totalSeconds: Number(t.total_seconds), billableAmountCents: money ? Number(t.billable_cents) : 0, currency: t.currency },
      tabCounts,
      ...(groups ? { groups } : {}),
      ...(own ? { own: { linkedStaff: await linkedStaffCount(ownUserId) } } : {}),
    };
    return body;
  });

  // Value lists with counts for the Filter dropdown over the selected date range.
  // Lists client names, so it is a PHI read and audited.
  app.post('/api/appointments/facets', { preHandler: requirePermission(db, APPOINTMENT_READ_PERMISSIONS) }, async (req) => {
    const q = appointmentsFacetsQuerySchema.parse(req.body);
    const ownUserId = ownSessionsUserId(req);
    const facet = async (column: 'project_name' | 'task_name' | 'user_name' | 'location' | 'room'): Promise<FacetBucket[]> => {
      const { rows } = await db.query<{ value: string | null; count: number }>(
        `SELECT mode() WITHIN GROUP (ORDER BY NULLIF(${column}, '')) AS value,
                count(*)::int AS count
           FROM clockify_time_entries
          WHERE deleted_in_source_at IS NULL
            AND workspace_id = ANY($3::text[])
            AND start_at >= $1 AND start_at < $2
            AND ${ownSessionsSql(4)}
          GROUP BY lower(NULLIF(${column}, ''))
          ORDER BY (lower(NULLIF(${column}, '')) IS NULL), count(*) DESC, 1`,
        [q.from, q.to, config.clockify.workspaceIds, ownUserId],
      );
      return rows.map((r) => ({ value: r.value, count: r.count }));
    };

    const [client, service, staff, location, room] = await Promise.all([
      facet('project_name'),
      facet('task_name'),
      facet('user_name'),
      facet('location'),
      facet('room'),
    ]);

    await writeAudit(db, {
      ...auditContext(req),
      action: 'appointments.facets_viewed',
      outcome: 'success',
      entityType: 'clockify_time_entries',
      metadata: { from: q.from, to: q.to, scope: ownUserId ? 'own' : 'all' },
    });

    const body: AppointmentsFacetsResponse = { client, service, staff, location, room };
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
