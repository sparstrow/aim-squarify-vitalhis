import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  disciplineInputSchema,
  serviceBulkUpdateSchema,
  servicesExportSchema,
  serviceUpdateSchema,
  type CatalogService,
  type Discipline,
  type DisciplineDeleteResult,
  type PriceGroupSummary,
  type ServiceBulkResult,
  type ServiceExportColumn,
  type ServicesCatalog,
  type ServiceUpdateResult,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type pg from 'pg';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { seesMoney } from '../auth/scope.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { buildWorkbook, moneyCell, numberCell, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

const idParams = z.object({ id: z.string().uuid() });

/** 400 unless the discipline exists (and isn't deleted). null (no discipline) is always fine. */
async function checkDiscipline(tx: pg.PoolClient, disciplineId: string | null | undefined) {
  if (!disciplineId) return;
  const { rowCount } = await tx.query(`SELECT 1 FROM disciplines WHERE id = $1 AND deleted_at IS NULL`, [disciplineId]);
  if (!rowCount) throw new HttpError(400, 'invalid_discipline', 'That discipline no longer exists. Reload the page.');
}

/** Postgres unique violation on the discipline name index. */
const isDuplicateName = (err: unknown) => (err as { code?: string; constraint?: string }).code === '23505';
const duplicateName = () => new HttpError(409, 'duplicate_name', 'A discipline with this name already exists.');

const billingOnly = () => new HttpError(403, 'billing_only', 'Service rates need billing access.');

/** Shared catalogue loader for GET /api/services/catalog and POST /api/services/export. */
async function loadServicesCatalog(db: Db, ws: readonly string[], tz: string, money: boolean): Promise<ServicesCatalog> {
  // Last week = the previous Monday 00:00 to this Monday 00:00, in the clinic's time zone.
  const { rows: week } = await db.query<{ from_ts: Date; to_ts: Date; from_day: string; to_day: string }>(
    `WITH b AS (SELECT date_trunc('week', now() AT TIME ZONE $1) AS this_monday)
     SELECT (this_monday - interval '7 days') AT TIME ZONE $1 AS from_ts, this_monday AT TIME ZONE $1 AS to_ts,
            to_char(this_monday - interval '7 days', 'YYYY-MM-DD') AS from_day, to_char(this_monday - interval '1 day', 'YYYY-MM-DD') AS to_day
       FROM b`,
    [tz],
  );
  const lastWeek = week[0]!;
  const [groups, disciplines, services, rates, check, changes] = await Promise.all([
    db.query<PriceGroupSummary>(
      `SELECT g.id, g.name, g.kind,
              (SELECT count(*)::int FROM clients c WHERE c.price_group_id = g.id AND c.deleted_at IS NULL AND NOT c.archived) AS "clientCount"
         FROM price_groups g
        WHERE g.workspace_id = ANY($1::text[]) AND g.deleted_at IS NULL
        ORDER BY g.kind = 'custom', lower(g.name)`,
      [ws],
    ),
    db.query<Discipline>(
      `SELECT d.id, d.name,
              (SELECT count(*)::int FROM services s WHERE s.discipline_id = d.id AND s.workspace_id = ANY($1::text[])) AS "serviceCount"
         FROM disciplines d
        WHERE d.deleted_at IS NULL
        ORDER BY lower(d.name)`,
      [ws],
    ),
    db.query<{
      id: string;
      name: string;
      active: boolean;
      kind: 'client' | 'internal';
      disciplineId: string | null;
      dyadAllowed: boolean;
      sessionsLastWeek: number;
      clientCount: number;
    }>(
      `SELECT s.id, s.name, s.active, s.kind, s.discipline_id AS "disciplineId", s.dyad_allowed AS "dyadAllowed",
              (SELECT count(*)::int FROM clockify_time_entries e
                WHERE e.workspace_id = s.workspace_id AND e.task_name = s.name AND e.deleted_in_source_at IS NULL
                  AND e.start_at >= $2 AND e.start_at < $3) AS "sessionsLastWeek",
              (SELECT count(*)::int FROM client_services cs JOIN clients c ON c.id = cs.client_id
                WHERE cs.service_id = s.id AND cs.deleted_at IS NULL AND c.deleted_at IS NULL) AS "clientCount"
         FROM services s
        WHERE s.workspace_id = ANY($1::text[])
        ORDER BY lower(s.name)`,
      [ws, lastWeek.from_ts, lastWeek.to_ts],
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
    // Prices that changed since we started remembering them: from when, and what they were.
    db.query<{ service_id: string; price_group_id: string; from: string; previous: number | null }>(
      `SELECT DISTINCT ON (p.price_group_id, p.service_id) p.service_id, p.price_group_id, to_char(p.starts_on, 'YYYY-MM-DD') AS "from",
              (SELECT b.rate_cents FROM service_prices b
                WHERE b.price_group_id = p.price_group_id AND b.service_id = p.service_id AND b.deleted_at IS NULL AND (b.starts_on IS NULL OR b.starts_on < p.starts_on)
                ORDER BY b.starts_on DESC NULLS LAST LIMIT 1) AS previous
         FROM service_prices p JOIN price_groups g ON g.id = p.price_group_id
        WHERE g.workspace_id = ANY($1::text[]) AND p.deleted_at IS NULL AND p.starts_on IS NOT NULL
        ORDER BY p.price_group_id, p.service_id, p.starts_on DESC`,
      [ws],
    ),
  ]);

  const priceChanges = new Map<string, CatalogService['priceChanges']>();
  for (const c of changes.rows) priceChanges.set(c.service_id, { ...priceChanges.get(c.service_id), [c.price_group_id]: { from: c.from, previousCents: c.previous } });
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
    lastWeek: { from: lastWeek.from_day, to: lastWeek.to_day },
    priceGroups: groups.rows,
    disciplines: disciplines.rows,
    services: services.rows.map((s) => ({ ...s, rates: byService.get(s.id)?.rates ?? {}, currency: byService.get(s.id)?.currency ?? null, priceChanges: priceChanges.get(s.id) ?? {} })),
    rateCheck: { unassigned, suggested, noSuggestion, mismatched },
  };
  // Rates and price groups are dollar values: only with billing.read.
  if (!money) {
    return {
      ...body,
      priceGroups: [],
      services: body.services.map((x) => ({ ...x, rates: {}, currency: null, priceChanges: {} })),
      rateCheck: { unassigned: 0, suggested: {}, noSuggestion: 0, mismatched: 0 },
    };
  }
  return body;
}

