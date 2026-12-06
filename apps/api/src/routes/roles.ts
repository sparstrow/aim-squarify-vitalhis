import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  DEFAULT_GRANTS,
  LOCKED_ROLES,
  normalizePermissions,
  PERMISSION_INFO,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLES,
  rolesUpdateSchema,
  type Permission,
  type Role,
  type RolesResponse,
} from '@vitalhis/shared';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission } from '../auth/plugin.ts';
import { effectivePermissions } from '../auth/permissions.ts';
import { HttpError } from '../lib/errors.ts';

/**
 * Roles & access page: what each role can do, stored in role_permissions and read on every request.
 * Owner and admin only (users.manage). The Owner role can't be edited, and nobody can take
 * users.manage away from their own role, so the clinic can't lock itself out.
 * Permission keys and role keys aren't PHI; every change is audited with what was added and removed.
 */

async function loadRoles(db: DbClient): Promise<RolesResponse> {
  const { rows } = await db.query<{ key: Role; permissions: string[]; accounts: number }>(
    `SELECT r.key,
            ARRAY(SELECT rp.permission FROM role_permissions rp WHERE rp.role = r.key) AS permissions,
            (SELECT count(*)::int FROM users u WHERE u.role = r.key AND u.is_active AND u.deleted_at IS NULL) AS accounts
       FROM roles r`,
  );
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    roles: ROLES.filter((role) => byKey.has(role)).map((role) => {
      const row = byKey.get(role)!;
      return {
        role,
        label: ROLE_LABELS[role],
        description: ROLE_DESCRIPTIONS[role],
        permissions: effectivePermissions(role, row.permissions),
        defaults: [...DEFAULT_GRANTS[role]],
        locked: LOCKED_ROLES.includes(role),
        accounts: row.accounts,
      };
    }),
  };
}

export async function rolesRoutes(app: FastifyInstance, { db }: { db: Db }) {
  const manage = requirePermission(db, 'users.manage');

  async function refuse(req: FastifyRequest, role: Role, code: string, message: string): Promise<never> {
    await writeAudit(db, { ...auditContext(req), action: 'access.denied', outcome: 'denied', metadata: { permission: 'users.manage', role, reason: code } });
    throw new HttpError(403, code, message);
  }

  app.get('/api/roles', { preHandler: manage }, async () => loadRoles(db));

  /** Replace what the given roles can do. Required permissions are added (e.g. edit needs see). */
  app.put('/api/roles', { preHandler: manage }, async (req) => {
    const { grants } = rolesUpdateSchema.parse(req.body);
    const me = req.auth!.user;
    const changes = Object.entries(grants).filter((e): e is [Role, Permission[]] => e[1] !== undefined);
    if (changes.length === 0) throw new HttpError(400, 'validation_error', 'Pick a change.');

    for (const [role, permissions] of changes) {
      if (LOCKED_ROLES.includes(role)) await refuse(req, role, 'role_locked', `${ROLE_LABELS[role]} always has full access.`);
      if (role === me.role && !permissions.includes('users.manage')) {
        await refuse(
          req,
          role,
          'self_lockout',
          `You can't take "${PERMISSION_INFO['users.manage'].label}" away from your own role. Ask another owner or admin.`,
        );
      }
    }

    return withTransaction(db, async (tx) => {
      // One change at a time: two people saving at once can't interleave.
      await tx.query(`SELECT 1 FROM roles WHERE key = ANY($1::text[]) FOR UPDATE`, [changes.map(([r]) => r)]);
      for (const [role, requested] of changes) {
        const next = normalizePermissions(requested);
        const { rows } = await tx.query<{ permission: string }>(`SELECT permission FROM role_permissions WHERE role = $1`, [role]);
        const current = new Set(rows.map((r) => r.permission));
        const added = next.filter((p) => !current.has(p));
        const removed = [...current].filter((p) => !(next as string[]).includes(p)).sort();
        if (added.length === 0 && removed.length === 0) continue;

        await tx.query(`DELETE FROM role_permissions WHERE role = $1 AND permission <> ALL($2::text[])`, [role, next]);
        await tx.query(
          `INSERT INTO role_permissions (role, permission, granted_by)
           SELECT $1, p, $3 FROM unnest($2::text[]) AS p
           ON CONFLICT DO NOTHING`,
          [role, added, me.id],
        );
        await writeAudit(tx, {
          ...auditContext(req),
          action: 'role.permissions_changed',
          outcome: 'success',
          entityType: 'role',
          entityId: role,
          metadata: { role, added, removed },
        });
      }
      return loadRoles(tx);
    });
  });
}
