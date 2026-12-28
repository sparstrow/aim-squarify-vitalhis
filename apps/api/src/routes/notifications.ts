import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  can,
  NOTIFICATIONS_PAGE_MAX,
  notificationsQuerySchema,
  notificationSettingsUpdateSchema,
  NOTIFICATION_SETTING_KINDS,
  type Notification,
  type NotificationSettings,
  type StaffLeftAccount,
  type NotificationResolution,
  type NotificationsResponse,
  type NotificationsSummary,
  type ServicePause,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission, requireSettingsView } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import { pausesJson } from '../lib/service-hold.ts';

/**
 * Notifications (see packages/shared/src/notifications.ts). Each user sees the ones about profiles
 * they may read: clients with clients.read, staff with staff.read. "Open" = not resolved and not
 * dismissed by this user; "closed" = resolved or dismissed by them (the history).
 */

const idParams = z.object({ id: z.string().uuid() });
const READ = ['clients.read', 'staff.read'] as const;

/** Subject types the user may see, as a SQL-ready array. */
function visibleTypes(req: FastifyRequest): string[] {
  const granted = req.auth!.user.permissions;
  return [...(can(granted, 'clients.read') ? ['client'] : []), ...(can(granted, 'staff.read') ? ['staff'] : [])];
}

const OPEN = `n.resolved_at IS NULL AND NOT EXISTS (SELECT 1 FROM notification_dismissals d WHERE d.notification_id = n.id AND d.user_id = $3)`;
const SCOPE = `n.deleted_at IS NULL AND n.workspace_id = ANY($1::text[]) AND n.subject_type = ANY($2::text[])`;

interface Row {
  id: string;
  created_at: Date;
  subject_type: 'client' | 'staff';
  subject_id: string;
  subject_name: string | null;
  kind: Notification['kind'];
  details: { lastDay: string; resumeOn?: string; account?: StaffLeftAccount; accountTurnedOff?: boolean; sessions?: number; firstOn?: string; lastOn?: string } | null;
  service_id: string | null;
  service_name: string | null;
  link_source: 'user' | 'sessions' | null;
  link_sessions: number | null;
  link_last_session_at: Date | null;
  link_added_at: Date | null;
  resolved_at: Date | null;
  resolution: NotificationResolution;
  resolved_by_name: string | null;
  dismissed_at: Date | null;
  pauses: ServicePause[] | null;
}

async function loadSettings(q: DbClient): Promise<NotificationSettings> {
  const { rows } = await q.query<{ kind: string; enabled: boolean }>(`SELECT kind, enabled FROM notification_settings`);
  const saved = new Map(rows.map((r) => [r.kind, r.enabled]));
  return { settings: Object.fromEntries(NOTIFICATION_SETTING_KINDS.map((k) => [k, saved.get(k) ?? true])) as NotificationSettings['settings'] };
}

