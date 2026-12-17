import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { canAssignRole, INVITE_TTL_DAYS, type Role } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db, DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { loadPermissions } from '../auth/permissions.ts';
import { hashToken } from '../auth/sessions.ts';
import { HttpError } from '../lib/errors.ts';
import type { Mailer } from '../mail/mailer.ts';

/** Shared by staff invites (routes/access.ts) and accounts made on the Users page (routes/users.ts). */

/** Refuse (and audit) giving or changing a role the actor may not touch. */
export async function needRole(db: Db, req: FastifyRequest, role: Role) {
  if (canAssignRole(req.auth!.user, role, await loadPermissions(db, role))) return;
  await writeAudit(db, { ...auditContext(req), action: 'access.denied', outcome: 'denied', metadata: { permission: 'users.manage', role } });
  if (role === 'owner') throw new HttpError(403, 'owner_only', 'Only an owner can give or change Owner access.');
  throw new HttpError(403, 'billing_only', 'This role sees dollar values, so only someone who sees them too can give it or change its accounts.');
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The invite email: a link only, no names or PHI. */
function inviteEmail(link: string) {
  const text = [
    'You have been invited to VitalHIS, the clinic app for Aim Pediatric Therapy.',
    '',
    'Open this link to set up your account and choose a password:',
    link,
    '',
    `The link works once and expires in ${INVITE_TTL_DAYS} days. If you weren't expecting this email, you can ignore it.`,
  ].join('\n');
  const html = `<p>You have been invited to VitalHIS, the clinic app for Aim Pediatric Therapy.</p>
<p><a href="${escapeHtml(link)}">Set up your account</a></p>
<p>The link works once and expires in ${INVITE_TTL_DAYS} days. If you weren't expecting this email, you can ignore it.</p>`;
  return { subject: 'Your VitalHIS invite', text, html };
}

/**
 * Make a one-time link for a staff member (accepting makes their account) or for an account (accepting
 * sets its password), cancel the open one it replaces, and email it. Only the token's hash is stored.
 */
export async function issueInvite(
  tx: DbClient,
  deps: { config: Config; mailer: Mailer | null; req: FastifyRequest },
  target: { staffId: string } | { userId: string },
  to: { email: string; role: Role },
): Promise<{ inviteId: string; link: string; emailSent: boolean; replaced: boolean }> {
  const { config, mailer, req } = deps;
  const staffId = 'staffId' in target ? target.staffId : null;
  const userId = 'userId' in target ? target.userId : null;
  const token = randomBytes(32).toString('base64url');
  const link = `${config.appUrl}/accept-invite#token=${token}`;

  const { rowCount: replaced } = await tx.query(
    `UPDATE user_invites SET revoked_at = now() WHERE (staff_id = $1 OR user_id = $2) AND accepted_at IS NULL AND revoked_at IS NULL`,
    [staffId, userId],
  );
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO user_invites (staff_id, user_id, email, role, token_hash, invited_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) RETURNING id`,
    [staffId, userId, to.email, to.role, hashToken(token), req.auth!.user.id, INVITE_TTL_DAYS],
  );

  let emailSent = false;
  if (mailer) {
    try {
      await mailer.send({ to: to.email, ...inviteEmail(link) });
      emailSent = true;
    } catch (err) {
      // The error type only: messages can echo the address.
      req.log.warn({ err: { type: (err as Error).name } }, 'invite email could not be sent');
    }
  }
  return { inviteId: rows[0]!.id, link, emailSent, replaced: (replaced ?? 0) > 0 };
}

/** Change an account's role, or turn it off / on (turning it off ends its sessions), with its audit events. */
export async function changeAccount(
  tx: DbClient,
  req: FastifyRequest,
  account: { id: string; role: Role; isActive: boolean },
  change: { role?: Role; isActive?: boolean },
  extra: Record<string, string> = {},
) {
  const ctx = { ...auditContext(req), outcome: 'success' as const, entityType: 'user', entityId: account.id };
  if (change.role && change.role !== account.role) {
    await tx.query(`UPDATE users SET role = $2 WHERE id = $1`, [account.id, change.role]);
    await writeAudit(tx, { ...ctx, action: 'user.role_changed', metadata: { from: account.role, to: change.role, ...extra } });
  }
  if (change.isActive !== undefined && change.isActive !== account.isActive) {
    await tx.query(`UPDATE users SET is_active = $2 WHERE id = $1`, [account.id, change.isActive]);
    if (change.isActive) {
      await writeAudit(tx, { ...ctx, action: 'user.reactivated', metadata: extra });
    } else {
      const { rowCount } = await tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [account.id]);
      await writeAudit(tx, { ...ctx, action: 'user.deactivated', metadata: { ...extra, sessionsRevoked: rowCount ?? 0 } });
    }
  }
}
