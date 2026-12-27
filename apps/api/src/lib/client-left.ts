import type { DbClient } from '../db/pool.ts';

/**
 * Clients who have left by a session's day: after their last day, or stopped service without one. The
 * last day itself still counts as service. Their recurring sessions stay on the profile as a record, but
 * a draft of one is never published (`publishWeek`), however it got into the week.
 */

/** SQL: has the client (alias `c`) left by `date`? A last day decides when there is one, whatever the status is by now. */
export const clientLeftSql = (c: string, date: string) => `coalesce(${date} > ${c}.last_day, ${c}.care_status = 'discharged')`;

/** The clients who have a last day or stopped service, with that last day (null: none entered). */
export async function loadClientsLeaving(q: DbClient, clientIds: readonly string[]): Promise<Map<string, string | null>> {
  if (!clientIds.length) return new Map();
  const { rows } = await q.query<{ id: string; last_day: string | null }>(
    `SELECT id, to_char(last_day, 'YYYY-MM-DD') AS last_day FROM clients WHERE id = ANY($1::uuid[]) AND (last_day IS NOT NULL OR care_status = 'discharged')`,
    [clientIds],
  );
  return new Map(rows.map((r) => [r.id, r.last_day]));
}
