import type { FastifyRequest } from 'fastify';
import type { AuditAction, AuditOutcome } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

export interface AuditInput {
  action: AuditAction;
  outcome: AuditOutcome;
  actorUserId?: string | null;
  actorEmail?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  /** Ids and counts only - never PHI. */
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
}

/**
 * Append one audit event. Throws on failure on purpose: an action on PHI that
 * can't be audited must not succeed (fail closed). Pass a transaction client to
 * make the audit row commit or roll back together with the change it records.
 */
export async function writeAudit(db: DbClient, e: AuditInput): Promise<void> {
  await db.query(
    `INSERT INTO audit_log
       (actor_user_id, actor_email, action, outcome, entity_type, entity_id,
        ip_address, user_agent, request_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      e.actorUserId ?? null,
      e.actorEmail ?? null,
      e.action,
      e.outcome,
      e.entityType ?? null,
      e.entityId ?? null,
      e.ipAddress ?? null,
      e.userAgent?.slice(0, 512) ?? null,
      e.requestId ?? null,
      JSON.stringify(e.metadata ?? {}),
    ],
  );
}

/** Request context to merge into an audit event: who, from where, which request. */
export function auditContext(req: FastifyRequest) {
  return {
    actorUserId: req.auth?.user.id ?? null,
    actorEmail: req.auth?.user.email ?? null,
    ipAddress: req.ip ?? null,
    userAgent: req.headers['user-agent'] ?? null,
    requestId: req.id,
  };
}
