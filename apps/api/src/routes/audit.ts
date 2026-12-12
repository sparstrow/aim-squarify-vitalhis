import type { FastifyInstance } from 'fastify';
import { auditListQuerySchema, type AuditEvent, type AuditListResponse } from '@vitalhis/shared';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';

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

export async function auditRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get('/api/audit-events', { preHandler: requirePermission(db, 'audit.read') }, async (req) => {
    const { before, limit } = auditListQuerySchema.parse(req.query);

    // Keyset pagination: stays fast however large the log grows.
    const { rows } = await db.query<Row>(
      `SELECT id, occurred_at, actor_user_id, actor_email, action, outcome,
              entity_type, entity_id, host(ip_address) AS ip_address, metadata
         FROM audit_log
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
}
