import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { can, canAssignRole, canManageAccount, INVITE_TTL_DAYS, PASSWORD_RESET_TTL_HOURS, type Role } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db, DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { loadPermissions } from '../auth/permissions.ts';
import { hashToken } from '../auth/sessions.ts';
import { HttpError } from '../lib/errors.ts';
import type { Mailer } from '../mail/mailer.ts';

/** Shared by staff invites (routes/access.ts) and accounts made on the Users page (routes/users.ts). */

async function refuseRole(db: Db, req: FastifyRequest, role: Role, code: string, message: string): Promise<never> {
  await writeAudit(db, { ...auditContext(req), action: 'access.denied', outcome: 'denied', metadata: { permission: 'users.manage', role } });
  if (role === 'owner') throw new HttpError(403, 'owner_only', 'Only an owner can give or change Owner access.');
  throw new HttpError(403, code, message);
}

/** Refuse (and audit) giving a role that can do something the actor can't. */
export async function needRole(db: Db, req: FastifyRequest, role: Role) {
  if (canAssignRole(req.auth!.user, role, await loadPermissions(db, role))) return;
  await refuseRole(db, req, role, 'more_access', 'This role can see or do things you can’t, so someone who has that access has to give it.');
}

/** Nobody changes their own role or turns their own account off. */
export const ownAccess = (role: Role) =>
  new HttpError(403, 'self', `You can't change your own access. Ask ${role === 'owner' ? 'another owner' : 'an owner or someone else who manages accounts'}.`);

/** Refuse (and audit) changing an account whose role the actor may not touch. */
export async function needAccount(db: Db, req: FastifyRequest, role: Role) {
  if (canManageAccount(req.auth!.user, role, await loadPermissions(db, role))) return;
  if (!can(req.auth!.user.permissions, 'users.manage'))
    await refuseRole(db, req, role, 'account_only', 'This changes their app account, so someone who can manage accounts has to do it.');
  await refuseRole(db, req, role, 'billing_only', 'This account sees dollar values, so only someone who sees them too can change it.');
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

/** The password reset email: a link only, no names or PHI. */
function resetEmail(link: string) {
  const expires = `The link works once and expires in ${PASSWORD_RESET_TTL_HOURS} hours.`;
  const ignore = `If you didn't ask for this, you can ignore it: your current password keeps working.`;
  const text = ['A password reset link was made for your VitalHIS account.', '', 'Open this link to choose a new password:', link, '', `${expires} ${ignore}`].join('\n');
  const html = `<p>A password reset link was made for your VitalHIS account.</p>
<p><a href="${escapeHtml(link)}">Choose a new password</a></p>
<p>${expires} ${ignore}</p>`;
  return { subject: 'Reset your VitalHIS password', text, html };
}

/** Stop an account's open password reset link: its password, role or access changed since it was made. */
export const revokeResetLinks = (tx: DbClient, userId: string) =>
  tx.query(`UPDATE user_invites SET revoked_at = now() WHERE user_id = $1 AND purpose = 'reset' AND accepted_at IS NULL AND revoked_at IS NULL`, [userId]);

/**
 * Make a one-time link for a staff member (accepting makes their account) or for an account (accepting
 * sets its password, or with `reset` replaces it), cancel the open one it replaces, and email it. Only
 * the token's hash is stored.
 */
export async function issueInvite(
  tx: DbClient,
  deps: { config: Config; mailer: Mailer | null; req: FastifyRequest },
  target: { staffId: string } | { userId: string; reset?: boolean },
  to: { email: string; role: Role },
): Promise<{ inviteId: string; link: string; emailSent: boolean; replaced: boolean }> {
  const { config, mailer, req } = deps;
  const staffId = 'staffId' in target ? target.staffId : null;
  const userId = 'userId' in target ? target.userId : null;
  const reset = 'userId' in target && !!target.reset;
  const token = randomBytes(32).toString('base64url');
  const link = `${config.appUrl}/accept-invite#token=${token}`;

  const { rowCount: replaced } = await tx.query(
    `UPDATE user_invites SET revoked_at = now() WHERE (staff_id = $1 OR user_id = $2) AND accepted_at IS NULL AND revoked_at IS NULL`,
    [staffId, userId],
  );
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO user_invites (staff_id, user_id, email, role, token_hash, invited_by, expires_at, purpose)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(hours => $7), $8) RETURNING id`,
    [staffId, userId, to.email, to.role, hashToken(token), req.auth!.user.id, reset ? PASSWORD_RESET_TTL_HOURS : INVITE_TTL_DAYS * 24, reset ? 'reset' : 'setup'],
  );

  let emailSent = false;
  if (mailer) {
    try {
      await mailer.send({ to: to.email, ...(reset ? resetEmail(link) : inviteEmail(link)) });
      emailSent = true;
    } catch (err) {
      // The error type only: messages can echo the address.
      req.log.warn({ err: { type: (err as Error).name } }, 'account link email could not be sent');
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
  // Whoever made a reset link was allowed to for the account as it was then.
  if ((change.role && change.role !== account.role) || change.isActive === false) await revokeResetLinks(tx, account.id);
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
