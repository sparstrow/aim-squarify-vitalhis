import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  userCreateSchema,
  userUpdateSchema,
  type Role,
  type UserAccount,
  type UserLinkResult,
  type UsersResponse,
  type UserStaffInvite,
} from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db, type DbClient } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { requireAllPermissions, requirePermission, requireSettingsView } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';
import type { Mailer } from '../mail/mailer.ts';
import { changeAccount, issueInvite, needAccount, needRole, ownAccess } from '../users/invites.ts';

/**
 * Users page: every app account, with its role. Creating one makes the account right away, so it can be
 * connected to a staff member on the Staff page; the person chooses their own password with a one-time
 * link, and gets another such link to reset it. Owner and admin only (users.manage); only an owner can give or change Owner access.
 * Accounts are workforce data, not PHI; every change is audited with ids and roles only.
 */

const idParams = z.object({ id: z.string().uuid() });
const notFound = () => new HttpError(404, 'not_found', 'This user no longer exists. Reload the page.');

interface Row {
  id: string;
  name: string;
  email: string;
  role: Role;
  is_active: boolean;
  has_password: boolean;
  last_login_at: Date | null;
  link_expires_at: Date | null;
  staff: { id: string; name: string }[];
}

async function loadUsers(db: DbClient, ws: string[], id: string | null = null): Promise<UserAccount[]> {
  const { rows } = await db.query<Row>(
    `SELECT u.id, u.name, u.email, u.role, u.is_active, (u.password_hash IS NOT NULL) AS has_password, u.last_login_at,
            (SELECT i.expires_at FROM user_invites i
              WHERE i.user_id = u.id AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()) AS link_expires_at,
            COALESCE((SELECT json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY lower(s.name))
                        FROM staff s
                       WHERE s.user_id = u.id AND s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])), '[]') AS staff
       FROM users u
      WHERE u.deleted_at IS NULL AND ($2::uuid IS NULL OR u.id = $2)
      ORDER BY lower(u.name), u.id`,
    [ws, id],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role,
    status: !r.is_active ? 'off' : r.has_password ? 'active' : 'waiting',
    lastLoginAt: r.last_login_at?.toISOString() ?? null,
    staff: r.staff,
    linkExpiresAt: r.link_expires_at?.toISOString() ?? null,
  }));
}

async function loadUser(db: DbClient, ws: string[], id: string): Promise<UserAccount> {
  const [user] = await loadUsers(db, ws, id);
  if (!user) throw notFound();
  return user;
}

