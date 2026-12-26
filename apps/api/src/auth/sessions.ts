import { createHash, randomBytes } from 'node:crypto';
import { DEFAULT_IDLE_SIGN_OUT, type Permission, type Role } from '@vitalhis/shared';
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

/** The clinic's inactivity limit in minutes (Settings → Sign-in security); 0 = off. */
const IDLE_MINUTES_SQL = `coalesce((SELECT idle_sign_out_minutes FROM clinic_settings WHERE id), ${DEFAULT_IDLE_SIGN_OUT})`;
/**
 * SQL: is this sign-in over by time: no activity for longer than the clinic allows, or past the longest
 * sign-in (SESSION_MAX_HOURS)? With the clinic's limit off, neither ends it.
 */
export const sessionOverSql = (alias: string) =>
  `(${IDLE_MINUTES_SQL} > 0 AND (${alias}.expires_at <= now() OR ${alias}.last_seen_at <= now() - make_interval(mins => ${IDLE_MINUTES_SQL})))`;

export async function loadIdleTimeoutSeconds(db: DbClient): Promise<number | null> {
  const { rows } = await db.query<{ minutes: number }>(`SELECT ${IDLE_MINUTES_SQL} AS minutes`);
  return rows[0]!.minutes * 60 || null;
}

export type SessionLookup =
  | { status: 'valid'; tokenHash: string; user: AuthedUser }
  /** The session existed but timed out from inactivity or hit its hard cap. */
  | { status: 'expired'; tokenHash: string; user: AuthedUser }
  | { status: 'invalid' };

/** Only refresh last_seen_at once a minute, to avoid a write on every request. */
const TOUCH_INTERVAL_SECONDS = 60;

export async function lookupSession(db: DbClient, token: string): Promise<SessionLookup> {
  const tokenHash = hashToken(token);
  const { rows } = await db.query<
    Omit<AuthedUser, 'permissions'> & { permissions: string[]; expired: boolean; stale: boolean }
  >(
    `SELECT u.id, u.email, u.name, u.role, ${rolePermissionsSql('u.role')} AS permissions,
            ${sessionOverSql('s')} AS expired,
            (s.last_seen_at <= now() - make_interval(secs => $2)) AS stale
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1
        AND s.revoked_at IS NULL
        AND u.is_active
        AND u.deleted_at IS NULL`,
    [tokenHash, TOUCH_INTERVAL_SECONDS],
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
