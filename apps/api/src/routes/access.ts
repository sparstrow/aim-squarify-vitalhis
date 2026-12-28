import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  accountUpdateSchema,
  inviteAcceptSchema,
  inviteCreateSchema,
  inviteTokenSchema,
  staffEmailSaveSchema,
  type InviteCreateResult,
  type InvitePreview,
  type Role,
  type StaffAccess,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requirePermission, setSessionCookie } from '../auth/plugin.ts';
import { loadPermissions } from '../auth/permissions.ts';
import { hashPassword } from '../auth/password.ts';
import { createSession, hashToken, revokeSession } from '../auth/sessions.ts';
import { HttpError } from '../lib/errors.ts';
import type { Mailer } from '../mail/mailer.ts';
import { changeAccount, issueInvite, needAccount, needRole, ownAccess } from '../users/invites.ts';
import { sessionBody } from './auth.ts';

/**
 * Accounts and access for staff (Access section of a staff profile): invite someone by email so
 * the account they create is linked to the staff member, change an account's role, turn it off.
 * Owner and admin only (users.manage); only an owner can give or change Owner access.
 * Account emails and roles are workforce data, not PHI; every change is audited.
 */

const idParams = z.object({ id: z.string().uuid() });
const staffNotFound = () => new HttpError(404, 'not_found', 'This staff member no longer exists. Reload the list.');
const inviteInvalid = () => new HttpError(404, 'invite_invalid', 'This link has expired or was already used. Ask the clinic for a new one.');

interface AccessRow {
  staff_id: string;
  saved_email: string | null;
  user_id: string | null;
  user_name: string | null;
  email: string | null;
  role: Role | null;
  is_active: boolean | null;
  last_login_at: Date | null;
  invite_id: string | null;
  invite_email: string | null;
  invite_role: Role | null;
  invite_created_at: Date | null;
  invite_expires_at: Date | null;
  invite_expired: boolean | null;
}

async function loadAccess(db: DbClient, staffId: string, ws: string[]): Promise<StaffAccess> {
  const { rows } = await db.query<AccessRow>(
    `SELECT s.id AS staff_id, s.email AS saved_email, u.id AS user_id, u.name AS user_name, u.email, u.role, u.is_active, u.last_login_at,
            i.id AS invite_id, i.email AS invite_email, i.role AS invite_role, i.created_at AS invite_created_at,
            i.expires_at AS invite_expires_at, (i.expires_at <= now()) AS invite_expired
       FROM staff s
       LEFT JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
       LEFT JOIN user_invites i ON i.staff_id = s.id AND i.accepted_at IS NULL AND i.revoked_at IS NULL
      WHERE s.id = $1 AND s.deleted_at IS NULL AND s.workspace_id = ANY($2::text[])`,
    [staffId, ws],
  );
  const r = rows[0];
  if (!r) throw staffNotFound();
  return {
    staffId: r.staff_id,
    account: r.user_id
      ? { id: r.user_id, name: r.user_name!, email: r.email!, role: r.role!, isActive: r.is_active!, lastLoginAt: r.last_login_at?.toISOString() ?? null }
      : null,
    invite: r.invite_id
      ? {
          id: r.invite_id,
          email: r.invite_email!,
          role: r.invite_role!,
          createdAt: r.invite_created_at!.toISOString(),
          expiresAt: r.invite_expires_at!.toISOString(),
          expired: r.invite_expired!,
        }
      : null,
    savedEmail: r.saved_email,
  };
}

