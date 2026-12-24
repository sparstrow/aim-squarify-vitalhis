import type { FastifyRequest } from 'fastify';
import type { SessionPeople } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/**
 * The client and staff profiles behind these sessions (our row ids), so a name can open its profile.
 * Each id is given only to someone who may open that kind of profile; a name that matches no profile
 * has none.
 */
export async function sessionPeople(q: DbClient, req: FastifyRequest, ids: readonly string[]): Promise<Map<string, SessionPeople>> {
  const granted = req.auth!.user.permissions;
  const clients = granted.includes('clients.read');
  const staff = granted.includes('staff.read');
  if (!ids.length || (!clients && !staff)) return new Map();
  const { rows } = await q.query<{ id: string; client_id: string | null; staff_id: string | null }>(
    `SELECT e.id, c.id AS client_id, st.id AS staff_id
       FROM clockify_time_entries e
       LEFT JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id AND c.deleted_at IS NULL
       LEFT JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE e.id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(
    rows.map((r) => [r.id, { ...(clients && r.client_id ? { clientId: r.client_id } : {}), ...(staff && r.staff_id ? { staffId: r.staff_id } : {}) }]),
  );
}
