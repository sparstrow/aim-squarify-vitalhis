import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { allowedTo, canAll, type Permission } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { forbidden, HttpError, unauthorized } from '../lib/errors.ts';
import { lookupSession, type AuthedUser } from './sessions.ts';

declare module 'fastify' {
  interface FastifyRequest {
    auth: { user: AuthedUser; tokenHash: string } | null;
  }
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CSRF_HEADER = 'x-vitalhis-csrf';

export const authPlugin = fp<{ config: Config; db: Db }>(async (app: FastifyInstance, { config, db }) => {
  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req, reply) => {
    // CSRF: browsers can't add a custom header to a cross-site request without a
    // CORS preflight, which only our own web origin passes. Together with the
    // SameSite=Strict cookie this blocks forged state-changing requests.
    if (UNSAFE_METHODS.has(req.method) && req.headers[CSRF_HEADER] !== '1') {
      throw new HttpError(403, 'csrf_failed', 'Request blocked. Reload the page and try again.');
    }

    const token = req.cookies[config.cookie.name];
    if (!token) return;
    const found = await lookupSession(db, config, token);
    if (found.status === 'valid') {
      req.auth = { user: found.user, tokenHash: found.tokenHash };
      return;
    }
    clearSessionCookie(reply, config);
    if (found.status === 'expired') {
      await writeAudit(db, {
        ...auditContext(req),
        actorUserId: found.user.id,
        actorEmail: found.user.email,
        action: 'auth.session.expired',
        outcome: 'success',
      });
    }
  });
});

export function setSessionCookie(reply: FastifyReply, config: Config, token: string) {
  // No maxAge: a browser-session cookie, so closing the browser on a shared
  // front-desk computer ends the session. The server enforces timeouts anyway.
  reply.setCookie(config.cookie.name, token, {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: 'strict',
    path: '/',
  });
}

export function clearSessionCookie(reply: FastifyReply, config: Config) {
  reply.clearCookie(config.cookie.name, { path: '/', secure: config.cookie.secure, sameSite: 'strict', httpOnly: true });
}

export async function requireAuth(req: FastifyRequest) {
  if (!req.auth) throw unauthorized();
}

/** Route guard: must be signed in and hold every one of the permissions. Denials are audited. */
export function requireAllPermissions(db: Db, permissions: readonly Permission[]) {
  return async (req: FastifyRequest) => {
    if (!req.auth) throw unauthorized();
    if (!canAll(req.auth.user.permissions, permissions)) {
      await writeAudit(db, {
        ...auditContext(req),
        action: 'access.denied',
        outcome: 'denied',
        metadata: { permission: permissions.find((p) => !req.auth!.user.permissions.includes(p)) ?? permissions[0], route: req.routeOptions.url },
      });
      throw forbidden();
    }
  };
}

/** Route guard: must be signed in and hold the permission (or one of a list). Denials are audited. */
export function requirePermission(db: Db, permission: Permission | readonly Permission[]) {
  return async (req: FastifyRequest) => {
    if (!req.auth) throw unauthorized();
    if (!allowedTo(req.auth.user.permissions, permission)) {
      await writeAudit(db, {
        ...auditContext(req),
        action: 'access.denied',
        outcome: 'denied',
        metadata: { permission, route: req.routeOptions.url },
      });
      throw forbidden();
    }
  };
}