export async function userRoutes(app: FastifyInstance, { config, db, mailer }: { config: Config; db: Db; mailer: Mailer | null }) {
  const ws = config.clockify.workspaceIds;
  const manage = requireAllPermissions(db, ['users.manage', 'settings.access']);

  /** Lock the account, and check the signed-in person may change it. */
  async function lockUser(tx: DbClient, req: FastifyRequest, id: string) {
    if (id === req.auth!.user.id) throw ownAccess(req.auth!.user.role);
    const { rows } = await tx.query<{ id: string; name: string; email: string; role: Role; is_active: boolean; has_password: boolean }>(
      `SELECT id, name, email, role, is_active, (password_hash IS NOT NULL) AS has_password
         FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [id],
    );
    if (!rows[0]) throw notFound();
    await needAccount(db, req, rows[0].role);
    return rows[0];
  }

  app.get('/api/users', { preHandler: requireSettingsView(db, ['users.manage', 'settings.access']) }, async () => {
    const { rows } = await db.query<{ id: string; email: string; role: Role; expires_at: Date; staff_id: string; staff_name: string }>(
      `SELECT i.id, i.email, i.role, i.expires_at, s.id AS staff_id, s.name AS staff_name
         FROM user_invites i JOIN staff s ON s.id = i.staff_id AND s.deleted_at IS NULL AND s.workspace_id = ANY($1::text[])
        WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND s.user_id IS NULL
        ORDER BY lower(s.name), i.id`,
      [ws],
    );
    const invites: UserStaffInvite[] = rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role,
      expiresAt: r.expires_at.toISOString(),
      staff: { id: r.staff_id, name: r.staff_name },
    }));
    const body: UsersResponse = { users: await loadUsers(db, ws), invites };
    return body;
  });

  app.post('/api/users', { preHandler: manage }, async (req, reply) => {
    const { name, email, role } = userCreateSchema.parse(req.body);
    await needRole(db, req, role);
    const body = await withTransaction(db, async (tx): Promise<UserLinkResult> => {
      const { rowCount: invited } = await tx.query(
        `SELECT 1 FROM user_invites i JOIN staff s ON s.id = i.staff_id AND s.deleted_at IS NULL
          WHERE i.email = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`,
        [email],
      );
      if (invited) throw new HttpError(409, 'already_invited', 'That email already has an invite from a staff profile. Cancel it there first.');
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO users (email, name, role) VALUES ($1, $2, $3)
         ON CONFLICT (email) WHERE deleted_at IS NULL DO NOTHING RETURNING id`,
        [email, name, role],
      );
      const id = rows[0]?.id;
      if (!id) throw new HttpError(409, 'email_taken', 'That email already has an account.');
      const ctx = { ...auditContext(req), outcome: 'success' as const, entityType: 'user', entityId: id };
      await writeAudit(tx, { ...ctx, action: 'user.created', metadata: { role, via: 'app' } });
      const { inviteId, link, emailSent } = await issueInvite(tx, { config, mailer, req }, { userId: id }, { email, role });
      await writeAudit(tx, { ...ctx, action: 'invite.created', metadata: { inviteId, role, emailSent, replacedInvite: false } });
      return { user: await loadUser(tx, ws, id), emailSent, link, reset: false };
    });
    return reply.code(201).send(body);
  });

  /**
   * A one-time link to choose a password: a new set-up link for someone who hasn't chosen one, or a
   * password reset link for someone who has. The old link stops working; a password stays as it is
   * until a reset link is used.
   */
  app.post('/api/users/:id/link', { preHandler: manage }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = await withTransaction(db, async (tx): Promise<UserLinkResult> => {
      const user = await lockUser(tx, req, id);
      if (!user.is_active) throw new HttpError(409, 'turned_off', 'This account is turned off. Turn it back on first.');
      // The link opens the account, so it takes the same as giving the role.
      await needRole(db, req, user.role);
      const reset = user.has_password;
      const { inviteId, link, emailSent, replaced } = await issueInvite(tx, { config, mailer, req }, { userId: id, reset }, user);
      await writeAudit(tx, {
        ...auditContext(req),
        action: reset ? 'user.password_reset_requested' : 'invite.created',
        outcome: 'success',
        entityType: 'user',
        entityId: id,
        metadata: { inviteId, role: user.role, emailSent, replacedInvite: replaced },
      });
      // An emailed reset link goes to its owner only: whoever holds it can sign in as them.
      return { user: await loadUser(tx, ws, id), emailSent, link: reset && emailSent ? null : link, reset };
    });
    return reply.code(201).send(body);
  });

  app.patch('/api/users/:id', { preHandler: manage }, async (req) => {
    const { id } = idParams.parse(req.params);
    const change = userUpdateSchema.parse(req.body);
    return withTransaction(db, async (tx) => {
      const user = await lockUser(tx, req, id);
      if (change.role && change.role !== user.role) await needRole(db, req, change.role);
      if (change.name && change.name !== user.name) {
        await tx.query(`UPDATE users SET name = $2 WHERE id = $1`, [id, change.name]);
        await writeAudit(tx, { ...auditContext(req), action: 'user.updated', outcome: 'success', entityType: 'user', entityId: id, metadata: { changed: ['name'] } });
      }
      await changeAccount(tx, req, { id, role: user.role, isActive: user.is_active }, change);
      return loadUser(tx, ws, id);
    });
  });

  /** Remove an account nobody has used yet (a wrong email, a change of mind). Others are turned off instead. */
  app.delete('/api/users/:id', { preHandler: manage }, async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withTransaction(db, async (tx) => {
      const user = await lockUser(tx, req, id);
      if (user.has_password) throw new HttpError(409, 'already_set_up', 'This person has already set up their account. Turn it off instead.');
      await tx.query(`UPDATE user_invites SET revoked_at = now() WHERE user_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`, [id]);
      const { rows: unlinked } = await tx.query<{ id: string }>(`UPDATE staff SET user_id = NULL WHERE user_id = $1 RETURNING id`, [id]);
      await tx.query(`UPDATE users SET deleted_at = now(), is_active = false WHERE id = $1`, [id]);
      await writeAudit(tx, {
        ...auditContext(req),
        action: 'user.removed',
        outcome: 'success',
        entityType: 'user',
        entityId: id,
        metadata: { unlinkedStaffIds: unlinked.map((s) => s.id) },
      });
    });
    return reply.code(204).send();
  });
}
