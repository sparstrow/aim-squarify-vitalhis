import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  STAFF_RECENT_DAYS,
  staffBulkUpdateSchema,
  staffUpdateSchema,
  staffUserLinkSchema,
  type StaffBulkResult,
  type StaffLinkableUsersResponse,
  type StaffListResponse,
  type StaffMember,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * Staff, found from Clockify time entries (see clockify/staff.ts). Names and session counts are
 * workforce data, not PHI: no client is named, so reads aren't audited. Changes are.
 */

interface Row {
  id: string;
  clockify_user_id: string;
  name: string;
  active: boolean;
  first_session_at: Date | null;
  last_session_at: Date | null;
  next_session_at: Date | null;
  recent_sessions: number;
  recent_seconds: number;
  user_id: string | null;
  user_name: string | null;
}

const idParams = z.object({ id: z.string().uuid() });
const notFound = () => new HttpError(404, 'not_found', 'This staff member no longer exists. Reload the list.');

const SELECT = `
  SELECT s.id, s.clockify_user_id, s.name, s.active, u.id AS user_id, u.name AS user_name,
         w.first_session_at, w.next_session_at,
         -- Staff found only in older history (staff:discover) have no stored sessions: their newest
         -- sighting (name_seen_at) is still their last session.
         greatest(w.last_session_at, CASE WHEN s.name_seen_at <= now() THEN s.name_seen_at END) AS last_session_at,
         coalesce(w.recent_sessions, 0)::int AS recent_sessions,
         coalesce(w.recent_seconds, 0)::int AS recent_seconds
    FROM staff s
    LEFT JOIN LATERAL (
      SELECT min(e.start_at) AS first_session_at,
             max(e.start_at) FILTER (WHERE e.start_at <= now()) AS last_session_at,
             min(e.start_at) FILTER (WHERE e.start_at > now()) AS next_session_at,
             count(*) FILTER (WHERE e.start_at <= now() AND e.start_at > now() - make_interval(days => $2)) AS recent_sessions,
             sum(e.duration_seconds) FILTER (WHERE e.start_at <= now() AND e.start_at > now() - make_interval(days => $2)) AS recent_seconds
        FROM clockify_time_entries e
       WHERE e.workspace_id = s.workspace_id AND e.clockify_user_id = s.clockify_user_id AND e.deleted_in_source_at IS NULL
    ) w ON true
    LEFT JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
   WHERE s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])`;

const toMember = (r: Row): StaffMember => ({
  id: r.id,
  clockifyUserId: r.clockify_user_id,
  name: r.name,
  active: r.active,
  firstSessionAt: r.first_session_at?.toISOString() ?? null,
  lastSessionAt: r.last_session_at?.toISOString() ?? null,
  nextSessionAt: r.next_session_at?.toISOString() ?? null,
  recentSessions: r.recent_sessions,
  recentSeconds: r.recent_seconds,
  user: r.user_id ? { id: r.user_id, name: r.user_name! } : null,
});

export async function staffRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  app.get('/api/staff', { preHandler: requirePermission(db, 'staff.read') }, async () => {
    const { rows } = await db.query<Row>(`${SELECT} ORDER BY lower(s.name), s.id`, [ws, STAFF_RECENT_DAYS]);
    const body: StaffListResponse = { staff: rows.map(toMember) };
    return body;
  });

  /** Mark one staff member active or inactive. */
  app.patch('/api/staff/:id', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { active } = staffUpdateSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ active: boolean }>(
        `SELECT active FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rows[0]) throw notFound();
      if (rows[0].active === active) return;
      await tx.query(`UPDATE staff SET active = $2 WHERE id = $1`, [id, active]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['active'], active },
      });
    });
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  /** App accounts that can be linked to staff (Staff page picker). */
  app.get('/api/staff/linkable-users', { preHandler: requirePermission(db, 'staff.edit') }, async () => {
    const { rows } = await db.query<{ id: string; name: string; email: string; role: 'owner' | 'admin' | 'staff' }>(
      `SELECT id, name, email, role FROM users WHERE deleted_at IS NULL AND is_active ORDER BY lower(name), id`,
    );
    const body: StaffLinkableUsersResponse = { users: rows };
    return body;
  });

  /**
   * Link a staff member to an app account (or unlink with null). A Staff-role account then sees
   * that staff member's sessions. Takes effect on the account's next request.
   */
  app.put('/api/staff/:id/user', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { userId } = staffUserLinkSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ user_id: string | null }>(
        `SELECT user_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rows[0]) throw notFound();
      if (rows[0].user_id === userId) return;
      if (userId) {
        const { rowCount } = await tx.query(`SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL AND is_active`, [userId]);
        if (!rowCount) throw new HttpError(404, 'not_found', 'That account no longer exists or is turned off. Reload the list.');
      }
      await tx.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [id, userId]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.updated',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { changed: ['user'], userId, previousUserId: rows[0].user_id },
      });
    });
    const { rows } = await db.query<Row>(`${SELECT} AND s.id = $3`, [ws, STAFF_RECENT_DAYS, id]);
    return toMember(rows[0]!);
  });

  /** Mark many staff active or inactive. One transaction; a missing id changes nothing. */
  app.post('/api/staff/bulk-update', { preHandler: requirePermission(db, 'staff.edit') }, async (req) => {
    const { ids: rawIds, active } = staffBulkUpdateSchema.parse(req.body);
    const ids = [...new Set(rawIds)];
    return withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string; active: boolean }>(
        `SELECT id, active FROM staff WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) ORDER BY id FOR UPDATE`,
        [ids, ws],
      );
      if (rows.length !== ids.length) throw new HttpError(404, 'not_found', 'Some of these staff no longer exist. Reload the list.');
      const change = rows.filter((r) => r.active !== active).map((r) => r.id);
      if (change.length) await tx.query(`UPDATE staff SET active = $2 WHERE id = ANY($1::uuid[])`, [change, active]);
      for (const id of change) {
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'staff.updated',
          outcome: 'success',
          entityType: 'staff',
          entityId: id,
          metadata: { changed: ['active'], active, via: 'bulk' },
        });
      }
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'staff.bulk_updated',
        outcome: 'success',
        entityType: 'staff',
        metadata: { requested: ids.length, updated: change.length, active },
      });
      const body: StaffBulkResult = { updated: change.length, unchanged: ids.length - change.length };
      return body;
    });
  });
}
