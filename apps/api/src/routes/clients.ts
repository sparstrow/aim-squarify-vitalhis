import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  clientPriceGroupUpdateSchema,
  clientServicesUpdateSchema,
  clientsQuerySchema,
  type ClientDetail,
  type ClientsResponse,
  type AssignSuggestedResult,
  type PriceGroupRef,
  type RateMatch,
  type Service,
  type ServicesResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * Clients (synced from Clockify projects) and the services each one takes (ours).
 * Client names, and which services a client takes, are PHI: every read and change is audited.
 */

interface ClientRow {
  id: string;
  workspace_id: string;
  name: string;
  archived: boolean;
  services: Service[];
  price_group: PriceGroupRef | null;
  rate_match: RateMatch;
  suggested_price_group: PriceGroupRef | null;
  last_session_at: Date | null;
  next_session_at: Date | null;
}

const likePattern = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const idParams = z.object({ id: z.string().uuid() });

/** Per client: its services, and its last and next session (sessions match on the Clockify project id). */
const CLIENT_COLUMNS = `
  c.id, c.workspace_id, c.name, c.archived,
  coalesce((
    SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'active', s.active, 'kind', s.kind) ORDER BY lower(s.name))
      FROM client_services cs JOIN services s ON s.id = cs.service_id
     WHERE cs.client_id = c.id AND cs.deleted_at IS NULL
  ), '[]'::json) AS services,
  (SELECT json_build_object('id', g.id, 'name', g.name, 'kind', g.kind) FROM price_groups g WHERE g.id = c.price_group_id) AS price_group,
  c.rate_match,
  (SELECT json_build_object('id', g.id, 'name', g.name, 'kind', g.kind) FROM price_groups g
    WHERE g.id = c.suggested_price_group_id AND g.deleted_at IS NULL) AS suggested_price_group,
  (SELECT max(e.start_at) FROM clockify_time_entries e
    WHERE e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id
      AND e.deleted_in_source_at IS NULL AND e.start_at <= now()) AS last_session_at,
  (SELECT min(e.start_at) FROM clockify_time_entries e
    WHERE e.workspace_id = c.workspace_id AND e.clockify_project_id = c.clockify_project_id
      AND e.deleted_in_source_at IS NULL AND e.start_at > now()) AS next_session_at`;

const toClient = (r: ClientRow) => ({
  id: r.id,
  workspaceId: r.workspace_id,
  name: r.name,
  archived: r.archived,
  services: r.services,
  priceGroup: r.price_group,
  rateMatch: r.rate_match,
  suggestedPriceGroup: r.suggested_price_group,
  lastSessionAt: r.last_session_at?.toISOString() ?? null,
  nextSessionAt: r.next_session_at?.toISOString() ?? null,
});

