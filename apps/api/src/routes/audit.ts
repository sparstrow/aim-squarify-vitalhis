import type { FastifyInstance } from 'fastify';
import {
  AUDIT_ACTION_LABELS,
  EXPORT_MAX_ROWS,
  auditExportSchema,
  auditListQuerySchema,
  type AuditEvent,
  type AuditListResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { clinicToday } from '../lib/clinic-time.ts';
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
  app.get('/api/audit-events', { preHandler: requirePermission(db, 'audit.read') }, async (req) => {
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
      events: page.map((r) => ({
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
      })),
      nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    };
    return body;
  });

  app.post(
    '/api/audit-events/export',
    { preHandler: [requirePermission(db, 'audit.read'), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = auditExportSchema.parse(req.body);

      let rows: Row[];
      if (body.scope === 'all') {
        const result = await db.query<Row>(`${AUDIT_SELECT} ORDER BY id DESC LIMIT $1`, [EXPORT_MAX_ROWS]);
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
          columns: [...AUDIT_EXPORT_COLUMNS],
        },
      });

      return sendXlsx(reply, `audit-log-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );
}
