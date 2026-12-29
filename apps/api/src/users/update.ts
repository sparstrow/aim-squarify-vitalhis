import { passwordSchema } from '@vitalhis/shared';
import { z } from 'zod';
import { withTransaction, type Db } from '../db/pool.ts';
import { writeAudit } from '../audit/audit.ts';
import { hashPassword } from '../auth/password.ts';
import { revokeResetLinks } from './invites.ts';

export const credentialsSchema = z.object({
  /** Current email of the account to change. */
  from: z.string().trim().toLowerCase().email().max(254),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
});

/**
 * Change an account's sign-in email and password. Clears any lockout and revokes
 * every open session so the old credentials stop working immediately.
 * Returns false when no active account has the `from` email.
 */
export async function changeCredentials(
  db: Db,
  input: { from: string; email: string; password: string },
  changedBy: { userId: string | null; via: 'cli' | 'app' },
): Promise<boolean> {
  const c = credentialsSchema.parse(input);
  const passwordHash = await hashPassword(c.password);
  return withTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ id: string; email_changed: boolean }>(
      `UPDATE users
          SET email = $2, password_hash = $3, failed_login_count = 0, locked_until = NULL
        WHERE email = $1 AND deleted_at IS NULL
        RETURNING id, ($1 <> $2) AS email_changed`,
      [c.from, c.email, passwordHash],
    );
    const row = rows[0];
    if (!row) return false;
    await revokeResetLinks(tx, row.id);
    const { rowCount } = await tx.query(
      `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [row.id],
    );
    await writeAudit(tx, {
      actorUserId: changedBy.userId,
      action: 'user.credentials_changed',
      outcome: 'success',
      entityType: 'user',
      entityId: row.id,
      metadata: { emailChanged: row.email_changed, sessionsRevoked: rowCount ?? 0, via: changedBy.via },
    });
    return true;
  });
}
