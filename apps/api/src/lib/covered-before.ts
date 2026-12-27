import type { NameRules } from '@vitalhis/shared';
import type { DbClient } from '../db/pool.ts';
import { cancelledSql } from './clinic-settings.ts';
import { sessionTypeSql } from './session-type.ts';

export interface CoveredBefore {
  clientId: string;
  staffId: string;
  count: number;
  lastOn: string;
}

/** Who has covered each of these clients before (a year back from the date), leaving out cancelled ones. */
export async function coveredBefore(db: DbClient, rules: NameRules, tz: string, workspaceId: string, clientIds: readonly string[], date: string): Promise<CoveredBefore[]> {
  const { rows } = await db.query<CoveredBefore>(
    `SELECT c.id AS "clientId", st.id AS "staffId", count(*)::int AS count, to_char(max(e.start_at AT TIME ZONE $4), 'YYYY-MM-DD') AS "lastOn"
       FROM clockify_time_entries e
       JOIN clients c ON c.workspace_id = e.workspace_id AND c.clockify_project_id = e.clockify_project_id
       JOIN staff st ON st.workspace_id = e.workspace_id AND st.clockify_user_id = e.clockify_user_id AND st.deleted_at IS NULL
      WHERE c.id = ANY($2::uuid[]) AND e.deleted_in_source_at IS NULL AND e.workspace_id = $1
        AND e.start_at < now() AND e.start_at >= ($3::date - 365)::timestamp AT TIME ZONE $4
        AND NOT ${cancelledSql('e', rules)} AND ${sessionTypeSql('e', rules)} = 'coverage'
      GROUP BY 1, 2`,
    [workspaceId, clientIds, date, tz],
  );
  return rows;
}
