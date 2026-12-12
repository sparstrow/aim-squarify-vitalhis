import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { exclusionCreateSchema, exclusionUpdateSchema, type Exclusion, type ExclusionList, type ExclusionReason } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * Clients to avoid / therapists to avoid (scheduling plan step 8). One list, read from either
 * profile. Seeing it needs both staff.read and clients.read; changing it also needs staff.edit or
 * clients.edit. PHI: every read and change is audited with ids and counts only (never the reason
 * or the note).
 */

const idParams = z.object({ id: z.string().uuid() });

interface Row {
  id: string;
  staff_id: string;
  staff_name: string;
  client_id: string;
  client_name: string;
  reason: ExclusionReason;
  note: string | null;
  created_at: Date;
}

const SELECT = `SELECT x.id, x.staff_id, s.name AS staff_name, x.client_id, c.name AS client_name, x.reason, x.note, x.created_at
  FROM staff_client_exclusions x JOIN staff s ON s.id = x.staff_id JOIN clients c ON c.id = x.client_id
 WHERE x.deleted_at IS NULL`;

const toExclusion = (r: Row): Exclusion => ({
  id: r.id,
  staffId: r.staff_id,
  staffName: r.staff_name,
  clientId: r.client_id,
  clientName: r.client_name,
  reason: r.reason,
  note: r.note,
  createdAt: r.created_at.toISOString(),
});

