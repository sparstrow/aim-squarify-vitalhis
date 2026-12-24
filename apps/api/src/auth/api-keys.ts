import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { API_KEY_MAX_DAYS, API_KEY_PERMISSIONS, API_KEY_PREFIX, type Permission, type Role } from '@vitalhis/shared';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { effectivePermissions, rolePermissionsSql } from './permissions.ts';
import { hashToken, type AuthedUser } from './sessions.ts';

/**
 * API keys: a trusted program uses the API as one named account (docs/api-keys). Only the SHA-256
 * of a key is stored. What a key can do is the overlap of the permissions it was made with and what
 * its account's role allows right now, so turning the account off or narrowing its role narrows
 * the key too.
 */

/** Characters of the key (after the prefix) kept in plain text, so a key can be recognised in a list. */
const SHOWN_CHARS = 6;
/** Only refresh last_used_at once a minute, to avoid a write on every request. */
const TOUCH_INTERVAL_SECONDS = 60;

export const newApiKeySchema = z.object({
  /** Email of the account the key acts as. */
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().min(1).max(100),
  permissions: z.array(z.enum(API_KEY_PERMISSIONS)).min(1).default([...API_KEY_PERMISSIONS]),
  expiresInDays: z.number().int().min(1).max(API_KEY_MAX_DAYS).default(90),
});
export type NewApiKey = z.input<typeof newApiKeySchema>;

export class ApiKeyError extends Error {}

export interface CreatedApiKey {
  id: string;
  /** The key itself. Shown once; never stored. */
  key: string;
  keyPrefix: string;
  expiresAt: Date;
  permissions: Permission[];
}

export async function createApiKey(db: Db, input: NewApiKey): Promise<CreatedApiKey> {
  const k = newApiKeySchema.parse(input);
  const secret = randomBytes(32).toString('base64url');
  const key = `${API_KEY_PREFIX}${secret}`;
  const keyPrefix = `${API_KEY_PREFIX}${secret.slice(0, SHOWN_CHARS)}`;
  const permissions = [...new Set(k.permissions)].sort();
  return withTransaction(db, async (tx) => {
    const { rows: users } = await tx.query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1 AND deleted_at IS NULL AND is_active`,
      [k.email],
    );
    const userId = users[0]?.id;
    if (!userId) throw new ApiKeyError('No active account with that email.');
    const { rows } = await tx.query<{ id: string; expires_at: Date }>(
      `INSERT INTO api_keys (user_id, name, key_prefix, key_hash, permissions, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))
       RETURNING id, expires_at`,
      [userId, k.name, keyPrefix, hashToken(key), permissions, k.expiresInDays],
    );
    const row = rows[0]!;
    await writeAudit(tx, {
      actorUserId: null,
      action: 'api_key.created',
      outcome: 'success',
      entityType: 'api_key',
      entityId: row.id,
      metadata: { userId, permissions: permissions.length, expiresInDays: k.expiresInDays, via: 'cli' },
    });
    return { id: row.id, key, keyPrefix, expiresAt: row.expires_at, permissions };
  });
}

/** Revoke a key by its id. Returns false when there's no such key, or it was already revoked. */
export async function revokeApiKey(db: Db, id: string): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false;
  return withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ user_id: string }>(
      `UPDATE api_keys SET revoked_at = now(), updated_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING user_id`,
      [id],
    );
    if (!rows[0]) return false;
    await writeAudit(tx, {
      actorUserId: null,
      action: 'api_key.revoked',
      outcome: 'success',
      entityType: 'api_key',
      entityId: id,
      metadata: { userId: rows[0].user_id, via: 'cli' },
    });
    return true;
  });
}

export interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  email: string;
  permissions: string[];
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export async function listApiKeys(db: DbClient): Promise<ApiKeyRow[]> {
  const { rows } = await db.query<ApiKeyRow>(
    `SELECT k.id, k.name, k.key_prefix AS "keyPrefix", u.email, k.permissions, k.created_at AS "createdAt",
            k.expires_at AS "expiresAt", k.last_used_at AS "lastUsedAt", k.revoked_at AS "revokedAt"
       FROM api_keys k JOIN users u ON u.id = k.user_id
      ORDER BY k.created_at DESC`,
  );
  return rows;
}

export type ApiKeyLookup = { status: 'valid'; keyId: string; user: AuthedUser } | { status: 'invalid' };

/** Find the account for a key sent in `Authorization: Bearer …`. Revoked, expired or off-account keys are invalid. */
export async function lookupApiKey(db: DbClient, key: string): Promise<ApiKeyLookup> {
  if (!key.startsWith(API_KEY_PREFIX)) return { status: 'invalid' };
  const { rows } = await db.query<{
    key_id: string;
    key_permissions: string[];
    stale: boolean;
    id: string;
    email: string;
    name: string;
    role: Role;
    permissions: string[];
  }>(
    `SELECT k.id AS key_id, k.permissions AS key_permissions,
            (k.last_used_at IS NULL OR k.last_used_at <= now() - make_interval(secs => $2)) AS stale,
            u.id, u.email, u.name, u.role, ${rolePermissionsSql('u.role')} AS permissions
       FROM api_keys k
       JOIN users u ON u.id = k.user_id
      WHERE k.key_hash = $1
        AND k.revoked_at IS NULL
        AND (k.expires_at IS NULL OR k.expires_at > now())
        AND u.is_active
        AND u.deleted_at IS NULL`,
    [hashToken(key), TOUCH_INTERVAL_SECONDS],
  );
  const row = rows[0];
  if (!row) return { status: 'invalid' };
  const allowed = new Set<string>(API_KEY_PERMISSIONS);
  const granted = new Set(row.key_permissions.filter((p) => allowed.has(p)));
  const permissions = effectivePermissions(row.role, row.permissions).filter((p) => granted.has(p));
  if (row.stale) await db.query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.key_id]);
  return { status: 'valid', keyId: row.key_id, user: { id: row.id, email: row.email, name: row.name, role: row.role, permissions } };
}