function serviceExportColumns(
  keys: readonly ServiceExportColumn[],
  disciplines: readonly Discipline[],
  priceGroups: readonly PriceGroupSummary[],
): XlsxColumn<CatalogService>[] {
  const disciplineById = new Map(disciplines.map((d) => [d.id, d.name]));
  const priceGroupById = new Map(priceGroups.map((g) => [g.id, g]));
  const cols: XlsxColumn<CatalogService>[] = [];
  for (const key of keys) {
    if (key.startsWith('rate:')) {
      const gid = key.slice(5);
      const group = priceGroupById.get(gid);
      if (!group) throw new HttpError(400, 'invalid_column', 'One of the requested price group columns no longer exists. Reload the page.');
      cols.push({
        header: group.name,
        width: 14,
        cell: (s) => (s.rates[gid] !== undefined ? moneyCell(s.rates[gid]!, s.currency) : null),
      });
      continue;
    }
    switch (key) {
      case 'name':
        cols.push({ header: 'Service', width: 28, cell: (s) => textCell(s.name) });
        break;
      case 'discipline':
        cols.push({
          header: 'Discipline',
          width: 20,
          cell: (s) => textCell(s.disciplineId ? (disciplineById.get(s.disciplineId) ?? null) : null),
        });
        break;
      case 'status':
        cols.push({ header: 'Status', width: 12, cell: (s) => textCell(s.active ? 'Active' : 'Inactive') });
        break;
      case 'kind':
        cols.push({ header: 'Type', width: 16, cell: (s) => textCell(s.kind === 'client' ? 'Client service' : 'Internal') });
        break;
      case 'sessions':
        cols.push({ header: 'Sessions last week', width: 18, cell: (s) => numberCell(s.sessionsLastWeek) });
        break;
      case 'clients':
        cols.push({ header: 'Clients taking', width: 15, cell: (s) => numberCell(s.clientCount) });
        break;
    }
  }
  return cols;
}

