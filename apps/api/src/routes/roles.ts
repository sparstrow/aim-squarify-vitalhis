import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  ACCESS_AREAS,
  ACCESS_OPS,
  accessLevel,
  DEFAULT_GRANTS,
  grantBlocked,
  LOCKED_ROLES,
  normalizePermissions,
  PERMISSION_GROUPS,
  PERMISSION_INFO,
  PERMISSION_REQUIRES,
  PERMISSIONS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLES,
  rolesUpdateSchema,
  type AccessArea,
  type AccessLevel,
  type AccessOp,
  type Permission,
  type Role,
  type RolesResponse,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission } from '../auth/plugin.ts';
import { effectivePermissions } from '../auth/permissions.ts';
import { clinicToday } from '../lib/clinic-time.ts';
import { HttpError } from '../lib/errors.ts';
import { buildMultiSheetWorkbook, makeSheet, sendXlsx, textCell, type XlsxColumn } from '../lib/xlsx.ts';

const OP_LABELS: Record<AccessOp, string> = {
  create: 'Create',
  read: 'Read',
  update: 'Update',
  delete: 'Delete',
};

const LEVEL_LABELS: Record<AccessLevel, string> = {
  yes: 'Yes',
  own: 'Own only',
  no: 'No',
  'n/a': '',
};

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

export async function rolesRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  // Reading the roles also backs the invite form on staff profiles, so it only needs users.manage;
  // the Roles & access page and every change need Settings access too.
  const view = requirePermission(db, 'users.manage');
  const look = requirePermission(db, ['users.manage', 'settings.read']);
  const manage = requireAllPermissions(db, ['users.manage', 'settings.access']);

  async function refuse(req: FastifyRequest, role: Role, code: string, message: string): Promise<never> {
    await writeAudit(db, { ...auditContext(req), action: 'access.denied', outcome: 'denied', metadata: { permission: 'users.manage', role, reason: code } });
    throw new HttpError(403, code, message);
  }

  app.get('/api/roles', { preHandler: look }, async () => loadRoles(db));

  app.post(
    '/api/roles/export',
    { preHandler: [manage, requirePermission(db, 'data.export')] },
    async (req, reply) => {
      const { roles } = await loadRoles(db);

      interface PermExportRow {
        group: string;
        permission: Permission;
        label: string;
        description: string;
      }
      const permRows: PermExportRow[] = PERMISSION_GROUPS.flatMap((g) =>
        PERMISSIONS.filter((p) => PERMISSION_INFO[p].group === g.key).map((p) => {
          const reqs = PERMISSION_REQUIRES[p];
          const suffix = reqs ? ` Includes ${reqs.map((r) => PERMISSION_INFO[r].label).join(', ').toLowerCase()}.` : '';
          return {
            group: g.label,
            permission: p,
            label: PERMISSION_INFO[p].label,
            description: `${PERMISSION_INFO[p].hint}${suffix}`,
          };
        }),
      );
      const permColumns: XlsxColumn<PermExportRow>[] = [
        { header: 'Group', width: 24, cell: (r) => textCell(r.group) },
        { header: 'Permission', width: 28, cell: (r) => textCell(r.label) },
        { header: 'Description', width: 56, cell: (r) => textCell(r.description) },
        ...roles.map<XlsxColumn<PermExportRow>>((role) => ({
          header: role.label,
          width: 14,
          cell: (r) => textCell(role.permissions.includes(r.permission) ? 'Yes' : 'No'),
        })),
      ];

      interface CrudExportRow {
        area: AccessArea;
        op: AccessOp;
        covers: string;
      }
      const crudRows: CrudExportRow[] = ACCESS_AREAS.flatMap((area) =>
        ACCESS_OPS.filter((op) => area.ops[op]).map((op) => ({
          area,
          op,
          covers: area.ops[op]!.label,
        })),
      );
      const crudColumns: XlsxColumn<CrudExportRow>[] = [
        { header: 'Area', width: 24, cell: (r) => textCell(r.area.label) },
        { header: 'Operation', width: 12, cell: (r) => textCell(OP_LABELS[r.op]) },
        { header: 'What it covers', width: 48, cell: (r) => textCell(r.covers) },
        ...roles.map<XlsxColumn<CrudExportRow>>((role) => ({
          header: role.label,
          width: 14,
          cell: (r) => textCell(LEVEL_LABELS[accessLevel(role.permissions, r.area, r.op)]),
        })),
      ];

      const buffer = await buildMultiSheetWorkbook([
        makeSheet('Permissions', permColumns, permRows),
        makeSheet('CRUD', crudColumns, crudRows),
      ]);

      await writeAudit(db, {
        ...auditContext(req),
        action: 'roles.exported',
        outcome: 'success',
        entityType: 'roles',
        metadata: {
          count: permRows.length,
          scope: 'all',
          columns: ['group', 'permission', 'description', ...roles.map((r) => r.role)],
          roles: roles.length,
          crudRows: crudRows.length,
        },
      });

      return sendXlsx(reply, `roles-${clinicToday(config.timeZone)}.xlsx`, buffer);
    },
  );

  /** Replace what the given roles can do. Required permissions are added (e.g. edit needs see). */
  app.put('/api/roles', { preHandler: manage }, async (req) => {
    const { grants } = rolesUpdateSchema.parse(req.body);
    const me = req.auth!.user;
    const changes = Object.entries(grants).filter((e): e is [Role, Permission[]] => e[1] !== undefined);
    if (changes.length === 0) throw new HttpError(400, 'validation_error', 'Pick a change.');

    for (const [role, permissions] of changes) {
      if (LOCKED_ROLES.includes(role)) await refuse(req, role, 'role_locked', `${ROLE_LABELS[role]} always has full access.`);
      if (role === me.role && !(permissions.includes('users.manage') && permissions.includes('settings.access'))) {
        await refuse(
          req,
          role,
          'self_lockout',
          `You can't take "${PERMISSION_INFO['users.manage'].label}" or "${PERMISSION_INFO['settings.access'].label}" away from your own role. Ask another owner or admin.`,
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
        for (const p of [...added, ...removed] as Permission[]) {
          const why = grantBlocked(me, role, p);
          if (why === 'never') await refuse(req, role, 'never_granted', `${ROLE_LABELS[role]} can never have "${PERMISSION_INFO[p].label}".`);
          if (why === 'not_held') await refuse(req, role, 'billing_only', `You can't change "${PERMISSION_INFO[p].label}" because you don't have it yourself.`);
        }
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
