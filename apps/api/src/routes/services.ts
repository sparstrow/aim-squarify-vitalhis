import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { serviceUpdateSchema, type PriceGroupSummary, type ServicesCatalog } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * The services catalogue and price groups. Only names, rates and counts: no client is named, so reads
 * aren't audited. Changing a service's kind is.
 */
export async function serviceRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.get('/api/services/catalog', { preHandler: requirePermission(db, 'services.read') }, async () => {
    const [groups, services, rates, check] = await Promise.all([
      db.query<PriceGroupSummary>(
        `SELECT g.id, g.name, g.kind,
                (SELECT count(*)::int FROM clients c WHERE c.price_group_id = g.id AND c.deleted_at IS NULL AND NOT c.archived) AS "clientCount"
           FROM price_groups g
          WHERE g.workspace_id = ANY($1::text[]) AND g.deleted_at IS NULL
          ORDER BY g.kind = 'custom', lower(g.name)`,
        [ws],
      ),
      db.query<{ id: string; name: string; active: boolean; kind: 'client' | 'internal'; sessions90d: number; clientCount: number }>(
        `SELECT s.id, s.name, s.active, s.kind,
                (SELECT count(*)::int FROM clockify_time_entries e
                  WHERE e.workspace_id = s.workspace_id AND e.task_name = s.name AND e.deleted_in_source_at IS NULL
                    AND e.start_at > now() - interval '90 days' AND e.start_at <= now()) AS "sessions90d",
                (SELECT count(*)::int FROM client_services cs JOIN clients c ON c.id = cs.client_id
                  WHERE cs.service_id = s.id AND cs.deleted_at IS NULL AND c.deleted_at IS NULL) AS "clientCount"
           FROM services s
          WHERE s.workspace_id = ANY($1::text[])
          ORDER BY lower(s.name)`,
        [ws],
      ),
      db.query<{ service_id: string; price_group_id: string; rate_cents: number; currency: string }>(
        `SELECT r.service_id, r.price_group_id, r.rate_cents, r.currency
           FROM price_group_rates r JOIN price_groups g ON g.id = r.price_group_id
          WHERE g.workspace_id = ANY($1::text[]) AND g.deleted_at IS NULL AND r.deleted_at IS NULL`,
        [ws],
      ),
      db.query<{ group_id: string | null; unassigned: number; mismatched: number }>(
        `SELECT CASE WHEN c.price_group_id IS NULL THEN c.suggested_price_group_id END AS group_id,
                count(*) FILTER (WHERE c.price_group_id IS NULL)::int AS unassigned,
                count(*) FILTER (WHERE c.price_group_id IS NOT NULL AND c.suggested_price_group_id IS NOT NULL
                                   AND c.price_group_id <> c.suggested_price_group_id)::int AS mismatched
           FROM clients c
          WHERE c.workspace_id = ANY($1::text[]) AND c.deleted_at IS NULL AND NOT c.archived
          GROUP BY 1`,
        [ws],
      ),
    ]);

    const byService = new Map<string, { rates: Record<string, number>; currency: string | null }>();
    for (const r of rates.rows) {
      const e = byService.get(r.service_id) ?? { rates: {}, currency: r.currency };
      e.rates[r.price_group_id] = r.rate_cents;
      byService.set(r.service_id, e);
    }
    const suggested: Record<string, number> = {};
    let unassigned = 0;
    let noSuggestion = 0;
    let mismatched = 0;
    for (const r of check.rows) {
      unassigned += r.unassigned;
      mismatched += r.mismatched;
      if (r.group_id) suggested[r.group_id] = r.unassigned;
      else noSuggestion += r.unassigned;
    }
    const body: ServicesCatalog = {
      priceGroups: groups.rows,
      services: services.rows.map((s) => ({ ...s, rates: byService.get(s.id)?.rates ?? {}, currency: byService.get(s.id)?.currency ?? null })),
      rateCheck: { unassigned, suggested, noSuggestion, mismatched },
    };
    return body;
  });

  app.patch('/api/services/:id', { preHandler: requirePermission(db, 'services.edit') }, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { kind } = serviceUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ kind: string }>(`SELECT kind FROM services WHERE id = $1 AND workspace_id = ANY($2::text[]) FOR UPDATE`, [id, ws]);
      if (!rows[0]) throw new HttpError(404, 'not_found', 'This service no longer exists. Reload the page.');
      if (rows[0].kind !== kind) {
        await tx.query(`UPDATE services SET kind = $2 WHERE id = $1`, [id, kind]);
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'service.updated',
          outcome: 'success',
          entityType: 'services',
          entityId: id,
          metadata: { changed: ['kind'], kind },
        });
      }
      return { id, kind };
    });
  });
}