/**
 * The services catalogue, price groups and disciplines. Only names, rates and counts: no client is
 * named, so reads aren't audited. Changes to a service or a discipline are.
 */
export async function serviceRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;
  const tz = config.timeZone;

  app.get('/api/services/catalog', { preHandler: requirePermission(db, 'services.read') }, async (req) => {
    return loadServicesCatalog(db, ws, tz, seesMoney(req));
  });

  app.post(
    '/api/services/export',
    { preHandler: [requirePermission(db, 'services.read'), requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const body = servicesExportSchema.parse(req.body);
      const money = seesMoney(req);
      if (!money && body.columns.some((c) => c.startsWith('rate:'))) {
        throw billingOnly();
      }
      const catalog = await loadServicesCatalog(db, ws, tz, money);
      const uniqueIds = [...new Set(body.ids)];
      const byId = new Map(catalog.services.map((s) => [s.id, s]));
      const ordered = uniqueIds.map((id) => byId.get(id)).filter((s): s is CatalogService => s !== undefined);

      const columns = serviceExportColumns(body.columns, catalog.disciplines, catalog.priceGroups);
      const buffer = await buildWorkbook('Services', columns, ordered);

      await writeAudit(db, {
        ...auditContext(req),
        action: 'services.exported',
        outcome: 'success',
        entityType: 'services',
        metadata: {
          count: ordered.length,
          scope: body.scope,
          columns: body.columns,
        },
      });

      return sendXlsx(reply, `services-${clinicToday(tz)}.xlsx`, buffer);
    },
  );

  app.patch('/api/services/:id', { preHandler: requirePermission(db, 'services.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const change = serviceUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ kind: 'client' | 'internal'; discipline_id: string | null; dyad_allowed: boolean }>(
        `SELECT kind, discipline_id, dyad_allowed FROM services WHERE id = $1 AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      const cur = rows[0];
      if (!cur) throw new HttpError(404, 'not_found', 'This service no longer exists. Reload the page.');
      await checkDiscipline(tx, change.disciplineId);
      const kind = change.kind ?? cur.kind;
      const disciplineId = change.disciplineId === undefined ? cur.discipline_id : change.disciplineId;
      const dyadAllowed = change.dyadAllowed ?? cur.dyad_allowed;
      const changed = [
        ...(kind !== cur.kind ? ['kind'] : []),
        ...(disciplineId !== cur.discipline_id ? ['discipline'] : []),
        ...(dyadAllowed !== cur.dyad_allowed ? ['dyadAllowed'] : []),
      ];
      if (changed.length) {
        await tx.query(`UPDATE services SET kind = $2, discipline_id = $3, dyad_allowed = $4 WHERE id = $1`, [id, kind, disciplineId, dyadAllowed]);
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'service.updated',
          outcome: 'success',
          entityType: 'services',
          entityId: id,
          metadata: {
            changed,
            ...(changed.includes('kind') ? { kind } : {}),
            ...(changed.includes('discipline') ? { disciplineId } : {}),
            ...(changed.includes('dyadAllowed') ? { dyadAllowed } : {}),
          },
        });
      }
      const body: ServiceUpdateResult = { id, kind, disciplineId, dyadAllowed };
      return body;
    });
  });

  /** Set the type and/or discipline of many services at once. Unknown ids fail the whole request. */
  app.post('/api/services/bulk-update', { preHandler: requirePermission(db, 'services.edit') }, async (req) => {
    const { ids, kind, disciplineId } = serviceBulkUpdateSchema.parse(req.body);
    const unique = [...new Set(ids)];
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; kind: string; discipline_id: string | null }>(
        `SELECT id, kind, discipline_id FROM services WHERE id = ANY($1::uuid[]) AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [unique, ws],
      );
      if (rows.length !== unique.length) throw new HttpError(404, 'not_found', 'Some of these services no longer exist. Reload the page.');
      await checkDiscipline(tx, disciplineId);
      let updated = 0;
      for (const r of rows) {
        const changed = [
          ...(kind !== undefined && kind !== r.kind ? ['kind'] : []),
          ...(disciplineId !== undefined && disciplineId !== r.discipline_id ? ['discipline'] : []),
        ];
        if (!changed.length) continue;
        updated++;
        await tx.query(`UPDATE services SET kind = coalesce($2, kind), discipline_id = CASE WHEN $3 THEN $4::uuid ELSE discipline_id END WHERE id = $1`, [
          r.id,
          kind ?? null,
          disciplineId !== undefined,
          disciplineId ?? null,
        ]);
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'service.updated',
          outcome: 'success',
          entityType: 'services',
          entityId: r.id,
          metadata: { changed, ...(changed.includes('kind') ? { kind } : {}), ...(changed.includes('discipline') ? { disciplineId } : {}), via: 'bulk' },
        });
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'services.bulk_updated',
        outcome: 'success',
        entityType: 'services',
        metadata: { requested: unique.length, updated, ...(kind !== undefined ? { kind } : {}), ...(disciplineId !== undefined ? { disciplineId } : {}) },
      });
      const body: ServiceBulkResult = { updated, unchanged: unique.length - updated };
      return body;
    });
  });

  // ─── Disciplines ───

  app.post('/api/disciplines', { preHandler: requirePermission(db, 'services.edit') }, async (req, reply) => {
    const { name } = disciplineInputSchema.parse(req.body);
    try {
      const body = await withTransaction(db, async (tx) => {
        const { rows } = await tx.query<{ id: string; name: string }>(
          `INSERT INTO disciplines (name, created_by) VALUES ($1, $2) RETURNING id, name`,
          [name, req.auth?.user.id ?? null],
        );
        const d = rows[0]!;
        await writeAudit(tx, { ...auditContext(req), action: 'discipline.created', outcome: 'success', entityType: 'disciplines', entityId: d.id });
        const out: Discipline = { ...d, serviceCount: 0 };
        return out;
      });
      return reply.code(201).send(body);
    } catch (err) {
      throw isDuplicateName(err) ? duplicateName() : err;
    }
  });

  app.patch('/api/disciplines/:id', { preHandler: requirePermission(db, 'services.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { name } = disciplineInputSchema.parse(req.body);
    try {
      return await withTransaction(db, async (tx) => {
        const { rows } = await tx.query<{ name: string }>(`SELECT name FROM disciplines WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
        if (!rows[0]) throw new HttpError(404, 'not_found', 'This discipline no longer exists. Reload the page.');
        if (rows[0].name !== name) {
          await tx.query(`UPDATE disciplines SET name = $2 WHERE id = $1`, [id, name]);
          await writeAudit(tx, {
            ...auditContext(req),
            action: 'discipline.updated',
            outcome: 'success',
            entityType: 'disciplines',
            entityId: id,
            metadata: { changed: ['name'] },
          });
        }
        const { rows: count } = await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM services WHERE discipline_id = $1 AND workspace_id = ANY($2::text[])`,
          [id, ws],
        );
        const out: Discipline = { id, name, serviceCount: count[0]!.n };
        return out;
      });
    } catch (err) {
      throw isDuplicateName(err) ? duplicateName() : err;
    }
  });

  /** Soft-deletes the discipline; its services go back to "no discipline". */
  app.delete('/api/disciplines/:id', { preHandler: requirePermission(db, 'services.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    return withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(`UPDATE disciplines SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL`, [id]);
      if (!rowCount) throw new HttpError(404, 'not_found', 'This discipline no longer exists. Reload the page.');
      const cleared = await tx.query(`UPDATE services SET discipline_id = NULL WHERE discipline_id = $1`, [id]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'discipline.deleted',
        outcome: 'success',
        entityType: 'disciplines',
        entityId: id,
        metadata: { servicesCleared: cleared.rowCount ?? 0 },
      });
      const body: DisciplineDeleteResult = { id, servicesCleared: cleared.rowCount ?? 0 };
      return body;
    });
  });
}
