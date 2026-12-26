import type { FastifyInstance } from 'fastify';
import {
  allowedTo,
  APPOINTMENT_READ_PERMISSIONS,
  MY_NOTIFICATION_SESSIONS_MAX,
  MY_NOTIFICATIONS_MAX,
  myNotificationSettingsUpdateSchema,
  myNotificationsReadSchema,
  type MyHoursNotice,
  type MyNotificationKind,
  type MyNotificationSettingsResponse,
  type MyNotificationsResponse,
  type MyNotificationsSummary,
  type MyTimeOffNotice,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAuth } from '../auth/plugin.ts';
import { loadMySettings, type StoredPlace, type StoredSession } from '../lib/my-notifications.ts';

/**
 * One's own notifications and what one wants to be told about. Every query is limited to the signed-in
 * account, so signing in is all it takes; sessions are left out for someone who may no longer see them.
 */
export async function myNotificationRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const own = { preHandler: requireAuth };
  const kinds = (permissions: Parameters<typeof allowedTo>[0]): MyNotificationKind[] => [
    ...(allowedTo(permissions, APPOINTMENT_READ_PERMISSIONS) ? (['session_booked', 'session_changed', 'session_cancelled'] as const) : []),
    'time_off',
    'hours',
  ];
  const MINE = `n.user_id = $1 AND n.kind = ANY($2::text[]) AND n.deleted_at IS NULL`;

  /** The bell's count. Not audited. */
  app.get('/api/my-notifications/summary', own, async (req) => {
    const { user } = req.auth!;
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM user_notifications n WHERE ${MINE} AND n.read_at IS NULL`, [user.id, kinds(user.permissions)]);
    return { unread: rows[0]!.n } satisfies MyNotificationsSummary;
  });

  /** Newest first. Names clients, so audited. */
  app.get('/api/my-notifications', own, async (req) => {
    const { user } = req.auth!;
    const { rows } = await db.query<{ id: string; kind: MyNotificationKind; details: object; created_at: Date; read_at: Date | null }>(
      `SELECT n.id, n.kind, n.details, n.created_at, n.read_at FROM user_notifications n WHERE ${MINE} ORDER BY n.created_at DESC, n.id LIMIT $3`,
      [user.id, kinds(user.permissions), MY_NOTIFICATIONS_MAX + 1],
    );
    const list = rows.slice(0, MY_NOTIFICATIONS_MAX).map((r) => ({ ...r, stored: 'sessions' in r.details ? (r.details.sessions as StoredSession[]) : [] }));
    const shown = (s: StoredSession[]) => s.slice(0, MY_NOTIFICATION_SESSIONS_MAX);
    const projects = [...new Set(list.flatMap((r) => shown(r.stored).flatMap((s) => [s.now.projectId, s.was?.projectId]).filter((p): p is string => !!p)))];
    const { rows: names } = projects.length
      ? await db.query<{ id: string; name: string }>(
          `SELECT p.id, coalesce((SELECT c.name FROM clients c WHERE c.clockify_project_id = p.id AND c.workspace_id = ANY($2::text[]) AND c.deleted_at IS NULL LIMIT 1),
                                 (SELECT e.project_name FROM clockify_time_entries e WHERE e.clockify_project_id = p.id AND e.workspace_id = ANY($2::text[]) ORDER BY e.start_at DESC LIMIT 1), '') AS name
             FROM unnest($1::text[]) AS p(id)`,
          [projects, config.clockify.workspaceIds],
        )
      : { rows: [] };
    const nameOf = new Map(names.map((n) => [n.id, n.name || null]));
    const place = (p: StoredPlace) => ({ start: new Date(p.start).toISOString(), end: p.end && new Date(p.end).toISOString(), client: (p.projectId && nameOf.get(p.projectId)) || null, service: p.service, location: p.location, room: p.room });
    await writeAudit(db, { ...auditContext(req), action: 'my_notifications.viewed', outcome: 'success', entityType: 'user', entityId: user.id, metadata: { count: list.length } });
    return {
      truncated: rows.length > MY_NOTIFICATIONS_MAX,
      notifications: list.map((r) => ({
        id: r.id,
        kind: r.kind,
        createdAt: r.created_at.toISOString(),
        readAt: r.read_at?.toISOString() ?? null,
        sessions: shown(r.stored).map((s) => ({ id: s.id, change: s.change, ...place(s.now), was: s.was && place(s.was) })),
        total: r.stored.length,
        timeOff: r.kind === 'time_off' ? (r.details as MyTimeOffNotice) : null,
        hours: r.kind === 'hours' ? (r.details as MyHoursNotice) : null,
      })),
    } satisfies MyNotificationsResponse;
  });

  app.post('/api/my-notifications/read', own, async (req) => {
    const { ids } = myNotificationsReadSchema.parse(req.body ?? {});
    const { user } = req.auth!;
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(`UPDATE user_notifications n SET read_at = now() WHERE ${MINE} AND n.read_at IS NULL AND ($3::uuid[] IS NULL OR n.id = ANY($3::uuid[]))`, [
        user.id,
        kinds(user.permissions),
        ids ?? null,
      ]);
      if (rowCount) await writeAudit(tx, { ...auditContext(req), action: 'my_notifications.read', outcome: 'success', entityType: 'user', entityId: user.id, metadata: { count: rowCount } });
    });
    return { read: true };
  });

  const settings = async (q: DbClient, userId: string): Promise<MyNotificationSettingsResponse> => {
    const { rowCount } = await q.query(`SELECT 1 FROM staff WHERE user_id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`, [userId, config.clockify.workspaceIds]);
    return { ...(await loadMySettings(q, userId)), linked: !!rowCount };
  };
  app.get('/api/my-notifications/settings', own, async (req) => settings(db, req.auth!.user.id));

  app.put('/api/my-notifications/settings', own, async (req) => {
    const input = myNotificationSettingsUpdateSchema.parse(req.body);
    const userId = req.auth!.user.id;
    return withTransaction(db, async (tx) => {
      // Locks the row, so two quick changes don't undo each other.
      await tx.query(`INSERT INTO user_notification_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET user_id = excluded.user_id`, [userId]);
      const cur = await loadMySettings(tx, userId);
      const levels = { ...cur.levels, ...input.levels };
      const quiet = input.quiet ?? cur.quiet;
      await tx.query(`UPDATE user_notification_settings SET levels = $2, quiet = $3, quiet_from = $4::time, quiet_to = $5::time WHERE user_id = $1`, [userId, JSON.stringify(levels), quiet.on, quiet.from, quiet.to]);
      const changed = [
        ...(Object.keys(levels) as (keyof typeof levels)[]).filter((k) => levels[k] !== cur.levels[k]),
        ...(JSON.stringify(quiet) !== JSON.stringify(cur.quiet) ? ['quiet'] : []),
      ];
      if (changed.length) await writeAudit(tx, { ...auditContext(req), action: 'my_notifications.settings_changed', outcome: 'success', entityType: 'user', entityId: userId, metadata: { changed } });
      return settings(tx, userId);
    });
  });
}
