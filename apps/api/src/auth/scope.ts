import type { FastifyRequest } from 'fastify';
import { can } from '@vitalhis/shared';

/**
 * Which sessions the signed-in account may see. With appointments.read, all of them; with only
 * appointments.read_own, those of the Clockify staff linked to the account on the Staff page.
 * Returns the user id to restrict to, or null for no restriction. Call after requirePermission.
 */
export function ownSessionsUserId(req: FastifyRequest): string | null {
  const user = req.auth!.user;
  return can(user.permissions, 'appointments.read') ? null : user.id;
}

/**
 * SQL condition on clockify_time_entries limiting rows to the linked staff when $param is a user
 * id, and passing everything when it is null. `alias` prefixes the entry columns.
 */
export function ownSessionsSql(param: number, alias = ''): string {
  const a = alias ? `${alias}.` : '';
  return `($${param}::uuid IS NULL OR (${a}workspace_id, ${a}clockify_user_id) IN (
            SELECT ls.workspace_id, ls.clockify_user_id FROM staff ls WHERE ls.user_id = $${param}::uuid AND ls.deleted_at IS NULL))`;
}

/**
 * Dollar values (session amounts, rates, price groups) need billing.read. Routes that return them
 * leave them out (null / empty) for everyone else. Call after requirePermission.
 */
export function seesMoney(req: FastifyRequest): boolean {
  return can(req.auth!.user.permissions, 'billing.read');
}

/** What the scheduling checks find in a list of sessions: for people who plan the schedule and see every session, never therapists. */
export function seesWarnings(req: FastifyRequest): boolean {
  return can(req.auth!.user.permissions, 'schedule.plan') && can(req.auth!.user.permissions, 'appointments.read');
}

/**
 * Whether a session is billable needs billing.status. Without it, routes leave it out, refuse to filter,
 * group or change by it, and drop it from status names (lib/billing-words.ts).
 */
export function seesBillable(req: FastifyRequest): boolean {
  return can(req.auth!.user.permissions, 'billing.status');
}