export async function notificationRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  const ws = config.clockify.workspaceIds;

  /** The bell's count. Ids and counts only, so not audited. */
  app.get('/api/notifications/summary', { preHandler: requirePermission(db, READ) }, async (req) => {
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM notifications n WHERE ${SCOPE} AND ${OPEN}`, [
      ws,
      visibleTypes(req),
      req.auth!.user.id,
    ]);
    const body: NotificationsSummary = { open: rows[0]!.n };
    return body;
  });

  /** Open or closed notifications, newest first. Names clients, so audited. */
  app.post('/api/notifications/query', { preHandler: requirePermission(db, READ) }, async (req) => {
    const { status } = notificationsQuerySchema.parse(req.body);
    const { rows } = await db.query<Row>(
      `SELECT n.id, n.kind, n.details, n.created_at, n.subject_type, n.subject_id,
              CASE n.subject_type WHEN 'client' THEN c.name ELSE st.name END AS subject_name,
              n.service_id, sv.name AS service_name,
              l.source AS link_source, l.session_count AS link_sessions, l.last_session_at AS link_last_session_at,
              l.created_at AS link_added_at,
              CASE WHEN n.kind = 'service_resume' AND n.resolved_at IS NULL THEN ${pausesJson('n.subject_id', 'n.service_id')} END AS pauses,
              n.resolved_at, n.resolution, ru.name AS resolved_by_name, d.dismissed_at
         FROM notifications n
         LEFT JOIN services sv ON sv.id = n.service_id
         LEFT JOIN clients c ON n.subject_type = 'client' AND c.id = n.subject_id
         LEFT JOIN staff st ON n.subject_type = 'staff' AND st.id = n.subject_id
         LEFT JOIN LATERAL (
           SELECT cs.source, cs.session_count, cs.last_session_at, cs.created_at FROM client_services cs
            WHERE n.subject_type = 'client' AND cs.client_id = n.subject_id AND cs.service_id = n.service_id AND cs.deleted_at IS NULL
           UNION ALL
           SELECT ss.source, ss.session_count, ss.last_session_at, ss.created_at FROM staff_services ss
            WHERE n.subject_type = 'staff' AND ss.staff_id = n.subject_id AND ss.service_id = n.service_id AND ss.deleted_at IS NULL
         ) l ON true
         LEFT JOIN users ru ON ru.id = n.resolved_by
         LEFT JOIN notification_dismissals d ON d.notification_id = n.id AND d.user_id = $3
        WHERE ${SCOPE} AND ${status === 'open' ? OPEN : `NOT (${OPEN})`}
        ORDER BY ${status === 'open' ? 'n.created_at' : 'greatest(n.resolved_at, d.dismissed_at)'} DESC, n.id
        LIMIT $4`,
      [ws, visibleTypes(req), req.auth!.user.id, NOTIFICATIONS_PAGE_MAX + 1],
    );
    const truncated = rows.length > NOTIFICATIONS_PAGE_MAX;
    const list = rows.slice(0, NOTIFICATIONS_PAGE_MAX);
    await writeAudit(db, {
      ...auditContext(req),
      action: 'notifications.viewed',
      outcome: 'success',
      entityType: 'notifications',
      metadata: { status, count: list.length },
    });
    const body: NotificationsResponse = {
      truncated,
      notifications: list.map((r) => ({
        id: r.id,
        kind: r.kind,
        createdAt: r.created_at.toISOString(),
        subject: { type: r.subject_type, id: r.subject_id, name: r.subject_name ?? 'Removed profile' },
        service: r.service_id ? { id: r.service_id, name: r.service_name! } : null,
        left:
          (r.kind === 'staff_left' || r.kind === 'client_left') && r.details
            ? { lastDay: r.details.lastDay, account: r.details.account ?? (r.details.accountTurnedOff ? 'turned_off' : 'none') }
            : null,
        resumeOn: r.kind === 'service_resume' ? (r.details?.resumeOn ?? null) : null,
        pause: r.pauses?.find((p) => p.resumedOn === null) ?? null,
        notOffered: r.kind === 'service_not_offered' && r.details ? { sessions: r.details.sessions!, firstOn: r.details.firstOn!, lastOn: r.details.lastOn! } : null,
        link: r.kind === 'service_review' && r.link_source
          ? {
              source: r.link_source,
              sessions: r.link_sessions ?? 0,
              lastSessionAt: r.link_last_session_at?.toISOString() ?? null,
              addedAt: r.link_added_at!.toISOString(),
            }
          : null,
        resolved: r.resolved_at ? { at: r.resolved_at.toISOString(), resolution: r.resolution, by: r.resolved_by_name } : null,
        dismissedAt: r.dismissed_at?.toISOString() ?? null,
      })),
    };
    return body;
  });

  // ─── Notification settings (Settings page): clinic-wide, owners and admins ───

  const manage = requireAllPermissions(db, ['users.manage', 'settings.access']);
  app.get('/api/notification-settings', { preHandler: requireSettingsView(db, ['users.manage', 'settings.access']) }, async () => loadSettings(db));

  app.put('/api/notification-settings', { preHandler: manage }, async (req) => {
    const { settings } = notificationSettingsUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const cur = await loadSettings(tx);
      const changed = NOTIFICATION_SETTING_KINDS.filter((k) => settings[k] !== undefined && settings[k] !== cur.settings[k]);
      for (const k of changed) {
        await tx.query(
          `INSERT INTO notification_settings (kind, enabled, updated_by) VALUES ($1, $2, $3)
           ON CONFLICT (kind) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [k, settings[k], req.auth!.user.id],
        );
      }
      if (changed.length) {
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'notification_settings.updated',
          outcome: 'success',
          entityType: 'notification_settings',
          metadata: { changed, enabled: changed.filter((k) => settings[k]) },
        });
      }
      return loadSettings(tx);
    });
  });

  /** Close a notification for the signed-in user only. It stays in their history. */
  app.post('/api/notifications/:id/dismiss', { preHandler: requirePermission(db, READ) }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { rows } = await db.query<{ id: string }>(`SELECT n.id FROM notifications n WHERE n.id = $4 AND ${SCOPE} AND $3::uuid IS NOT NULL`, [
      ws,
      visibleTypes(req),
      req.auth!.user.id,
      id,
    ]);
    if (!rows[0]) throw new HttpError(404, 'not_found', 'This notification no longer exists. Reload the page.');
    const inserted = await db.query(
      `INSERT INTO notification_dismissals (notification_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [id, req.auth!.user.id],
    );
    if (inserted.rowCount) {
      await writeAudit(db, { ...auditContext(req), action: 'notification.dismissed', outcome: 'success', entityType: 'notifications', entityId: id });
    }
    return { dismissed: true };
  });
}
