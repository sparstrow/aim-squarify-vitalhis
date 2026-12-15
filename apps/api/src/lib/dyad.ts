import type { DyadSetting } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';

/** Each client's dyad setting, by client id and by "workspace|Clockify project". */
export async function loadDyads(q: DbClient, workspaces: readonly string[], clientIds: readonly string[], projectIds: readonly string[]) {
  const { rows } = await q.query<{ id: string; workspace_id: string; clockify_project_id: string; dyad: DyadSetting | null }>(
    `SELECT id, workspace_id, clockify_project_id, dyad FROM clients
      WHERE deleted_at IS NULL AND (id = ANY($1::uuid[]) OR (workspace_id = ANY($2::text[]) AND clockify_project_id = ANY($3::text[])))`,
    [clientIds, workspaces, projectIds],
  );
  const byId = new Map(rows.map((r) => [r.id, r.dyad]));
  const byProject = new Map(rows.map((r) => [`${r.workspace_id}|${r.clockify_project_id}`, r.dyad]));
  return {
    of: (clientId: string | null | undefined) => (clientId ? (byId.get(clientId) ?? null) : null),
    ofProject: (workspace: string, project: string | null | undefined) => (project ? (byProject.get(`${workspace}|${project}`) ?? null) : null),
  };
}