export async function clientRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  app.post('/api/clients/query', { preHandler: requirePermission(db, 'clients.read') }, async (req) => {
    const q = clientsQuerySchema.parse(req.body);
    const groupId = q.priceGroup && q.priceGroup !== 'none' && q.priceGroup !== 'review' ? q.priceGroup : null;
    const filters = [
      config.clockify.workspaceIds,
      q.search ? likePattern(q.search) : null,
      q.status,
      q.service && q.service !== 'none' ? q.service : null,
      q.service === 'none',
      groupId,
      q.priceGroup === 'none' || q.priceGroup === 'review' ? q.priceGroup : null,
    ];
    const where = `c.deleted_at IS NULL
        AND c.workspace_id = ANY($1::text[])
        AND ($2::text IS NULL OR c.name ILIKE $2)
        AND ($3::text = 'all' OR c.archived = ($3::text = 'archived'))
        AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.service_id = $4 AND cs.deleted_at IS NULL))
        AND (NOT $5::boolean OR NOT EXISTS (SELECT 1 FROM client_services cs WHERE cs.client_id = c.id AND cs.deleted_at IS NULL))
        AND ($6::uuid IS NULL OR c.price_group_id = $6)
        AND ($7::text IS NULL
             OR ($7 = 'none' AND c.price_group_id IS NULL)
             OR ($7 = 'review' AND (c.price_group_id IS NULL OR c.price_group_id IS DISTINCT FROM coalesce(c.suggested_price_group_id, c.price_group_id))))`;

    const { rows } = await db.query<ClientRow>(
      `SELECT ${CLIENT_COLUMNS} FROM clients c WHERE ${where} ORDER BY lower(c.name), c.id LIMIT $8 OFFSET $9`,
      [...filters, q.pageSize, (q.page - 1) * q.pageSize],
    );
    const { rows: count } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM clients c WHERE ${where}`, filters);

    // Never the search text (it may be a name).
    await writeAudit(db, {
      ...auditContext(req),
      action: 'clients.viewed',
      outcome: 'success',
      entityType: 'clients',
      metadata: {
        count: rows.length,
        page: q.page,
        status: q.status,
        searched: !!q.search,
        service: q.service ? (q.service === 'none' ? 'none' : 'one') : 'all',
        priceGroup: q.priceGroup ? (groupId ? 'one' : q.priceGroup) : 'all',
      },
    });
    const body: ClientsResponse = { clients: rows.map(toClient), page: q.page, pageSize: q.pageSize, total: count[0]!.n };
    return body;
  });

  // The catalogue: task names from Clockify. Not PHI, so not audited.
  app.get('/api/services', { preHandler: requirePermission(db, 'clients.read') }, async () => {
    const { rows } = await db.query<Service>(
      `SELECT id, name, active, kind FROM services WHERE workspace_id = ANY($1::text[]) ORDER BY lower(name)`,
      [config.clockify.workspaceIds],
    );
    const body: ServicesResponse = { services: rows };
    return body;
  });

  // Price group names (Clockify template names, Custom rates): not PHI, so not audited.
  app.get('/api/price-groups', { preHandler: requirePermission(db, 'clients.read') }, async () => {
    const { rows } = await db.query<PriceGroupRef>(
      `SELECT id, name, kind FROM price_groups WHERE workspace_id = ANY($1::text[]) AND deleted_at IS NULL ORDER BY kind = 'custom', lower(name)`,
      [config.clockify.workspaceIds],
    );
    return { priceGroups: rows };
  });

  async function loadDetail(id: string): Promise<ClientDetail> {
    const { rows } = await db.query<ClientRow & { clockify_project_id: string }>(
      `SELECT ${CLIENT_COLUMNS}, c.clockify_project_id FROM clients c
        WHERE c.id = $1 AND c.deleted_at IS NULL AND c.workspace_id = ANY($2::text[])`,
      [id, config.clockify.workspaceIds],
    );
    const r = rows[0];
    if (!r) throw new HttpError(404, 'not_found', 'This client no longer exists. Reload the list.');
    const scope = `workspace_id = $1 AND clockify_project_id = $2 AND deleted_in_source_at IS NULL`;
    // Compare with the group they're on if it's a template, else the template their rates match.
    const compareGroup =
      r.price_group?.kind === 'template' ? r.price_group.id : r.suggested_price_group?.kind === 'template' ? r.suggested_price_group.id : null;
    const [recent, year, rates] = await Promise.all([
      db.query<{ id: string; start_at: Date; end_at: Date | null; duration_seconds: number | null; task_name: string | null; user_name: string | null }>(
        `SELECT id, start_at, end_at, duration_seconds, task_name, user_name FROM clockify_time_entries
          WHERE ${scope} AND start_at <= now() ORDER BY start_at DESC LIMIT 10`,
        [r.workspace_id, r.clockify_project_id],
      ),
      db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM clockify_time_entries WHERE ${scope} AND start_at > now() - interval '1 year' AND start_at <= now()`,
        [r.workspace_id, r.clockify_project_id],
      ),
      db.query<{ service_id: string; name: string; rate_cents: number; currency: string; group_rate_cents: number | null }>(
        `SELECT cr.service_id, s.name, cr.rate_cents, cr.currency, pr.rate_cents AS group_rate_cents
           FROM client_rates cr
           JOIN services s ON s.id = cr.service_id
           LEFT JOIN price_group_rates pr ON pr.price_group_id = $2 AND pr.service_id = cr.service_id AND pr.deleted_at IS NULL
          WHERE cr.client_id = $1 AND cr.deleted_at IS NULL AND s.kind = 'client'
          ORDER BY lower(s.name)`,
        [id, compareGroup],
      ),
    ]);
    return {
      ...toClient(r),
      sessionsLastYear: year.rows[0]!.n,
      rates: rates.rows.map((x) => ({
        serviceId: x.service_id,
        serviceName: x.name,
        rateCents: x.rate_cents,
        currency: x.currency,
        groupRateCents: x.group_rate_cents,
      })),
      recentSessions: recent.rows.map((s) => ({
        id: s.id,
        startAt: s.start_at.toISOString(),
        endAt: s.end_at?.toISOString() ?? null,
        durationSeconds: s.duration_seconds,
        serviceName: s.task_name,
        staffName: s.user_name,
      })),
    };
  }

  app.get('/api/clients/:id', { preHandler: requirePermission(db, 'clients.read') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const detail = await loadDetail(id);
    await writeAudit(db, { ...auditContext(req), action: 'client.viewed', outcome: 'success', entityType: 'clients', entityId: id });
    return detail;
  });

  /** Replaces the client's services. New picks must be active; one already taken may stay even if inactive. */
  app.put('/api/clients/:id/services', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const wanted = [...new Set(clientServicesUpdateSchema.parse(req.body).serviceIds)];
    const current = await loadDetail(id);
    const had = new Set(current.services.map((s) => s.id));

    const { rows: valid } = await db.query<{ id: string; active: boolean }>(
      `SELECT id, active FROM services WHERE id = ANY($1::uuid[]) AND workspace_id = $2`,
      [wanted, current.workspaceId],
    );
    const byId = new Map(valid.map((s) => [s.id, s]));
    if (wanted.some((s) => !byId.has(s) || (!byId.get(s)!.active && !had.has(s)))) {
      throw new HttpError(400, 'bad_choice', 'Pick services from the list.');
    }
    const added = wanted.filter((s) => !had.has(s));
    const removed = [...had].filter((s) => !wanted.includes(s));
    if (!added.length && !removed.length) return current;

    await withTransaction(db, async (tx) => {
      if (removed.length) {
        await tx.query(`UPDATE client_services SET deleted_at = now() WHERE client_id = $1 AND service_id = ANY($2::uuid[]) AND deleted_at IS NULL`, [
          id,
          removed,
        ]);
      }
      if (added.length) {
        await tx.query(
          `INSERT INTO client_services (client_id, service_id, created_by)
           SELECT $1, unnest($2::uuid[]), $3
           ON CONFLICT (client_id, service_id) DO UPDATE SET deleted_at = NULL, created_by = EXCLUDED.created_by`,
          [id, added, req.auth!.user.id],
        );
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['services'], added: added.length, removed: removed.length },
      });
    });
    return loadDetail(id);
  });

  /** Put a client on a price group (or clear it). The group must be live and in the client's workspace. */
  app.put('/api/clients/:id/price-group', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { priceGroupId } = clientPriceGroupUpdateSchema.parse(req.body);
    const current = await loadDetail(id);
    if (priceGroupId) {
      const { rowCount } = await db.query(`SELECT 1 FROM price_groups WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`, [
        priceGroupId,
        current.workspaceId,
      ]);
      if (!rowCount) throw new HttpError(400, 'bad_choice', 'Pick a price group from the list.');
    }
    if ((current.priceGroup?.id ?? null) === priceGroupId) return current;
    await withTransaction(db, async (tx) => {
      await tx.query(`UPDATE clients SET price_group_id = $2 WHERE id = $1`, [id, priceGroupId]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'client.updated',
        outcome: 'success',
        entityType: 'clients',
        entityId: id,
        metadata: { changed: ['priceGroup'] },
      });
    });
    return loadDetail(id);
  });

  /**
   * Every active client with no price group gets the one their Clockify rates point to (a template, or
   * Custom rates). Clients already on a group, and those with no suggestion, are left alone.
   */
  app.post('/api/clients/price-groups/assign-suggested', { preHandler: requirePermission(db, 'clients.edit') }, async (req) => {
    const assigned = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE clients c SET price_group_id = c.suggested_price_group_id
          WHERE c.deleted_at IS NULL AND NOT c.archived AND c.workspace_id = ANY($1::text[])
            AND c.price_group_id IS NULL AND c.suggested_price_group_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM price_groups g WHERE g.id = c.suggested_price_group_id AND g.deleted_at IS NULL)
          RETURNING c.id`,
        [config.clockify.workspaceIds],
      );
      for (const r of rows) {
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'client.updated',
          outcome: 'success',
          entityType: 'clients',
          entityId: r.id,
          metadata: { changed: ['priceGroup'], via: 'suggested' },
        });
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'clients.price_groups_assigned',
        outcome: 'success',
        entityType: 'clients',
        metadata: { assigned: rows.length },
      });
      return rows.length;
    });
    const body: AssignSuggestedResult = { assigned };
    return body;
  });
}