export async function exclusionRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const see = [requirePermission(db, 'staff.read'), requirePermission(db, 'clients.read')];
  const change = [...see, requirePermission(db, ['staff.edit', 'clients.edit'])];
  const ws = config.clockify.workspaceIds;

  const viewed = (req: FastifyRequest, entityType: 'staff' | 'clients', entityId: string, count: number) =>
    writeAudit(db, { ...auditContext(req), action: 'exclusions.viewed', outcome: 'success', entityType, entityId, metadata: { count } });

  /** Clients this therapist must not be booked with, and the clients that can still be added. */
  app.get('/api/staff/:id/exclusions', { preHandler: see }, async (req): Promise<ExclusionList> => {
    const { id } = idParams.parse(req.params);
    const staff = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [id, ws]);
    if (!staff.rows[0]) throw new HttpError(404, 'not_found', 'This staff member no longer exists.');
    const { rows } = await db.query<Row>(`${SELECT} AND x.staff_id = $1 ORDER BY lower(c.name)`, [id]);
    const options = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM clients c
        WHERE workspace_id = $1 AND deleted_at IS NULL AND NOT archived
          AND NOT EXISTS (SELECT 1 FROM staff_client_exclusions x WHERE x.staff_id = $2 AND x.client_id = c.id AND x.deleted_at IS NULL)
        ORDER BY lower(name)`,
      [staff.rows[0].workspace_id, id],
    );
    await viewed(req, 'staff', id, rows.length);
    return { exclusions: rows.map(toExclusion), options: options.rows };
  });

  /** Therapists this client must not be booked with, and the therapists that can still be added. */
  app.get('/api/clients/:id/exclusions', { preHandler: see }, async (req): Promise<ExclusionList> => {
    const { id } = idParams.parse(req.params);
    const client = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM clients WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [id, ws]);
    if (!client.rows[0]) throw new HttpError(404, 'not_found', 'This client no longer exists.');
    const { rows } = await db.query<Row>(`${SELECT} AND x.client_id = $1 ORDER BY lower(s.name)`, [id]);
    const options = await db.query<{ id: string; name: string }>(
      `SELECT id, name FROM staff s
        WHERE workspace_id = $1 AND deleted_at IS NULL AND active
          AND NOT EXISTS (SELECT 1 FROM staff_client_exclusions x WHERE x.client_id = $2 AND x.staff_id = s.id AND x.deleted_at IS NULL)
        ORDER BY lower(name)`,
      [client.rows[0].workspace_id, id],
    );
    await viewed(req, 'clients', id, rows.length);
    return { exclusions: rows.map(toExclusion), options: options.rows };
  });

  const audit = (req: FastifyRequest, tx: DbClient, action: 'exclusion.created' | 'exclusion.updated' | 'exclusion.deleted', r: { id: string; staff_id: string; client_id: string }, extra = {}) =>
    writeAudit(tx, {
      ...auditContext(req),
      action,
      outcome: 'success',
      entityType: 'staff_client_exclusions',
      entityId: r.id,
      metadata: { staffId: r.staff_id, clientId: r.client_id, ...extra },
    });

  app.post('/api/exclusions', { preHandler: change }, async (req, reply) => {
    const input = exclusionCreateSchema.parse(req.body);
    const created = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ staff_ws: string | null; client_ws: string | null }>(
        `SELECT (SELECT workspace_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($3::text[])) AS staff_ws,
                (SELECT workspace_id FROM clients WHERE id = $2 AND deleted_at IS NULL AND workspace_id = ANY($3::text[])) AS client_ws`,
        [input.staffId, input.clientId, ws],
      );
      const pair = rows[0]!;
      if (!pair.staff_ws || !pair.client_ws || pair.staff_ws !== pair.client_ws) throw new HttpError(400, 'bad_choice', 'Pick from the list.');
      const ins = await tx.query<{ id: string }>(
        `INSERT INTO staff_client_exclusions (staff_id, client_id, reason, note, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $5) ON CONFLICT DO NOTHING RETURNING id`,
        [input.staffId, input.clientId, input.reason, input.note ?? null, req.auth!.user.id],
      );
      if (!ins.rows[0]) throw new HttpError(409, 'already_excluded', 'They’re already on the list. Reload the page.');
      await audit(req, tx, 'exclusion.created', { id: ins.rows[0].id, staff_id: input.staffId, client_id: input.clientId }, { note: !!input.note });
      return (await tx.query<Row>(`${SELECT} AND x.id = $1`, [ins.rows[0].id])).rows[0]!;
    });
    return reply.code(201).send(toExclusion(created));
  });

  async function lockRow(tx: DbClient, id: string) {
    const { rows } = await tx.query<{ id: string; staff_id: string; client_id: string; reason: ExclusionReason; note: string | null }>(
      `SELECT id, staff_id, client_id, reason, note FROM staff_client_exclusions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This is no longer on the list. Reload the page.');
    return rows[0];
  }

  /** Change the reason and/or the note. */
  app.put('/api/exclusions/:id', { preHandler: change }, async (req) => {
    const { id } = idParams.parse(req.params);
    const input = exclusionUpdateSchema.parse(req.body);
    const row = await withTransaction(db, async (tx) => {
      const cur = await lockRow(tx, id);
      const reason = input.reason ?? cur.reason;
      const note = input.note !== undefined ? input.note : cur.note;
      const changed = [...(reason !== cur.reason ? ['reason'] : []), ...(note !== cur.note ? ['note'] : [])];
      if (changed.length) {
        await tx.query(`UPDATE staff_client_exclusions SET reason = $2, note = $3, updated_by = $4 WHERE id = $1`, [id, reason, note, req.auth!.user.id]);
        await audit(req, tx, 'exclusion.updated', cur, { changed });
      }
      return (await tx.query<Row>(`${SELECT} AND x.id = $1`, [id])).rows[0]!;
    });
    return toExclusion(row);
  });

  /** Take the pair off the list (soft delete): they can be booked together again. */
  app.delete('/api/exclusions/:id', { preHandler: change }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const cur = await lockRow(tx, id);
      await tx.query(`UPDATE staff_client_exclusions SET deleted_at = now(), updated_by = $2 WHERE id = $1`, [id, req.auth!.user.id]);
      await audit(req, tx, 'exclusion.deleted', cur);
    });
    return reply.code(204).send();
  });
}
