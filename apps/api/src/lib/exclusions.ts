import { CLIENT_EXCLUDED_TEXT } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { HttpError } from './errors.ts';

/**
 * Clients to avoid (scheduling plan step 8): a therapist and a client on this list are never booked
 * together. The server refuses the pair (409 client_excluded) wherever a session is made or moved
 * to them; the reason is never sent with the refusal.
 */

export const clientExcluded = () => new HttpError(409, 'client_excluded', `${CLIENT_EXCLUDED_TEXT}. Pick another therapist.`);

/** Is the pair on the list (our staff and client ids)? */
export async function isExcluded(q: DbClient, staffId: string, clientId: string): Promise<boolean> {
  const { rowCount } = await q.query(`SELECT 1 FROM staff_client_exclusions WHERE staff_id = $1 AND client_id = $2 AND deleted_at IS NULL`, [staffId, clientId]);
  return !!rowCount;
}

/** The same, from Clockify's ids (a session's workspace, user and project). */
export async function isExcludedInClockify(q: DbClient, workspaceId: string, clockifyUserId: string, projectId: string): Promise<boolean> {
  const { rowCount } = await q.query(
    `SELECT 1 FROM staff_client_exclusions x
       JOIN staff s ON s.id = x.staff_id
       JOIN clients c ON c.id = x.client_id
      WHERE x.deleted_at IS NULL AND s.workspace_id = $1 AND s.clockify_user_id = $2
        AND c.workspace_id = $1 AND c.clockify_project_id = $3`,
    [workspaceId, clockifyUserId, projectId],
  );
  return !!rowCount;
}

/** SQL: is this row's staff and client pair on the list? */
export const excludedSql = (staffCol: string, clientCol: string) =>
  `EXISTS (SELECT 1 FROM staff_client_exclusions x WHERE x.staff_id = ${staffCol} AND x.client_id = ${clientCol} AND x.deleted_at IS NULL)`;
