import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import {
  AUDIT_ACTION_LABELS,
  EXPORT_MAX_ROWS,
  auditExportSchema,
  auditListQuerySchema,
  auditQuerySchema,
  auditSearchSchema,
  filterFieldNames,
  AUDIT_ACTIONS,
  AUDIT_KINDS,
  auditKind,
  type AuditColumn,
  type AuditFilterField,
  type AuditEvent,
  type AuditListResponse,
  type AuditQueryResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { compileFilterTree, invalidFilter, type SqlFieldMap } from '../lib/filter-sql.ts';
import { buildWorkbook, dateTimeCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

interface Row {
  id: string;
  occurred_at: Date;
  actor_user_id: string | null;
  actor_email: string | null;
  action: AuditEvent['action'];
  outcome: AuditEvent['outcome'];
  entity_type: string | null;
  entity_id: string | null;
  ip_address: string | null;
  metadata: Record<string, unknown>;
}

const AUDIT_SELECT = `
  SELECT id, occurred_at, actor_user_id, actor_email, action, outcome,
         entity_type, entity_id, host(ip_address) AS ip_address, metadata
    FROM audit_log`;

const RECORD_SQL = "nullif(concat_ws(':', entity_type, entity_id), '')";

function auditFieldMap(timeZone: string): SqlFieldMap<AuditFilterField> {
  return {
    when: { kind: 'date', expr: (bind) => `(occurred_at AT TIME ZONE ${bind(timeZone)})::date` },
    user: { kind: 'text', expr: 'actor_email' },
    event: { kind: 'text', expr: 'action' },
    result: { kind: 'text', expr: 'outcome' },
    record: { kind: 'text', expr: RECORD_SQL },
    ipAddress: { kind: 'text', expr: 'host(ip_address)' },
    kind: {
      kind: 'custom',
      build: (op, values, bind, field) => {
        if (op !== 'is' || values.some((v) => !(AUDIT_KINDS as readonly string[]).includes(v))) throw invalidFilter(field);
        return values.length ? `action = ANY(${bind(AUDIT_ACTIONS.filter((a) => values.includes(auditKind(a))))}::text[])` : null;
      },
    },
  };
}

/** Events in the order of the words the Event column shows, not their internal names. */
const ACTIONS_BY_LABEL = [...AUDIT_ACTIONS].sort((a, b) => AUDIT_ACTION_LABELS[a].localeCompare(AUDIT_ACTION_LABELS[b]));

/** WHERE and ORDER BY of a search, their parameters starting at $1. */
function auditSearchSql(search: z.output<typeof auditSearchSchema>, timeZone: string) {
  const compiled = compileFilterTree(search.filter, auditFieldMap(timeZone), 1);
  const params = [...compiled.params];
  const sort = search.sort;
  let order = 'id DESC';
  if (sort) {
    const column: Record<AuditColumn, () => string> = {
      when: () => 'id',
      user: () => 'lower(actor_email)',
      event: () => {
        params.push(ACTIONS_BY_LABEL);
        return `array_position($${params.length}::text[], action)`;
      },
      result: () => 'outcome',
      record: () => RECORD_SQL,
      ipAddress: () => 'ip_address',
    };
    order = `${column[sort.key]()} ${sort.dir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, id DESC`;
  }
  return { where: compiled.sql, params, order };
}

const toEvent = (r: Row): AuditEvent => ({
  id: r.id,
  occurredAt: r.occurred_at.toISOString(),
  actorUserId: r.actor_user_id,
  actorEmail: r.actor_email,
  action: r.action,
  outcome: r.outcome,
  entityType: r.entity_type,
  entityId: r.entity_id,
  ipAddress: r.ip_address,
  metadata: r.metadata,
});

const OUTCOME_LABELS: Record<AuditEvent['outcome'], string> = {
  success: 'Success',
  failure: 'Failed',
  denied: 'Denied',
};

const AUDIT_EXPORT_COLUMNS = ['when', 'user', 'event', 'result', 'record', 'ipAddress'] as const;

function auditExportColumns(timeZone: string): XlsxColumn<Row>[] {
  return [
    { header: 'When', width: 20, cell: (r) => dateTimeCell(r.occurred_at, timeZone, 'yyyy-mm-dd hh:mm:ss') },
    {
      header: 'User',
      width: 28,
      cell: (r) => textCell(r.actor_email ?? (r.metadata?.via === 'cli' ? 'Command line' : 'Unknown')),
    },
    { header: 'Event', width: 34, cell: (r) => textCell(AUDIT_ACTION_LABELS[r.action] ?? r.action) },
    { header: 'Result', width: 12, cell: (r) => textCell(OUTCOME_LABELS[r.outcome]) },
    {
      header: 'Record',
      width: 44,
      cell: (r) => textCell(r.entity_type ? `${r.entity_type}${r.entity_id ? `:${r.entity_id}` : ''}` : null),
    },
    { header: 'IP address', width: 18, cell: (r) => textCell(r.ip_address) },
  ];
}

export async function auditRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const look = [requirePermission(db, 'audit.read'), requirePermission(db, ['settings.access', 'settings.read'])];

  app.get('/api/audit-events', { preHandler: look }, async (req) => {
    const { before, limit } = auditListQuerySchema.parse(req.query);

    // Keyset pagination: stays fast however large the log grows.
    const { rows } = await db.query<Row>(
      `${AUDIT_SELECT}
        WHERE ($1::bigint IS NULL OR id < $1::bigint)
        ORDER BY id DESC
        LIMIT $2`,
      [before?.toString() ?? null, limit + 1],
    );
    const page = rows.slice(0, limit);

    // Reading the audit log is itself an audited action.
    await writeAudit(db, {
      ...auditContext(req),
      action: 'audit.viewed',
      outcome: 'success',
      entityType: 'audit_log',
      metadata: { count: page.length, before: before?.toString() ?? null },
    });

    const body: AuditListResponse = {
      events: page.map(toEvent),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
    return body;
  });

  // The Audit log page: any column filtered and sorted. Offset paging over a fixed newest event.
  app.post('/api/audit-events/query', { preHandler: look }, async (req) => {
    const q = auditQuerySchema.parse(req.body);
    const upTo = q.upTo ?? (await db.query<{ id: string | null }>('SELECT max(id) AS id FROM audit_log')).rows[0]!.id;
    const search = auditSearchSql(q, config.timeZone);
    const params = [...search.params, upTo, q.limit + 1, (q.page - 1) * q.limit];
    const n = search.params.length;
    const { rows } = await db.query<Row>(
      `${AUDIT_SELECT}
        WHERE ${search.where ? `${search.where} AND ` : ''}id <= $${n + 1}::bigint
        ORDER BY ${search.order}
        LIMIT $${n + 2} OFFSET $${n + 3}`,
      params,
    );
    const page = rows.slice(0, q.limit);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'audit.viewed',
      outcome: 'success',
      entityType: 'audit_log',
      // Column names only: filter values may be emails.
      metadata: { count: page.length, page: q.page, filterFields: filterFieldNames(q.filter) },
    });
    const body: AuditQueryResponse = { events: page.map(toEvent), upTo: upTo === null ? null : String(upTo), hasMore: rows.length > q.limit };
    return body;
  });

  app.post(
    '/api/audit-events/export',
    { preHandler: [requireAllPermissions(db, ['audit.read', 'settings.access']), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = auditExportSchema.parse(req.body);

      let rows: Row[];
      if (body.scope === 'all') {
        const search = auditSearchSql(body.query ?? {}, config.timeZone);
        const result = await db.query<Row>(
          `${AUDIT_SELECT} ${search.where ? `WHERE ${search.where}` : ''} ORDER BY ${search.order} LIMIT $${search.params.length + 1}`,
          [...search.params, EXPORT_MAX_ROWS],
        );
        rows = result.rows;
      } else {
        const uniqueIds = [...new Set(body.ids.map((id) => BigInt(id).toString()))];
        const result = await db.query<Row>(`${AUDIT_SELECT} WHERE id = ANY($1::bigint[])`, [uniqueIds]);
        const byId = new Map(result.rows.map((r) => [r.id, r]));
        rows = uniqueIds.map((id) => byId.get(id)).filter((r): r is Row => r !== undefined);
      }

      const buffer = await buildWorkbook('Audit log', auditExportColumns(config.timeZone), rows);

      await writeAudit(db, {
        ...auditContext(req),
        action: 'audit.exported',
        outcome: 'success',
        entityType: 'audit_log',
        metadata: {
          count: rows.length,
          scope: body.scope,
          ...(body.scope === 'all' && body.query?.filter ? { filterFields: filterFieldNames(body.query.filter) } : {}),
          columns: [...AUDIT_EXPORT_COLUMNS],
        },
      });

      return sendXlsx(reply, `audit-log-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );
}
