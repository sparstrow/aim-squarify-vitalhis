import { ALL_PERMISSIONS, LOCKED_ROLES, NEVER_GRANTED, PERMISSIONS, type Permission, type Role } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/**
 * SQL for a role's permissions as a text[]: `$param` (or a column) is the role key. Used inside the
 * session lookup so permissions are read fresh on every request; a change on the Roles & access
 * page applies on everyone's next request.
 */
export function rolePermissionsSql(roleExpr: string): string {
  return `ARRAY(SELECT rp.permission FROM role_permissions rp WHERE rp.role = ${roleExpr} ORDER BY rp.permission)`;
}

/** Known permissions only; the owner always holds everything, and some roles never hold some (NEVER_GRANTED). */
export function effectivePermissions(role: Role, stored: readonly string[]): Permission[] {
  if (LOCKED_ROLES.includes(role)) return [...ALL_PERMISSIONS];
  const set = new Set(stored);
  return PERMISSIONS.filter((p) => set.has(p) && !NEVER_GRANTED[role]?.includes(p));
}

export async function loadPermissions(db: DbClient, role: Role): Promise<Permission[]> {
  const { rows } = await db.query<{ permissions: string[] }>(`SELECT ${rolePermissionsSql('$1')} AS permissions`, [role]);
  return effectivePermissions(role, rows[0]?.permissions ?? []);
}
