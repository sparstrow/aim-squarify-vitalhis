import type { FastifyInstance } from 'fastify';
import { loginRequestSchema, ownNameSchema, type SessionResponse } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import { withTransaction, type Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { burnPasswordCheck, verifyPassword } from '../auth/password.ts';
import { createSession, loadIdleTimeoutSeconds, revokeSession, type AuthedUser } from '../auth/sessions.ts';
import { loadPermissions } from '../auth/permissions.ts';
import { clearSessionCookie, requireAuth, setSessionCookie } from '../auth/plugin.ts';
import { HttpError } from '../lib/errors.ts';

const INVALID = () => new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
const LOCKED = () =>
  new HttpError(429, 'account_locked', 'Too many failed attempts. Try again later, or ask an owner to unlock your account.');

export async function sessionBody(db: Db, user: AuthedUser): Promise<SessionResponse> {
  return {
    user,
    idleTimeoutSeconds: await loadIdleTimeoutSeconds(db),
  };
}

interface UserRow extends Omit<AuthedUser, 'permissions'> {
  /** Null until they choose a password with their set-up link. */
  password_hash: string | null;
  is_active: boolean;
  locked: boolean;
}

export async function authRoutes(app: FastifyInstance, { config, db }: { config: Config; db: Db }) {
  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: config.lockout.ratePerMinute, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const { email, password } = loginRequestSchema.parse(req.body);
      const ctx = { ...auditContext(req), actorUserId: null, actorEmail: null };

      const { rows } = await db.query<UserRow>(
        `SELECT id, email, name, role, password_hash, is_active,
                (locked_until IS NOT NULL AND locked_until > now()) AS locked
           FROM users WHERE email = $1 AND deleted_at IS NULL`,
        [email],
      );
      const user = rows[0];

      if (!user || !user.is_active || user.password_hash === null) {
        await burnPasswordCheck(password);
        // No email stored for unknown accounts: a mistyped password in the
        // email field must not end up in the log.
        await writeAudit(db, {
          ...ctx,
          actorUserId: user?.id ?? null,
          actorEmail: user?.email ?? null,
          action: 'auth.login.failed',
          outcome: 'failure',
          metadata: { reason: !user ? 'unknown_account' : user.is_active ? 'not_set_up' : 'inactive' },
        });
        throw INVALID();
      }

      const who = { ...ctx, actorUserId: user.id, actorEmail: user.email };
      if (user.locked) {
        await writeAudit(db, { ...who, action: 'auth.login.locked', outcome: 'denied' });
        throw LOCKED();
      }

      if (!(await verifyPassword(user.password_hash, password))) {
        const { rows: upd } = await db.query<{ locked: boolean }>(
          `UPDATE users
              SET failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
                  locked_until       = CASE WHEN failed_login_count + 1 >= $2
                                            THEN now() + make_interval(secs => $3) ELSE locked_until END
            WHERE id = $1
        RETURNING (locked_until IS NOT NULL AND locked_until > now()) AS locked`,
          [user.id, config.lockout.maxFailures, config.lockout.lockSeconds],
        );
        const nowLocked = upd[0]?.locked ?? false;
        await writeAudit(db, {
          ...who,
          action: nowLocked ? 'auth.login.locked' : 'auth.login.failed',
          outcome: 'failure',
          metadata: { reason: 'bad_password' },
        });
        throw nowLocked ? LOCKED() : INVALID();
      }

      // Rotate: drop any session this browser already had (session fixation).
      if (req.auth) await revokeSession(db, req.auth.tokenHash);

      const authed: AuthedUser = { id: user.id, email: user.email, name: user.name, role: user.role, permissions: await loadPermissions(db, user.role) };
      const token = await withTransaction(db, async (tx) => {
        await tx.query(
          `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1`,
          [user.id],
        );
        const t = await createSession(tx, config, user.id, { ip: req.ip, userAgent: req.headers['user-agent'] ?? null });
        await writeAudit(tx, { ...who, action: 'auth.login.succeeded', outcome: 'success' });
        return t;
      });

      setSessionCookie(reply, config, token);
      return sessionBody(db, authed);
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    // An API key has no session to end; it's revoked from the command line instead.
    if (req.auth && !req.auth.apiKeyId) {
      await revokeSession(db, req.auth.tokenHash);
      await writeAudit(db, { ...auditContext(req), action: 'auth.logout', outcome: 'success' });
    }
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  // Your own name only: role and access are changed by someone else, on the Users page.
  app.put('/api/auth/name', { preHandler: requireAuth }, async (req) => {
    const { name } = ownNameSchema.parse(req.body);
    const { user } = req.auth!;
    await withTransaction(db, async (tx) => {
      const { rowCount } = await tx.query(`UPDATE users SET name = $2 WHERE id = $1 AND name <> $2`, [user.id, name]);
      if (!rowCount) return;
      await writeAudit(tx, { ...auditContext(req), action: 'user.updated', outcome: 'success', entityType: 'user', entityId: user.id, metadata: { changed: ['name'], via: 'self' } });
    });
    return sessionBody(db, { ...user, name });
  });

  app.get('/api/auth/session', { preHandler: requireAuth }, async (req) => sessionBody(db, req.auth!.user));
}
