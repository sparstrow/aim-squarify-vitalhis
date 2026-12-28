import type { FastifyRequest } from 'fastify';
import type { ServiceReviewAction } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { HttpError } from './errors.ts';
import { pausesJson } from './service-hold.ts';

/** A profile's service links: clients take services, staff offer them. */
export const LINKS = {
  client: { table: 'client_services', owner: 'client_id', entityType: 'clients', action: 'client.updated' },
  staff: { table: 'staff_services', owner: 'staff_id', entityType: 'staff', action: 'staff.updated' },
} as const;
export type LinkKind = keyof typeof LINKS;

/**
 * SQL for a JSON array of the profile's live services (LinkedService), ordered by name.
 * `ownerExpr` is the profile id expression in the outer query.
 */
export function linkedServicesJson(kind: LinkKind, ownerExpr: string): string {
  const { table, owner } = LINKS[kind];
  const extra =
    kind === 'client'
      ? `'pauses', ${pausesJson('lsl_.client_id', 'lsl_.service_id')},
             'startsOn', NULL, 'endedOn', to_char(lsl_.ended_on, 'YYYY-MM-DD')`
      : `'pauses', '[]'::json, 'startsOn', to_char(lsl_.starts_on, 'YYYY-MM-DD'), 'endedOn', to_char(lsl_.ends_on, 'YYYY-MM-DD')`;
  // Aliases are prefixed (lsv_, lsl_, lsu_) so they can't shadow the caller's (e.g. staff s).
  return `coalesce((
    SELECT json_agg(json_build_object(
             'id', lsv_.id, 'name', lsv_.name, 'active', lsv_.active, 'kind', lsv_.kind,
             'source', lsl_.source, 'sessions', lsl_.session_count, 'lastSessionAt', lsl_.last_session_at,
             'needsReview', (lsl_.source = 'sessions' AND lsl_.session_count = 0),
             'addedBy', CASE WHEN lsl_.source = 'user' THEN lsu_.name END,
             ${extra}
           ) ORDER BY lower(lsv_.name))
      FROM ${table} lsl_
      JOIN services lsv_ ON lsv_.id = lsl_.service_id
      LEFT JOIN users lsu_ ON lsu_.id = lsl_.created_by
     WHERE lsl_.${owner} = ${ownerExpr} AND lsl_.deleted_at IS NULL
  ), '[]'::json)`;
}

/**
 * Remove or Keep one service on a profile, from a review. Remove soft-deletes it (a later sync won't
 * add it back); Keep makes it the user's (it no longer needs sessions). Closes the open review
 * notification with that resolution and who did it, and audits the change (ids only).
 */
export async function reviewServiceLink(
  tx: DbClient,
  req: FastifyRequest,
  kind: LinkKind,
  ownerId: string,
  serviceId: string,
  action: ServiceReviewAction['action'],
): Promise<void> {
  const { table, owner, entityType, action: auditAction } = LINKS[kind];
  const { rows } = await tx.query<{ source: string }>(
    `SELECT source FROM ${table} WHERE ${owner} = $1 AND service_id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [ownerId, serviceId],
  );
  if (!rows[0]) throw new HttpError(404, 'not_found', 'This service is no longer on the profile. Reload the page.');
  const userId = req.auth!.user.id;
  // Sessions there already don't open a "not on their services" notification after this.
  if (kind === 'staff') await tx.query(`UPDATE staff_services SET reviewed_at = now() WHERE staff_id = $1 AND service_id = $2`, [ownerId, serviceId]);
  if (action === 'remove') {
    await tx.query(`UPDATE ${table} SET deleted_at = now() WHERE ${owner} = $1 AND service_id = $2`, [ownerId, serviceId]);
  } else if (rows[0].source !== 'user') {
    await tx.query(`UPDATE ${table} SET source = 'user', created_by = $3 WHERE ${owner} = $1 AND service_id = $2`, [ownerId, serviceId, userId]);
  }
  const closed = await tx.query<{ id: string }>(
    `UPDATE notifications SET resolved_at = now(), resolution = $4, resolved_by = $5
      WHERE kind = 'service_review' AND subject_type = $1 AND subject_id = $2 AND service_id = $3 AND resolved_at IS NULL
      RETURNING id`,
    [kind, ownerId, serviceId, action === 'remove' ? 'removed' : 'kept', userId],
  );
  await writeAudit(tx, {
    ...auditContext(req),
    action: auditAction,
    outcome: 'success',
    entityType,
    entityId: ownerId,
    metadata: {
      changed: ['services'],
      via: 'review',
      review: action,
      serviceId,
      added: 0,
      removed: action === 'remove' ? 1 : 0,
      notificationId: closed.rows[0]?.id ?? null,
    },
  });
}
