import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  APPOINTMENT_READ_PERMISSIONS,
  canAny,
  createTableViewSchema,
  tableViewsListQuerySchema,
  updateTableViewSchema,
  type Permission,
  type TableKey,
  type TableView,
  type TableViewConfig,
  type TableViewsResponse,
} from '@vitalhis/shared';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAuth } from '../auth/plugin.ts';
import { forbidden, HttpError, unauthorized } from '../lib/errors.ts';

const notFound = () => new HttpError(404, 'not_found', 'Not found.');

interface Row {
  id: string;
  table_key: TableKey;
  name: string;
  is_default: boolean;
  config: TableViewConfig;
  created_at: Date;
  updated_at: Date;
}

/** Any one of these opens the table (or calendar), and its saved views. */
const TABLE_PERMISSIONS: Record<TableKey, readonly Permission[]> = {
  appointments: ['appointments.read'],
  clients: ['clients.read'],
  services: ['services.read'],
  staff: ['staff.read'],
  standing_sessions: ['schedule.plan'],
  calendar_schedule: APPOINTMENT_READ_PERMISSIONS,
  calendar_staff: APPOINTMENT_READ_PERMISSIONS,
  calendar_clients: APPOINTMENT_READ_PERMISSIONS,
};

const uuidSchema = z.string().uuid();

async function assertTableRead(db: Db, req: FastifyRequest, table: TableKey): Promise<void> {
  if (!req.auth) throw unauthorized();
  const permissions = TABLE_PERMISSIONS[table];
  if (!canAny(req.auth.user.permissions, permissions)) {
    await writeAudit(db, {
      ...auditContext(req),
      action: 'access.denied',
      outcome: 'denied',
      metadata: { permission: permissions[0], route: req.routeOptions.url },
    });
    throw forbidden();
  }
}

function toView(r: Row): TableView {
  return {
    id: r.id,
    table: r.table_key,
    name: r.name,
    isDefault: r.is_default,
    config: r.config ?? {},
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function tableViewRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get('/api/table-views', { preHandler: requireAuth }, async (req) => {
    const { table } = tableViewsListQuerySchema.parse(req.query);
    await assertTableRead(db, req, table);

    const { rows } = await db.query<Row>(
      `SELECT id, table_key, name, is_default, config, created_at, updated_at
         FROM table_views
        WHERE user_id = $1 AND table_key = $2 AND deleted_at IS NULL
        ORDER BY is_default DESC, created_at ASC`,
      [req.auth!.user.id, table],
    );
    // A view's filter can hold client names, so reading views is a PHI read.
    await writeAudit(db, {
      ...auditContext(req),
      action: 'table_views.viewed',
      outcome: 'success',
      entityType: 'table_view',
      metadata: { table, count: rows.length },
    });
    const body: TableViewsResponse = { views: rows.map(toView) };
    return body;
  });

  app.post('/api/table-views', { preHandler: requireAuth }, async (req, reply) => {
    const input = createTableViewSchema.parse(req.body);
    await assertTableRead(db, req, input.table);

    const row = await withTransaction(db, async (tx) => {
      if (input.isDefault) {
        await tx.query(
          `UPDATE table_views
              SET is_default = false
            WHERE user_id = $1 AND table_key = $2 AND is_default AND deleted_at IS NULL`,
          [req.auth!.user.id, input.table],
        );
      }
      const { rows } = await tx.query<Row>(
        `INSERT INTO table_views (user_id, table_key, name, is_default, config)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING id, table_key, name, is_default, config, created_at, updated_at`,
        [req.auth!.user.id, input.table, input.name, input.isDefault, JSON.stringify(input.config)],
      );
      const created = rows[0]!;
      const changed = ['name', 'config', ...(input.isDefault ? ['isDefault'] : [])];
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'table_view.created',
        outcome: 'success',
        entityType: 'table_view',
        entityId: created.id,
        metadata: { table: input.table, changed },
      });
      return created;
    });

    return reply.code(201).send({ view: toView(row) });
  });

  app.patch('/api/table-views/:id', { preHandler: requireAuth }, async (req) => {
    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) throw notFound();
    const id = idParsed.data;

    const input = updateTableViewSchema.parse(req.body);

    const { rows: existingRows } = await db.query<{ table_key: TableKey }>(
      `SELECT table_key FROM table_views WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [id, req.auth!.user.id],
    );
    const existing = existingRows[0];
    if (!existing) throw notFound();

    await assertTableRead(db, req, existing.table_key);

    const updated = await withTransaction(db, async (tx) => {
      if (input.isDefault === true) {
        await tx.query(
          `UPDATE table_views
              SET is_default = false
            WHERE user_id = $1 AND table_key = $2 AND is_default AND id <> $3 AND deleted_at IS NULL`,
          [req.auth!.user.id, existing.table_key, id],
        );
      }

      const sets: string[] = [];
      const params: unknown[] = [];
      const changed: string[] = [];
      if (input.name !== undefined) {
        params.push(input.name);
        sets.push(`name = $${params.length}`);
        changed.push('name');
      }
      if (input.isDefault !== undefined) {
        params.push(input.isDefault);
        sets.push(`is_default = $${params.length}`);
        changed.push('isDefault');
      }
      if (input.config !== undefined) {
        params.push(JSON.stringify(input.config));
        sets.push(`config = $${params.length}::jsonb`);
        changed.push('config');
      }
      params.push(id, req.auth!.user.id);

      const { rows } = await tx.query<Row>(
        `UPDATE table_views
            SET ${sets.join(', ')}
          WHERE id = $${params.length - 1} AND user_id = $${params.length} AND deleted_at IS NULL
          RETURNING id, table_key, name, is_default, config, created_at, updated_at`,
        params,
      );
      const row = rows[0];
      if (!row) throw notFound();

      await writeAudit(tx, {
        ...auditContext(req),
        action: 'table_view.updated',
        outcome: 'success',
        entityType: 'table_view',
        entityId: row.id,
        metadata: { table: row.table_key, changed },
      });
      return row;
    });

    return { view: toView(updated) };
  });

  app.delete('/api/table-views/:id', { preHandler: requireAuth }, async (req, reply) => {
    const idParsed = uuidSchema.safeParse((req.params as { id?: string }).id);
    if (!idParsed.success) throw notFound();
    const id = idParsed.data;

    const { rows: existingRows } = await db.query<{ table_key: TableKey }>(
      `SELECT table_key FROM table_views WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [id, req.auth!.user.id],
    );
    const existing = existingRows[0];
    if (!existing) throw notFound();

    await assertTableRead(db, req, existing.table_key);

    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE table_views
            SET deleted_at = now(), is_default = false
          WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
        [id, req.auth!.user.id],
      );
      if (!rowCount) throw notFound();

      await writeAudit(tx, {
        ...auditContext(req),
        action: 'table_view.deleted',
        outcome: 'success',
        entityType: 'table_view',
        entityId: id,
        metadata: { table: existing.table_key, changed: ['deleted'] },
      });
    });

    return reply.code(204).send();
  });
}