export async function accessRoutes(app: FastifyInstance, { config, db, mailer }: { config: Config; db: Db; mailer: Mailer | null }) {
  const ws = config.clockify.workspaceIds;
  const manage = requirePermission(db, 'users.manage');

  app.get('/api/staff/:id/access', { preHandler: manage }, async (req) => {
    const { id } = idParams.parse(req.params);
    return loadAccess(db, id, ws);
  });

  /** Save the email to invite them later, or clear it. Sends nothing. */
  app.put('/api/staff/:id/email', { preHandler: manage }, async (req) => {
    const { id } = idParams.parse(req.params);
    const { email } = staffEmailSaveSchema.parse(req.body);
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE staff SET email = $3, updated_at = now() WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[])`,
        [id, ws, email],
      );
      if (!rowCount) throw staffNotFound();
      // Ids only: the address itself stays out of the audit log.
      await writeAudit(tx, { ...auditContext(req), action: 'staff.email_saved', outcome: 'success', entityType: 'staff', entityId: id, metadata: { cleared: email === null } });
    });
    return loadAccess(db, id, ws);
  });

  /** Invite by email. Cancels any earlier open invite for this staff member. */
  app.post('/api/staff/:id/invite', { preHandler: manage }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { email, role } = inviteCreateSchema.parse(req.body);
    await needRole(db, req, role);

    const { link, emailSent } = await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ user_id: string | null }>(
        `SELECT user_id FROM staff WHERE id = $1 AND deleted_at IS NULL AND workspace_id = ANY($2::text[]) FOR UPDATE`,
        [id, ws],
      );
      if (!rows[0]) throw staffNotFound();
      if (rows[0].user_id) throw new HttpError(409, 'already_linked', 'This staff member already has an account.');
      const { rowCount: taken } = await tx.query(`SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NULL`, [email]);
      if (taken) throw new HttpError(409, 'email_taken', 'That email already has an account. Link it in the Account column instead.');

      const { inviteId, link, emailSent, replaced } = await issueInvite(tx, { config, mailer, req }, { staffId: id }, { email, role });

      // The invite's address becomes the saved one, so a later invite starts from it.
      await tx.query(`UPDATE staff SET email = $2, updated_at = now() WHERE id = $1`, [id, email]);

      await writeAudit(tx, {
        ...auditContext(req),
        action: 'invite.created',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { inviteId, role, emailSent, replacedInvite: replaced },
      });
      return { link, emailSent };
    });

    const body: InviteCreateResult = { access: await loadAccess(db, id, ws), emailSent, link };
    return reply.code(201).send(body);
  });

  app.delete('/api/staff/:id/invite', { preHandler: manage }, async (req) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE user_invites i SET revoked_at = now()
           FROM staff s
          WHERE i.staff_id = s.id AND s.id = $1 AND s.workspace_id = ANY($2::text[])
            AND i.accepted_at IS NULL AND i.revoked_at IS NULL
          RETURNING i.id`,
        [id, ws],
      );
      if (!rows[0]) throw new HttpError(404, 'not_found', 'There is no open invite. Reload the page.');
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'invite.revoked',
        outcome: 'success',
        entityType: 'staff',
        entityId: id,
        metadata: { inviteId: rows[0].id },
      });
    });
    return loadAccess(db, id, ws);
  });

  /** Change the linked account's role, or turn it off / on. Turning it off ends its sessions. */
  app.patch('/api/staff/:id/account', { preHandler: manage }, async (req) => {
    const { id } = idParams.parse(req.params);
    const change = accountUpdateSchema.parse(req.body);
    const before = await loadAccess(db, id, ws);
    const account = before.account;
    if (!account) throw new HttpError(404, 'not_found', 'This staff member has no account. Reload the page.');
    if (account.id === req.auth!.user.id) throw ownAccess(req.auth!.user.role);
    await needAccount(db, req, account.role);
    if (change.role && change.role !== account.role) await needRole(db, req, change.role);

    await withTransaction(db, (tx) => changeAccount(tx, req, account, change, { staffId: id }));
    return loadAccess(db, id, ws);
  });

  // ─── Public: the one-time link page (invite, set-up, password reset). Rate limited; the token is in the body, never the URL. ───

  const limit = { config: { rateLimit: { max: config.lockout.ratePerMinute * 2, timeWindow: '1 minute' } } };

  async function openInvite(tx: DbClient, req: FastifyRequest, token: string, lock: boolean) {
    // A staff invite (no account yet), the set-up link of an account that has no password yet, or a password reset link.
    const { rows } = await tx.query<{ id: string; staff_id: string | null; target_user_id: string | null; email: string; role: Role; name: string; expires_at: Date; reset: boolean; used: boolean }>(
      `SELECT i.id, i.staff_id, i.user_id AS target_user_id, i.email, COALESCE(u.role, i.role) AS role, COALESCE(u.name, s.name) AS name, i.expires_at,
              i.purpose = 'reset' AS reset,
              (s.user_id IS NOT NULL OR (i.purpose = 'setup' AND u.password_hash IS NOT NULL)) AS used
         FROM user_invites i
         LEFT JOIN staff s ON s.id = i.staff_id AND s.deleted_at IS NULL
         LEFT JOIN users u ON u.id = i.user_id AND u.deleted_at IS NULL AND u.is_active
        WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
          AND (s.id IS NOT NULL OR u.id IS NOT NULL)
        ${lock ? 'FOR UPDATE OF i' : ''}`,
      [hashToken(token)],
    );
    const inv = rows[0];
    if (!inv || inv.used) {
      await writeAudit(db, {
        ...auditContext(req),
        action: 'invite.rejected',
        outcome: 'failure',
        metadata: { reason: inv ? 'already_linked' : 'invalid_or_expired' },
      });
      throw inviteInvalid();
    }
    return inv;
  }

  app.post('/api/invites/inspect', limit, async (req) => {
    const { token } = inviteTokenSchema.parse(req.body);
    const inv = await openInvite(db, req, token, false);
    const body: InvitePreview = { email: inv.email, name: inv.name, expiresAt: inv.expires_at.toISOString(), reset: inv.reset };
    return body;
  });

  /**
   * Create the account and link it to the staff member, set the password of one made on the Users page,
   * or replace a password with a reset link; then sign in.
   */
  app.post('/api/invites/accept', limit, async (req, reply) => {
    const { token, name: typedName, password } = inviteAcceptSchema.parse(req.body);
    const passwordHash = await hashPassword(password);
    if (req.auth) await revokeSession(db, req.auth.tokenHash);

    const { user, sessionToken } = await withTransaction(db, async (tx) => {
      const inv = await openInvite(tx, req, token, true);
      const who = { ...auditContext(req), actorEmail: inv.email, outcome: 'success' as const };
      // A reset changes the password only.
      const name = inv.reset ? inv.name : typedName;
      let userId: string;
      if (inv.staff_id) {
        const { rowCount: taken } = await tx.query(`SELECT 1 FROM users WHERE email = $1 AND deleted_at IS NULL`, [inv.email]);
        if (taken) throw new HttpError(409, 'email_taken', 'An account with this email already exists. Sign in instead.');
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO users (email, name, role, password_hash, last_login_at) VALUES ($1, $2, $3, $4, now()) RETURNING id`,
          [inv.email, name, inv.role, passwordHash],
        );
        userId = rows[0]!.id;
        await tx.query(`UPDATE staff SET user_id = $2 WHERE id = $1`, [inv.staff_id, userId]);
        await writeAudit(tx, { ...who, actorUserId: userId, action: 'user.created', entityType: 'user', entityId: userId, metadata: { role: inv.role, via: 'invite' } });
        await writeAudit(tx, {
          ...who,
          actorUserId: userId,
          action: 'staff.updated',
          entityType: 'staff',
          entityId: inv.staff_id,
          metadata: { changed: ['user'], userId, previousUserId: null, via: 'invite' },
        });
      } else if (inv.reset) {
        userId = inv.target_user_id!;
        const { rowCount } = await tx.query(
          `UPDATE users SET password_hash = $2, failed_login_count = 0, locked_until = NULL, last_login_at = now()
            WHERE id = $1 AND deleted_at IS NULL AND is_active`,
          [userId, passwordHash],
        );
        if (!rowCount) throw inviteInvalid();
        // Anyone signed in with the old password is signed out.
        const { rowCount: revoked } = await tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
        await writeAudit(tx, { ...who, actorUserId: userId, action: 'user.password_reset', entityType: 'user', entityId: userId, metadata: { inviteId: inv.id, sessionsRevoked: revoked ?? 0 } });
      } else {
        userId = inv.target_user_id!;
        // Checked again here: it may have been turned off or removed since the link was opened.
        const { rowCount } = await tx.query(
          `UPDATE users SET name = $2, password_hash = $3, failed_login_count = 0, locked_until = NULL, last_login_at = now()
            WHERE id = $1 AND deleted_at IS NULL AND is_active AND password_hash IS NULL`,
          [userId, name, passwordHash],
        );
        if (!rowCount) throw inviteInvalid();
      }
      await tx.query(`UPDATE user_invites SET accepted_at = now(), accepted_user_id = $2 WHERE id = $1`, [inv.id, userId]);
      if (!inv.reset) {
        await writeAudit(tx, {
          ...who,
          actorUserId: userId,
          action: 'invite.accepted',
          entityType: inv.staff_id ? 'staff' : 'user',
          entityId: inv.staff_id ?? userId,
          metadata: { inviteId: inv.id },
        });
      }
      const t = await createSession(tx, config, userId, { ip: req.ip, userAgent: req.headers['user-agent'] ?? null });
      await writeAudit(tx, { ...who, actorUserId: userId, action: 'auth.login.succeeded', metadata: { via: inv.reset ? 'password_reset' : 'invite' } });
      return { user: { id: userId, email: inv.email, name, role: inv.role, permissions: await loadPermissions(tx, inv.role) }, sessionToken: t };
    });

    setSessionCookie(reply, config, sessionToken);
    return sessionBody(db, user);
  });
}
