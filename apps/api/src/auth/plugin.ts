import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { allowedTo, canAll, type Permission } from '@vitalhis/shared';
import type { Config } from '../config.ts';
import type { Db } from '../db/pool.ts';
import { auditContext, writeAudit } from '../audit/audit.ts';
import { forbidden, HttpError, unauthorized } from '../lib/errors.ts';
import { lookupSession, type AuthedUser } from './sessions.ts';
import { lookupApiKey } from './api-keys.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Who is calling: a browser session (tokenHash), or a program with an API key (apiKeyId, tokenHash ''). */
    auth: { user: AuthedUser; tokenHash: string; apiKeyId?: string } | null;
  }
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CSRF_HEADER = 'x-vitalhis-csrf';
/** The assistant's connector (docs/assistant-connector). */
export const CONNECTOR_PATH = '/api/mcp';

/** Changes any signed-in reader can make in the app, which a program only gets to look at. */
const KEY_VIEW_ONLY = [/^\/api\/notes\/(?!query$|export$)/, /^\/api\/notifications\/:id\/dismiss$/, /^\/api\/table-views/, /^\/api\/auth\/name$/, /^\/api\/my-notifications\//];

/**
 * What a key can never do, whatever its permissions: delete (planning and editing clients would
 * otherwise include it), except sessions, which have their own Delete permission; and the changes above.
 */
function refusedForKeys(method: string, url: string | undefined): boolean {
  if (!url || !UNSAFE_METHODS.has(method) || url === CONNECTOR_PATH) return false;
  // Taking a service off hold is a DELETE too, but it removes nothing.
  if (method === 'DELETE') return url !== '/api/appointments/:id' && url !== '/api/clients/:id/services/:serviceId/hold';
  return url === '/api/standing-sessions/bulk-delete' || KEY_VIEW_ONLY.some((r) => r.test(url));
}

/** A well-formed key: the prefix and 32 random bytes in base64url. Only these are audited when refused. */
const API_KEY_SHAPE = /^vhk_[A-Za-z0-9_-]{43}$/;

export const authPlugin = fp<{ config: Config; db: Db }>(async (app: FastifyInstance, { config, db }) => {
  app.decorateRequest('auth', null);

  app.addHook('onRequest', async (req, reply) => {
    // CSRF: browsers can't add a custom header to a cross-site request without a
    // CORS preflight, which only our own web origin passes. Together with the
    // SameSite=Strict cookie this blocks forged state-changing requests.
    // The connector takes API keys only (never the cookie), so there is nothing to forge there.
    if (UNSAFE_METHODS.has(req.method) && req.headers[CSRF_HEADER] !== '1' && req.routeOptions.url !== CONNECTOR_PATH) {
      throw new HttpError(403, 'csrf_failed', 'Request blocked. Reload the page and try again.');
    }

    // A program calling with an API key (docs/api-keys). It never falls back to a cookie.
    // Other schemes (such as a proxy's Basic sign-in) are left alone.
    const authorization = req.headers.authorization;
    if (authorization?.startsWith('Bearer ')) {
      const key = authorization.slice('Bearer '.length).trim();
      const found = await lookupApiKey(db, key);
      if (found.status === 'valid') {
        req.auth = { user: found.user, tokenHash: '', apiKeyId: found.keyId };
        if (refusedForKeys(req.method, req.routeOptions.url)) {
          await writeAudit(db, { ...auditContext(req), action: 'access.denied', outcome: 'denied', metadata: { reason: 'not_for_keys', route: req.routeOptions.url } });
          throw forbidden();
        }
        return;
      }
      // A key that looks real but isn't valid (revoked, expired, account off) is worth a record.
      // The key itself is never stored, not even its prefix.
      if (API_KEY_SHAPE.test(key)) {
        await writeAudit(db, { ...auditContext(req), action: 'auth.api_key.rejected', outcome: 'failure' });
      }
      throw unauthorized();
    }

    const token = req.cookies[config.cookie.name];
    if (!token) return;
    const found = await lookupSession(db, token);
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

/** Route guard for looking at a Settings page: whoever manages it, or an account that may only view Settings. */
export function requireSettingsView(db: Db, manage: readonly Permission[]) {
  const managing = requireAllPermissions(db, manage);
  return async (req: FastifyRequest) => {
    if (req.auth?.user.permissions.includes('settings.read')) return;
    await managing(req);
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
