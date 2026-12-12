import { createHash, randomBytes } from 'node:crypto';
import type { Permission, Role } from '@vitalhis/shared';
import { effectivePermissions, rolePermissionsSql } from './permissions.ts';
import type { Config } from '../config.ts';
import type { DbClient } from '../db/pool.ts';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createSession(
  db: DbClient,
  config: Config,
  userId: string,
  meta: { ip: string | null; userAgent: string | null },
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, ip_address, user_agent)
     VALUES ($1, $2, now() + make_interval(secs => $3), $4, $5)`,
    [hashToken(token), userId, config.session.maxSeconds, meta.ip, meta.userAgent?.slice(0, 512) ?? null],
  );
  return token;
}

export interface AuthedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** What the role can do right now (Roles & access page). */
  permissions: Permission[];
}

export type SessionLookup =
  | { status: 'valid'; tokenHash: string; user: AuthedUser }
  /** The session existed but timed out from inactivity or hit its hard cap. */
  | { status: 'expired'; tokenHash: string; user: AuthedUser }
  | { status: 'invalid' };

/** Only refresh last_seen_at once a minute, to avoid a write on every request. */
const TOUCH_INTERVAL_SECONDS = 60;

export async function lookupSession(db: DbClient, config: Config, token: string): Promise<SessionLookup> {
  const tokenHash = hashToken(token);
  const { rows } = await db.query<
    Omit<AuthedUser, 'permissions'> & { permissions: string[]; expired: boolean; stale: boolean }
  >(
    `SELECT u.id, u.email, u.name, u.role, ${rolePermissionsSql('u.role')} AS permissions,
            (s.expires_at <= now() OR s.last_seen_at <= now() - make_interval(secs => $2)) AS expired,
            (s.last_seen_at <= now() - make_interval(secs => $3)) AS stale
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND u.is_active
        AND u.deleted_at IS NULL`,
    [tokenHash, config.session.idleSeconds, TOUCH_INTERVAL_SECONDS],
  );
  const row = rows[0];
  if (!row) return { status: 'invalid' };
  const user: AuthedUser = { id: row.id, email: row.email, name: row.name, role: row.role, permissions: effectivePermissions(row.role, row.permissions) };
  if (row.expired) {
    await revokeSession(db, tokenHash);
    return { status: 'expired', tokenHash, user };
  }
  if (row.stale) {
    await db.query('UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1', [tokenHash]);
  }
  return { status: 'valid', tokenHash, user };
}

export async function revokeSession(db: DbClient, tokenHash: string): Promise<void> {
  await db.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash]);
}
